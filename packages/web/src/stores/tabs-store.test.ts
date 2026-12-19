import { beforeEach, describe, expect, it } from "vitest";
import { useTabsStore } from "./tabs-store";

describe("@pie/web cross-workspace tabs-store", () => {
	beforeEach(() => {
		useTabsStore.getState().reset();
	});

	it("opens tabs from multiple workspaces concurrently and reuses existing session tabs", () => {
		const store = useTabsStore.getState();

		const t1 = store.openSessionTab({
			workspaceId: "/ws/alpha",
			workspaceName: "alpha",
			sessionId: "s-1",
			sessionPath: "/ws/alpha/s-1.jsonl",
			title: "Fix auth",
		});
		const t2 = store.openSessionTab({
			workspaceId: "/ws/beta",
			workspaceName: "beta",
			sessionId: "s-2",
			sessionPath: "/ws/beta/s-2.jsonl",
			title: "Refactor API",
		});

		expect(useTabsStore.getState().tabs).toHaveLength(2);
		expect(useTabsStore.getState().activeTabId).toBe(t2.id);

		// Re-opening s-1 activates existing tab rather than duplicating.
		const again = store.openSessionTab({
			workspaceId: "/ws/alpha",
			workspaceName: "alpha",
			sessionId: "s-1",
			sessionPath: "/ws/alpha/s-1.jsonl",
			title: "Fix auth",
		});
		expect(again.id).toBe(t1.id);
		expect(useTabsStore.getState().tabs).toHaveLength(2);
		expect(useTabsStore.getState().activeTabId).toBe(t1.id);
	});

	it("activates neighbor tab on close and falls back cleanly when last tab closes", () => {
		const store = useTabsStore.getState();
		const a = store.openSessionTab({
			workspaceId: "/ws/a",
			workspaceName: "a",
			sessionId: "s-a",
			title: "A",
		});
		const b = store.openSessionTab({
			workspaceId: "/ws/b",
			workspaceName: "b",
			sessionId: "s-b",
			title: "B",
		});
		const c = store.openLaunchpadTab("/ws/a", "a");

		expect(useTabsStore.getState().activeTabId).toBe(c.id);
		store.closeTab(c.id);
		expect(useTabsStore.getState().activeTabId).toBe(b.id);

		store.closeTab(b.id);
		expect(useTabsStore.getState().activeTabId).toBe(a.id);

		store.closeTab(a.id);
		expect(useTabsStore.getState().tabs).toHaveLength(0);
		expect(useTabsStore.getState().activeTabId).toBeNull();
	});

	it("updates tab title when a session is renamed", () => {
		const store = useTabsStore.getState();
		store.openSessionTab({
			workspaceId: "/ws/a",
			workspaceName: "a",
			sessionId: "s-1",
			title: "Old title",
		});
		store.updateSessionTitle("s-1", "New title");
		expect(useTabsStore.getState().tabs[0]?.title).toBe("New title");
	});
});
