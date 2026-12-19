import { useTranslation } from "react-i18next";
import { FileCode2, GitCompare, Plus, Rocket, X } from "lucide-react";

import { useSessionStore } from "../stores/session-store";
import { useTabsStore, type TabItem } from "../stores/tabs-store";

export interface TabBarProps {
	onSelectTab: (tab: TabItem) => void;
	onCloseTab: (tabId: string) => void;
	onNewTab: () => void;
}

export function TabBar({ onSelectTab, onCloseTab, onNewTab }: TabBarProps) {
	const { t } = useTranslation();
	const tabs = useTabsStore((s) => s.tabs);
	const activeTabId = useTabsStore((s) => s.activeTabId);
	const sessionStatuses = useSessionStore((s) => s.sessionStatuses);

	const distinctWorkspaces = new Set(tabs.map((tab) => tab.workspaceId)).size;

	return (
		<div className="tab-strip" data-testid="web-tab-strip">
			<div className="tabs" role="tablist" aria-label={t("tabs.openTabs")}>
				{tabs.map((tab) => {
					const active = tab.id === activeTabId;
					const dotStatus = tab.sessionId ? sessionStatuses[tab.sessionId] ?? "idle" : "idle";
					const dotClass =
						dotStatus === "running"
							? "pulse-dot"
							: dotStatus === "pending"
								? "pulse-dot warn"
								: active
									? "pulse-dot ok"
									: "pulse-dot idle";

					return (
						<div
							key={tab.id}
							className={`tab-item${active ? " active" : ""}`}
							data-testid={`tab-${tab.id}`}
						>
							<button
								type="button"
								role="tab"
								aria-selected={active}
								className="tab-select"
								onClick={() => onSelectTab(tab)}
								title={`${tab.workspaceName} — ${tab.title}`}
							>
								{tab.kind === "session" ? (
									<span className={dotClass} aria-hidden="true" />
								) : tab.kind === "file" ? (
									<FileCode2 size={13} strokeWidth={1.6} aria-hidden="true" />
								) : tab.kind === "changes" ? (
									<GitCompare size={13} strokeWidth={1.6} aria-hidden="true" />
								) : (
									<Rocket size={13} strokeWidth={1.6} aria-hidden="true" />
								)}

								{distinctWorkspaces > 1 ? (
									<span className="tab-ws-badge mono">{tab.workspaceName}</span>
								) : null}

								<span className="tab-label">{tab.title}</span>
							</button>

							<button
								type="button"
								className="tab-close"
								aria-label={t("tabs.closeTab", { title: tab.title })}
								onClick={() => onCloseTab(tab.id)}
							>
								<X size={12} strokeWidth={1.8} />
							</button>
						</div>
					);
				})}
			</div>

			<button
				type="button"
				className="tab-plus"
				aria-label={t("tabs.newTab")}
				title={t("tabs.newTab")}
				data-testid="new-tab-btn"
				onClick={onNewTab}
			>
				<Plus size={15} strokeWidth={1.7} />
			</button>
		</div>
	);
}
