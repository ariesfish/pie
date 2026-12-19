import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { RefreshCw } from "lucide-react";
import type {
	LayoutAppearanceOverrides,
	UiModSummary,
	UiRuntimeDiagnosticKind,
} from "@pie/protocol";

import { useDaemonStore } from "../stores/daemon-store";
import { useLayoutStore } from "../stores/layout-store";
import { useSessionStore } from "../stores/session-store";
import { useShellUiStore } from "../stores/shell-ui-store";
import {
	buildModThemeVars,
	daemonHttpOriginFromWsUrl,
	handleModBridgeRequest,
	MOD_BRIDGE_CHANNEL,
	MOD_BRIDGE_VERSION,
} from "./mod-bridge";

export interface ModFrameProps {
	nodeId: string;
	modId: string;
	props?: Record<string, unknown>;
	appearance?: LayoutAppearanceOverrides;
	onRunHostCommand: (command: string, args: Record<string, unknown>) => Promise<unknown>;
}

const VALID_DIAG_KINDS = new Set<UiRuntimeDiagnosticKind>([
	"runtime_error",
	"unhandled_rejection",
	"csp_violation",
	"bridge_error",
	"console_error",
	"load_error",
]);

export function ModFrame({
	nodeId,
	modId,
	props,
	appearance,
	onRunHostCommand,
}: ModFrameProps) {
	const { t } = useTranslation();
	const conn = useDaemonStore((s) => s.conn);
	const wsUrl = useDaemonStore((s) => s.wsUrl);
	const workspaceId = useDaemonStore((s) => s.activeWorkspaceId);
	const activeSessionId = useSessionStore((s) => s.activeSessionId);
	const isStreaming = useSessionStore((s) => s.isStreaming);
	const themeId = useShellUiStore((s) => s.theme);

	const mods = useLayoutStore((s) => s.mods);
	const activeLayoutId = useLayoutStore((s) => s.activeLayoutId);
	const sharedState = useLayoutStore((s) => s.sharedState);
	const modReloadNonce = useLayoutStore((s) => s.modReloadNonce);

	const modSummary: UiModSummary | undefined = useMemo(
		() => mods.find((m) => m.id === modId),
		[mods, modId],
	);

	const daemonHttpOrigin = useMemo(() => daemonHttpOriginFromWsUrl(wsUrl), [wsUrl]);
	const [entryUrl, setEntryUrl] = useState<string | null>(null);
	const [localNonce, setLocalNonce] = useState(0);
	const [fatalError, setFatalError] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [ready, setReady] = useState(false);

	const iframeRef = useRef<HTMLIFrameElement | null>(null);

	const themeVars = useMemo(
		() => buildModThemeVars(themeId, appearance),
		[themeId, appearance],
	);

	const bridgeState = useMemo(
		() => ({
			workspaceId,
			sessionId: activeSessionId,
			activeLayoutId,
			streaming: isStreaming,
			theme: themeId,
			shared: sharedState,
		}),
		[workspaceId, activeSessionId, activeLayoutId, isStreaming, themeId, sharedState],
	);

	const stateRef = useRef(bridgeState);
	stateRef.current = bridgeState;
	const themeVarsRef = useRef(themeVars);
	themeVarsRef.current = themeVars;
	const propsRef = useRef(props ?? {});
	propsRef.current = props ?? {};
	const runHostCommandRef = useRef(onRunHostCommand);
	runHostCommandRef.current = onRunHostCommand;

	const postToIframe = useCallback((payload: Record<string, unknown>) => {
		const win = iframeRef.current?.contentWindow;
		if (!win) return;
		win.postMessage(
			{ channel: MOD_BRIDGE_CHANNEL, v: MOD_BRIDGE_VERSION, ...payload },
			"*",
		);
	}, []);

	// Issue a fresh short-lived Mod asset ticket whenever workspace, modId, or hot-reload nonce changes.
	useEffect(() => {
		if (!conn || !workspaceId || !daemonHttpOrigin || !modSummary) {
			setLoading(false);
			setEntryUrl(null);
			return;
		}
		let cancelled = false;
		setLoading(true);
		setReady(false);
		setFatalError(null);

		void conn
			.request("ui.mod.ticket", { workspaceId, modId })
			.then((res) => {
				if (cancelled) return;
				const sep = res.entryUrlPath.includes("?") ? "&" : "?";
				setEntryUrl(
					`${daemonHttpOrigin}${res.entryUrlPath}${sep}r=${modReloadNonce}-${localNonce}`,
				);
				setLoading(false);
			})
			.catch((err) => {
				if (cancelled) return;
				setFatalError(err instanceof Error ? err.message : String(err));
				setLoading(false);
			});

		return () => {
			cancelled = true;
		};
	}, [conn, workspaceId, daemonHttpOrigin, modId, modSummary, modReloadNonce, localNonce]);

	// Source- and opaque-origin-verified postMessage Bridge v1 handler.
	useEffect(() => {
		const onMessage = (ev: MessageEvent) => {
			const win = iframeRef.current?.contentWindow;
			if (!win || ev.source !== win) return;
			// `sandbox="allow-scripts"` assigns an opaque `"null"` origin.
			if (ev.origin !== "null") return;
			const msg = ev.data as Record<string, unknown> | null;
			if (
				!msg ||
				typeof msg !== "object" ||
				msg.channel !== MOD_BRIDGE_CHANNEL ||
				msg.v !== MOD_BRIDGE_VERSION
			) {
				return;
			}

			if (msg.type === "ready") {
				setReady(true);
				postToIframe({
					type: "init",
					payload: {
						modId,
						nodeId,
						props: propsRef.current,
						state: stateRef.current,
						themeVars: themeVarsRef.current,
					},
				});
				return;
			}

			if (msg.type === "diagnostic") {
				const kindRaw = typeof msg.kind === "string" ? msg.kind : "runtime_error";
				const kind: UiRuntimeDiagnosticKind = VALID_DIAG_KINDS.has(
					kindRaw as UiRuntimeDiagnosticKind,
				)
					? (kindRaw as UiRuntimeDiagnosticKind)
					: "runtime_error";
				const message =
					typeof msg.message === "string" ? msg.message : "Mod runtime error";
				const fatal = Boolean(msg.fatal);
				if (fatal) setFatalError(message);
				if (conn && workspaceId) {
					void conn
						.request("ui.diagnostics.report", {
							workspaceId,
							modId,
							nodeId,
							layoutId: activeLayoutId,
							kind,
							message,
							detail: typeof msg.detail === "string" ? msg.detail : undefined,
							source: typeof msg.source === "string" ? msg.source : undefined,
							fatal,
						})
						.catch(() => {});
				}
				return;
			}

			if (msg.type === "request" && typeof msg.id === "string" && typeof msg.method === "string") {
				const reqId = msg.id;
				const method = msg.method;
				const args =
					msg.args && typeof msg.args === "object"
						? (msg.args as Record<string, unknown>)
						: {};

				if (!conn || !workspaceId || !daemonHttpOrigin || !modSummary) {
					postToIframe({
						type: "response",
						id: reqId,
						ok: false,
						error: "Host connection unavailable",
					});
					return;
				}

				void handleModBridgeRequest(
					{
						modId,
						workspaceId,
						sessionId: stateRef.current.sessionId,
						daemonHttpOrigin,
						permissions: modSummary.permissions,
						request: (cmd, a) => conn.request(cmd, a),
						runHostCommand: (command, a) => runHostCommandRef.current(command, a),
					},
					method,
					args,
				)
					.then((data) => {
						postToIframe({ type: "response", id: reqId, ok: true, data });
					})
					.catch((err) => {
						const errMsg = err instanceof Error ? err.message : String(err);
						postToIframe({ type: "response", id: reqId, ok: false, error: errMsg });
					});
			}
		};

		window.addEventListener("message", onMessage);
		return () => window.removeEventListener("message", onMessage);
	}, [conn, workspaceId, daemonHttpOrigin, modId, modSummary, nodeId, activeLayoutId, postToIframe]);

	// Push reactive state updates into mounted Mod iframe.
	useEffect(() => {
		if (!ready) return;
		postToIframe({ type: "state", payload: bridgeState });
	}, [ready, bridgeState, postToIframe]);

	// Push live 5-theme + layout appearance CSS vars into mounted Mod iframe.
	useEffect(() => {
		if (!ready) return;
		postToIframe({ type: "theme", payload: themeVars });
	}, [ready, themeVars, postToIframe]);

	if (!modSummary) {
		return (
			<div className="mod-frame-shell" data-testid={`mod-missing-${modId}`}>
				<div className="mod-fallback">{t("layout.modMissing", { id: modId })}</div>
			</div>
		);
	}

	if (fatalError) {
		return (
			<div className="mod-frame-shell" data-testid={`mod-error-${modId}`}>
				<div className="mod-fallback" role="alert">
					<span>{t("layout.modError", { id: modId, message: fatalError })}</span>
					<button
						type="button"
						className="btn btn-sec"
						onClick={() => {
							setFatalError(null);
							setLocalNonce((n) => n + 1);
						}}
					>
						<RefreshCw size={13} />
						<span>{t("layout.modReload")}</span>
					</button>
				</div>
			</div>
		);
	}

	return (
		<div className="mod-frame-shell" data-testid={`mod-frame-${modId}`}>
			{loading || !entryUrl ? (
				<div className="mod-fallback">{t("layout.modLoading", { id: modId })}</div>
			) : (
				<iframe
					ref={iframeRef}
					className="mod-iframe"
					title={modSummary.name}
					src={entryUrl}
					sandbox="allow-scripts"
					referrerPolicy="no-referrer"
					data-testid={`mod-iframe-${modId}`}
				/>
			)}
		</div>
	);
}
