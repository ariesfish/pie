import { useTranslation } from "react-i18next";
import { RefreshCw, Search } from "lucide-react";

import { useDaemonStore } from "../stores/daemon-store";
import { useShellUiStore, type InspectorMode } from "../stores/shell-ui-store";
import { TopBar } from "./TopBar";

const INSPECTOR_MODES: readonly InspectorMode[] = [
	"files",
	"changes",
	"history",
	"resources",
	"usage",
	"activity",
];

export function WorkbenchShell() {
	const { t } = useTranslation();
	const inspectorOpen = useShellUiStore((s) => s.inspectorOpen);
	const inspectorMode = useShellUiStore((s) => s.inspectorMode);
	const setInspectorMode = useShellUiStore((s) => s.setInspectorMode);

	const status = useDaemonStore((s) => s.status);
	const error = useDaemonStore((s) => s.error);
	const wsUrl = useDaemonStore((s) => s.wsUrl);
	const token = useDaemonStore((s) => s.token);
	const piVersion = useDaemonStore((s) => s.piVersion);
	const workspaces = useDaemonStore((s) => s.workspaces);
	const activeWorkspaceId = useDaemonStore((s) => s.activeWorkspaceId);
	const selectWorkspace = useDaemonStore((s) => s.selectWorkspace);
	const connect = useDaemonStore((s) => s.connect);
	const disconnect = useDaemonStore((s) => s.disconnect);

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
				<aside className="sidebar" data-testid="web-sidebar">
					<div className="side-search">
						<div className="search-box">
							<Search size={13} strokeWidth={1.6} />
							<input
								type="text"
								aria-label={t("sidebar.searchPlaceholder")}
								placeholder={t("sidebar.searchPlaceholder")}
								readOnly
							/>
							<span className="kbd-hint mono">/</span>
						</div>
					</div>

					<div className="side-section">
						<span>{t("sidebar.workspaces")}</span>
					</div>

					<div className="side-list">
						{workspaces.length === 0 ? (
							<div className="side-empty">{t("sidebar.noWorkspaces")}</div>
						) : (
							workspaces.map((ws) => {
								const active = ws.path === activeWorkspaceId;
								return (
									<button
										key={ws.path}
										type="button"
										aria-current={active ? "page" : undefined}
										className={`menu-item${active ? " active" : ""}`}
										onClick={() => void selectWorkspace(ws.path)}
									>
										<span className="menu-item-left">
											<span className={active ? "pulse-dot" : "pulse-dot idle"} />
											<span>{ws.name}</span>
										</span>
									</button>
								);
							})
						)}
						<div className="side-hint">{t("sidebar.emptyHint")}</div>
					</div>

					<div className="side-footer">
						<span>{t("sidebar.settingsShortcut")}</span>
						<span className="mono">{piVersion ? `Pi ${piVersion}` : "Pi"}</span>
					</div>
				</aside>

				<main className="stage" data-testid="web-stage">
					<div className="tab-strip">
						<div className="tab-pill">
							<span className="pulse-dot ok" />
							<span>{t("stage.tabPlaceholder")}</span>
						</div>
					</div>

					<div className="dot-canvas dot-bg">
						<div className="empty-card">
							<span className="meta-pill mono">
								<span className="pulse-dot ok" />
								<span>{wsUrl ?? "ws://127.0.0.1:8760"}</span>
							</span>
							<h2>{t("stage.readyTitle")}</h2>
							<p>
								{t("stage.readyBody", {
									daemon: wsUrl ?? "daemon",
									piVersion: piVersion ?? "—",
								})}
							</p>
							<p className="mono empty-card-meta">
								{activeWorkspaceId
									? t("stage.workspaceLine", { workspace: activeWorkspaceId })
									: t("stage.noWorkspaceLine")}
							</p>
						</div>
					</div>
				</main>

				{inspectorOpen ? (
					<aside className="inspector" data-testid="web-inspector">
						<div className="insp-head">
							<span>{t("inspector.title")}</span>
							<span className="mono insp-subtitle">{t("inspector.subtitle")}</span>
						</div>
						<div className="insp-seg mono" role="tablist" aria-label={t("inspector.tablistLabel")}>
							{INSPECTOR_MODES.map((mode) => (
								<button
									key={mode}
									id={`insp-tab-${mode}`}
									type="button"
									role="tab"
									aria-selected={inspectorMode === mode}
									aria-controls={`insp-panel-${mode}`}
									className={`seg-btn${inspectorMode === mode ? " active" : ""}`}
									onClick={() => setInspectorMode(mode)}
								>
									{t(`inspector.modes.${mode}`)}
								</button>
							))}
						</div>
						<div
							id={`insp-panel-${inspectorMode}`}
							role="tabpanel"
							aria-labelledby={`insp-tab-${inspectorMode}`}
							className="insp-body"
						>
							<div className="insp-placeholder">
								{t("inspector.placeholder", {
									mode: t(`inspector.modes.${inspectorMode}`),
								})}
							</div>
						</div>
					</aside>
				) : null}
			</div>
		</div>
	);
}
