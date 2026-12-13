/**
 * Versioned `pie` Mod Bridge contract (ADR-0009, feature-composable-ui/T-004).
 *
 * Pure protocol/handler module between the host window and a sandboxed Mod
 * iframe (`sandbox="allow-scripts"`). Enforces `mod.json` permission declarations
 * before forwarding to daemon APIs and never leaks the long-lived daemon token.
 */
import {
	isValidLayoutColor,
	type LayoutAppearanceOverrides,
	type UiModSummary,
	type UiRuntimeDiagnosticKind,
} from "@pie/protocol";

import { resolveDaemonTicketUrl } from "@/lib/daemon-http";
import { pickAccessibleForeground } from "@/utils/color";
import { collectActiveSessionSlices, useConnectionStore } from "@/stores/connection-store";
import {
	useDesktopLayoutStore,
	type LayoutCommandArgsMap,
	type LayoutCommandName,
	type UiDaemonClient,
} from "@/stores/desktop-layout-store";

export const PIE_MOD_BRIDGE_CHANNEL = "pie-mod" as const;
export const PIE_MOD_BRIDGE_VERSION = 1 as const;

export interface ModThemeColorsInput {
	surface0?: string;
	surface1?: string;
	surface2?: string;
	surfaceCode?: string;
	border?: string;
	borderAccent?: string;
	foreground?: string;
	foregroundMuted?: string;
	foregroundExtraMuted?: string;
	accent?: string;
	accentForeground?: string;
	statusSuccess?: string;
	statusWarning?: string;
	statusDanger?: string;
}

export interface ModAttachedSessionSummary {
	sessionId: string;
	streaming: boolean;
	pendingPermissions: number;
	focused: boolean;
}

export interface ModStateSnapshot {
	workspaceId: string | null;
	activeLayoutId: string;
	sessionId: string | null;
	streaming: boolean;
	attachedSessions: ModAttachedSessionSummary[];
	shared: Record<string, unknown>;
	widgets: Array<{ key: string; lines: string[]; placement?: string }>;
	toolCalls: Array<{ toolCallId: string; toolName: string; status: string }>;
}

export interface ModBridgeContext {
	mod: UiModSummary;
	workspaceId: string | null;
	wsUrl: string | null;
	client: UiDaemonClient | null;
}

export type ModBridgeResponse =
	| { ok: true; data: unknown }
	| { ok: false; error: string };

/**
 * Maps Pie's DESIGN.md theme tokens + optional custom layout appearance
 * overrides into CSS custom properties injected into Mod iframes.
 */
export function buildModThemeCssVars(
	colors: ModThemeColorsInput,
	appearance?: LayoutAppearanceOverrides,
): Record<string, string> {
	const pick = (override: string | undefined, fallback: string | undefined): string | undefined => {
		if (override && isValidLayoutColor(override)) return override;
		return fallback;
	};
	const vars: Record<string, string> = {};
	const setVar = (name: string, value: string | undefined) => {
		if (value) vars[name] = value;
	};
	setVar("--pie-surface-0", pick(appearance?.surface0, colors.surface0));
	setVar("--pie-surface-1", pick(appearance?.surface1, colors.surface1));
	setVar("--pie-surface-2", pick(appearance?.surface2, colors.surface2));
	setVar("--pie-surface-code", pick(appearance?.surfaceCode, colors.surfaceCode));
	setVar("--pie-border", pick(appearance?.border, colors.border));
	setVar("--pie-border-strong", pick(appearance?.border, colors.borderAccent));
	setVar("--pie-foreground", pick(appearance?.foreground, colors.foreground));
	setVar("--pie-foreground-muted", pick(appearance?.foregroundMuted, colors.foregroundMuted));
	setVar("--pie-foreground-subtle", pick(appearance?.foregroundMuted, colors.foregroundExtraMuted));
	const resolvedAccent = pick(appearance?.accent, colors.accent);
	setVar("--pie-accent", resolvedAccent);
	const resolvedOnAccent =
		appearance?.accent && isValidLayoutColor(appearance.accent)
			? pickAccessibleForeground(
					appearance.accent,
					colors.foreground,
					colors.accentForeground,
				)
			: colors.accentForeground;
	setVar("--pie-on-accent", resolvedOnAccent);
	setVar("--pie-success", colors.statusSuccess);
	setVar("--pie-warning", colors.statusWarning);
	setVar("--pie-danger", colors.statusDanger);
	if (appearance?.fontSize && Number.isFinite(appearance.fontSize) && appearance.fontSize >= 12) {
		vars["--pie-font-size"] = `${appearance.fontSize}px`;
	}
	return vars;
}

