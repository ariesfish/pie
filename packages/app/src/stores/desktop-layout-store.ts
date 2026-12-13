/**
 * Desktop composable layout store & unified layout command bus (ADR-0009).
 *
 * Keeps layout declarations (shipped `coding` + future daemon-hosted layouts)
 * cleanly separated from per-workspace user interaction state (resized px
 * dimensions, toggled visibility, active stack children, floating positions).
 */
import { create } from "zustand";
import {
	clampLayoutNodePx,
	createCodingLayout,
	emptyLayoutInteractionState,
	findLayoutNode,
	findLayoutTarget,
	LAYOUT_ESCAPE_SHORTCUT,
	normalizeShortcut,
	resolveNodeState,
	sanitizeLayoutInteractionState,
	validateDesktopLayout,
	type CommandArgs,
	type CommandName,
	type CommandResult,
	type DesktopLayoutDocument,
	type DesktopLayoutInteractionState,
	type UiChangedData,
	type UiDiagnosticError,
	type UiLayoutSummary,
	type UiModSummary,
	type UiRuntimeDiagnostic,
} from "@pie/protocol";

export interface UiDaemonClient {
	request<C extends CommandName>(cmd: C, args: CommandArgs<C>): Promise<CommandResult<C>>;
}

export type LayoutCommandName =
	| "layout.toggle"
	| "layout.resize"
	| "layout.select"
	| "layout.switch"
	| "layout.reset"
	| "layout.bindSession";

export interface LayoutCommandArgsMap {
	/** Toggle visibility, or set explicit `hidden` boolean on any node or floating item. */
	"layout.toggle": { id: string; hidden?: boolean };
	"layout.resize": { id: string; px: number };
	"layout.select": { stack: string; child: string };
	"layout.switch": { name?: string };
	"layout.reset": { name?: string };
	/** Bind or unbind (`null`) an interactive session slot on a `builtin: "session"` block. */
	"layout.bindSession": { id: string; sessionId: string | null };
}

export type LayoutCommandResult = { ok: true } | { ok: false; code: string };

/** Structured error — formatted to user-visible copy via app i18n (CONSTRAINTS C7). */
export type DesktopLayoutError =
	| { code: "unknown_layout"; layoutId: string }
	| { code: "invalid_layout"; layoutId: string };

export interface KeyboardShortcutLike {
	ctrlKey?: boolean;
	altKey?: boolean;
	shiftKey?: boolean;
	metaKey?: boolean;
	key?: string;
}

/** Converts a browser keyboard event into the canonical shortcut string. */
export function shortcutFromKeyEvent(event: KeyboardShortcutLike): string | null {
	if (typeof event.key !== "string" || !event.key) return null;
	const parts: string[] = [];
	if (event.ctrlKey) parts.push("ctrl");
	if (event.altKey) parts.push("alt");
	if (event.shiftKey) parts.push("shift");
	if (event.metaKey) parts.push("meta");
	parts.push(event.key);
	return normalizeShortcut(parts.join("+"));
}

/**
 * Unbindable escape shortcut: Ctrl+Alt+Shift+Escape (any OS). Always restores
 * the shipped `coding` layout and resets broken/hidden interaction state.
 */
export function isLayoutEscapeKeyEvent(event: KeyboardShortcutLike): boolean {
	return shortcutFromKeyEvent(event) === LAYOUT_ESCAPE_SHORTCUT;
}

const storage = {
	get(key: string): string | null {
		if (typeof localStorage === "undefined") return null;
		try {
			return localStorage.getItem(key);
		} catch {
			return null;
		}
	},
	set(key: string, value: string): void {
		if (typeof localStorage === "undefined") return;
		try {
			localStorage.setItem(key, value);
		} catch {
			// Quota/private-mode failures are non-fatal for interaction state.
		}
	},
	remove(key: string): void {
		if (typeof localStorage === "undefined") return;
		try {
			localStorage.removeItem(key);
		} catch {
			// Ignore storage errors.
		}
	},
};

