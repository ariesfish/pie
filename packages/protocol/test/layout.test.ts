import { describe, expect, it } from "vitest";
import {
	BUILTIN_BLOCK_KINDS,
	CODING_LAYOUT_METRICS,
	LAYOUT_ESCAPE_SHORTCUT,
	collectVisibleSessionSlots,
	countSessionBlocks,
	createCodingLayout,
	emptyLayoutInteractionState,
	findLayoutNode,
	findLayoutTarget,
	hasVisibleChatSurface,
	hasVisibleSidebar,
	hasVisibleWidgetSurface,
	isSessionRenderedOnChatSurface,
	isSessionRenderedOnWidgetSurface,
	isValidLayoutColor,
	normalizeDesktopLayout,
	normalizeShortcut,
	resolveNodeState,
	resolveSessionSlotId,
	sanitizeLayoutInteractionState,
	validateDesktopLayout,
	type DesktopLayoutDocument,
} from "../src/layout.js";

describe("DesktopLayout schema and normalization", () => {
	it("ships a valid read-only coding layout aligned with CODING_LAYOUT_METRICS", () => {
		const coding = createCodingLayout();
		const result = validateDesktopLayout(coding);

		expect(result.ok).toBe(true);
		expect(coding.id).toBe("coding");
		expect(coding.readonly).toBe(true);
		expect(LAYOUT_ESCAPE_SHORTCUT).toBe("ctrl+alt+shift+escape");
		expect(BUILTIN_BLOCK_KINDS).toContain("sidebar");
		expect(BUILTIN_BLOCK_KINDS).toContain("split_workspace");
		expect(BUILTIN_BLOCK_KINDS).toContain("session");

		expect(findLayoutNode(coding.root, "sidebar")).toMatchObject({
			type: "block",
			size: { px: CODING_LAYOUT_METRICS.sidebarWidth },
			content: { builtin: "sidebar" },
		});
		expect(findLayoutNode(coding.root, "main")).toMatchObject({
			type: "block",
			content: { builtin: "split_workspace" },
		});
		expect(findLayoutNode(coding.root, "inspector")).toMatchObject({
			size: { px: CODING_LAYOUT_METRICS.inspectorWidth },
			min: CODING_LAYOUT_METRICS.inspectorMinWidth,
			max: CODING_LAYOUT_METRICS.inspectorMaxWidth,
		});
		expect(findLayoutNode(coding.root, "inspector_stack")).toMatchObject({
			type: "stack",
			active: "files",
		});
	});

	it("rejects duplicate node ids, unknown block kinds, invalid colors, and dangling stack active ids", () => {
		const broken = {
			version: 1,
			id: "broken",
			name: "Broken",
			appearance: {
				surface0: "red; background-image: url(https://evil.example)",
			},
			root: {
				type: "row",
				id: "dup",
				background: "javascript:alert(1)",
				children: [
					{
						type: "block",
						id: "dup",
						content: { builtin: "not_a_real_block" },
					},
					{
						type: "stack",
						id: "stack_1",
						active: "missing_child",
						children: [
							{
								type: "block",
								id: "child_a",
								content: { builtin: "session", sessionId: "   " },
							},
						],
					},
				],
			},
		};

		const result = validateDesktopLayout(broken);
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.errors.some((e) => e.includes("duplicate"))).toBe(true);
			expect(result.errors.some((e) => e.includes("builtin"))).toBe(true);
			expect(result.errors.some((e) => e.includes("missing_child"))).toBe(true);
			expect(result.errors.some((e) => e.includes("appearance.surface0"))).toBe(true);
			expect(result.errors.some((e) => e.includes("root.background"))).toBe(true);
			expect(result.errors.some((e) => e.includes("sessionId"))).toBe(true);
		}
		expect(isValidLayoutColor("surface0")).toBe(true);
		expect(isValidLayoutColor("#14161A")).toBe(true);
		expect(isValidLayoutColor("url(https://evil)")).toBe(false);
	});

	it("accepts external mod blocks, floating overlays, appearance overrides, and reserved sessionId on session blocks", () => {
		const custom: DesktopLayoutDocument = {
			version: 1,
			id: "assistant",
			name: "Assistant",
			appearance: {
				surface0: "#111317",
				foreground: "#F2F4F8",
				fontSize: 15,
			},
			keys: {
				"Shift+Ctrl+B": "layout.toggle:notes",
			},
			root: {
				type: "row",
				id: "root",
				floating: [
					{
						id: "quick_capture",
						edge: "right",
						align: "end",
						content: { mod: "todos", props: { compact: true } },
					},
				],
				children: [
					{
						type: "block",
						id: "notes",
						size: { px: 320 },
						min: 240,
						max: 480,
						content: { mod: "todos", props: { list: "today" } },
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

		const result = validateDesktopLayout(custom);
		expect(result.ok).toBe(true);
		if (result.ok) {
			// Shortcuts are canonicalized into ctrl+alt+shift+meta+<key> order.
			expect(result.layout.keys).toEqual({ "ctrl+shift+b": "layout.toggle:notes" });
			expect(findLayoutTarget(result.layout.root, "quick_capture")?.kind).toBe("float");
		}
	});

	it("falls back to the coding layout when normalizing invalid input", () => {
		const normalized = normalizeDesktopLayout({ version: 99, root: null });
		expect(normalized.id).toBe("coding");
		expect(findLayoutNode(normalized.root, "main")).not.toBeNull();
	});

	it("sanitizes interaction state against prototype pollution and clamps resolved sizes", () => {
		const coding = createCodingLayout();
		const inspector = findLayoutNode(coding.root, "inspector")!;

		const malicious = JSON.parse(
			'{"sizes":{"inspector":9999,"__proto__":100,"constructor":50},"hidden":{"inspector":false,"sidebar":true,"__proto__":true},"activeStack":{"inspector_stack":"history","prototype":"evil"},"floatingPositions":{"quick":{"edge":"left","align":"start"},"__proto__":{"edge":"right","align":"end"}}}',
		);
		const state = sanitizeLayoutInteractionState(malicious);

		expect(Object.keys(state.sizes)).toEqual(["inspector"]);
		expect(Object.keys(state.floatingPositions)).toEqual(["quick"]);
		expect(({} as { polluted?: unknown }).polluted).toBeUndefined();

		const resolved = resolveNodeState(inspector, state);
		expect(resolved.hidden).toBe(false);
		expect(resolved.px).toBe(CODING_LAYOUT_METRICS.inspectorMaxWidth);

		const stack = findLayoutNode(coding.root, "inspector_stack")!;
		expect(resolveNodeState(stack, state).activeChildId).toBe("history");
	});

	it("rejects layouts that rebind the escape shortcut in any modifier order or alias", () => {
		expect(normalizeShortcut("Shift+Alt+Ctrl+Esc")).toBe(LAYOUT_ESCAPE_SHORTCUT);
		const coding = createCodingLayout();
		for (const variant of [
			LAYOUT_ESCAPE_SHORTCUT,
			"shift+alt+ctrl+escape",
			"Option+Control+Shift+Esc",
		]) {
			const hijacked = {
				...coding,
				id: "hijack",
				readonly: false,
				keys: {
					[variant]: "layout.toggle:sidebar",
				},
			};
			const result = validateDesktopLayout(hijacked);
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.errors.some((e) => e.includes(LAYOUT_ESCAPE_SHORTCUT))).toBe(true);
			}
		}
	});

	it("detects visible chat surfaces and sidebars across hidden ancestors and stack branches", () => {
		const coding = createCodingLayout();
		const empty = emptyLayoutInteractionState();
		expect(hasVisibleChatSurface(coding, empty)).toBe(true);
		expect(hasVisibleSidebar(coding, empty)).toBe(true);

		expect(hasVisibleChatSurface(coding, { ...empty, hidden: { work: true } })).toBe(false);
		expect(hasVisibleSidebar(coding, { ...empty, hidden: { sidebar: true } })).toBe(false);

		const modOnly: DesktopLayoutDocument = {
			version: 1,
			id: "media-only",
			name: "Media Only",
			root: {
				type: "stack",
				id: "main_stack",
				active: "canvas",
				children: [
					{ type: "block", id: "canvas", content: { mod: "media-preview" } },
					{ type: "block", id: "chat", content: { builtin: "session" } },
				],
			},
		};
		expect(hasVisibleChatSurface(modOnly, empty)).toBe(false);
		expect(hasVisibleSidebar(modOnly, empty)).toBe(false);
		expect(hasVisibleWidgetSurface(modOnly, empty)).toBe(false);
		expect(
			hasVisibleChatSurface(modOnly, { ...empty, activeStack: { main_stack: "chat" } }),
		).toBe(true);

		const withWidgets = validateDesktopLayout({
			version: 1,
			id: "with-widgets",
			name: "With Widgets",
			root: {
				type: "row",
				id: "root",
				children: [
					{ type: "block", id: "canvas", size: { weight: 1 }, content: { mod: "media-preview" } },
					{ type: "block", id: "widgets_pane", size: { px: 280 }, content: { builtin: "widgets" } },
				],
			},
		});
		expect(withWidgets.ok).toBe(true);
		if (withWidgets.ok) {
			expect(hasVisibleChatSurface(withWidgets.layout, empty)).toBe(false);
			expect(hasVisibleWidgetSurface(withWidgets.layout, empty)).toBe(true);
			expect(
				hasVisibleWidgetSurface(withWidgets.layout, {
					...empty,
					hidden: { widgets_pane: true },
				}),
			).toBe(false);
		}
	});

	it("sanitizes sessionSlots and evaluates per-session chat/widget visibility across multi-session layouts", () => {
		const sanitized = sanitizeLayoutInteractionState({
			sessionSlots: {
				session_left: "  s-1  ",
				session_right: "s-2",
				__proto__: "bad",
				bad_empty: "   ",
				bad_num: 42,
			},
		});
		expect(sanitized.sessionSlots).toEqual({
			session_left: "s-1",
			session_right: "s-2",
		});

		const dual: DesktopLayoutDocument = {
			version: 1,
			id: "dual-test",
			name: "Dual Test",
			root: {
				type: "row",
				id: "root",
				children: [
					{ type: "block", id: "session_left", size: { weight: 1 }, content: { builtin: "session" } },
					{ type: "block", id: "session_right", size: { weight: 1 }, content: { builtin: "session", sessionId: "s-declared" } },
				],
			},
		};
		expect(countSessionBlocks(dual)).toBe(2);

		const empty = emptyLayoutInteractionState();
		const slots = collectVisibleSessionSlots(dual, empty);
		expect(slots.hasSplitWorkspace).toBe(false);
		expect(slots.slots).toHaveLength(2);
		expect(slots.slots[0]?.isPrimary).toBe(true);
		expect(slots.slots[1]?.isPrimary).toBe(false);
		expect(
			resolveSessionSlotId({
				nodeId: "session_left",
				interaction: empty,
				focusedSessionId: "s-focus",
				isPrimary: true,
			}),
		).toBe("s-focus");
		expect(
			resolveSessionSlotId({
				nodeId: "session_right",
				declaredSessionId: "s-declared",
				interaction: empty,
				focusedSessionId: "s-focus",
				isPrimary: false,
			}),
		).toBe("s-declared");

		// s-focus is on primary slot, s-declared on right slot, s-bg is NOT rendered.
		expect(isSessionRenderedOnChatSurface(dual, empty, "s-focus", "s-focus")).toBe(true);
		expect(isSessionRenderedOnChatSurface(dual, empty, "s-declared", "s-focus")).toBe(true);
		expect(isSessionRenderedOnChatSurface(dual, empty, "s-bg", "s-focus")).toBe(false);
		expect(isSessionRenderedOnWidgetSurface(dual, empty, "s-bg", "s-focus")).toBe(false);

		// Hiding session_right causes s-declared to become unrendered (fallback dock takes over).
		const rightHidden = { ...empty, hidden: { session_right: true } };
		expect(isSessionRenderedOnChatSurface(dual, rightHidden, "s-declared", "s-focus")).toBe(false);

		// Interaction sessionSlots overrides declared sessionId.
		const rebound = { ...empty, sessionSlots: { session_right: "s-bg" } };
		expect(isSessionRenderedOnChatSurface(dual, rebound, "s-bg", "s-focus")).toBe(true);
		expect(isSessionRenderedOnChatSurface(dual, rebound, "s-declared", "s-focus")).toBe(false);
	});
});