export function buildModStateSnapshot(): ModStateSnapshot {
	const layoutState = useDesktopLayoutStore.getState();
	const connState = useConnectionStore.getState();
	const attachedSessions = collectActiveSessionSlices(connState).map((slice) => ({
		sessionId: slice.sessionId,
		streaming: slice.streaming,
		pendingPermissions: slice.permissions.length,
		focused: slice.sessionId === connState.sessionId,
	}));
	return {
		workspaceId: layoutState.workspaceKey,
		activeLayoutId: layoutState.activeLayoutId,
		sessionId: connState.sessionId,
		streaming: connState.streaming,
		attachedSessions,
		shared: { ...layoutState.sharedValues },
		widgets: Object.values(connState.widgets).map((w) => ({
			key: w.key,
			lines: [...w.lines],
			placement: w.placement,
		})),
		toolCalls: Object.values(connState.toolCalls).map((tc) => ({
			toolCallId: tc.toolCallId,
			toolName: tc.toolName,
			status: tc.status,
		})),
	};
}

const LAYOUT_COMMANDS = new Set<string>([
	"layout.toggle",
	"layout.resize",
	"layout.select",
	"layout.switch",
	"layout.reset",
	"layout.bindSession",
]);

export async function handleModBridgeRequest(
	ctx: ModBridgeContext,
	method: string,
	args: Record<string, unknown> = {},
): Promise<ModBridgeResponse> {
	const hasPerm = (perm: UiModSummary["permissions"][number]) =>
		ctx.mod.permissions.includes(perm);

	switch (method) {
		case "run": {
			const command = typeof args.command === "string" ? args.command : "";
			const cmdArgs =
				args.args && typeof args.args === "object" && !Array.isArray(args.args)
					? (args.args as Record<string, unknown>)
					: {};
			if (LAYOUT_COMMANDS.has(command)) {
				const res = useDesktopLayoutStore
					.getState()
					.runCommand(command as LayoutCommandName, cmdArgs as LayoutCommandArgsMap[LayoutCommandName]);
				return res.ok ? { ok: true, data: {} } : { ok: false, error: res.code };
			}
			if (command === "session.prompt") {
				const text = typeof cmdArgs.text === "string" ? cmdArgs.text.trim() : "";
				if (!text) return { ok: false, error: "invalid_args" };
				const delivery =
					cmdArgs.delivery === "steer" || cmdArgs.delivery === "followUp"
						? cmdArgs.delivery
						: "auto";
				const targetSessionId =
					typeof cmdArgs.sessionId === "string" && cmdArgs.sessionId.trim()
						? cmdArgs.sessionId.trim()
						: undefined;
				const disposition = await useConnectionStore
					.getState()
					.sendPrompt(text, delivery, undefined, targetSessionId);
				return { ok: true, data: { disposition } };
			}
			if (command === "ui.sampleExtension.install") {
				if (!hasPerm("actions")) return { ok: false, error: "permission_denied:actions" };
				if (!ctx.client || !ctx.workspaceId) return { ok: false, error: "not_connected" };
				const id = typeof cmdArgs.id === "string" ? cmdArgs.id.trim() : "";
				if (!id) return { ok: false, error: "invalid_args" };
				try {
					const data = await ctx.client.request("ui.sampleExtension.install", {
						workspaceId: ctx.workspaceId,
						id,
					});
					return { ok: true, data };
				} catch (err) {
					return { ok: false, error: err instanceof Error ? err.message : String(err) };
				}
			}
			return { ok: false, error: `unknown_command:${command}` };
		}

		case "shared.set": {
			const key = typeof args.key === "string" ? args.key : "";
			if (!key.trim()) return { ok: false, error: "invalid_args" };
			await useDesktopLayoutStore
				.getState()
				.setSharedValue(ctx.client, key, args.value);
			return { ok: true, data: { values: useDesktopLayoutStore.getState().sharedValues } };
		}

		case "fs.list": {
			if (!hasPerm("read_fs")) return { ok: false, error: "permission_denied:read_fs" };
			if (!ctx.client || !ctx.workspaceId) return { ok: false, error: "not_connected" };
			const path = typeof args.path === "string" && args.path.trim() ? args.path.trim() : undefined;
			try {
				const data = await ctx.client.request("fs.list", {
					workspaceId: ctx.workspaceId,
					...(path ? { path } : {}),
				});
				return { ok: true, data };
			} catch (err) {
				return { ok: false, error: err instanceof Error ? err.message : String(err) };
			}
		}

		case "fs.read": {
			if (!hasPerm("read_fs")) return { ok: false, error: "permission_denied:read_fs" };
			if (!ctx.client || !ctx.workspaceId) return { ok: false, error: "not_connected" };
			const path = typeof args.path === "string" ? args.path : "";
			if (!path) return { ok: false, error: "invalid_args" };
			try {
				const data = await ctx.client.request("fs.read", {
					workspaceId: ctx.workspaceId,
					path,
				});
				return { ok: true, data };
			} catch (err) {
				return { ok: false, error: err instanceof Error ? err.message : String(err) };
			}
		}

		case "fs.write": {
			if (!hasPerm("write_fs")) return { ok: false, error: "permission_denied:write_fs" };
			if (!ctx.client || !ctx.workspaceId) return { ok: false, error: "not_connected" };
			const path = typeof args.path === "string" ? args.path : "";
			const content = typeof args.content === "string" ? args.content : null;
			if (!path || content === null) return { ok: false, error: "invalid_args" };
			const expectedRevision =
				typeof args.expectedRevision === "string" ? args.expectedRevision : undefined;
			try {
				const data = await ctx.client.request("fs.write", {
					workspaceId: ctx.workspaceId,
					path,
					content,
					...(expectedRevision ? { expectedRevision } : {}),
				});
				return { ok: true, data };
			} catch (err) {
				return { ok: false, error: err instanceof Error ? err.message : String(err) };
			}
		}

		case "media.ticket": {
			if (!hasPerm("media")) return { ok: false, error: "permission_denied:media" };
			if (!ctx.client || !ctx.workspaceId) return { ok: false, error: "not_connected" };
			const path = typeof args.path === "string" ? args.path : "";
			if (!path) return { ok: false, error: "invalid_args" };
			try {
				const ticket = await ctx.client.request("ui.media.ticket", {
					workspaceId: ctx.workspaceId,
					path,
				});
				const url = resolveDaemonTicketUrl(ctx.wsUrl, ticket.urlPath);
				if (!url) return { ok: false, error: "invalid_daemon_origin" };
				return {
					ok: true,
					data: {
						url,
						expiresAt: ticket.expiresAt,
						mimeType: ticket.mimeType,
						size: ticket.size,
					},
				};
			} catch (err) {
				return { ok: false, error: err instanceof Error ? err.message : String(err) };
			}
		}

		case "action.invoke": {
			if (!hasPerm("actions")) return { ok: false, error: "permission_denied:actions" };
			if (!ctx.client) return { ok: false, error: "not_connected" };
			const action = typeof args.action === "string" ? args.action.trim() : "";
			if (!action) return { ok: false, error: "invalid_args" };
			const explicitSessionId =
				typeof args.sessionId === "string" && args.sessionId.trim()
					? args.sessionId.trim()
					: null;
			const sessionId = explicitSessionId ?? useConnectionStore.getState().sessionId;
			if (!sessionId) return { ok: false, error: "no_active_session" };
			const actionArgs =
				args.args && typeof args.args === "object" && !Array.isArray(args.args)
					? (args.args as Record<string, unknown>)
					: {};
			try {
				const data = await ctx.client.request("ext.action.invoke", {
					sessionId,
					action,
					args: actionArgs,
				});
				return { ok: true, data };
			} catch (err) {
				return { ok: false, error: err instanceof Error ? err.message : String(err) };
			}
		}

		default:
			return { ok: false, error: `unknown_method:${method}` };
	}
}

