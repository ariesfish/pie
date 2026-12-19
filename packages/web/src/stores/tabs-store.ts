import { create } from "zustand";

export type TabKind = "session" | "launchpad" | "file" | "changes";

export interface TabItem {
	id: string;
	kind: TabKind;
	workspaceId: string;
	workspaceName: string;
	title: string;
	sessionId?: string;
	sessionPath?: string;
	filePath?: string;
	diffPath?: string;
}

export interface OpenSessionTabInput {
	workspaceId: string;
	workspaceName: string;
	sessionId: string;
	sessionPath?: string;
	title: string;
}

export interface OpenFileTabInput {
	workspaceId: string;
	workspaceName: string;
	filePath: string;
}

export interface OpenChangesTabInput {
	workspaceId: string;
	workspaceName: string;
	diffPath?: string;
}

interface TabsState {
	tabs: TabItem[];
	activeTabId: string | null;

	openSessionTab: (input: OpenSessionTabInput) => TabItem;
	openLaunchpadTab: (workspaceId: string, workspaceName: string) => TabItem;
	openFileTab: (input: OpenFileTabInput) => TabItem;
	openChangesTab: (input: OpenChangesTabInput) => TabItem;
	activateTab: (tabId: string) => void;
	closeTab: (tabId: string) => void;
	updateSessionTitle: (sessionId: string, title: string) => void;
	replaceTabWithSession: (tabId: string, input: OpenSessionTabInput) => TabItem;
	reset: () => void;
}

let launchpadCounter = 0;

function basename(path: string): string {
	return path.split("/").filter(Boolean).pop() ?? path;
}

export const useTabsStore = create<TabsState>((set, get) => ({
	tabs: [],
	activeTabId: null,

	openSessionTab(input) {
		const id = `session:${input.sessionId}`;
		const existing = get().tabs.find((t) => t.id === id);
		if (existing) {
			const updated: TabItem = {
				...existing,
				title: input.title || existing.title,
				sessionPath: input.sessionPath ?? existing.sessionPath,
				workspaceId: input.workspaceId || existing.workspaceId,
				workspaceName: input.workspaceName || existing.workspaceName,
			};
			set((s) => ({
				tabs: s.tabs.map((t) => (t.id === id ? updated : t)),
				activeTabId: id,
			}));
			return updated;
		}
		const tab: TabItem = {
			id,
			kind: "session",
			workspaceId: input.workspaceId,
			workspaceName: input.workspaceName,
			title: input.title,
			sessionId: input.sessionId,
			sessionPath: input.sessionPath,
		};
		set((s) => ({ tabs: [...s.tabs, tab], activeTabId: id }));
		return tab;
	},

	openLaunchpadTab(workspaceId, workspaceName) {
		const existing = get().tabs.find(
			(t) => t.kind === "launchpad" && t.workspaceId === workspaceId,
		);
		if (existing) {
			set({ activeTabId: existing.id });
			return existing;
		}
		launchpadCounter += 1;
		const tab: TabItem = {
			id: `launchpad:${workspaceId}:${launchpadCounter}`,
			kind: "launchpad",
			workspaceId,
			workspaceName,
			title: "New Task",
		};
		set((s) => ({ tabs: [...s.tabs, tab], activeTabId: tab.id }));
		return tab;
	},

	openFileTab(input) {
		const id = `file:${input.workspaceId}:${input.filePath}`;
		const existing = get().tabs.find((t) => t.id === id);
		if (existing) {
			set({ activeTabId: existing.id });
			return existing;
		}
		const tab: TabItem = {
			id,
			kind: "file",
			workspaceId: input.workspaceId,
			workspaceName: input.workspaceName,
			title: basename(input.filePath),
			filePath: input.filePath,
		};
		set((s) => ({ tabs: [...s.tabs, tab], activeTabId: id }));
		return tab;
	},

	openChangesTab(input) {
		const key = input.diffPath ? `${input.workspaceId}:${input.diffPath}` : input.workspaceId;
		const id = `changes:${key}`;
		const existing = get().tabs.find((t) => t.id === id);
		if (existing) {
			set({ activeTabId: existing.id });
			return existing;
		}
		const tab: TabItem = {
			id,
			kind: "changes",
			workspaceId: input.workspaceId,
			workspaceName: input.workspaceName,
			title: input.diffPath ? `Diff · ${basename(input.diffPath)}` : "Changes",
			diffPath: input.diffPath,
		};
		set((s) => ({ tabs: [...s.tabs, tab], activeTabId: id }));
		return tab;
	},

	activateTab(tabId) {
		if (!get().tabs.some((t) => t.id === tabId)) return;
		set({ activeTabId: tabId });
	},

	closeTab(tabId) {
		const { tabs, activeTabId } = get();
		const idx = tabs.findIndex((t) => t.id === tabId);
		if (idx < 0) return;
		const nextTabs = tabs.filter((t) => t.id !== tabId);
		let nextActive = activeTabId;
		if (activeTabId === tabId) {
			if (nextTabs.length === 0) {
				nextActive = null;
			} else {
				const fallbackIdx = Math.min(idx, nextTabs.length - 1);
				nextActive = nextTabs[fallbackIdx]!.id;
			}
		}
		set({ tabs: nextTabs, activeTabId: nextActive });
	},

	updateSessionTitle(sessionId, title) {
		const targetId = `session:${sessionId}`;
		set((s) => ({
			tabs: s.tabs.map((t) => (t.id === targetId ? { ...t, title } : t)),
		}));
	},

	replaceTabWithSession(tabId, input) {
		const sessionTabId = `session:${input.sessionId}`;
		const nextTab: TabItem = {
			id: sessionTabId,
			kind: "session",
			workspaceId: input.workspaceId,
			workspaceName: input.workspaceName,
			title: input.title,
			sessionId: input.sessionId,
			sessionPath: input.sessionPath,
		};
		set((s) => {
			const withoutDup = s.tabs.filter((t) => t.id !== sessionTabId);
			const replaced = withoutDup.some((t) => t.id === tabId)
				? withoutDup.map((t) => (t.id === tabId ? nextTab : t))
				: [...withoutDup, nextTab];
			return { tabs: replaced, activeTabId: sessionTabId };
		});
		return nextTab;
	},

	reset() {
		launchpadCounter = 0;
		set({ tabs: [], activeTabId: null });
	},
}));
