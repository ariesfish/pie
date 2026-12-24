// Ported from getpaseo/paseo (Apache-2.0) — packages/app/src/panels/register-panels.ts
// (Pie adaptation: registers pie's four built-in panels — the session chat
// surface, the shared files/changes panels, and the sticky new-tab creator.
// Multi-session split panes acquire/release their target.sessionId through
// connection-store's concurrent pool.)
import { useEffect, useRef } from "react";
import { GitCompare, MessageSquare, FolderOpen, Plus } from "lucide-react-native";

import { useIsCompactFormFactor } from "@/constants/layout";
import { ChatList } from "@/components/chat/chat-list";
import { Composer, type ComposerHandle } from "@/components/chat/composer";
import { FilesPanel } from "@/components/panels/files-panel";
import { ChangesPanel } from "@/components/panels/changes-panel";
import { NewSessionPanel } from "@/components/layout/new-session-panel";
import { definePanel, registerPanel } from "@/panels/panel-registry";
import type { PanelProps } from "@/panels/panel-registry";
import { useConnectionStore } from "@/stores/connection-store";
import { useSessionListStore } from "@/stores/session-list-store";
import { useTabsStore } from "@/stores/tabs-store";
import type { SplitNode } from "@/stores/workspace-layout-actions";

function collectVisibleSplitSessions(
	root: SplitNode,
	tabs: ReturnType<typeof useTabsStore.getState>["tabs"],
): Set<string> {
	const ids = new Set<string>();
	const walk = (node: SplitNode) => {
		if (node.kind === "pane") {
			const focused = node.pane.focusedTabId ?? node.pane.tabIds[0];
			const tab = focused ? tabs.find((entry) => entry.tabId === focused) : undefined;
			if (tab?.target.kind === "session") {
				ids.add(tab.target.sessionId);
			}
			return;
		}
		for (const child of node.group.children) {
			walk(child);
		}
	};
	walk(root);
	return ids;
}

function SessionPanel({ target }: PanelProps<"session">) {
	const compact = useIsCompactFormFactor();
	const composer = useRef<ComposerHandle>(null);
	const conn = useConnectionStore((s) => s.conn);
	const isSplitConcurrent = useTabsStore((s) => {
		const visible = collectVisibleSplitSessions(s.layout.root, s.tabs);
		return visible.size > 1 && visible.has(target.sessionId);
	});

	useEffect(() => {
		if (!isSplitConcurrent || !conn || !target.sessionId) return;
		const path = useSessionListStore
			.getState()
			.sessions.find((s) => s.sessionId === target.sessionId)?.path;
		void useConnectionStore
			.getState()
			.acquireSession(target.sessionId, path || undefined);
		return () => {
			void useConnectionStore.getState().releaseSession(target.sessionId);
		};
	}, [isSplitConcurrent, conn, target.sessionId]);

	const handleInteract = isSplitConcurrent
		? () => {
				const path = useSessionListStore
					.getState()
					.sessions.find((s) => s.sessionId === target.sessionId)?.path;
				void useConnectionStore
					.getState()
					.focusSession(target.sessionId, path || undefined);
			}
		: undefined;

	return (
		<>
			<ChatList sessionId={target.sessionId} onPrompt={(text) => composer.current?.appendPrompt(text)} />
			<Composer
				ref={composer}
				sessionId={target.sessionId}
				slotId={compact || isSplitConcurrent ? `pane-${target.sessionId}` : undefined}
				onInteract={handleInteract}
			/>
		</>
	);
}

function FilesTabPanel(_props: PanelProps<"files">) {
	return <FilesPanel />;
}

function ChangesTabPanel(_props: PanelProps<"changes">) {
	return <ChangesPanel />;
}

function NewTabPanel(_props: PanelProps<"new_tab">) {
	return <NewSessionPanel />;
}

registerPanel(
	definePanel("session", {
		component: SessionPanel,
		presentation: { label: (t) => t("panels.chat"), icon: MessageSquare },
	}),
);

registerPanel(
	definePanel("files", {
		component: FilesTabPanel,
		presentation: { label: (t) => t("panels.files"), icon: FolderOpen },
	}),
);

registerPanel(
	definePanel("changes", {
		component: ChangesTabPanel,
		presentation: { label: (t) => t("panels.changes"), icon: GitCompare },
	}),
);

registerPanel(
	definePanel("new_tab", {
		component: NewTabPanel,
		presentation: { label: (t) => t("agentList.newSession"), icon: Plus },
	}),
);
