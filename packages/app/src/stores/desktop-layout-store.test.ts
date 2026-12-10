import { beforeEach, describe, expect, it } from "vitest";
import {
	createCodingLayout,
	findLayoutNode,
	resolveNodeState,
	type DesktopLayoutDocument,
} from "@pie/protocol";
import {
	isLayoutEscapeKeyEvent,
	useDesktopLayoutStore,
} from "./desktop-layout-store";

const minimalAssistantLayout: DesktopLayoutDocument = {
	version: 1,
	id: "minimal",
	name: "Minimal",
	keys: {
		"ctrl+shift+n": "layout.toggle:notes",
		"ctrl+shift+f": "layout.toggle:quick_float",
	},
	root: {
		type: "row",
		id: "root",
		floating: [
			{
				id: "quick_float",
				edge: "right",
				align: "end",
				content: { mod: "todos" },
			},
		],
		children: [
			{
				type: "block",
				id: "notes",
				size: { px: 280 },
				min: 200,
				max: 420,
				content: { builtin: "files" },
			},
			{
				type: "block",
				id: "chat",
				size: { weight: 1 },
				content: { builtin: "session", sessionId: "sess-1" },
			},
		],
	},
};

describe("desktop-layout-store command bus and escape recovery", () => {
	beforeEach(() => {
		const storage = new Map<string, string>();
		(globalThis as unknown as { localStorage: Storage }).localStorage = {
			getItem: (k: string) => storage.get(k) ?? null,
			setItem: (k: string, v: string) => {
				storage.set(k, v);
			},
			removeItem: (k: string) => {
				storage.delete(k);
			},
			clear: () => storage.clear(),
			key: (i: number) => [...storage.keys()][i] ?? null,
			get length() {
				return storage.size;
			},
		};
		useDesktopLayoutStore.getState().resetForTests();
	});

	it("starts on shipped coding layout and executes toggle, resize, select, and reset commands", () => {
		const store = useDesktopLayoutStore.getState();
		store.hydrate("/ws/demo");

		expect(useDesktopLayoutStore.getState().activeLayoutId).toBe("coding");

		expect(store.runCommand("layout.toggle", { id: "inspector" }).ok).toBe(true);
		const coding = useDesktopLayoutStore.getState().getActiveLayout();
		const inspector = findLayoutNode(coding.root, "inspector")!;
		expect(
			resolveNodeState(inspector, useDesktopLayoutStore.getState().getActiveInteraction()).hidden,
		).toBe(false);

		// Resize clamps to node min/max (264..520) without mutating the declaration.
		expect(store.runCommand("layout.resize", { id: "inspector", px: 900 }).ok).toBe(true);
		expect(
			resolveNodeState(inspector, useDesktopLayoutStore.getState().getActiveInteraction()).px,
		).toBe(520);
		expect(coding.root).toEqual(createCodingLayout().root);

		// Select switches the active stack child.
		expect(
			store.runCommand("layout.select", { stack: "inspector_stack", child: "history" }).ok,
		).toBe(true);
		const stack = findLayoutNode(coding.root, "inspector_stack")!;
		expect(
			resolveNodeState(stack, useDesktopLayoutStore.getState().getActiveInteraction())
				.activeChildId,
		).toBe("history");

		// Rejects unknown stack child cleanly without mutating state.
		expect(store.runCommand("layout.select", { stack: "inspector_stack", child: "nope" }).ok).toBe(
			false,
		);
		expect(
			resolveNodeState(stack, useDesktopLayoutStore.getState().getActiveInteraction())
				.activeChildId,
		).toBe("history");

		// Reset clears interaction overrides back to declaration defaults.
		expect(store.runCommand("layout.reset", {}).ok).toBe(true);
		expect(
			resolveNodeState(inspector, useDesktopLayoutStore.getState().getActiveInteraction()),
		).toMatchObject({ hidden: true, px: 300 });
	});

	it("persists interaction state separately per workspace and layout across hydrate", () => {
		const store = useDesktopLayoutStore.getState();
		store.hydrate("/ws/one");
		store.runCommand("layout.toggle", { id: "inspector", hidden: false });
		store.runCommand("layout.resize", { id: "inspector", px: 410 });
		store.runCommand("layout.select", { stack: "inspector_stack", child: "usage" });

		// Simulate fresh hydrate of the same workspace (localStorage preserved).
		useDesktopLayoutStore.getState().resetForTests();
		useDesktopLayoutStore.getState().hydrate("/ws/one");

		const restored = useDesktopLayoutStore.getState();
		const coding = restored.getActiveLayout();
		const inspector = findLayoutNode(coding.root, "inspector")!;
		const stack = findLayoutNode(coding.root, "inspector_stack")!;
		expect(resolveNodeState(inspector, restored.getActiveInteraction())).toMatchObject({
			hidden: false,
			px: 410,
		});
		expect(resolveNodeState(stack, restored.getActiveInteraction()).activeChildId).toBe("usage");
	});

	it("toggles floating items and switches safely without prototype lookup crashes", () => {
		const store = useDesktopLayoutStore.getState();
		store.hydrate("/ws/demo");
		store.registerLayouts([minimalAssistantLayout]);

		expect(store.runCommand("layout.switch", { name: "minimal" }).ok).toBe(true);
		expect(useDesktopLayoutStore.getState().activeLayoutId).toBe("minimal");

		// Floating overlay id is toggled via the same layout.toggle command.
		expect(store.runCommand("layout.toggle", { id: "quick_float" }).ok).toBe(true);
		expect(useDesktopLayoutStore.getState().getActiveInteraction().hidden.quick_float).toBe(true);

		// Prototype keys like "toString" or "constructor" must be rejected as unknown layouts.
		expect(store.runCommand("layout.switch", { name: "toString" })).toEqual({
			ok: false,
			code: "unknown_layout",
		});
		expect(useDesktopLayoutStore.getState().activeLayoutId).toBe("minimal");
		expect(useDesktopLayoutStore.getState().lastError).toEqual({
			code: "unknown_layout",
			layoutId: "toString",
		});

		// Cycle without name returns to coding.
		expect(store.runCommand("layout.switch", {}).ok).toBe(true);
		expect(useDesktopLayoutStore.getState().activeLayoutId).toBe("coding");
	});

	it("escape shortcut unconditionally restores shipped coding layout even after invalid overrides and hidden chrome", () => {
		const store = useDesktopLayoutStore.getState();
		store.hydrate("/ws/demo");
		store.registerLayouts([
			minimalAssistantLayout,
			{ version: 1, id: "broken", name: "", root: null } as unknown as DesktopLayoutDocument,
		]);

		// Invalid layout recorded a structured error; hide chrome and switch away.
		expect(useDesktopLayoutStore.getState().lastError).toEqual({
			code: "invalid_layout",
			layoutId: "broken",
		});
		store.runCommand("layout.toggle", { id: "sidebar", hidden: true });
		store.runCommand("layout.toggle", { id: "workspace_header", hidden: true });
		store.runCommand("layout.switch", { name: "minimal" });
		store.runCommand("layout.toggle", { id: "notes", hidden: true });
		// Corrupt stored coding interaction JSON on disk as well.
		localStorage.setItem("pie-desktop-layout-state:/ws/demo:coding", "{not-valid-json");

		expect(
			isLayoutEscapeKeyEvent({
				ctrlKey: true,
				altKey: true,
				shiftKey: true,
				key: "Escape",
			}),
		).toBe(true);
		expect(
			isLayoutEscapeKeyEvent({
				ctrlKey: true,
				altKey: false,
				shiftKey: true,
				key: "Escape",
			}),
		).toBe(false);

		store.escapeToCodingLayout();

		const recovered = useDesktopLayoutStore.getState();
		expect(recovered.activeLayoutId).toBe("coding");
		expect(recovered.lastError).toBeNull();
		const coding = recovered.getActiveLayout();
		expect(
			resolveNodeState(findLayoutNode(coding.root, "sidebar")!, recovered.getActiveInteraction())
				.hidden,
		).toBe(false);
		expect(
			resolveNodeState(
				findLayoutNode(coding.root, "workspace_header")!,
				recovered.getActiveInteraction(),
			).hidden,
		).toBe(false);
		expect(localStorage.getItem("pie-desktop-layout-state:/ws/demo:coding")).toBeNull();
	});
});
