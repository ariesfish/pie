/**
 * Registers all shipped Pie built-in blocks for the desktop layout engine.
 * Using `registerBuiltinBlocks` with an exhaustive record guarantees at compile
 * time that adding any BuiltinBlockKind fails typecheck until mounted here.
 */
import { View } from "react-native";

import { ChatList } from "@/components/chat/chat-list";
import { Composer } from "@/components/chat/composer";
import { ExplorerPane } from "@/components/layout/explorer-pane";
import { LeftSidebar } from "@/components/layout/left-sidebar";
import { SplitContainer } from "@/components/layout/split-container";
import { WorkspaceHeaderBar } from "@/components/layout/workspace-header-bar";
import { ChangesPanel } from "@/components/panels/changes-panel";
import { FilesPanel } from "@/components/panels/files-panel";
import { WidgetsPanel } from "@/components/widgets/widget-view";
import { registerBuiltinBlocks, type BuiltinBlockProps } from "@/panels/panel-registry";

const flexStyle = { flex: 1, minWidth: 0, minHeight: 0 } as const;

function SidebarBlock(_props: BuiltinBlockProps) {
	return <LeftSidebar />;
}

function WorkspaceHeaderBlock(_props: BuiltinBlockProps) {
	return <WorkspaceHeaderBar />;
}

function SplitWorkspaceBlock(_props: BuiltinBlockProps) {
	return <SplitContainer />;
}

/**
 * Standalone session chat block. Reserves the optional `sessionId` slot on the
 * Layout schema for future multi-session layouts while keeping Phase 1 on the
 * single active session without mutating global focus on mount (ADR-0009).
 */
function SessionBlock(_props: BuiltinBlockProps) {
	return (
		<View style={flexStyle}>
			<ChatList />
			<Composer />
		</View>
	);
}

function FilesBlock(_props: BuiltinBlockProps) {
	return <FilesPanel />;
}

function ChangesBlock(_props: BuiltinBlockProps) {
	return <ChangesPanel />;
}

function ExplorerFilesBlock(_props: BuiltinBlockProps) {
	return <ExplorerPane mode="files" />;
}

function ExplorerChangesBlock(_props: BuiltinBlockProps) {
	return <ExplorerPane mode="changes" />;
}

function ExplorerHistoryBlock(_props: BuiltinBlockProps) {
	return <ExplorerPane mode="history" />;
}

function ExplorerResourcesBlock(_props: BuiltinBlockProps) {
	return <ExplorerPane mode="resources" />;
}

function ExplorerUsageBlock(_props: BuiltinBlockProps) {
	return <ExplorerPane mode="usage" />;
}

function ExplorerActivityBlock(_props: BuiltinBlockProps) {
	return <ExplorerPane mode="activity" />;
}

function WidgetsBlock(_props: BuiltinBlockProps) {
	return <WidgetsPanel />;
}

registerBuiltinBlocks({
	sidebar: SidebarBlock,
	workspace_header: WorkspaceHeaderBlock,
	split_workspace: SplitWorkspaceBlock,
	session: SessionBlock,
	files: FilesBlock,
	changes: ChangesBlock,
	explorer_files: ExplorerFilesBlock,
	explorer_changes: ExplorerChangesBlock,
	explorer_history: ExplorerHistoryBlock,
	explorer_resources: ExplorerResourcesBlock,
	explorer_usage: ExplorerUsageBlock,
	explorer_activity: ExplorerActivityBlock,
	widgets: WidgetsBlock,
});