/**
 * Summarizes a Bridge request's non-sensitive metadata for diagnostic reporting
 * (never logs file content or arbitrary action payload bodies).
 */
export function summarizeBridgeFailureDetail(
	method: string,
	args: Record<string, unknown>,
): string {
	const parts: string[] = [`method=${method}`];
	if (typeof args.command === "string" && args.command) parts.push(`command=${args.command}`);
	if (typeof args.action === "string" && args.action) parts.push(`action=${args.action}`);
	if (typeof args.path === "string" && args.path) parts.push(`path=${args.path}`);
	if (typeof args.key === "string" && args.key) parts.push(`key=${args.key}`);
	return parts.join(" ");
}

/**
 * Formats a concise, structured prompt for Pi Agent to inspect and repair a
 * Mod runtime/CSP/Bridge error (single source of truth for ModFrame & Settings).
 */
export function buildModFixPrompt(input: {
	modId: string;
	kind: UiRuntimeDiagnosticKind;
	message: string;
	source?: string;
	detail?: string;
	sourceDir?: string;
}): string {
	const lines = [
		`Please inspect and fix the runtime error in Pie Mod "${input.modId}".`,
		`- Kind: ${input.kind}`,
		`- Message: ${input.message}`,
	];
	if (input.source) lines.push(`- Source: ${input.source}`);
	if (input.sourceDir) lines.push(`- Directory: ${input.sourceDir}`);
	if (input.detail) lines.push(`- Detail: ${input.detail.slice(0, 600)}`);
	lines.push("Read the Mod files and runtime diagnostics, fix the issue, and validate with `npm run ui:check`.");
	return lines.join("\n");
}

export function buildModEditPrompt(input: {
	kind: "layout" | "mod";
	id: string;
	path?: string;
}): string {
	const target = input.path
		? `${input.kind} "${input.id}" at ${input.path}`
		: `${input.kind} "${input.id}"`;
	return `Help me customize Pie ${target}. Read the current files first, follow ~/.pi/agent/pie/AGENTS.md, and validate with \`npm run ui:check\`.`;
}
