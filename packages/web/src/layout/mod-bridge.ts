import {
	isValidLayoutColor,
	type CommandArgs,
	type CommandName,
	type CommandResult,
	type LayoutAppearanceOverrides,
	type UiModPermission,
} from "@pie/protocol";
import type { ThemeId } from "../styles/themes";

export const MOD_BRIDGE_CHANNEL = "pie-mod";
export const MOD_BRIDGE_VERSION = 1;

export type ModBridgeMethod =
	| "run"
	| "shared.set"
	| "fs.list"
	| "fs.read"
	| "fs.write"
	| "media.ticket"
	| "action.invoke";

export interface ModBridgeContext {
	modId: string;
	workspaceId: string;
	sessionId: string | null;
	daemonHttpOrigin: string;
	permissions: readonly UiModPermission[];
	request: <C extends CommandName>(cmd: C, args: CommandArgs<C>) => Promise<CommandResult<C>>;
	runHostCommand: (command: string, args: Record<string, unknown>) => Promise<unknown>;
}

const ALLOWED_RUN_COMMANDS = new Set([
	"layout.toggle",
	"layout.select",
	"layout.switch",
	"layout.reset",
	"layout.resize",
	"ui.sampleExtension.install",
	"session.prompt",
]);

/** Parse `:root[data-theme="..."]` CSS custom properties from tokens.css text. */
export function parseThemeVarsFromCss(cssText: string): Record<string, Record<string, string>> {
	const out: Record<string, Record<string, string>> = {};
	const blockRe = /:root\[data-theme="([^"]+)"\]\s*\{([\s\S]*?)\}/g;
	let match: RegExpExecArray | null;
	while ((match = blockRe.exec(cssText)) !== null) {
		const themeId = match[1]!;
		const body = match[2]!;
		const vars: Record<string, string> = {};
		const declRe = /(--[a-z0-9-]+)\s*:\s*([^;]+);/gi;
		let d: RegExpExecArray | null;
		while ((d = declRe.exec(body)) !== null) {
			vars[d[1]!] = d[2]!.trim();
		}
		out[themeId] = vars;
	}
	return out;
}

export function daemonHttpOriginFromWsUrl(wsUrl: string | null): string | null {
	if (!wsUrl) return null;
	try {
		const parsed = new URL(wsUrl);
		if (parsed.protocol === "ws:") parsed.protocol = "http:";
		else if (parsed.protocol === "wss:") parsed.protocol = "https:";
		else if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
		return parsed.origin;
	} catch {
		return null;
	}
}

function readThemeVar(
	themeId: ThemeId,
	name: string,
	fallbackVars?: Record<string, Record<string, string>>,
): string {
	if (typeof window !== "undefined" && typeof document !== "undefined") {
		try {
			const val = window.getComputedStyle(document.documentElement).getPropertyValue(name).trim();
			if (val) return val;
		} catch {
			// Ignore in synthetic jsdom environments.
		}
	}
	return fallbackVars?.[themeId]?.[name] ?? fallbackVars?.obsidian?.[name] ?? "";
}

