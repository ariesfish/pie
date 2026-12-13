/**
 * Registers all shipped Pie built-in blocks for the desktop layout engine.
 * Using `registerBuiltinBlocks` with an exhaustive record guarantees at compile
 * time that adding any BuiltinBlockKind fails typecheck until mounted here.
 */
import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";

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
 * Standalone session chat block. Grounds itself on DESIGN.md `surface0` so
 * custom layouts with dark `appearance` overrides never bleed dark canvas
 * behind host ink text (ADR-0009, feature-mod-authoring-studio/T-003).
 */
function SessionBlock(_props: BuiltinBlockProps) {
	return (
		<View style={styles.sessionHost} testID="builtin-session-host">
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

function ExplorerHost({ mode }: { mode: "files" | "changes" | "history" | "resources" | "usage" | "activity" }) {
	return (
		<View style={styles.explorerHost}>
			<ExplorerPane mode={mode} />
		</View>
	);
}

function ExplorerFilesBlock(_props: BuiltinBlockProps) {
	return <ExplorerHost mode="files" />;
}

function ExplorerChangesBlock(_props: BuiltinBlockProps) {
	return <ExplorerHost mode="changes" />;
}

function ExplorerHistoryBlock(_props: BuiltinBlockProps) {
	return <ExplorerHost mode="history" />;
}

function ExplorerResourcesBlock(_props: BuiltinBlockProps) {
	return <ExplorerHost mode="resources" />;
}

function ExplorerUsageBlock(_props: BuiltinBlockProps) {
	return <ExplorerHost mode="usage" />;
}

function ExplorerActivityBlock(_props: BuiltinBlockProps) {
	return <ExplorerHost mode="activity" />;
}

function WidgetsBlock(_props: BuiltinBlockProps) {
	return <WidgetsPanel />;
}

const styles = StyleSheet.create((theme) => ({
	sessionHost: {
		flex: 1,
		minWidth: 0,
		minHeight: 0,
		backgroundColor: theme.colors.surface0,
	},
	explorerHost: {
		flex: 1,
		minWidth: 0,
		minHeight: 0,
		backgroundColor: theme.colors.surface1,
	},
}));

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