const interactionKeyOf = (workspaceKey: string, layoutId: string) =>
	`pie-desktop-layout-state:${workspaceKey}:${layoutId}`;

const activeLayoutKeyOf = (workspaceKey: string) =>
	`pie-desktop-layout-active:${workspaceKey}`;

function readInteraction(
	workspaceKey: string | null,
	layoutId: string,
): DesktopLayoutInteractionState {
	if (!workspaceKey) return emptyLayoutInteractionState();
	const raw = storage.get(interactionKeyOf(workspaceKey, layoutId));
	if (!raw) return emptyLayoutInteractionState();
	try {
		return sanitizeLayoutInteractionState(JSON.parse(raw));
	} catch {
		return emptyLayoutInteractionState();
	}
}

function writeInteraction(
	workspaceKey: string | null,
	layoutId: string,
	state: DesktopLayoutInteractionState,
): void {
	if (!workspaceKey) return;
	storage.set(interactionKeyOf(workspaceKey, layoutId), JSON.stringify(state));
}

const SHIPPED_CODING_LAYOUT: DesktopLayoutDocument = createCodingLayout();
const EMPTY_INTERACTION: DesktopLayoutInteractionState = emptyLayoutInteractionState();

function defaultLayoutsMap(): Record<string, DesktopLayoutDocument> {
	return { [SHIPPED_CODING_LAYOUT.id]: SHIPPED_CODING_LAYOUT };
}

function hasLayout(
	layouts: Record<string, DesktopLayoutDocument>,
	id: string,
): boolean {
	return Object.hasOwn(layouts, id);
}

interface DesktopLayoutState {
	workspaceKey: string | null;
	layouts: Record<string, DesktopLayoutDocument>;
	layoutSummaries: UiLayoutSummary[];
	mods: UiModSummary[];
	diagnostics: UiDiagnosticError[];
	runtimeDiagnostics: UiRuntimeDiagnostic[];
	sharedValues: Record<string, unknown>;
	/** Incremented whenever daemon pushes mod changes so ModFrames hot-reload. */
	modRevision: number;
	/** True while a desktop split/panel resize drag is active (enables iframe pointer mask). */
	isDraggingSplit: boolean;
	activeLayoutId: string;
	workspaceDefaultLayoutId: string;
	interactionByLayout: Record<string, DesktopLayoutInteractionState>;
	lastError: DesktopLayoutError | null;

	hydrate: (
		workspaceKey: string,
		seedCodingInteraction?: Partial<DesktopLayoutInteractionState>,
	) => void;
	registerLayouts: (docs: DesktopLayoutDocument[]) => void;
	syncFromDaemon: (
		client: UiDaemonClient,
		workspaceId: string,
		opts?: { preserveActive?: boolean; bumpModRevision?: boolean },
	) => Promise<void>;
	handleUiChanged: (client: UiDaemonClient, event: UiChangedData) => Promise<void>;
	refreshDiagnostics: (client: UiDaemonClient) => Promise<void>;
	clearRuntimeDiagnostics: (client: UiDaemonClient, modId?: string) => Promise<void>;
	switchAndBindLayout: (client: UiDaemonClient | null, layoutId: string) => Promise<LayoutCommandResult>;
	setSharedValue: (client: UiDaemonClient | null, key: string, value: unknown) => Promise<void>;
	setDraggingSplit: (active: boolean) => void;
	getActiveLayout: () => DesktopLayoutDocument;
	getActiveInteraction: () => DesktopLayoutInteractionState;
	runCommand: <K extends LayoutCommandName>(
		name: K,
		args: LayoutCommandArgsMap[K],
	) => LayoutCommandResult;
	/** Parses and executes a `layout.keys` binding string (e.g. "layout.toggle:sidebar"). */
	dispatchKeybindingCommand: (commandSpec: string) => LayoutCommandResult;
	escapeToCodingLayout: () => void;
	clearError: () => void;
	/** Test helper: resets in-memory store state (leaves localStorage untouched). */
	resetForTests: () => void;
}

