import { useEffect, useRef, useState, type FormEvent, type MouseEvent as ReactMouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { FolderPlus, MoreHorizontal, Plus, Search } from "lucide-react";
import type { SessionListItem } from "@pie/protocol";

import { isEditableElement } from "../lib/dom";
import { useDaemonStore } from "../stores/daemon-store";
import { useSessionStore } from "../stores/session-store";
import { useTabsStore } from "../stores/tabs-store";

export interface SidebarProps {
	onOpenSession: (workspaceId: string, workspaceName: string, item: SessionListItem) => void;
	onNewSession: (workspaceId: string, workspaceName: string) => void;
	onOpenSettings?: () => void;
}

interface ContextMenuState {
	x: number;
	y: number;
	session: SessionListItem;
}

export function Sidebar({ onOpenSession, onNewSession, onOpenSettings }: SidebarProps) {
	const { t } = useTranslation();
	const workspaces = useDaemonStore((s) => s.workspaces);
	const activeWorkspaceId = useDaemonStore((s) => s.activeWorkspaceId);
	const sessionsByWorkspace = useDaemonStore((s) => s.sessionsByWorkspace);
	const piVersion = useDaemonStore((s) => s.piVersion);
	const selectWorkspace = useDaemonStore((s) => s.selectWorkspace);
	const renameSession = useDaemonStore((s) => s.renameSession);

	const activeSessionId = useSessionStore((s) => s.activeSessionId);
	const sessionStatuses = useSessionStore((s) => s.sessionStatuses);
	const activeTabId = useTabsStore((s) => s.activeTabId);

	const [query, setQuery] = useState("");
	const [addingWorkspace, setAddingWorkspace] = useState(false);
	const [newWorkspacePath, setNewWorkspacePath] = useState("");
	const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
	const [renamingId, setRenamingId] = useState<string | null>(null);
	const [renameDraft, setRenameDraft] = useState("");

	const searchRef = useRef<HTMLInputElement | null>(null);
	const renameSubmittedRef = useRef(false);

	const formatRelativeTime = (iso: string): string => {
		const ts = Date.parse(iso);
		if (!Number.isFinite(ts) || ts < 946684800000) return "";
		const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
		if (sec < 60) return t("sidebar.timeNow");
		if (sec < 3600) return t("sidebar.timeMin", { count: Math.floor(sec / 60) });
		if (sec < 86400) return t("sidebar.timeHour", { count: Math.floor(sec / 3600) });
		return t("sidebar.timeDay", { count: Math.floor(sec / 86400) });
	};

	useEffect(() => {
		const onKeyDown = (ev: KeyboardEvent) => {
			if (ev.key === "/" && !ev.metaKey && !ev.ctrlKey && !ev.altKey && !isEditableElement(ev.target)) {
				ev.preventDefault();
				searchRef.current?.focus();
			} else if (ev.key === "Escape") {
				setContextMenu(null);
				setRenamingId(null);
			}
		};
		const onMouseDown = () => setContextMenu(null);
		window.addEventListener("keydown", onKeyDown);
		window.addEventListener("mousedown", onMouseDown);
		return () => {
			window.removeEventListener("keydown", onKeyDown);
			window.removeEventListener("mousedown", onMouseDown);
		};
	}, []);

	const handleAddWorkspace = async (ev: FormEvent) => {
		ev.preventDefault();
		const path = newWorkspacePath.trim();
		if (!path) return;
		await selectWorkspace(path);
		setNewWorkspacePath("");
		setAddingWorkspace(false);
	};

	const openMenuAt = (x: number, y: number, session: SessionListItem) => {
		setContextMenu({
			x: Math.min(x, window.innerWidth - 200),
			y: Math.min(y, window.innerHeight - 100),
			session,
		});
	};

	const handleContextMenu = (ev: ReactMouseEvent, session: SessionListItem) => {
		ev.preventDefault();
		openMenuAt(ev.clientX, ev.clientY, session);
	};

	const startRename = (session: SessionListItem) => {
		renameSubmittedRef.current = false;
		setRenamingId(session.sessionId);
		setRenameDraft(session.name ?? "");
		setContextMenu(null);
	};

	const submitRename = async (sessionId: string) => {
		if (renameSubmittedRef.current) return;
		renameSubmittedRef.current = true;
		const trimmed = renameDraft.trim();
		setRenamingId(null);
		await renameSession(sessionId, trimmed);
	};

	const needle = query.trim().toLowerCase();

	return (
		<aside className="sidebar" data-testid="web-sidebar">
			<div className="side-search">
				<div className="search-box">
					<Search size={13} strokeWidth={1.6} />
					<input
						ref={searchRef}
						type="text"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						aria-label={t("sidebar.searchPlaceholder")}
						placeholder={t("sidebar.searchPlaceholder")}
						data-testid="sidebar-search"
					/>
					<span className="kbd-hint mono">/</span>
				</div>
			</div>

			<div className="side-section">
				<span>{t("sidebar.workspaces")}</span>
				<button
					type="button"
					className="icon-btn"
					aria-label={t("sidebar.addWorkspace")}
					title={t("sidebar.addWorkspace")}
					data-testid="add-workspace-btn"
					onClick={() => setAddingWorkspace((v) => !v)}
				>
					<FolderPlus size={14} strokeWidth={1.6} />
				</button>
			</div>

			{addingWorkspace ? (
				<form className="inline-add-ws" onSubmit={(e) => void handleAddWorkspace(e)}>
					<input
						type="text"
						className="mono"
						value={newWorkspacePath}
						onChange={(e) => setNewWorkspacePath(e.target.value)}
						placeholder={t("sidebar.workspacePathPlaceholder")}
						aria-label={t("sidebar.addWorkspace")}
						data-testid="add-workspace-input"
						autoFocus
					/>
					<div className="inline-add-actions">
						<button
							type="button"
							className="btn btn-sec"
							onClick={() => {
								setAddingWorkspace(false);
								setNewWorkspacePath("");
							}}
						>
							{t("common.cancel")}
						</button>
						<button type="submit" className="btn btn-accent" data-testid="add-workspace-submit">
							{t("common.add")}
						</button>
					</div>
				</form>
			) : null}

			<div className="side-list">
				{workspaces.length === 0 ? (
					<div className="side-empty">{t("sidebar.noWorkspaces")}</div>
				) : (
					workspaces.map((ws) => {
						const isActiveWs = ws.path === activeWorkspaceId;
						const allSessions = sessionsByWorkspace[ws.path] ?? [];
						const filtered = needle
							? allSessions.filter((item) => {
									const label = (item.name || item.firstMessage || item.sessionId).toLowerCase();
									return label.includes(needle) || ws.name.toLowerCase().includes(needle);
								})
							: allSessions;

						return (
							<div key={ws.path} className="ws-group" data-testid={`workspace-group-${ws.name}`}>
								<div className={`ws-row${isActiveWs ? " active" : ""}`}>
									<button
										type="button"
										className="ws-row-btn"
										aria-current={isActiveWs ? "page" : undefined}
										onClick={() => void selectWorkspace(ws.path)}
										title={ws.path}
									>
										<span className="ws-icon mono">{ws.name.slice(0, 1).toUpperCase()}</span>
										<span className="ws-row-name">{ws.name}</span>
									</button>
									<button
										type="button"
										className="icon-btn"
										aria-label={`${t("sidebar.newSession")} (${ws.name})`}
										title={t("sidebar.newSession")}
										data-testid={`new-session-${ws.name}`}
										onClick={() => onNewSession(ws.path, ws.name)}
									>
										<Plus size={14} strokeWidth={1.7} />
									</button>
								</div>

								{filtered.length === 0 ? (
									<div className="side-empty" style={{ paddingLeft: 14 }}>
										{t("sidebar.noSessions")}
									</div>
								) : (
									filtered.map((item) => {
										const isActive =
											item.sessionId === activeSessionId &&
											activeTabId === `session:${item.sessionId}`;
										// Daemon sets `item.pending` for active streaming runs.
										const dotStatus =
											sessionStatuses[item.sessionId] ?? (item.pending ? "running" : "idle");
										const dotClass =
											dotStatus === "running"
												? "pulse-dot"
												: dotStatus === "pending"
													? "pulse-dot warn"
													: "pulse-dot idle";
										const title =
											item.name?.trim() ||
											item.firstMessage?.trim() ||
											t("sidebar.untitledSession");

										if (renamingId === item.sessionId) {
											return (
												<form
													key={item.sessionId}
													className="rename-bar"
													onSubmit={(e) => {
														e.preventDefault();
														void submitRename(item.sessionId);
													}}
												>
													<input
														type="text"
														value={renameDraft}
														onChange={(e) => setRenameDraft(e.target.value)}
														aria-label={t("sidebar.renameSession")}
														placeholder={t("sidebar.renamePlaceholder")}
														autoFocus
														onBlur={() => void submitRename(item.sessionId)}
													/>
												</form>
											);
										}

										return (
											<div
												key={item.sessionId}
												className={`sess-row-wrap${isActive ? " active" : ""}`}
												onContextMenu={(e) => handleContextMenu(e, item)}
											>
												<button
													type="button"
													className="sess-row"
													aria-current={isActive ? "true" : undefined}
													data-testid={`session-row-${item.sessionId}`}
													onClick={() => onOpenSession(ws.path, ws.name, item)}
													title={title}
												>
													<span className={dotClass} aria-hidden="true" />
													<span className="sess-title">{title}</span>
													<span className="sess-time mono">{formatRelativeTime(item.modified)}</span>
												</button>
												<button
													type="button"
													className="sess-menu-btn"
													aria-label={t("sidebar.sessionActions", { title })}
													onClick={(e) => {
														e.stopPropagation();
														const rect = e.currentTarget.getBoundingClientRect();
														openMenuAt(rect.left, rect.bottom + 4, item);
													}}
												>
													<MoreHorizontal size={13} />
												</button>
											</div>
										);
									})
								)}
							</div>
						);
					})
				)}
			</div>

			{contextMenu ? (
				<div
					className="context-menu"
					style={{ left: contextMenu.x, top: contextMenu.y }}
					role="menu"
					onMouseDown={(e) => e.stopPropagation()}
				>
					<button
						type="button"
						role="menuitem"
						className="menu-item"
						onClick={() => startRename(contextMenu.session)}
					>
						<span>{t("sidebar.renameSession")}</span>
					</button>
					<button
						type="button"
						role="menuitem"
						className="menu-item"
						onClick={() => {
							const id = contextMenu.session.sessionId;
							setContextMenu(null);
							void renameSession(id, "");
						}}
					>
						<span>{t("sidebar.clearSessionName")}</span>
					</button>
				</div>
			) : null}

			<div className="side-footer">
				<button
					type="button"
					className="hdr-chip"
					style={{ height: 24, padding: "0 8px", fontSize: 12 }}
					onClick={onOpenSettings}
					disabled={!onOpenSettings}
				>
					<span>{t("sidebar.settingsShortcut")}</span>
				</button>
				<span className="mono">{piVersion ? `Pi ${piVersion}` : "Pi"}</span>
			</div>
		</aside>
	);
}
