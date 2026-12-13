import { beforeEach, describe, expect, it } from "vitest";
import type { DesktopLayoutDocument, UiModSummary } from "@pie/protocol";
import {
	buildModThemeCssVars,
	handleModBridgeRequest,
	PIE_MOD_BRIDGE_VERSION,
} from "./mod-bridge";
import { useDesktopLayoutStore } from "@/stores/desktop-layout-store";

const sampleMod: UiModSummary = {
	id: "todos",
	name: "Todos",
	tier: "project",
	readonly: false,
	entry: "index.html",
	permissions: ["read_fs", "media"],
	networkAllowlist: [],
};

const darkOverrideLayout: DesktopLayoutDocument = {
	version: 1,
	id: "dark-desk",
	name: "Dark Desk",
	appearance: {
		surface0: "#111317",
		foreground: "#F3F4F6",
		fontSize: 15,
	},
	root: {
		type: "row",
		id: "root",
		children: [
			{
				type: "block",
				id: "panel_a",
				size: { weight: 1 },
				content: { mod: "todos" },
			},
		],
	},
};

describe("pie Mod Bridge contract", () => {
	beforeEach(() => {
		useDesktopLayoutStore.getState().resetForTests();
		useDesktopLayoutStore.getState().hydrate("/ws/bridge");
		useDesktopLayoutStore.getState().registerLayouts([darkOverrideLayout]);
	});

	it("maps theme tokens and local layout appearance overrides into CSS variables", () => {
		const vars = buildModThemeCssVars(
			{
				surface0: "#ffffff",
				surface1: "#f6f7f9",
				surface2: "#eef0f4",
				surfaceCode: "#f8f9fb",
				border: "#e4e7ec",
				borderAccent: "#d0d5dd",
				foreground: "#14161a",
				foregroundMuted: "#4b5361",
				foregroundExtraMuted: "#5d6678",
				accent: "#14161a",
				accentForeground: "#ffffff",
				statusSuccess: "#1f7a4d",
				statusWarning: "#9a6700",
				statusDanger: "#b42318",
			},
			darkOverrideLayout.appearance,
		);

		expect(PIE_MOD_BRIDGE_VERSION).toBe(1);
		expect(vars["--pie-surface-0"]).toBe("#111317");
		expect(vars["--pie-surface-1"]).toBe("#f6f7f9");
		expect(vars["--pie-foreground"]).toBe("#F3F4F6");
		expect(vars["--pie-font-size"]).toBe("15px");
	});

	it("enforces mod.json permission gates and forwards authorized requests without leaking daemon token", async () => {
		const calls: Array<{ cmd: string; args: Record<string, unknown> }> = [];
		const fakeClient = {
			request: async (cmd: string, args: Record<string, unknown>) => {
				calls.push({ cmd, args });
				if (cmd === "fs.read") {
					return { path: args.path, content: "hello", binary: false, truncated: false, bytes: 5 };
				}
				if (cmd === "ui.media.ticket") {
					return {
						ticket: "tkt-123",
						urlPath: "/pie-media/tkt-123",
						expiresAt: "2026-12-11T00:00:00Z",
						mimeType: "video/mp4",
						size: 42,
					};
				}
				if (cmd === "ui.shared.set") {
					return { values: { [String(args.key)]: args.value } };
				}
				throw new Error(`unexpected ${cmd}`);
			},
		};

		const ctx = {
			mod: sampleMod,
			workspaceId: "/ws/bridge",
			wsUrl: "ws://127.0.0.1:8760",
			client: fakeClient as never,
		};

		// Authorized read_fs succeeds.
		const readRes = await handleModBridgeRequest(ctx, "fs.read", { path: "notes.md" });
		expect(readRes.ok).toBe(true);
		if (readRes.ok) expect((readRes.data as { content: string }).content).toBe("hello");

		// Unauthorized write_fs is denied before touching daemon.
		const writeRes = await handleModBridgeRequest(ctx, "fs.write", {
			path: "notes.md",
			content: "hack",
		});
		expect(writeRes).toEqual({ ok: false, error: "permission_denied:write_fs" });
		expect(calls.some((c) => c.cmd === "fs.write")).toBe(false);

		// Unauthorized action.invoke is denied when `actions` not declared.
		const actionRes = await handleModBridgeRequest(ctx, "action.invoke", {
			action: "todos.toggle",
			args: {},
		});
		expect(actionRes).toEqual({ ok: false, error: "permission_denied:actions" });

		// Authorized media.ticket returns a clean HTTP URL with no daemon token.
		const mediaRes = await handleModBridgeRequest(ctx, "media.ticket", { path: "clip.mp4" });
		expect(mediaRes.ok).toBe(true);
		if (mediaRes.ok) {
			expect(mediaRes.data).toMatchObject({
				url: "http://127.0.0.1:8760/pie-media/tkt-123",
				mimeType: "video/mp4",
				size: 42,
			});
		}

		// Unified command bus `run` dispatches layout commands cleanly.
		const runRes = await handleModBridgeRequest(ctx, "run", {
			command: "layout.switch",
			args: { name: "dark-desk" },
		});
		expect(runRes.ok).toBe(true);
		expect(useDesktopLayoutStore.getState().activeLayoutId).toBe("dark-desk");

		// Shared state update goes through daemon ui.shared.set.
		const sharedRes = await handleModBridgeRequest(ctx, "shared.set", {
			key: "selectedClip",
			value: "clip.mp4",
		});
		expect(sharedRes.ok).toBe(true);
		expect(useDesktopLayoutStore.getState().sharedValues.selectedClip).toBe("clip.mp4");
	});

	it("forwards authorized action.invoke through ext.action.invoke on the active session", async () => {
		const { useConnectionStore } = await import("@/stores/connection-store");
		useConnectionStore.setState({ sessionId: "sess-action-1" });
		const actionMod: UiModSummary = { ...sampleMod, permissions: ["actions"] };
		const fakeClient = {
			request: async (cmd: string, args: Record<string, unknown>) => {
				if (cmd === "ext.action.invoke") {
					return {
						action: args.action,
						toolCallId: "act-1",
						content: [{ type: "text", text: "ok" }],
						details: { items: ["a"] },
						durationMs: 3,
					};
				}
				throw new Error(`unexpected ${cmd}`);
			},
		};
		const res = await handleModBridgeRequest(
			{
				mod: actionMod,
				workspaceId: "/ws/bridge",
				wsUrl: "ws://127.0.0.1:8760",
				client: fakeClient as never,
			},
			"action.invoke",
			{ action: "todos_list", args: {} },
		);
		expect(res.ok).toBe(true);
		if (res.ok) expect((res.data as { action: string }).action).toBe("todos_list");
		useConnectionStore.setState({ sessionId: null });
	});

	it("gates ui.sampleExtension.install behind actions permission and forwards to daemon", async () => {
		const fakeClient = {
			request: async (cmd: string, args: Record<string, unknown>) => {
				if (cmd === "ui.sampleExtension.install") {
					return {
						id: args.id,
						installedPath: "/ws/bridge/.pi/extensions/assistant-todos.js",
						alreadyInstalled: false,
						reloadedSessions: 1,
					};
				}
				throw new Error(`unexpected ${cmd}`);
			},
		};
		const denied = await handleModBridgeRequest(
			{ mod: sampleMod, workspaceId: "/ws/bridge", wsUrl: "ws://127.0.0.1:8760", client: fakeClient as never },
			"run",
			{ command: "ui.sampleExtension.install", args: { id: "assistant-todos" } },
		);
		expect(denied).toEqual({ ok: false, error: "permission_denied:actions" });

		const allowed = await handleModBridgeRequest(
			{
				mod: { ...sampleMod, permissions: ["actions"] },
				workspaceId: "/ws/bridge",
				wsUrl: "ws://127.0.0.1:8760",
				client: fakeClient as never,
			},
			"run",
			{ command: "ui.sampleExtension.install", args: { id: "assistant-todos" } },
		);
		expect(allowed.ok).toBe(true);
	});

	it("computes high-contrast --pie-on-accent when a dark-canvas layout overrides accent with a light color", () => {
		const vars = buildModThemeCssVars(
			{
				surface0: "#ffffff",
				foreground: "#14161a",
				accent: "#14161a",
				accentForeground: "#ffffff",
			},
			{
				surface0: "#111318",
				foreground: "#EDF0F5",
				accent: "#EDF0F5",
			},
		);
		expect(vars["--pie-accent"]).toBe("#EDF0F5");
		expect(vars["--pie-on-accent"]).toBe("#14161a");

		const darkAccentVars = buildModThemeCssVars(
			{
				surface0: "#ffffff",
				foreground: "#14161a",
				accent: "#14161a",
				accentForeground: "#ffffff",
			},
			{
				accent: "#1E3A8A",
			},
		);
		expect(darkAccentVars["--pie-on-accent"]).toBe("#ffffff");
	});

	it("exposes attachedSessions in snapshot and supports explicit sessionId targeting and layout.bindSession", async () => {
		const { buildModStateSnapshot } = await import("./mod-bridge");
		const { applyStoreEvent, resetSessionPoolForTests, useConnectionStore } = await import(
			"@/stores/connection-store"
		);

		resetSessionPoolForTests();
		const requests: Array<{ cmd: string; args: Record<string, unknown> }> = [];
		const fakeClient = {
			request: async (cmd: string, args: Record<string, unknown>) => {
				requests.push({ cmd, args });
				if (cmd === "session.prompt") return { disposition: "queued" };
				if (cmd === "ext.action.invoke") {
					return {
						action: args.action,
						toolCallId: "act-bg",
						content: [],
						durationMs: 2,
					};
				}
				return {};
			},
		};
		useConnectionStore.setState({
			conn: fakeClient as never,
			sessionId: "s-focus",
			sessionsById: {},
			streaming: false,
			permissions: [],
		});
		await useConnectionStore.getState().acquireSession("s-focus");
		await useConnectionStore.getState().acquireSession("s-bg");
		applyStoreEvent({ ev: "session.run.started", seq: 1, data: { sessionId: "s-bg" } } as never);

		const snap = buildModStateSnapshot();
		expect(snap.sessionId).toBe("s-focus");
		expect(snap.attachedSessions).toEqual([
			{ sessionId: "s-focus", streaming: false, pendingPermissions: 0, focused: true },
			{ sessionId: "s-bg", streaming: true, pendingPermissions: 0, focused: false },
		]);

		// Targeted session.prompt routes to s-bg instead of focused s-focus.
		const promptRes = await handleModBridgeRequest(
			{ mod: sampleMod, workspaceId: "/ws/bridge", wsUrl: "ws://127.0.0.1:8760", client: fakeClient as never },
			"run",
			{ command: "session.prompt", args: { text: "ping bg", sessionId: "s-bg" } },
		);
		expect(promptRes).toEqual({ ok: true, data: { disposition: "queued" } });
		expect(
			requests.some(
				(r) =>
					r.cmd === "session.prompt" &&
					r.args.sessionId === "s-bg" &&
					r.args.message === "ping bg",
			),
		).toBe(true);

		// Targeted action.invoke routes to s-bg when authorized.
		const actionRes = await handleModBridgeRequest(
			{
				mod: { ...sampleMod, permissions: ["actions"] },
				workspaceId: "/ws/bridge",
				wsUrl: "ws://127.0.0.1:8760",
				client: fakeClient as never,
			},
			"action.invoke",
			{ action: "clip_project_get", args: {}, sessionId: "s-bg" },
		);
		expect(actionRes.ok).toBe(true);
		expect(
			requests.some(
				(r) => r.cmd === "ext.action.invoke" && r.args.sessionId === "s-bg",
			),
		).toBe(true);

		// layout.bindSession works via ModBridge when active layout has a session block.
		useDesktopLayoutStore.getState().registerLayouts([
			{
				version: 1,
				id: "dual-mod",
				name: "Dual Mod",
				root: {
					type: "row",
					id: "root",
					children: [
						{ type: "block", id: "slot_1", size: { weight: 1 }, content: { builtin: "session" } },
						{ type: "block", id: "slot_2", size: { weight: 1 }, content: { builtin: "session" } },
					],
				},
			},
		]);
		useDesktopLayoutStore.getState().runCommand("layout.switch", { name: "dual-mod" });
		const bindRes = await handleModBridgeRequest(
			{ mod: sampleMod, workspaceId: "/ws/bridge", wsUrl: "ws://127.0.0.1:8760", client: fakeClient as never },
			"run",
			{ command: "layout.bindSession", args: { id: "slot_2", sessionId: "s-bg" } },
		);
		expect(bindRes).toEqual({ ok: true, data: {} });
		expect(useDesktopLayoutStore.getState().getActiveInteraction().sessionSlots).toEqual({
			slot_2: "s-bg",
		});

		useConnectionStore.setState({ conn: null, sessionId: null, sessionsById: {} });
	});
});
