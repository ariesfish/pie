/**
 * Registers all shipped Pie built-in blocks for the desktop layout engine.
 * Using `registerBuiltinBlocks` with an exhaustive record guarantees at compile
 * time that adding any BuiltinBlockKind fails typecheck until mounted here.
 */
import { View } from "react-native";
import { StyleSheet } from "react-native-unistyles";

import { ExplorerPane } from "@/components/layout/explorer-pane";
import { LeftSidebar } from "@/components/layout/left-sidebar";
import { SessionSlotView } from "@/components/layout/session-slot-view";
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
 * Standalone session chat block. Supports single-session zero-chrome rendering
 * as well as concurrent multi-session slot binding (ADR-0009,
 * feature-multi-session-layouts/T-003).
 */
function SessionBlock({ nodeId, sessionId, props }: BuiltinBlockProps) {
	return (
		<SessionSlotView
			nodeId={nodeId}
			declaredSessionId={sessionId}
			props={props}
		/>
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

function WidgetsBlock({ props }: BuiltinBlockProps) {
	const scopedSessionId =
		typeof props?.sessionId === "string" && props.sessionId.trim()
			? props.sessionId.trim()
			: undefined;
	return <WidgetsPanel sessionId={scopedSessionId} />;
}

const styles = StyleSheet.create((theme) => ({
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
