import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
	buildModThemeVars,
	handleModBridgeRequest,
	isEscapeShortcutEvent,
	parseThemeVarsFromCss,
	type ModBridgeContext,
} from "./mod-bridge";

const TOKEN_VARS = parseThemeVarsFromCss(
	readFileSync(resolve(import.meta.dirname, "../styles/tokens.css"), "utf8"),
);

function makeCtx(
	permissions: Array<"read_fs" | "write_fs" | "media" | "actions" | "network">,
	overrides?: Partial<ModBridgeContext>,
): ModBridgeContext {
	return {
		modId: "test-mod",
		workspaceId: "/ws/demo",
		sessionId: "s-1",
		daemonHttpOrigin: "http://127.0.0.1:8760",
		permissions,
		request: vi.fn(async (cmd: string) => {
			if (cmd === "ui.media.ticket") {
				return {
					ticket: "tk-1",
					urlPath: "/pie-media/tk-1",
					expiresAt: "2026-12-19T01:00:00.000Z",
					mimeType: "audio/wav",
					size: 1024,
				};
			}
			if (cmd === "ext.action.invoke") {
				return { action: "assistant_todos_list", toolCallId: "tc1", content: [], details: { items: [] }, durationMs: 3 };
			}
			if (cmd === "fs.read") {
				return { path: "a.txt", text: "ok", bytes: 2, truncated: false, binary: false, version: { revision: "r1", modifiedAt: "2026-01-01", size: 2 } };
			}
			return { values: { selectedMedia: "voice.wav" } };
		}) as never,
		runHostCommand: vi.fn(async () => ({ ok: true })),
		...overrides,
	};
}

describe("@pie/web mod-bridge permissions, theme vars, command bus, and escape key", () => {
	it("maps active 5-theme tokens + layout appearance overrides into --pie-* CSS vars", () => {
		const vars = buildModThemeVars(
			"obsidian",
			{
				surface0: "#FAFBFD",
				accent: "#2563EB",
				fontSize: 15,
			},
			TOKEN_VARS,
		);
		expect(vars["--pie-surface-0"]).toBe("#FAFBFD");
		expect(vars["--pie-accent"]).toBe("#2563EB");
		expect(vars["--pie-on-accent"]).toBe("#FFFFFF");
		expect(vars["--pie-font-size"]).toBe("15px");
		expect(vars["--pie-foreground"]).toBe("#EDF2F7");

		const warm = buildModThemeVars("warmPaper", undefined, TOKEN_VARS);
		expect(warm["--pie-surface-0"]).toBe("#FAF7F2");
		expect(warm["--pie-accent"]).toBe("#B54A25");
	});

	it("enforces Mod permissions for fs, media, and actions and resolves media ticket URLs", async () => {
		const restricted = makeCtx([]);
		await expect(handleModBridgeRequest(restricted, "fs.read", { path: "a.txt" })).rejects.toThrow(/read_fs/);
		await expect(handleModBridgeRequest(restricted, "fs.write", { path: "a.txt", content: "x" })).rejects.toThrow(/write_fs/);
		await expect(handleModBridgeRequest(restricted, "media.ticket", { path: "a.wav" })).rejects.toThrow(/media/);
		await expect(handleModBridgeRequest(restricted, "action.invoke", { action: "ping" })).rejects.toThrow(/actions/);

		const mediaCtx = makeCtx(["media", "actions"]);
		const ticket = (await handleModBridgeRequest(mediaCtx, "media.ticket", { path: "voice.wav" })) as {
			url: string;
			mimeType: string;
		};
		expect(ticket.url).toBe("http://127.0.0.1:8760/pie-media/tk-1");
		expect(ticket.mimeType).toBe("audio/wav");

		const actionRes = await handleModBridgeRequest(mediaCtx, "action.invoke", {
			action: "assistant_todos_list",
			args: {},
		});
		expect(actionRes).toMatchObject({ action: "assistant_todos_list" });
	});

	it("gates host run command bus to allowlisted commands, requires actions for sampleExtension install, and validates fs.write content", async () => {
		const ctx = makeCtx(["write_fs"]);
		await expect(handleModBridgeRequest(ctx, "run", { command: "exec.shell" })).rejects.toThrow(/not allowed/);
		await expect(
			handleModBridgeRequest(ctx, "run", { command: "ui.sampleExtension.install", args: { id: "assistant-todos" } }),
		).rejects.toThrow(/actions/);
		await expect(handleModBridgeRequest(ctx, "fs.write", { path: "a.txt" })).rejects.toThrow(/string content/);

		const actionCtx = makeCtx(["actions"]);
		await expect(
			handleModBridgeRequest(actionCtx, "run", { command: "ui.sampleExtension.install", args: { id: "assistant-todos" } }),
		).resolves.toEqual({ ok: true });

		const ok = await handleModBridgeRequest(ctx, "run", {
			command: "layout.toggle",
			args: { nodeId: "assistant_media" },
		});
		expect(ok).toEqual({ ok: true });
		expect(ctx.runHostCommand).toHaveBeenCalledWith("layout.toggle", { nodeId: "assistant_media" });

		// Invalid color overrides are ignored and fontSize is clamped >= 12px.
		const vars = buildModThemeVars(
			"obsidian",
			{
				accent: "javascript:alert(1)",
				fontSize: 8,
			},
			TOKEN_VARS,
		);
		expect(vars["--pie-accent"]).toBe("#38BDF8");
		expect(vars["--pie-font-size"]).toBe("12px");

		expect(
			isEscapeShortcutEvent({
				key: "Escape",
				ctrlKey: true,
				altKey: true,
				shiftKey: true,
				metaKey: false,
			}),
		).toBe(true);
		expect(
			isEscapeShortcutEvent({
				key: "Escape",
				ctrlKey: false,
				altKey: true,
				shiftKey: true,
				metaKey: false,
			}),
		).toBe(false);
	});
});
