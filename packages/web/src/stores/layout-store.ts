import { create } from "zustand";
import type { PieConnection } from "@pie/client";
import {
	createCodingLayout,
	emptyLayoutInteractionState,
	type DesktopLayoutDocument,
	type DesktopLayoutInteractionState,
	type UiChangedData,
	type UiDiagnosticError,
	type UiLayoutSummary,
	type UiModSummary,
} from "@pie/protocol";

const CODING_FALLBACK = createCodingLayout();

interface LayoutState {
	layouts: UiLayoutSummary[];
	mods: UiModSummary[];
	activeLayoutId: string;
	activeDocument: DesktopLayoutDocument;
	interaction: DesktopLayoutInteractionState;
	sharedState: Record<string, unknown>;
	diagnostics: UiDiagnosticError[];
	modReloadNonce: number;
	loadedWorkspaceId: string | null;

	loadWorkspaceUi: (conn: PieConnection, workspaceId: string) => Promise<void>;
	selectLayout: (conn: PieConnection, workspaceId: string, layoutId: string, persist?: boolean) => Promise<void>;
	handleUiChanged: (conn: PieConnection, workspaceId: string, ev: UiChangedData) => Promise<void>;
	escapeToCoding: (conn: PieConnection | null, workspaceId: string | null) => Promise<void>;
	toggleNodeHidden: (nodeId: string) => void;
	resizeNode: (nodeId: string, px: number) => void;
	setStackActive: (stackId: string, childId: string) => void;
	reset: () => void;
}

export const useLayoutStore = create<LayoutState>((set, get) => ({
	layouts: [{ id: "coding", name: "Coding", tier: "shipped", readonly: true }],
	mods: [],
	activeLayoutId: "coding",
	activeDocument: CODING_FALLBACK,
	interaction: emptyLayoutInteractionState(),
	sharedState: {},
	diagnostics: [],
	modReloadNonce: 0,
	loadedWorkspaceId: null,

	async loadWorkspaceUi(conn, workspaceId) {
		try {
			const [layoutsRes, modsRes, sharedRes] = await Promise.all([
				conn.request("ui.layouts.list", { workspaceId }),
				conn.request("ui.mods.list", { workspaceId }),
				conn.request("ui.shared.get", { workspaceId }),
			]);
			const targetId = layoutsRes.defaultLayoutId || "coding";
			const combinedErrors = [...layoutsRes.errors, ...modsRes.errors];
			set({
				layouts: layoutsRes.layouts,
				mods: modsRes.mods,
				sharedState: sharedRes.values,
				diagnostics: combinedErrors,
				loadedWorkspaceId: workspaceId,
			});
			await get().selectLayout(conn, workspaceId, targetId, false);
		} catch {
			// Fall back safely to shipped coding layout.
			set({
				activeLayoutId: "coding",
				activeDocument: CODING_FALLBACK,
				loadedWorkspaceId: workspaceId,
			});
		}
	},

	async selectLayout(conn, workspaceId, layoutId, persist = true) {
		try {
			const res = await conn.request("ui.layouts.get", { workspaceId, id: layoutId });
			set({
				activeLayoutId: res.layout.id,
				activeDocument: res.layout,
				interaction: emptyLayoutInteractionState(),
			});
			if (persist) {
				// Always bind explicitly (including "coding") so a workspace.json defaultLayout
				// cannot bounce the user back out of Coding.
				await conn
					.request("ui.workspace.setLayout", {
						workspaceId,
						layoutId: res.layout.id,
					})
					.catch(() => {});
			}
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			set((s) => ({
				activeLayoutId: "coding",
				activeDocument: CODING_FALLBACK,
				diagnostics: [
					...s.diagnostics,
					{
						kind: "layout",
						id: layoutId,
						tier: "project",
						path: layoutId,
						message: msg,
					},
				],
			}));
		}
	},

	async handleUiChanged(conn, workspaceId, ev) {
		if (ev.workspaceId && ev.workspaceId !== workspaceId) return;
		const kinds = new Set(ev.kinds);

		if (kinds.has("shared")) {
			try {
				const sharedRes = await conn.request("ui.shared.get", { workspaceId });
				set({ sharedState: sharedRes.values });
			} catch {
				// Ignore transient errors.
			}
		}

		if (kinds.has("layouts") || kinds.has("binding")) {
			try {
				const layoutsRes = await conn.request("ui.layouts.list", { workspaceId });
				const nextId = kinds.has("binding")
					? layoutsRes.defaultLayoutId || "coding"
					: get().activeLayoutId;
				set((s) => ({
					layouts: layoutsRes.layouts,
					diagnostics: [
						...layoutsRes.errors,
						...s.diagnostics.filter((d) => d.kind === "mod"),
					],
				}));
				await get().selectLayout(conn, workspaceId, nextId, false);
			} catch {
				set({ activeLayoutId: "coding", activeDocument: CODING_FALLBACK });
			}
		}

		if (kinds.has("mods")) {
			try {
				const modsRes = await conn.request("ui.mods.list", { workspaceId });
				set((s) => ({
					mods: modsRes.mods,
					modReloadNonce: s.modReloadNonce + 1,
					diagnostics: [
						...s.diagnostics.filter((d) => d.kind === "layout"),
						...modsRes.errors,
					],
				}));
			} catch {
				// Ignore transient errors.
			}
		}

		if (ev.errors && ev.errors.length > 0) {
			set({ diagnostics: ev.errors });
		}
	},

	async escapeToCoding(conn, workspaceId) {
		set({
			activeLayoutId: "coding",
			activeDocument: CODING_FALLBACK,
			interaction: emptyLayoutInteractionState(),
		});
		if (conn && workspaceId) {
			await conn
				.request("ui.workspace.setLayout", { workspaceId, layoutId: "coding" })
				.catch(() => {});
		}
	},

	toggleNodeHidden(nodeId) {
		set((s) => ({
			interaction: {
				...s.interaction,
				hidden: {
					...s.interaction.hidden,
					[nodeId]: !s.interaction.hidden[nodeId],
				},
			},
		}));
	},

	resizeNode(nodeId, px) {
		set((s) => ({
			interaction: {
				...s.interaction,
				sizes: { ...s.interaction.sizes, [nodeId]: Math.round(px) },
			},
		}));
	},

	setStackActive(stackId, childId) {
		set((s) => ({
			interaction: {
				...s.interaction,
				activeStack: { ...s.interaction.activeStack, [stackId]: childId },
			},
		}));
	},

	reset() {
		set({
			layouts: [{ id: "coding", name: "Coding", tier: "shipped", readonly: true }],
			mods: [],
			activeLayoutId: "coding",
			activeDocument: CODING_FALLBACK,
			interaction: emptyLayoutInteractionState(),
			sharedState: {},
			diagnostics: [],
			modReloadNonce: 0,
			loadedWorkspaceId: null,
		});
	},
}));
