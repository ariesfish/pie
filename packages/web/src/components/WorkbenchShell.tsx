import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { RefreshCw } from "lucide-react";
import {
	hasVisibleBuiltinBlock,
	normalizeShortcut,
	type BuiltinBlockKind,
	type ModelRef,
	type SessionListItem,
	type ThinkingLevel,
} from "@pie/protocol";

import { DesktopLayoutRenderer } from "../layout/DesktopLayoutRenderer";
import { isEscapeShortcutEvent } from "../layout/mod-bridge";
import { isEditableElement } from "../lib/dom";
import type { ParsedSlashInput } from "../lib/slash-commands";
import { subscribeDaemonEvents, useDaemonStore } from "../stores/daemon-store";
import { useLayoutStore } from "../stores/layout-store";
import { useSessionStore } from "../stores/session-store";
import { useShellUiStore } from "../stores/shell-ui-store";
import { useTabsStore, type TabItem } from "../stores/tabs-store";
import { isThemeId } from "../styles/themes";
import { ChangesView } from "./ChangesView";
import { CockpitView } from "./CockpitView";
import { CommandPalette } from "./CommandPalette";
import { FileEditorView } from "./FileEditorView";
import {
	ActivityInspectorPanel,
	FilesInspectorPanel,
	GitInspectorPanel,
	Inspector,
	PackagesInspectorPanel,
	TreeInspectorPanel,
	UsageInspectorPanel,
} from "./Inspector";
import { LaunchpadView } from "./LaunchpadView";
import { SettingsModal } from "./SettingsModal";
import { Sidebar } from "./Sidebar";
import { TabBar } from "./TabBar";
import { TopBar } from "./TopBar";

function eventToShortcut(ev: KeyboardEvent): string | null {
	const parts: string[] = [];
	if (ev.ctrlKey) parts.push("ctrl");
	if (ev.altKey) parts.push("alt");
	if (ev.shiftKey) parts.push("shift");
	if (ev.metaKey) parts.push("meta");
	const key = ev.key.toLowerCase();
	if (["control", "alt", "shift", "meta"].includes(key)) return null;
	parts.push(key);
	return normalizeShortcut(parts.join("+"));
}

