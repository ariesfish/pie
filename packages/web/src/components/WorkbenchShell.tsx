import { useCallback, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { RefreshCw } from "lucide-react";
import type { ModelRef, SessionListItem, ThinkingLevel } from "@pie/protocol";

import { useDaemonStore } from "../stores/daemon-store";
import { useSessionStore } from "../stores/session-store";
import { useShellUiStore } from "../stores/shell-ui-store";
import { useTabsStore, type TabItem } from "../stores/tabs-store";
import { ChangesView } from "./ChangesView";
import { CockpitView } from "./CockpitView";
import { FileEditorView } from "./FileEditorView";
import { Inspector } from "./Inspector";
import { LaunchpadView } from "./LaunchpadView";
import { Sidebar } from "./Sidebar";
import { TabBar } from "./TabBar";
import { TopBar } from "./TopBar";

export function WorkbenchShell() {
	const { t } = useTranslation();
	const inspectorOpen = useShellUiStore((s) => s.inspectorOpen);

	const status = useDaemonStore((s) => s.status);
	const conn = useDaemonStore((s) => s.conn);
	const error = useDaemonStore((s) => s.error);
	const wsUrl = useDaemonStore((s) => s.wsUrl);
	const token = useDaemonStore((s) => s.token);
	const activeWorkspaceId = useDaemonStore((s) => s.activeWorkspaceId);
	const activeWorkspaceName = useDaemonStore((s) => s.activeWorkspaceName);
	const selectWorkspace = useDaemonStore((s) => s.selectWorkspace);
	const createSession = useDaemonStore((s) => s.createSession);
	const connect = useDaemonStore((s) => s.connect);
	const disconnect = useDaemonStore((s) => s.disconnect);

	const tabs = useTabsStore((s) => s.tabs);
	const activeTabId = useTabsStore((s) => s.activeTabId);
	const openSessionTab = useTabsStore((s) => s.openSessionTab);
	const openLaunchpadTab = useTabsStore((s) => s.openLaunchpadTab);
	const openFileTab = useTabsStore((s) => s.openFileTab);
	const openChangesTab = useTabsStore((s) => s.openChangesTab);
	const activateTab = useTabsStore((s) => s.activateTab);
	const closeTab = useTabsStore((s) => s.closeTab);
	const replaceTabWithSession = useTabsStore((s) => s.replaceTabWithSession);

	const attachSession = useSessionStore((s) => s.attachSession);
	const detachCurrent = useSessionStore((s) => s.detachCurrent);
	const setModel = useSessionStore((s) => s.setModel);
	const setThinkingLevel = useSessionStore((s) => s.setThinkingLevel);
	const sendPrompt = useSessionStore((s) => s.sendPrompt);

	const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null;

	// Ensure at least one Launchpad tab is open once a workspace is selected.
	useEffect(() => {
		if (tabs.length === 0 && activeWorkspaceId) {
			openLaunchpadTab(activeWorkspaceId, activeWorkspaceName ?? activeWorkspaceId);
		}
	}, [tabs.length, activeWorkspaceId, activeWorkspaceName, openLaunchpadTab]);

	// Synchronize active session attachment & active workspace whenever activeTab changes.
	useEffect(() => {
		if (!conn) return;
		if (!activeTab) {
			void detachCurrent(conn);
			return;
		}
		if (activeTab.workspaceId && activeTab.workspaceId !== activeWorkspaceId) {
			void selectWorkspace(activeTab.workspaceId);
		}
		if (activeTab.kind === "session" && activeTab.sessionId) {
			void attachSession(conn, {
				sessionId: activeTab.sessionId,
				workspaceId: activeTab.workspaceId,
				path: activeTab.sessionPath,
			});
		} else {
			void detachCurrent(conn);
		}
	}, [conn, activeTab?.id, activeTab?.kind, activeTab?.sessionId, activeTab?.sessionPath, activeTab?.workspaceId]);

	const handleOpenSession = useCallback(
		(workspaceId: string, workspaceName: string, item: SessionListItem) => {
			const title =
				item.name?.trim() || item.firstMessage?.trim() || item.sessionId.slice(0, 8);
			openSessionTab({
				workspaceId,
				workspaceName,
				sessionId: item.sessionId,
				sessionPath: item.path,
				title,
			});
		},
		[openSessionTab],
	);

	const handleNewSession = useCallback(
		async (workspaceId: string, workspaceName: string) => {
			if (!conn) return;
			const created = await createSession(workspaceId);
			if (!created) return;
			openSessionTab({
				workspaceId,
				workspaceName,
				sessionId: created.sessionId,
				sessionPath: created.sessionFile,
				title: t("common.newTask"),
			});
		},
		[conn, createSession, openSessionTab, t],
	);

	const handleLaunchPrompt = useCallback(
		async (
			message: string,
			images: Array<{ data: string; mimeType: string }>,
			opts?: { model?: ModelRef; thinkingLevel?: ThinkingLevel },
		) => {
			const targetWs = activeTab?.workspaceId ?? activeWorkspaceId;
			const targetWsName = activeTab?.workspaceName ?? activeWorkspaceName ?? targetWs ?? "";
			if (!conn || !targetWs) return;

			const created = await createSession(targetWs, {
				model: opts?.model,
				thinkingLevel: opts?.thinkingLevel,
			});
			if (!created) return;

			const snippet = message.trim().slice(0, 40) || t("common.newTask");
			if (activeTab && activeTab.kind === "launchpad") {
				replaceTabWithSession(activeTab.id, {
					workspaceId: targetWs,
					workspaceName: targetWsName,
					sessionId: created.sessionId,
					sessionPath: created.sessionFile,
					title: snippet,
				});
			} else {
				openSessionTab({
					workspaceId: targetWs,
					workspaceName: targetWsName,
					sessionId: created.sessionId,
					sessionPath: created.sessionFile,
					title: snippet,
				});
			}

			const ok = await attachSession(conn, {
				sessionId: created.sessionId,
				workspaceId: targetWs,
				path: created.sessionFile,
			});
			if (ok) {
				if (opts?.model) await setModel(conn, opts.model);
				if (opts?.thinkingLevel) await setThinkingLevel(conn, opts.thinkingLevel);
				await sendPrompt(conn, message, images);
			}
		},
		[
			activeTab,
			activeWorkspaceId,
			activeWorkspaceName,
			attachSession,
			conn,
			createSession,
			openSessionTab,
			replaceTabWithSession,
			sendPrompt,
			setModel,
			setThinkingLevel,
			t,
		],
	);

	const handleSelectTab = useCallback(
		(tab: TabItem) => {
			activateTab(tab.id);
		},
		[activateTab],
	);

	const handleCloseTab = useCallback(
		(tabId: string) => {
			closeTab(tabId);
		},
		[closeTab],
	);

	const handleNewTab = useCallback(() => {
		if (!activeWorkspaceId) return;
		openLaunchpadTab(activeWorkspaceId, activeWorkspaceName ?? activeWorkspaceId);
	}, [activeWorkspaceId, activeWorkspaceName, openLaunchpadTab]);

	const handleOpenFile = useCallback(
		(workspaceId: string, workspaceName: string, filePath: string) => {
			openFileTab({ workspaceId, workspaceName, filePath });
		},
		[openFileTab],
	);

	const handleOpenChanges = useCallback(
		(workspaceId: string, workspaceName: string, diffPath?: string) => {
			openChangesTab({ workspaceId, workspaceName, diffPath });
		},
		[openChangesTab],
	);

	const handleOpenForkedSession = useCallback(
		(workspaceId: string, sessionId: string, sessionFile?: string) => {
			const ws = useDaemonStore.getState().workspaces.find((w) => w.path === workspaceId);
			openSessionTab({
				workspaceId,
				workspaceName: ws?.name ?? workspaceId,
				sessionId,
				sessionPath: sessionFile,
				title: t("inspector.tree.forkTabTitle", { id: sessionId.slice(0, 6) }),
			});
		},
		[openSessionTab, t],
	);

	const showReconnectBanner =
		status === "disconnected" || status === "failed" || status === "connecting";

	const bannerMessage =
		status === "connecting"
			? t("banner.reconnecting")
			: status === "failed" && error
				? t("banner.failed", { reason: error })
				: t("banner.disconnected");

	return (
		<div className="app-shell" data-testid="web-workbench">
			<TopBar />

			{showReconnectBanner ? (
				<div className="banner-strip warn" role="status" data-testid="reconnect-banner">
					<span>{bannerMessage}</span>
					<div className="banner-actions">
						<button
							type="button"
							className="btn btn-sec"
							disabled={status === "connecting" || !wsUrl || !token}
							onClick={() => {
								if (wsUrl && token) {
									void connect(wsUrl, token, activeWorkspaceId ?? undefined);
								}
							}}
						>
							<RefreshCw size={13} />
							<span>{status === "connecting" ? t("common.connecting") : t("common.reconnect")}</span>
						</button>
						<button type="button" className="btn btn-sec" onClick={disconnect}>
							{t("common.disconnect")}
						</button>
					</div>
				</div>
			) : null}

			<div className="workbench">
				<Sidebar
					onOpenSession={handleOpenSession}
					onNewSession={(ws, name) => void handleNewSession(ws, name)}
				/>

				<main className="stage" data-testid="web-stage">
					<TabBar
						onSelectTab={handleSelectTab}
						onCloseTab={handleCloseTab}
						onNewTab={handleNewTab}
					/>

					{activeTab?.kind === "session" ? (
						<CockpitView />
					) : activeTab?.kind === "file" && activeTab.filePath ? (
						<FileEditorView
							key={`${activeTab.workspaceId}:${activeTab.filePath}`}
							workspaceId={activeTab.workspaceId}
							filePath={activeTab.filePath}
						/>
					) : activeTab?.kind === "changes" ? (
						<ChangesView
							key={`${activeTab.workspaceId}:${activeTab.diffPath ?? "*"}`}
							workspaceId={activeTab.workspaceId}
							diffPath={activeTab.diffPath}
						/>
					) : (
						<LaunchpadView
							workspaceId={activeTab?.workspaceId ?? activeWorkspaceId}
							workspaceName={activeTab?.workspaceName ?? activeWorkspaceName}
							onLaunchPrompt={handleLaunchPrompt}
						/>
					)}
				</main>

				{inspectorOpen ? (
					<Inspector
						onOpenFile={handleOpenFile}
						onOpenChanges={handleOpenChanges}
						onOpenForkedSession={handleOpenForkedSession}
					/>
				) : null}
			</div>
		</div>
	);
}