export const useDesktopLayoutStore = create<DesktopLayoutState>((set, get) => ({
	workspaceKey: null,
	layouts: defaultLayoutsMap(),
	layoutSummaries: [{ id: "coding", name: "Coding", tier: "shipped", readonly: true }],
	mods: [],
	diagnostics: [],
	runtimeDiagnostics: [],
	sharedValues: {},
	modRevision: 0,
	isDraggingSplit: false,
	activeLayoutId: "coding",
	workspaceDefaultLayoutId: "coding",
	interactionByLayout: {},
	lastError: null,

	hydrate(workspaceKey, seedCodingInteraction) {
		const { layouts, workspaceKey: currentKey } = get();
		if (currentKey === workspaceKey) return;

		const savedActive = storage.get(activeLayoutKeyOf(workspaceKey));
		const activeLayoutId =
			savedActive && hasLayout(layouts, savedActive) ? savedActive : "coding";

		const interactionByLayout: Record<string, DesktopLayoutInteractionState> = {};
		for (const id of Object.keys(layouts)) {
			const hasSaved = storage.get(interactionKeyOf(workspaceKey, id)) !== null;
			if (hasSaved) {
				interactionByLayout[id] = readInteraction(workspaceKey, id);
			} else if (id === "coding" && seedCodingInteraction) {
				interactionByLayout[id] = sanitizeLayoutInteractionState(seedCodingInteraction);
			} else {
				interactionByLayout[id] = emptyLayoutInteractionState();
			}
		}

		set({
			workspaceKey,
			activeLayoutId,
			interactionByLayout,
			lastError: null,
		});
	},

	registerLayouts(docs) {
		const current = get();
		const nextLayouts: Record<string, DesktopLayoutDocument> = {
			...current.layouts,
			coding: SHIPPED_CODING_LAYOUT,
		};
		let lastError = current.lastError;
		for (const doc of docs) {
			if (doc.id === "coding" && doc.readonly !== true) {
				continue;
			}
			const check = validateDesktopLayout(doc);
			if (check.ok) {
				nextLayouts[check.layout.id] = check.layout;
			} else {
				lastError = { code: "invalid_layout", layoutId: String(doc.id ?? "") };
			}
		}
		const activeLayoutId = hasLayout(nextLayouts, current.activeLayoutId)
			? current.activeLayoutId
			: "coding";
		set({ layouts: nextLayouts, activeLayoutId, lastError });
	},

	async syncFromDaemon(client, workspaceId, opts) {
		const [layoutsRes, modsRes, sharedRes, diagRes] = await Promise.all([
			client.request("ui.layouts.list", { workspaceId }),
			client.request("ui.mods.list", { workspaceId }),
			client.request("ui.shared.get", { workspaceId }),
			client
				.request("ui.diagnostics.list", { workspaceId })
				.catch(() => ({ staticErrors: [], runtimeErrors: [] as UiRuntimeDiagnostic[] })),
		]);

		const nextLayouts: Record<string, DesktopLayoutDocument> = {
			coding: SHIPPED_CODING_LAYOUT,
		};
		const fetched = await Promise.all(
			layoutsRes.layouts.map((item) =>
				client
					.request("ui.layouts.get", { workspaceId, id: item.id })
					.then((res) => res.layout)
					.catch(() => null),
			),
		);
		for (const doc of fetched) {
			if (!doc) continue;
			if (doc.id === "coding") continue;
			const check = validateDesktopLayout(doc);
			if (check.ok) nextLayouts[check.layout.id] = check.layout;
		}

		const current = get();
		const preserve = Boolean(opts?.preserveActive);
		const candidateActive = preserve
			? current.activeLayoutId
			: layoutsRes.defaultLayoutId;
		const activeLayoutId = hasLayout(nextLayouts, candidateActive)
			? candidateActive
			: "coding";

		const nextInteractions = { ...current.interactionByLayout };
		for (const id of Object.keys(nextLayouts)) {
			if (!Object.hasOwn(nextInteractions, id)) {
				nextInteractions[id] = readInteraction(workspaceId, id);
			}
		}

		const diagnostics: UiDiagnosticError[] = [
			...layoutsRes.errors,
			...modsRes.errors,
		];

		set((prev) => ({
			workspaceKey: workspaceId,
			layouts: nextLayouts,
			layoutSummaries: layoutsRes.layouts,
			mods: modsRes.mods,
			diagnostics,
			runtimeDiagnostics: Array.isArray(diagRes?.runtimeErrors) ? diagRes.runtimeErrors : [],
			sharedValues: sharedRes.values,
			activeLayoutId,
			workspaceDefaultLayoutId: layoutsRes.defaultLayoutId,
			interactionByLayout: nextInteractions,
			modRevision: opts?.bumpModRevision ? prev.modRevision + 1 : prev.modRevision,
		}));
	},

	async handleUiChanged(client, event) {
		const ws = get().workspaceKey;
		if (!ws) return;
		if (event.workspaceId && event.workspaceId !== ws) return;
		if (event.kinds.length === 1 && event.kinds[0] === "diagnostics") {
			await get().refreshDiagnostics(client);
			return;
		}
		await get().syncFromDaemon(client, ws, {
			preserveActive: !event.kinds.includes("binding"),
			bumpModRevision: event.kinds.includes("mods"),
		});
	},

	async refreshDiagnostics(client) {
		const ws = get().workspaceKey;
		if (!ws) return;
		try {
			const res = await client.request("ui.diagnostics.list", { workspaceId: ws });
			set({
				diagnostics: Array.isArray(res.staticErrors) ? res.staticErrors : get().diagnostics,
				runtimeDiagnostics: Array.isArray(res.runtimeErrors) ? res.runtimeErrors : [],
			});
		} catch {
			// Best-effort diagnostics sync.
		}
	},

	async clearRuntimeDiagnostics(client, modId) {
		const ws = get().workspaceKey;
		if (!ws) return;
		await client.request("ui.diagnostics.clear", {
			workspaceId: ws,
			...(modId ? { modId } : {}),
		});
		set((prev) => ({
			runtimeDiagnostics: modId
				? prev.runtimeDiagnostics.filter((d) => d.modId !== modId)
				: [],
		}));
	},

	async switchAndBindLayout(client, layoutId) {
		const res = get().runCommand("layout.switch", { name: layoutId });
		if (!res.ok) return res;
		const ws = get().workspaceKey;
		if (client && ws) {
			try {
				const bound = await client.request("ui.workspace.setLayout", {
					workspaceId: ws,
					layoutId,
				});
				set({ workspaceDefaultLayoutId: bound.defaultLayoutId });
			} catch {
				// Switching already applied locally; daemon binding failure is non-fatal.
			}
		}
		return res;
	},

	async setSharedValue(client, key, value) {
		const ws = get().workspaceKey;
		set((prev) => ({
			sharedValues: { ...prev.sharedValues, [key]: value },
		}));
		if (client) {
			try {
				const res = await client.request("ui.shared.set", {
					...(ws ? { workspaceId: ws } : {}),
					key,
					value,
				});
				set({ sharedValues: res.values });
			} catch {
				// Keep optimistic local value on transient error.
			}
		}
	},

	setDraggingSplit(active) {
		if (get().isDraggingSplit !== active) {
			set({ isDraggingSplit: active });
		}
	},

	getActiveLayout() {
		const { layouts, activeLayoutId } = get();
		return (hasLayout(layouts, activeLayoutId) ? layouts[activeLayoutId] : null) ??
			layouts.coding ??
			SHIPPED_CODING_LAYOUT;
	},

	getActiveInteraction() {
		const { interactionByLayout, activeLayoutId } = get();
		return Object.hasOwn(interactionByLayout, activeLayoutId)
			? interactionByLayout[activeLayoutId]!
			: EMPTY_INTERACTION;
	},

	runCommand(name, args) {
		const state = get();
		const layout = state.getActiveLayout();
		const interaction = state.getActiveInteraction();

		const commitInteraction = (
			layoutId: string,
			nextInteraction: DesktopLayoutInteractionState,
		) => {
			writeInteraction(state.workspaceKey, layoutId, nextInteraction);
			set((prev) => ({
				interactionByLayout: {
					...prev.interactionByLayout,
					[layoutId]: nextInteraction,
				},
				lastError: null,
			}));
		};

		switch (name) {
			case "layout.toggle": {
				const { id, hidden } = args as LayoutCommandArgsMap["layout.toggle"];
				const target = findLayoutTarget(layout.root, id);
				if (!target) {
					return { ok: false, code: "unknown_node" };
				}
				const currentHidden =
					target.kind === "node"
						? resolveNodeState(target.node, interaction).hidden
						: Object.hasOwn(interaction.hidden, id)
							? Boolean(interaction.hidden[id])
							: Boolean(target.float.hidden);
				const nextHidden = hidden !== undefined ? hidden : !currentHidden;
				commitInteraction(layout.id, {
					...interaction,
					hidden: { ...interaction.hidden, [id]: nextHidden },
				});
				return { ok: true };
			}

			case "layout.resize": {
				const { id, px } = args as LayoutCommandArgsMap["layout.resize"];
				const node = findLayoutNode(layout.root, id);
				if (!node) {
					return { ok: false, code: "unknown_node" };
				}
				if (typeof px !== "number" || !Number.isFinite(px) || px <= 0) {
					return { ok: false, code: "invalid_px" };
				}
				const clamped = clampLayoutNodePx(node, px);
				commitInteraction(layout.id, {
					...interaction,
					sizes: { ...interaction.sizes, [id]: clamped },
				});
				return { ok: true };
			}

			case "layout.select": {
				const { stack, child } = args as LayoutCommandArgsMap["layout.select"];
				const node = findLayoutNode(layout.root, stack);
				if (!node || node.type !== "stack") {
					return { ok: false, code: "unknown_stack" };
				}
				if (!node.children.some((c) => c.id === child)) {
					return { ok: false, code: "unknown_child" };
				}
				commitInteraction(layout.id, {
					...interaction,
					activeStack: { ...interaction.activeStack, [stack]: child },
				});
				return { ok: true };
			}

			case "layout.switch": {
				const { name: targetName } = args as LayoutCommandArgsMap["layout.switch"];
				const ids = Object.keys(state.layouts);
				let nextId: string;
				if (targetName !== undefined) {
					if (!hasLayout(state.layouts, targetName)) {
						set({ lastError: { code: "unknown_layout", layoutId: targetName } });
						return { ok: false, code: "unknown_layout" };
					}
					nextId = targetName;
				} else {
					const idx = ids.indexOf(state.activeLayoutId);
					nextId = ids[(idx + 1) % ids.length] ?? "coding";
				}
				if (state.workspaceKey) {
					storage.set(activeLayoutKeyOf(state.workspaceKey), nextId);
				}
				const nextInteraction = Object.hasOwn(state.interactionByLayout, nextId)
					? state.interactionByLayout[nextId]!
					: readInteraction(state.workspaceKey, nextId);
				set((prev) => ({
					activeLayoutId: nextId,
					interactionByLayout: {
						...prev.interactionByLayout,
						[nextId]: nextInteraction,
					},
					lastError: null,
				}));
				return { ok: true };
			}

			case "layout.reset": {
				const { name: targetName } = args as LayoutCommandArgsMap["layout.reset"];
				const targetId = targetName ?? state.activeLayoutId;
				if (!hasLayout(state.layouts, targetId)) {
					return { ok: false, code: "unknown_layout" };
				}
				const fresh = emptyLayoutInteractionState();
				if (state.workspaceKey) {
					storage.remove(interactionKeyOf(state.workspaceKey, targetId));
				}
				set((prev) => ({
					interactionByLayout: {
						...prev.interactionByLayout,
						[targetId]: fresh,
					},
					lastError: null,
				}));
				return { ok: true };
			}

			case "layout.bindSession": {
				const { id, sessionId } = args as LayoutCommandArgsMap["layout.bindSession"];
				const target = findLayoutTarget(layout.root, id);
				if (!target) {
					return { ok: false, code: "unknown_node" };
				}
				const content =
					target.kind === "float"
						? target.float.content
						: target.node.type === "block"
							? target.node.content
							: null;
				if (!content || !("builtin" in content) || content.builtin !== "session") {
					return { ok: false, code: "invalid_target" };
				}
				const nextSlots = { ...(interaction.sessionSlots ?? {}) };
				if (typeof sessionId === "string" && sessionId.trim().length > 0) {
					nextSlots[id] = sessionId.trim();
				} else {
					delete nextSlots[id];
				}
				commitInteraction(layout.id, {
					...interaction,
					sessionSlots: nextSlots,
				});
				return { ok: true };
			}
		}
	},

	dispatchKeybindingCommand(commandSpec) {
		const trimmed = commandSpec.trim();
		const [cmd, ...rest] = trimmed.split(":");
		const { runCommand } = get();
		switch (cmd) {
			case "layout.toggle":
				return rest[0] ? runCommand("layout.toggle", { id: rest[0] }) : { ok: false, code: "missing_arg" };
			case "layout.switch":
				return runCommand("layout.switch", rest[0] ? { name: rest[0] } : {});
			case "layout.reset":
				return runCommand("layout.reset", rest[0] ? { name: rest[0] } : {});
			case "layout.select":
				return rest[0] && rest[1]
					? runCommand("layout.select", { stack: rest[0], child: rest[1] })
					: { ok: false, code: "missing_arg" };
			case "layout.resize": {
				const px = rest[1] ? Number(rest[1]) : Number.NaN;
				return rest[0] && Number.isFinite(px)
					? runCommand("layout.resize", { id: rest[0], px })
					: { ok: false, code: "invalid_px" };
			}
			case "layout.bindSession": {
				if (!rest[0]) return { ok: false, code: "missing_arg" };
				const nextSid = rest[1] && rest[1].trim().length > 0 ? rest[1].trim() : null;
				return runCommand("layout.bindSession", { id: rest[0], sessionId: nextSid });
			}
			default:
				return { ok: false, code: "unknown_command" };
		}
	},

	escapeToCodingLayout() {
		const { workspaceKey } = get();
		const fresh = emptyLayoutInteractionState();
		if (workspaceKey) {
			storage.set(activeLayoutKeyOf(workspaceKey), "coding");
			storage.remove(interactionKeyOf(workspaceKey, "coding"));
		}
		set((prev) => ({
			layouts: { ...prev.layouts, coding: SHIPPED_CODING_LAYOUT },
			activeLayoutId: "coding",
			interactionByLayout: {
				...prev.interactionByLayout,
				coding: fresh,
			},
			lastError: null,
		}));
	},

	clearError() {
		set({ lastError: null });
	},

	resetForTests() {
		set({
			workspaceKey: null,
			layouts: defaultLayoutsMap(),
			layoutSummaries: [{ id: "coding", name: "Coding", tier: "shipped", readonly: true }],
			mods: [],
			diagnostics: [],
			runtimeDiagnostics: [],
			sharedValues: {},
			modRevision: 0,
			isDraggingSplit: false,
			activeLayoutId: "coding",
			workspaceDefaultLayoutId: "coding",
			interactionByLayout: {},
			lastError: null,
		});
	},
}));