export function WorkbenchShell() {
	const { t } = useTranslation();
	const inspectorOpen = useShellUiStore((s) => s.inspectorOpen);
	const [paletteOpen, setPaletteOpen] = useState(false);
	const [settingsOpen, setSettingsOpen] = useState(false);

	const status = useDaemonStore((s) => s.status);
	const conn = useDaemonStore((s) => s.conn);
	const error = useDaemonStore((s) => s.error);
	const wsUrl = useDaemonStore((s) => s.wsUrl);
	const token = useDaemonStore((s) => s.token);
	const activeWorkspaceId = useDaemonStore((s) => s.activeWorkspaceId);
	const activeWorkspaceName = useDaemonStore((s) => s.activeWorkspaceName);
	const selectWorkspace = useDaemonStore((s) => s.selectWorkspace);
	const createSession = useDaemonStore((s) => s.createSession);
	const renameSession = useDaemonStore((s) => s.renameSession);
	const refreshModels = useDaemonStore((s) => s.refreshModels);
	const refreshCommands = useDaemonStore((s) => s.refreshCommands);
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

	const activeSessionId = useSessionStore((s) => s.activeSessionId);
	const attachSession = useSessionStore((s) => s.attachSession);
	const detachCurrent = useSessionStore((s) => s.detachCurrent);
	const setModel = useSessionStore((s) => s.setModel);
	const setThinkingLevel = useSessionStore((s) => s.setThinkingLevel);
	const clearQueues = useSessionStore((s) => s.clearQueues);
	const sendPrompt = useSessionStore((s) => s.sendPrompt);
	const setStatusNotice = useSessionStore((s) => s.setStatusNotice);

	const activeLayoutId = useLayoutStore((s) => s.activeLayoutId);
	const activeDocument = useLayoutStore((s) => s.activeDocument);
	const layoutInteraction = useLayoutStore((s) => s.interaction);
	const layoutDiagnostics = useLayoutStore((s) => s.diagnostics);
	const loadWorkspaceUi = useLayoutStore((s) => s.loadWorkspaceUi);
	const selectLayout = useLayoutStore((s) => s.selectLayout);
	const handleUiChanged = useLayoutStore((s) => s.handleUiChanged);
	const escapeToCoding = useLayoutStore((s) => s.escapeToCoding);
	const toggleNodeHidden = useLayoutStore((s) => s.toggleNodeHidden);
	const resizeNode = useLayoutStore((s) => s.resizeNode);
	const setStackActive = useLayoutStore((s) => s.setStackActive);

	const activeTab = tabs.find((tab) => tab.id === activeTabId) ?? null;

	// Ensure at least one Launchpad tab is open once a workspace is selected.
	useEffect(() => {
		if (tabs.length === 0 && activeWorkspaceId) {
			openLaunchpadTab(activeWorkspaceId, activeWorkspaceName ?? activeWorkspaceId);
		}
	}, [tabs.length, activeWorkspaceId, activeWorkspaceName, openLaunchpadTab]);

	// Load daemon-hosted layouts, Mods, and shared UI state whenever workspace connects.
	useEffect(() => {
		if (!conn || !activeWorkspaceId) return;
		void loadWorkspaceUi(conn, activeWorkspaceId);
	}, [conn, activeWorkspaceId, loadWorkspaceUi]);

	// Live hot-reload layouts, Mods, bindings, and shared state on daemon `ui.changed`.
	useEffect(() => {
		if (!conn || !activeWorkspaceId) return;
		return subscribeDaemonEvents((ev) => {
			if (ev.ev === "ui.changed") {
				void handleUiChanged(conn, activeWorkspaceId, ev.data);
			}
		});
	}, [conn, activeWorkspaceId, handleUiChanged]);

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
			const sid = activeTab.sessionId;
			const ws = activeTab.workspaceId;
			void attachSession(conn, {
				sessionId: sid,
				workspaceId: ws,
				path: activeTab.sessionPath,
			}).then((ok) => {
				if (!ok) return;
				void refreshModels(ws, sid);
				void refreshCommands(sid);
			});
		} else {
			void detachCurrent(conn);
		}
	}, [
		conn,
		activeTab?.id,
		activeTab?.kind,
		activeTab?.sessionId,
		activeTab?.sessionPath,
		activeTab?.workspaceId,
		refreshModels,
		refreshCommands,
	]);

	// Global Cmd/Ctrl+K (Command Palette), Cmd/Ctrl+, (Settings),
	// capture-phase unbindable Ctrl+Alt+Shift+Escape recovery, and layout keybindings.
	useEffect(() => {
		const onKeyDownCapture = (ev: KeyboardEvent) => {
			if (isEscapeShortcutEvent(ev)) {
				ev.preventDefault();
				ev.stopPropagation();
				void escapeToCoding(conn, activeWorkspaceId);
				return;
			}

			if ((ev.metaKey || ev.ctrlKey) && !ev.altKey && !ev.shiftKey) {
				const lower = ev.key.toLowerCase();
				if (lower === "k") {
					ev.preventDefault();
					setSettingsOpen(false);
					setPaletteOpen((v) => !v);
					return;
				}
				if (lower === ",") {
					ev.preventDefault();
					setPaletteOpen(false);
					setSettingsOpen((v) => !v);
					return;
				}
			}

			if (isEditableElement(ev.target)) return;
			const keys = activeDocument.keys;
			if (!keys) return;
			const shortcut = eventToShortcut(ev);
			if (!shortcut) return;
			for (const [rawCombo, action] of Object.entries(keys)) {
				if (normalizeShortcut(rawCombo) === shortcut) {
					ev.preventDefault();
					if (action.startsWith("layout.toggle:")) {
						toggleNodeHidden(action.slice("layout.toggle:".length));
					} else if (action.startsWith("layout.select:") && conn && activeWorkspaceId) {
						void selectLayout(conn, activeWorkspaceId, action.slice("layout.select:".length));
					} else if (action === "layout.reset") {
						void escapeToCoding(conn, activeWorkspaceId);
					}
					return;
				}
			}
		};

		window.addEventListener("keydown", onKeyDownCapture, true);
		return () => window.removeEventListener("keydown", onKeyDownCapture, true);
	}, [conn, activeWorkspaceId, activeDocument.keys, escapeToCoding, toggleNodeHidden, selectLayout]);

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
		(workspaceId: string, workspaceName: string) => {
			if (workspaceId !== activeWorkspaceId) {
				void selectWorkspace(workspaceId);
			}
			// Open a Launchpad tab first instead of creating empty 0-message sessions prematurely;
			// the real daemon session is created lazily on first prompt / mission card click.
			openLaunchpadTab(workspaceId, workspaceName);
		},
		[activeWorkspaceId, selectWorkspace, openLaunchpadTab],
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

	const handleSelectLayout = useCallback(
		(layoutId: string) => {
			if (!conn || !activeWorkspaceId) return;
			void selectLayout(conn, activeWorkspaceId, layoutId);
		},
		[conn, activeWorkspaceId, selectLayout],
	);

	const handleEscapeLayout = useCallback(() => {
		void escapeToCoding(conn, activeWorkspaceId);
	}, [conn, activeWorkspaceId, escapeToCoding]);

	const handleRunHostCommand = useCallback(
		async (command: string, args: Record<string, unknown>) => {
			if (command === "layout.toggle" && typeof args.nodeId === "string") {
				toggleNodeHidden(args.nodeId);
				return { ok: true };
			}
			if (
				(command === "layout.select" || command === "layout.switch") &&
				typeof (args.layoutId ?? args.id) === "string" &&
				conn &&
				activeWorkspaceId
			) {
				await selectLayout(conn, activeWorkspaceId, String(args.layoutId ?? args.id));
				return { ok: true };
			}
			if (
				command === "layout.resize" &&
				typeof args.nodeId === "string" &&
				typeof args.px === "number"
			) {
				resizeNode(args.nodeId, args.px);
				return { ok: true };
			}
			if (command === "layout.reset") {
				await escapeToCoding(conn, activeWorkspaceId);
				return { ok: true };
			}
			if (command === "ui.sampleExtension.install" && conn && activeWorkspaceId) {
				const id = typeof args.id === "string" ? args.id : "";
				return conn.request("ui.sampleExtension.install", {
					workspaceId: activeWorkspaceId,
					id,
				});
			}
			if (command === "session.prompt" && typeof args.message === "string" && conn && activeSessionId) {
				await sendPrompt(conn, args.message);
				return { ok: true };
			}
			throw new Error(`Unhandled host command "${command}"`);
		},
		[
			conn,
			activeWorkspaceId,
			activeSessionId,
			toggleNodeHidden,
			selectLayout,
			resizeNode,
			escapeToCoding,
			sendPrompt,
		],
	);

	const openCommandPalette = useCallback(() => {
		setSettingsOpen(false);
		setPaletteOpen(true);
	}, []);

	const openSettings = useCallback(() => {
		setPaletteOpen(false);
		setSettingsOpen(true);
	}, []);

	const handleSlashCommand = useCallback(
		async (parsed: ParsedSlashInput): Promise<boolean> => {
			const daemon = useDaemonStore.getState();
			const session = useSessionStore.getState();
			const ws = session.activeWorkspaceId ?? daemon.activeWorkspaceId;
			const wsModels = ws ? daemon.modelsByWorkspace[ws] : undefined;
			const models = wsModels && wsModels.length > 0 ? wsModels : daemon.globalModels;

			switch (parsed.name) {
				case "model": {
					const q = parsed.arg.toLowerCase();
					if (!q) {
						const sample = models
							.slice(0, 6)
							.map((m) => `${m.provider}/${m.id}`)
							.join(", ");
						setStatusNotice(
							t("cockpit.slashModelList", { count: models.length, sample: sample || "—" }),
						);
						return true;
					}
					const match = models.find(
						(m) =>
							`${m.provider}/${m.id}`.toLowerCase() === q ||
							m.id.toLowerCase() === q ||
							`${m.provider}/${m.id}`.toLowerCase().includes(q) ||
							(m.name ?? "").toLowerCase().includes(q),
					);
					if (!match) {
						const sample = models
							.slice(0, 5)
							.map((m) => `${m.provider}/${m.id}`)
							.join(", ");
						setStatusNotice(t("cockpit.slashModelNotFound", { query: parsed.arg, sample }));
						return true;
					}
					if (conn && session.activeSessionId) {
						await setModel(conn, match);
						setStatusNotice(
							t("cockpit.slashModelSwitched", { model: `${match.provider}/${match.id}` }),
						);
					}
					return true;
				}
				case "thinking": {
					const lvl = parsed.arg.toLowerCase() as ThinkingLevel;
					if (!["off", "minimal", "low", "medium", "high", "xhigh"].includes(lvl)) {
						setStatusNotice(t("cockpit.slashThinkingInvalid"));
						return true;
					}
					if (conn && session.activeSessionId) {
						await setThinkingLevel(conn, lvl);
						setStatusNotice(t("cockpit.slashThinkingSwitched", { level: lvl }));
					}
					return true;
				}
				case "compact": {
					if (conn && session.activeSessionId) {
						setStatusNotice(t("cockpit.slashCompacting"));
						await conn
							.request("compaction.run", {
								sessionId: session.activeSessionId,
								customInstructions: parsed.arg || undefined,
							})
							.catch((err) => {
								setStatusNotice(err instanceof Error ? err.message : String(err));
							});
					}
					return true;
				}
				case "new": {
					if (ws) {
						openLaunchpadTab(ws, daemon.activeWorkspaceName ?? ws);
					}
					return true;
				}
				case "rename": {
					if (session.activeSessionId) {
						await renameSession(session.activeSessionId, parsed.arg);
						setStatusNotice(t("cockpit.slashRenamed"));
					}
					return true;
				}
				case "clear": {
					if (conn && session.activeSessionId) {
						await clearQueues(conn);
						setStatusNotice(t("cockpit.slashQueueCleared"));
					}
					return true;
				}
				case "settings": {
					openSettings();
					return true;
				}
				case "theme": {
					const target = parsed.arg.trim();
					if (isThemeId(target)) {
						useShellUiStore.getState().setTheme(target);
						setStatusNotice(t("cockpit.slashThemeSwitched", { theme: target }));
					} else {
						setPaletteOpen(true);
					}
					return true;
				}
				case "layout": {
					const target = parsed.arg.trim();
					if (target && conn && ws) {
						await selectLayout(conn, ws, target);
						setStatusNotice(t("cockpit.slashLayoutSwitched", { layout: target }));
					} else {
						setPaletteOpen(true);
					}
					return true;
				}
				default:
					return false;
			}
		},
		[
			clearQueues,
			conn,
			openLaunchpadTab,
			openSettings,
			renameSession,
			selectLayout,
			setModel,
			setStatusNotice,
			setThinkingLevel,
			t,
		],
	);

	const renderStageContent = () => {
		if (activeTab?.kind === "session") return <CockpitView onSlashCommand={handleSlashCommand} />;
		if (activeTab?.kind === "file" && activeTab.filePath) {
			return (
				<FileEditorView
					key={`${activeTab.workspaceId}:${activeTab.filePath}`}
					workspaceId={activeTab.workspaceId}
					filePath={activeTab.filePath}
				/>
			);
		}
		if (activeTab?.kind === "changes") {
			return (
				<ChangesView
					key={`${activeTab.workspaceId}:${activeTab.diffPath ?? "*"}`}
					workspaceId={activeTab.workspaceId}
					diffPath={activeTab.diffPath}
				/>
			);
		}
		return (
			<LaunchpadView
				workspaceId={activeTab?.workspaceId ?? activeWorkspaceId}
				workspaceName={activeTab?.workspaceName ?? activeWorkspaceName}
				onLaunchPrompt={handleLaunchPrompt}
				onSlashCommand={handleSlashCommand}
			/>
		);
	};

	const renderBuiltin = (kind: BuiltinBlockKind) => {
		switch (kind) {
			case "workspace_header":
				return (
					<TopBar
						onOpenCommandPalette={openCommandPalette}
						onSelectLayout={handleSelectLayout}
						onEscapeLayout={handleEscapeLayout}
					/>
				);
			case "sidebar":
				return (
					<Sidebar
						onOpenSession={handleOpenSession}
						onNewSession={(ws, name) => void handleNewSession(ws, name)}
						onOpenSettings={openSettings}
					/>
				);
			case "split_workspace":
				return (
					<main className="stage" data-testid="web-stage">
						<TabBar
							onSelectTab={handleSelectTab}
							onCloseTab={handleCloseTab}
							onNewTab={handleNewTab}
						/>
						{renderStageContent()}
					</main>
				);
			case "session":
				return activeSessionId ? (
					<CockpitView onSlashCommand={handleSlashCommand} />
				) : (
					<LaunchpadView
						workspaceId={activeTab?.workspaceId ?? activeWorkspaceId}
						workspaceName={activeTab?.workspaceName ?? activeWorkspaceName}
						onLaunchPrompt={handleLaunchPrompt}
						onSlashCommand={handleSlashCommand}
					/>
				);
			case "files":
				return activeTab?.filePath && activeWorkspaceId ? (
					<FileEditorView workspaceId={activeWorkspaceId} filePath={activeTab.filePath} />
				) : (
					<div className="insp-body">
						<FilesInspectorPanel onOpenFile={handleOpenFile} />
					</div>
				);
			case "changes":
				return activeWorkspaceId ? (
					<ChangesView workspaceId={activeWorkspaceId} />
				) : null;
			case "explorer_files":
				return (
					<div className="insp-body">
						<FilesInspectorPanel onOpenFile={handleOpenFile} />
					</div>
				);
			case "explorer_changes":
				return (
					<div className="insp-body">
						<GitInspectorPanel onOpenChanges={handleOpenChanges} />
					</div>
				);
			case "explorer_history":
				return (
					<div className="insp-body">
						<TreeInspectorPanel onOpenForkedSession={handleOpenForkedSession} />
					</div>
				);
			case "explorer_resources":
				return (
					<div className="insp-body">
						<PackagesInspectorPanel />
					</div>
				);
			case "explorer_usage":
				return (
					<div className="insp-body">
						<UsageInspectorPanel />
					</div>
				);
			case "explorer_activity":
				return (
					<div className="insp-body">
						<ActivityInspectorPanel />
					</div>
				);
			case "widgets":
				return (
					<div className="insp-body">
						<UsageInspectorPanel />
					</div>
				);
		}
	};

	const showReconnectBanner =
		status === "disconnected" || status === "failed" || status === "connecting";

	const bannerMessage =
		status === "connecting"
			? t("banner.reconnecting")
			: status === "failed" && error
				? t("banner.failed", { reason: error })
				: t("banner.disconnected");

	const useCustomLayout = activeLayoutId !== "coding";
	const customHasHeader =
		useCustomLayout &&
		hasVisibleBuiltinBlock(activeDocument, layoutInteraction, ["workspace_header"]);

	return (
		<div className="app-shell" data-testid="web-workbench">
			{!customHasHeader ? (
				<TopBar
					onOpenCommandPalette={openCommandPalette}
					onSelectLayout={handleSelectLayout}
					onEscapeLayout={handleEscapeLayout}
				/>
			) : null}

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

			{layoutDiagnostics.length > 0 ? (
				<div className="banner-strip warn" role="alert" data-testid="layout-diagnostics-banner">
					<span>
						{t("layout.diagnosticsBanner", {
							message: layoutDiagnostics.map((d) => `${d.id}: ${d.message}`).join(" · "),
						})}
					</span>
					{useCustomLayout ? (
						<button
							type="button"
							className="btn btn-sec"
							onClick={handleEscapeLayout}
						>
							{t("layout.escapeReset")}
						</button>
					) : null}
				</div>
			) : null}

			{useCustomLayout ? (
				<DesktopLayoutRenderer
					document={activeDocument}
					interaction={layoutInteraction}
					renderBuiltin={renderBuiltin}
					onResizeNode={resizeNode}
					onSelectStackChild={setStackActive}
					onRunHostCommand={handleRunHostCommand}
				/>
			) : (
				<div className="workbench">
					<Sidebar
						onOpenSession={handleOpenSession}
						onNewSession={(ws, name) => void handleNewSession(ws, name)}
						onOpenSettings={openSettings}
					/>

					<main className="stage" data-testid="web-stage">
						<TabBar
							onSelectTab={handleSelectTab}
							onCloseTab={handleCloseTab}
							onNewTab={handleNewTab}
						/>
						{renderStageContent()}
					</main>

					{inspectorOpen ? (
						<Inspector
							onOpenFile={handleOpenFile}
							onOpenChanges={handleOpenChanges}
							onOpenForkedSession={handleOpenForkedSession}
						/>
					) : null}
				</div>
			)}

			<CommandPalette
				open={paletteOpen}
				onClose={() => setPaletteOpen(false)}
				onNewSession={(ws, name) => void handleNewSession(ws, name)}
				onOpenSession={handleOpenSession}
				onSelectLayout={handleSelectLayout}
				onEscapeLayout={handleEscapeLayout}
				onOpenSettings={openSettings}
			/>

			<SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
		</div>
	);
}