function accessibleInkForHex(hex: string): string {
	const raw = hex.replace(/^#/, "");
	let r = 0;
	let g = 0;
	let b = 0;
	if (raw.length === 3 || raw.length === 4) {
		r = parseInt(raw[0]! + raw[0]!, 16);
		g = parseInt(raw[1]! + raw[1]!, 16);
		b = parseInt(raw[2]! + raw[2]!, 16);
	} else if (raw.length === 6 || raw.length === 8) {
		r = parseInt(raw.slice(0, 2), 16);
		g = parseInt(raw.slice(2, 4), 16);
		b = parseInt(raw.slice(4, 6), 16);
	} else {
		return "#FFFFFF";
	}
	const toLin = (c: number) => {
		const s = c / 255;
		return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
	};
	const lum = 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
	return lum > 0.35 ? "#0B0E14" : "#FFFFFF";
}

function pickValidatedColor(override: string | undefined, fallback: string): string {
	if (override && isValidLayoutColor(override)) return override;
	return fallback;
}

export function buildModThemeVars(
	themeId: ThemeId,
	appearance?: LayoutAppearanceOverrides,
	fallbackVars?: Record<string, Record<string, string>>,
): Record<string, string> {
	const rv = (name: string) => readThemeVar(themeId, name, fallbackVars);
	const surface0 = pickValidatedColor(appearance?.surface0, rv("--s0"));
	const surface1 = pickValidatedColor(appearance?.surface1, rv("--s1"));
	const surface2 = pickValidatedColor(appearance?.surface2, rv("--s2"));
	const surfaceCode = pickValidatedColor(appearance?.surfaceCode, rv("--code"));
	const border = pickValidatedColor(appearance?.border, rv("--border"));
	const borderStrong = rv("--border-strong");
	const foreground = pickValidatedColor(appearance?.foreground, rv("--fg"));
	const foregroundMuted = pickValidatedColor(appearance?.foregroundMuted, rv("--fg2"));
	const foregroundSubtle = rv("--fg3");
	const hasAccentOverride = Boolean(appearance?.accent && isValidLayoutColor(appearance.accent));
	const accent = hasAccentOverride ? appearance!.accent! : rv("--accent");
	const onAccent = hasAccentOverride ? accessibleInkForHex(accent) : rv("--on-accent");
	const ok = rv("--ok");
	const warn = rv("--warn");
	const bad = rv("--bad");

	const vars: Record<string, string> = {
		"--pie-bg": surface0,
		"--pie-surface": surface1,
		"--pie-surface-0": surface0,
		"--pie-surface-1": surface1,
		"--pie-surface-2": surface2,
		"--pie-surface-code": surfaceCode,
		"--pie-border": border,
		"--pie-border-strong": borderStrong,
		"--pie-fg": foreground,
		"--pie-foreground": foreground,
		"--pie-fg-muted": foregroundMuted,
		"--pie-foreground-muted": foregroundMuted,
		"--pie-foreground-subtle": foregroundSubtle,
		"--pie-accent": accent,
		"--pie-on-accent": onAccent,
		"--pie-success": ok,
		"--pie-warning": warn,
		"--pie-danger": bad,
	};
	if (typeof appearance?.fontSize === "number" && Number.isFinite(appearance.fontSize)) {
		const clamped = Math.max(12, Math.min(20, Math.round(appearance.fontSize)));
		vars["--pie-font-size"] = `${clamped}px`;
	}
	return vars;
}

function requirePermission(ctx: ModBridgeContext, perm: UiModPermission): void {
	if (!ctx.permissions.includes(perm)) {
		throw new Error(`Mod "${ctx.modId}" lacks required permission "${perm}"`);
	}
}

export async function handleModBridgeRequest(
	ctx: ModBridgeContext,
	method: string,
	rawArgs: Record<string, unknown> = {},
): Promise<unknown> {
	switch (method as ModBridgeMethod) {
		case "shared.set": {
			const key = typeof rawArgs.key === "string" ? rawArgs.key : "";
			if (!key) throw new Error("shared.set requires a non-empty key");
			return ctx.request("ui.shared.set", {
				workspaceId: ctx.workspaceId,
				key,
				value: rawArgs.value,
			});
		}

		case "fs.list": {
			requirePermission(ctx, "read_fs");
			const path = typeof rawArgs.path === "string" ? rawArgs.path : undefined;
			return ctx.request("fs.list", { workspaceId: ctx.workspaceId, path });
		}

		case "fs.read": {
			requirePermission(ctx, "read_fs");
			const path = typeof rawArgs.path === "string" ? rawArgs.path : "";
			if (!path) throw new Error("fs.read requires a path");
			return ctx.request("fs.read", { workspaceId: ctx.workspaceId, path });
		}

		case "fs.write": {
			requirePermission(ctx, "write_fs");
			const path = typeof rawArgs.path === "string" ? rawArgs.path : "";
			if (!path) throw new Error("fs.write requires a path");
			if (typeof rawArgs.content !== "string") {
				throw new Error("fs.write requires string content");
			}
			const expectedRevision =
				typeof rawArgs.expectedRevision === "string" ? rawArgs.expectedRevision : undefined;
			return ctx.request("fs.write", {
				workspaceId: ctx.workspaceId,
				path,
				content: rawArgs.content,
				expectedRevision,
			});
		}

		case "media.ticket": {
			requirePermission(ctx, "media");
			const path = typeof rawArgs.path === "string" ? rawArgs.path : "";
			if (!path) throw new Error("media.ticket requires a path");
			const res = await ctx.request("ui.media.ticket", { workspaceId: ctx.workspaceId, path });
			return {
				...res,
				url: `${ctx.daemonHttpOrigin}${res.urlPath}`,
			};
		}

		case "action.invoke": {
			requirePermission(ctx, "actions");
			const action = typeof rawArgs.action === "string" ? rawArgs.action : "";
			if (!action) throw new Error("action.invoke requires an action name");
			const sessionId =
				typeof rawArgs.sessionId === "string" && rawArgs.sessionId
					? rawArgs.sessionId
					: ctx.sessionId;
			if (!sessionId) throw new Error("No active session attached for extension action");
			const args =
				rawArgs.args && typeof rawArgs.args === "object"
					? (rawArgs.args as Record<string, unknown>)
					: {};
			return ctx.request("ext.action.invoke", { sessionId, action, args });
		}

		case "run": {
			const command = typeof rawArgs.command === "string" ? rawArgs.command : "";
			if (!ALLOWED_RUN_COMMANDS.has(command)) {
				throw new Error(`Command "${command}" is not allowed from Mod bridge`);
			}
			// Installing sample extensions mutates workspace .pi/extensions — gate by `actions`.
			if (command === "ui.sampleExtension.install") {
				requirePermission(ctx, "actions");
			}
			const args =
				rawArgs.args && typeof rawArgs.args === "object"
					? (rawArgs.args as Record<string, unknown>)
					: {};
			return ctx.runHostCommand(command, args);
		}

		default:
			throw new Error(`Unknown Mod bridge method "${method}"`);
	}
}

export function isEscapeShortcutEvent(ev: {
	key: string;
	ctrlKey: boolean;
	altKey: boolean;
	shiftKey: boolean;
	metaKey: boolean;
}): boolean {
	return (
		ev.key === "Escape" &&
		ev.ctrlKey &&
		ev.altKey &&
		ev.shiftKey &&
		!ev.metaKey
	);
}
