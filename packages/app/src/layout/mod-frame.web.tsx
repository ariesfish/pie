/**
 * Sandboxed desktop Mod host (`iframe` with `sandbox="allow-scripts"`, no
 * `allow-same-origin`). Isolates Mod failures inside the slot, injects Pie
 * theme + layout appearance CSS variables, synchronizes live state over the
 * versioned `pie` Bridge, hot-reloads on `modRevision`, and places a
 * transparent pointer mask over the iframe during split-divider drags.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, useUnistyles } from "react-native-unistyles";
import {
	hasVisibleChatSurface,
	type LayoutAppearanceOverrides,
	type UiRuntimeDiagnosticKind,
} from "@pie/protocol";

import { resolveDaemonTicketUrl } from "@/lib/daemon-http";
import {
	buildModFixPrompt,
	buildModStateSnapshot,
	buildModThemeCssVars,
	handleModBridgeRequest,
	PIE_MOD_BRIDGE_CHANNEL,
	PIE_MOD_BRIDGE_VERSION,
	summarizeBridgeFailureDetail,
} from "@/layout/mod-bridge";
import { useConnectionStore } from "@/stores/connection-store";
import { useDesktopLayoutStore } from "@/stores/desktop-layout-store";

export interface ModFrameProps {
	modId: string;
	nodeId: string;
	props?: Record<string, unknown>;
	appearance?: LayoutAppearanceOverrides;
}

const IFRAME_STYLE: React.CSSProperties = {
	width: "100%",
	height: "100%",
	border: "none",
	display: "block",
	background: "transparent",
};

const VALID_DIAGNOSTIC_KINDS = new Set<UiRuntimeDiagnosticKind>([
	"runtime_error",
	"unhandled_rejection",
	"csp_violation",
	"bridge_error",
	"console_error",
	"load_error",
]);

interface ModFatalErrorState {
	kind: UiRuntimeDiagnosticKind;
	message: string;
	source?: string;
	detail?: string;
}

const DIAG_DEDUPE_WINDOW_MS = 2_000;

export function ModFrame({ modId, nodeId, props, appearance }: ModFrameProps) {
	const { t } = useTranslation();
	const { theme } = useUnistyles();

	const conn = useConnectionStore((s) => s.conn);
	const wsUrl = useConnectionStore((s) => s.wsUrl);
	const sessionId = useConnectionStore((s) => s.sessionId);
	const sessionsById = useConnectionStore((s) => s.sessionsById);
	const streaming = useConnectionStore((s) => s.streaming);
	const widgets = useConnectionStore((s) => s.widgets);
	const toolCalls = useConnectionStore((s) => s.toolCalls);

	const workspaceId = useDesktopLayoutStore((s) => s.workspaceKey);
	const activeLayoutId = useDesktopLayoutStore((s) => s.activeLayoutId);
	const sharedValues = useDesktopLayoutStore((s) => s.sharedValues);
	const mods = useDesktopLayoutStore((s) => s.mods);
	const modRevision = useDesktopLayoutStore((s) => s.modRevision);
	const isDraggingSplit = useDesktopLayoutStore((s) => s.isDraggingSplit);

	const modSummary = useMemo(() => mods.find((m) => m.id === modId) ?? null, [mods, modId]);

	const [entryUrl, setEntryUrl] = useState<string | null>(null);
	const [reloadCounter, setReloadCounter] = useState(0);
	const [modError, setModError] = useState<ModFatalErrorState | null>(null);
	const [askSent, setAskSent] = useState(false);
	const [ready, setReady] = useState(false);

	const iframeRef = useRef<HTMLIFrameElement | null>(null);
	const lastReportedRef = useRef<{ key: string; at: number } | null>(null);

	const reportDiagnostic = (entry: {
		kind: UiRuntimeDiagnosticKind;
		message: string;
		detail?: string;
		source?: string;
		fatal: boolean;
	}) => {
		if (!conn) return;
		const dedupeKey = `${entry.kind}:${entry.message}`;
		const now = Date.now();
		if (
			lastReportedRef.current &&
			lastReportedRef.current.key === dedupeKey &&
			now - lastReportedRef.current.at < DIAG_DEDUPE_WINDOW_MS
		) {
			return;
		}
		lastReportedRef.current = { key: dedupeKey, at: now };
		void conn
			.request("ui.diagnostics.report", {
				...(workspaceId ? { workspaceId } : {}),
				modId,
				nodeId,
				layoutId: activeLayoutId,
				kind: entry.kind,
				message: entry.message,
				...(entry.detail ? { detail: entry.detail } : {}),
				...(entry.source ? { source: entry.source } : {}),
				fatal: entry.fatal,
			})
			.catch(() => {
				// Best-effort telemetry; never interrupt Mod isolation.
			});
	};

	const themeVars = useMemo(
		() => buildModThemeCssVars(theme.colors, appearance),
		[theme.colors, appearance],
	);

	// Issue a fresh short-lived Mod asset ticket whenever the Mod, workspace,
	// daemon hot-reload revision, or manual reload counter changes. Also schedule
	// a proactive re-issue before the daemon's 2-hour hard ticket ceiling.
	useEffect(() => {
		let cancelled = false;
		let hardRefreshTimer: ReturnType<typeof setTimeout> | null = null;
		setModError(null);
		setAskSent(false);
		setReady(false);
		if (!conn || !wsUrl) {
			setEntryUrl(null);
			return;
		}
		if (!modSummary) {
			setEntryUrl(null);
			return;
		}
		void conn
			.request("ui.mod.ticket", {
				...(workspaceId ? { workspaceId } : {}),
				modId,
			})
			.then((ticket) => {
				if (cancelled) return;
				const url = resolveDaemonTicketUrl(wsUrl, ticket.entryUrlPath);
				if (!url) {
					setModError({ kind: "load_error", message: "invalid_daemon_origin" });
					reportDiagnostic({
						kind: "load_error",
						message: "invalid_daemon_origin",
						fatal: true,
					});
					return;
				}
				setEntryUrl(url);
				// Sliding TTL keeps active tickets valid up to the 2h hard cap; renew
				// proactively at 90 minutes so long-lived desktop sessions never hit 401.
				hardRefreshTimer = setTimeout(() => {
					if (!cancelled) setReloadCounter((c) => c + 1);
				}, 90 * 60_000);
			})
			.catch((err: unknown) => {
				if (cancelled) return;
				const message = err instanceof Error ? err.message : String(err);
				setModError({ kind: "load_error", message });
				reportDiagnostic({
					kind: "load_error",
					message,
					fatal: true,
				});
			});
		return () => {
			cancelled = true;
			if (hardRefreshTimer) clearTimeout(hardRefreshTimer);
		};
	}, [conn, wsUrl, workspaceId, modId, modSummary, modRevision, reloadCounter]);

	const postToMod = (message: Record<string, unknown>) => {
		const win = iframeRef.current?.contentWindow;
		if (!win) return;
		win.postMessage(
			{
				channel: PIE_MOD_BRIDGE_CHANNEL,
				v: PIE_MOD_BRIDGE_VERSION,
				...message,
			},
			"*",
		);
	};

	// Listen for messages exclusively from this ModFrame's iframe contentWindow.
	useEffect(() => {
		const onMessage = (event: MessageEvent) => {
			const win = iframeRef.current?.contentWindow;
			if (!win || event.source !== win) return;
			const msg = event.data as Record<string, unknown> | null;
			if (
				!msg ||
				typeof msg !== "object" ||
				msg.channel !== PIE_MOD_BRIDGE_CHANNEL ||
				msg.v !== PIE_MOD_BRIDGE_VERSION
			) {
				return;
			}
			if (msg.type === "ready") {
				setReady(true);
				setModError(null);
				postToMod({
					type: "init",
					payload: {
						modId,
						nodeId,
						props: props ?? {},
						state: buildModStateSnapshot(),
						themeVars,
					},
				});
				return;
			}
			if (msg.type === "error" || msg.type === "diagnostic") {
				const rawKind = typeof msg.kind === "string" ? (msg.kind as UiRuntimeDiagnosticKind) : "runtime_error";
				const kind: UiRuntimeDiagnosticKind = VALID_DIAGNOSTIC_KINDS.has(rawKind)
					? rawKind
					: "runtime_error";
				const message = typeof msg.message === "string" && msg.message.trim()
					? msg.message.trim()
					: "Mod runtime error";
				const source = typeof msg.source === "string" && msg.source.trim() ? msg.source.trim() : undefined;
				const detail = typeof msg.detail === "string" && msg.detail.trim() ? msg.detail.trim() : undefined;
				const fatal = msg.type === "error" ? true : msg.fatal === true;
				if (fatal) {
					setModError({ kind, message, source, detail });
					setAskSent(false);
				}
				reportDiagnostic({ kind, message, source, detail, fatal });
				return;
			}
			if (msg.type === "request" && typeof msg.id === "string" && typeof msg.method === "string") {
				const requestId = msg.id;
				const method = msg.method;
				if (!modSummary) {
					postToMod({ type: "response", id: requestId, ok: false, error: "mod_not_found" });
					return;
				}
				const reqArgs =
					msg.args && typeof msg.args === "object" && !Array.isArray(msg.args)
						? (msg.args as Record<string, unknown>)
						: {};
				void handleModBridgeRequest(
					{ mod: modSummary, workspaceId, wsUrl, client: conn },
					method,
					reqArgs,
				).then((res) => {
					if (!res.ok) {
						reportDiagnostic({
							kind: "bridge_error",
							message: `${method}: ${res.error}`,
							detail: summarizeBridgeFailureDetail(method, reqArgs),
							fatal: false,
						});
					}
					postToMod({
						type: "response",
						id: requestId,
						ok: res.ok,
						...(res.ok ? { data: res.data } : { error: res.error }),
					});
				});
			}
		};
		window.addEventListener("message", onMessage);
		return () => window.removeEventListener("message", onMessage);
	}, [conn, wsUrl, workspaceId, modId, nodeId, props, modSummary, themeVars]);

	// Push theme CSS variable updates whenever theme or layout overrides change.
	useEffect(() => {
		if (!ready) return;
		postToMod({ type: "theme", payload: themeVars });
	}, [ready, themeVars]);

	// Push live reactive state snapshots whenever workspace/session/shared data changes.
	useEffect(() => {
		if (!ready) return;
		postToMod({ type: "state", payload: buildModStateSnapshot() });
	}, [ready, workspaceId, activeLayoutId, sessionId, sessionsById, streaming, sharedValues, widgets, toolCalls]);

	if (!modSummary) {
		return (
			<View style={styles.stateBox} testID={`mod-missing-${nodeId}`}>
				<Text style={styles.stateText}>{t("layout.modNotFound", { mod: modId })}</Text>
			</View>
		);
	}

	if (modError) {
		const handleAskPi = () => {
			const prompt = buildModFixPrompt({
				modId,
				kind: modError.kind,
				message: modError.message,
				source: modError.source,
				detail: modError.detail,
				sourceDir: modSummary.sourceDir,
			});
			useConnectionStore.getState().prefillComposer(prompt);
			const layoutState = useDesktopLayoutStore.getState();
			if (!hasVisibleChatSurface(layoutState.getActiveLayout(), layoutState.getActiveInteraction())) {
				layoutState.runCommand("layout.switch", { name: "coding" });
			}
			setAskSent(true);
		};
		return (
			<View style={styles.errorBox} testID={`mod-error-${nodeId}`}>
				<Text style={styles.errorTitle}>{t("layout.modError", { mod: modId })}</Text>
				<Text style={styles.errorDetail} numberOfLines={4}>
					{modError.message}
				</Text>
				{modError.source ? (
					<Text style={styles.errorSource} numberOfLines={1}>
						{modError.source}
					</Text>
				) : null}
				<View style={styles.errorActions}>
					<Pressable
						accessibilityRole="button"
						accessibilityLabel={t("layout.modReload")}
						onPress={() => setReloadCounter((c) => c + 1)}
						style={({ pressed }) => [styles.reloadBtn, pressed && styles.pressed]}
					>
						<Text style={styles.reloadBtnText}>{t("layout.modReload")}</Text>
					</Pressable>
					{sessionId ? (
						<Pressable
							accessibilityRole="button"
							accessibilityLabel={t("layout.modAskPiFix")}
							testID={`mod-ask-pi-${nodeId}`}
							disabled={askSent}
							onPress={handleAskPi}
							style={({ pressed }) => [
								styles.secondaryBtn,
								(pressed || askSent) && styles.pressed,
							]}
						>
							<Text style={styles.secondaryBtnText}>
								{askSent ? t("layout.modAskPiSent") : t("layout.modAskPiFix")}
							</Text>
						</Pressable>
					) : null}
				</View>
			</View>
		);
	}

	if (!entryUrl) {
		return (
			<View style={styles.stateBox} testID={`mod-loading-${nodeId}`}>
				<Text style={styles.stateText}>{t("layout.modLoading", { mod: modSummary.name })}</Text>
			</View>
		);
	}

	return (
		<View style={styles.host} testID={`mod-frame-${nodeId}`}>
			<iframe
				key={`${entryUrl}#${reloadCounter}`}
				ref={iframeRef}
				title={modSummary.name}
				data-mod-id={modId}
				src={entryUrl}
				sandbox="allow-scripts"
				referrerPolicy="no-referrer"
				style={{
					...IFRAME_STYLE,
					pointerEvents: isDraggingSplit ? "none" : "auto",
				}}
			/>
			{isDraggingSplit ? (
				<View
					testID={`mod-drag-mask-${nodeId}`}
					style={styles.dragMask}
				/>
			) : null}
		</View>
	);
}

const styles = StyleSheet.create((theme) => ({
	host: {
		flex: 1,
		position: "relative",
		minWidth: 0,
		minHeight: 0,
	},
	dragMask: {
		position: "absolute",
		top: 0,
		right: 0,
		bottom: 0,
		left: 0,
		zIndex: 10,
		backgroundColor: "transparent",
	},
	stateBox: {
		flex: 1,
		alignItems: "center",
		justifyContent: "center",
		padding: theme.spacing[4],
		backgroundColor: theme.colors.surface1,
	},
	stateText: {
		color: theme.colors.foregroundMuted,
		fontSize: theme.fontSize.ui,
	},
	errorBox: {
		flex: 1,
		alignItems: "center",
		justifyContent: "center",
		gap: theme.spacing[2],
		padding: theme.spacing[4],
		backgroundColor: theme.colors.statusDangerSoft,
	},
	errorTitle: {
		color: theme.colors.destructive,
		fontSize: theme.fontSize.ui,
		fontWeight: theme.fontWeight.semibold,
	},
	errorDetail: {
		color: theme.colors.foreground,
		fontSize: theme.fontSize.sm,
		textAlign: "center",
	},
	errorSource: {
		color: theme.colors.foregroundMuted,
		fontFamily: theme.fontFamily.mono,
		fontSize: theme.fontSize.sm,
	},
	errorActions: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.spacing[2],
		marginTop: theme.spacing[1],
	},
	reloadBtn: {
		paddingHorizontal: theme.spacing[3],
		paddingVertical: theme.spacing[1],
		borderRadius: theme.borderRadius.md,
		backgroundColor: theme.colors.accent,
	},
	reloadBtnText: {
		color: theme.colors.accentForeground,
		fontSize: theme.fontSize.sm,
		fontWeight: theme.fontWeight.medium,
	},
	secondaryBtn: {
		paddingHorizontal: theme.spacing[3],
		paddingVertical: theme.spacing[1],
		borderRadius: theme.borderRadius.md,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.borderAccent,
		backgroundColor: theme.colors.surface0,
	},
	secondaryBtnText: {
		color: theme.colors.foreground,
		fontSize: theme.fontSize.sm,
		fontWeight: theme.fontWeight.medium,
	},
	pressed: {
		opacity: 0.7,
	},
}));
