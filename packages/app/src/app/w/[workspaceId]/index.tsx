// Workspace screen (ADR-0009):
// - Desktop (>= 720px): rendered through the declarative DesktopLayoutRenderer
//   (shipped `coding` layout by default, with all built-in blocks registered).
// - Compact (< 720px): keeps the fixed companion view (WorkspaceHeaderBar +
//   SingleFocusedPane + mobile-panels left/right drawers).
import { useEffect } from "react";
import { Text, View } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { StyleSheet } from "react-native-unistyles";

import "@/panels/register-panels";
import "@/layout/register-blocks";
import { CommandCenter } from "@/command-center/command-center";
import { useCommandCenterStore } from "@/command-center/command-center-store";
import { useWorkspaceCommandCenterRegistration } from "@/command-center/workspace-registration";
import { SingleFocusedPane } from "@/components/layout/split-container";
import { WorkspaceHeaderBar } from "@/components/layout/workspace-header-bar";
import { useIsCompactFormFactor } from "@/constants/layout";
import { isWeb } from "@/constants/platform";
import { ToastProvider } from "@/contexts/toast-context";
import { DiffDocumentWorkspaceCacheProvider } from "@/git/diff-document/workspace-cache";
import { DesktopLayoutRenderer } from "@/layout/desktop-layout-renderer";
import { HostSystemOverlay } from "@/components/layout/host-system-overlay";
import { useConnectionStore } from "@/stores/connection-store";
import { useDesktopLayoutStore } from "@/stores/desktop-layout-store";
import { useSessionListStore } from "@/stores/session-list-store";
import { useTabsStore } from "@/stores/tabs-store";
import { readLayoutRecord } from "@/stores/workspace-layout-record";
import { useWorkspaceStore } from "@/stores/workspace-store";

export default function WorkspaceScreen() {
	const params = useLocalSearchParams<{ workspaceId?: string }>();
	const routeWorkspaceId =
		typeof params.workspaceId === "string" ? decodeURIComponent(params.workspaceId) : null;
	const isCompact = useIsCompactFormFactor();
	const conn = useConnectionStore((s) => s.conn);

	useEffect(() => {
		if (!routeWorkspaceId) return;
		const store = useWorkspaceStore.getState();
		if (routeWorkspaceId !== store.workspaceId) {
			store.setWorkspace(routeWorkspaceId);
			void store.ensureWatch();
			void store.listDir("");
			void useSessionListStore.getState().refresh();
		}
		// Hydrate unconditionally (both stores are idempotent per workspaceKey) so
		// launches that set workspaceId before routing (e.g. Electron sidecar boot)
		// never skip layout persistence hydration.
		useTabsStore.getState().hydrate(routeWorkspaceId);
		const legacy = readLayoutRecord(routeWorkspaceId);
		useDesktopLayoutStore.getState().hydrate(routeWorkspaceId, {
			hidden: {
				sidebar: !(legacy.sidebarVisible ?? true),
				inspector: legacy.explorerMode === null,
			},
			sizes: { inspector: legacy.railWidth },
			activeStack: legacy.explorerMode ? { inspector_stack: legacy.explorerMode } : {},
		});
		if (conn) {
			void useWorkspaceStore.getState().checkTrust();
			void useDesktopLayoutStore.getState().syncFromDaemon(conn, routeWorkspaceId);
		}
	}, [routeWorkspaceId, conn]);

	const workspaceName = (routeWorkspaceId ?? "Pie").split("/").filter(Boolean).pop() ?? "Pie";
	const error = useConnectionStore((s) => s.error);

	// Session-tab switches route through connection-store (snapshot resync).
	const activeTabId = useTabsStore((s) => s.activeTabId);
	const tabs = useTabsStore((s) => s.tabs);
	useEffect(() => {
		const active = tabs.find((t) => t.tabId === activeTabId);
		if (active?.target.kind === "session") {
			const sessionId = active.target.sessionId;
			const path =
				useSessionListStore.getState().sessions.find((s) => s.sessionId === sessionId)?.path;
			void useConnectionStore.getState().switchSession(sessionId, path || undefined);
		}
	}, [activeTabId, tabs]);

	useWorkspaceCommandCenterRegistration({ workspaceId: routeWorkspaceId });
	const toggleCommandCenter = useCommandCenterStore((s) => s.toggleCommandCenter);
	useEffect(() => {
		if (!isWeb || routeWorkspaceId == null) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
				event.preventDefault();
				toggleCommandCenter();
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [routeWorkspaceId, toggleCommandCenter]);

	return (
		<ToastProvider>
			<DiffDocumentWorkspaceCacheProvider>
				<CommandCenter />
				{isCompact ? (
					<View style={styles.compactColumn}>
						<WorkspaceHeaderBar workspaceName={workspaceName} />
						{error ? (
							<View style={styles.errorBar}>
								<Text style={styles.errorText} numberOfLines={1}>
									{error}
								</Text>
							</View>
						) : null}
						<SingleFocusedPane />
					</View>
				) : (
					<DesktopLayoutRenderer />
				)}
				<HostSystemOverlay />
			</DiffDocumentWorkspaceCacheProvider>
		</ToastProvider>
	);
}

const styles = StyleSheet.create((theme) => ({
	compactColumn: {
		flex: 1,
		minWidth: 0,
		backgroundColor: theme.colors.surface0,
	},
	errorBar: {
		paddingHorizontal: theme.spacing[3],
		paddingVertical: theme.spacing[1],
		backgroundColor: theme.colors.surface1,
	},
	errorText: {
		color: theme.colors.statusDanger,
		fontSize: theme.fontSize.sm,
	},
}));
