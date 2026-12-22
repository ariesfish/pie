import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import {
	Command,
	Folder,
	Layers,
	MessageSquare,
	PanelRight,
	Search,
} from "lucide-react";
import type { SessionListItem } from "@pie/protocol";

import { setWebLocale } from "../i18n/index";
import { filterPaletteItems, type PaletteGroup, type PaletteItem } from "../lib/command-palette";
import { useDaemonStore } from "../stores/daemon-store";
import { useLayoutStore } from "../stores/layout-store";
import { useShellUiStore, type InspectorMode } from "../stores/shell-ui-store";
import { THEME_LIST } from "../styles/themes";

export interface CommandPaletteProps {
	open: boolean;
	onClose: () => void;
	onNewSession: (workspaceId: string, workspaceName: string) => void;
	onOpenSession: (workspaceId: string, workspaceName: string, item: SessionListItem) => void;
	onSelectLayout: (layoutId: string) => void;
	onEscapeLayout: () => void;
	onOpenSettings: () => void;
}

const INSPECTOR_MODES: readonly InspectorMode[] = [
	"files",
	"changes",
	"history",
	"resources",
	"usage",
	"activity",
];

const GROUP_ORDER: readonly PaletteGroup[] = [
	"actions",
	"themes",
	"layouts",
	"inspector",
	"workspaces",
	"sessions",
];

export function CommandPalette({
	open,
	onClose,
	onNewSession,
	onOpenSession,
	onSelectLayout,
	onEscapeLayout,
	onOpenSettings,
}: CommandPaletteProps) {
	const { t, i18n } = useTranslation();
	const workspaces = useDaemonStore((s) => s.workspaces);
	const activeWorkspaceId = useDaemonStore((s) => s.activeWorkspaceId);
	const activeWorkspaceName = useDaemonStore((s) => s.activeWorkspaceName);
	const sessionsByWorkspace = useDaemonStore((s) => s.sessionsByWorkspace);
	const selectWorkspace = useDaemonStore((s) => s.selectWorkspace);

	const themeId = useShellUiStore((s) => s.theme);
	const setTheme = useShellUiStore((s) => s.setTheme);
	const setInspectorMode = useShellUiStore((s) => s.setInspectorMode);
	const expandReasoningByDefault = useShellUiStore((s) => s.expandReasoningByDefault);
	const setExpandReasoningByDefault = useShellUiStore((s) => s.setExpandReasoningByDefault);

	const layouts = useLayoutStore((s) => s.layouts);
	const activeLayoutId = useLayoutStore((s) => s.activeLayoutId);

	const [query, setQuery] = useState("");
	const [selectedIdx, setSelectedIdx] = useState(0);
	const inputRef = useRef<HTMLInputElement | null>(null);

	const allItems = useMemo<PaletteItem[]>(() => {
		const list: PaletteItem[] = [];

		// Actions
		if (activeWorkspaceId) {
			const wsName = activeWorkspaceName ?? activeWorkspaceId;
			list.push({
				id: "action:new-session",
				group: "actions",
				title: t("palette.newSession", { workspace: wsName }),
				keywords: "create new chat task session",
				run: () => onNewSession(activeWorkspaceId, wsName),
			});
		}
		list.push({
			id: "action:settings",
			group: "actions",
			title: t("palette.openSettings"),
			badge: "⌘,",
			keywords: "preferences config models theme language",
			run: onOpenSettings,
		});
		list.push({
			id: "action:toggle-reasoning-default",
			group: "actions",
			title: t("palette.toggleReasoningDefault", {
				next: expandReasoningByDefault
					? t("settings.general.reasoningCollapsed")
					: t("settings.general.reasoningExpanded"),
			}),
			keywords: "reasoning thinking collapse expand default",
			run: () => setExpandReasoningByDefault(!expandReasoningByDefault),
		});
		const nextLang = i18n.language === "zh-CN" ? "en" : "zh-CN";
		list.push({
			id: "action:toggle-lang",
			group: "actions",
			title: t("palette.switchLanguage", {
				lang: nextLang === "zh-CN" ? "中文 (zh-CN)" : "English (en)",
			}),
			keywords: "language locale i18n chinese english",
			run: () => setWebLocale(nextLang),
		});
		list.push({
			id: "action:reset-coding",
			group: "actions",
			title: t("palette.resetCoding"),
			badge: "Ctrl+Alt+Shift+Esc",
			keywords: "escape layout reset default coding",
			run: onEscapeLayout,
		});

		// 5 Themes
		for (const th of THEME_LIST) {
			list.push({
				id: `theme:${th.id}`,
				group: "themes",
				title: th.label,
				subtitle: th.styleName,
				keywords: `theme color ${th.mode} ${th.id} ${th.styleName} ${th.shortcut}`,
				badge: th.id === themeId ? t("palette.activeBadge") : th.shortcut,
				active: th.id === themeId,
				run: () => setTheme(th.id),
			});
		}

		// Layouts
		for (const layout of layouts) {
			list.push({
				id: `layout:${layout.id}`,
				group: "layouts",
				title: layout.name,
				subtitle: layout.id,
				keywords: `layout workspace ${layout.tier}`,
				badge: layout.id === activeLayoutId ? t("palette.activeBadge") : layout.tier,
				active: layout.id === activeLayoutId,
				run: () => onSelectLayout(layout.id),
			});
		}

		// Inspector 6 modes
		for (const mode of INSPECTOR_MODES) {
			list.push({
				id: `inspector:${mode}`,
				group: "inspector",
				title: t("palette.openInspectorMode", { mode: t(`inspector.modes.${mode}`) }),
				keywords: `inspector panel ${mode}`,
				run: () => setInspectorMode(mode),
			});
		}

		// Workspaces
		for (const ws of workspaces) {
			list.push({
				id: `workspace:${ws.path}`,
				group: "workspaces",
				title: ws.name,
				subtitle: ws.path,
				keywords: "workspace folder project repo",
				badge: ws.path === activeWorkspaceId ? t("palette.activeBadge") : undefined,
				active: ws.path === activeWorkspaceId,
				run: () => void selectWorkspace(ws.path),
			});
		}

		// Sessions across all workspaces
		for (const ws of workspaces) {
			const sessions = sessionsByWorkspace[ws.path] ?? [];
			for (const sess of sessions) {
				const title =
					sess.name?.trim() || sess.firstMessage?.trim() || t("sidebar.untitledSession");
				list.push({
					id: `session:${sess.sessionId}`,
					group: "sessions",
					title,
					subtitle: ws.name,
					keywords: `session chat ${sess.sessionId}`,
					run: () => onOpenSession(ws.path, ws.name, sess),
				});
			}
		}

		return list;
	}, [
		activeWorkspaceId,
		activeWorkspaceName,
		expandReasoningByDefault,
		i18n.language,
		layouts,
		activeLayoutId,
		onEscapeLayout,
		onNewSession,
		onOpenSession,
		onOpenSettings,
		onSelectLayout,
		selectWorkspace,
		sessionsByWorkspace,
		setExpandReasoningByDefault,
		setInspectorMode,
		setTheme,
		t,
		themeId,
		workspaces,
	]);

	const filtered = useMemo(() => filterPaletteItems(allItems, query), [allItems, query]);

	// Group in visual order so ArrowUp/ArrowDown and Enter match rendered rows 1:1.
	const groupedSections = useMemo(() => {
		const sections: Array<{ group: PaletteGroup; rows: PaletteItem[] }> = [];
		for (const group of GROUP_ORDER) {
			const rows = filtered.filter((item) => item.group === group);
			if (rows.length > 0) sections.push({ group, rows });
		}
		return sections;
	}, [filtered]);

	const orderedItems = useMemo(
		() => groupedSections.flatMap((s) => s.rows),
		[groupedSections],
	);

	const previousFocusRef = useRef<HTMLElement | null>(null);

	useEffect(() => {
		if (!open) return;
		previousFocusRef.current = document.activeElement as HTMLElement | null;
		setQuery("");
		setSelectedIdx(0);
		window.setTimeout(() => inputRef.current?.focus(), 0);
		return () => {
			previousFocusRef.current?.focus?.();
		};
	}, [open]);

	useEffect(() => {
		setSelectedIdx(0);
	}, [query]);

	if (!open) return null;

	const runItem = (item: PaletteItem) => {
		onClose();
		void item.run();
	};

	const handleKeyDown = (ev: ReactKeyboardEvent) => {
		if (ev.key === "Escape") {
			ev.preventDefault();
			onClose();
		} else if (ev.key === "ArrowDown") {
			ev.preventDefault();
			setSelectedIdx((i) => (orderedItems.length > 0 ? (i + 1) % orderedItems.length : 0));
		} else if (ev.key === "ArrowUp") {
			ev.preventDefault();
			setSelectedIdx((i) =>
				orderedItems.length > 0 ? (i - 1 + orderedItems.length) % orderedItems.length : 0,
			);
		} else if (ev.key === "Enter") {
			ev.preventDefault();
			const target = orderedItems[selectedIdx];
			if (target) runItem(target);
		}
	};

	const indexMap = new Map<string, number>();
	orderedItems.forEach((item, idx) => indexMap.set(item.id, idx));

	return (
		<div
			className="modal-backdrop"
			role="presentation"
			onMouseDown={(ev) => {
				if (ev.target === ev.currentTarget) onClose();
			}}
		>
			<div
				className="palette-dialog"
				role="dialog"
				aria-modal="true"
				aria-label={t("common.command")}
				data-testid="command-palette"
				onKeyDown={handleKeyDown}
			>
				<div className="palette-input-row">
					<Search size={15} strokeWidth={1.7} />
					<input
						ref={inputRef}
						type="text"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						placeholder={t("palette.placeholder")}
						aria-label={t("palette.placeholder")}
						data-testid="palette-input"
					/>
					<span className="kbd-hint mono">ESC</span>
				</div>

				<div className="palette-list" role="listbox">
					{orderedItems.length === 0 ? (
						<div className="side-empty" style={{ textAlign: "center", padding: 20 }}>
							{t("palette.empty")}
						</div>
					) : (
						groupedSections.map(({ group, rows }) => (
							<div key={group}>
								<div className="palette-group-label">{t(`palette.groups.${group}`)}</div>
								{rows.map((item) => {
									const flatIdx = indexMap.get(item.id) ?? 0;
									const isSelected = flatIdx === selectedIdx;
									const themeMatch =
										group === "themes"
											? THEME_LIST.find((th) => `theme:${th.id}` === item.id)
											: undefined;
									return (
										<button
											key={item.id}
											type="button"
											role="option"
											aria-selected={isSelected}
											data-testid={`palette-item-${item.id}`}
											className={`palette-row${isSelected ? " selected" : ""}`}
											onMouseEnter={() => setSelectedIdx(flatIdx)}
											onClick={() => runItem(item)}
										>
											<span className="palette-row-left">
												<span className="palette-row-icon" aria-hidden="true">
													{themeMatch ? (
														<span
															className="palette-theme-swatch"
															style={{
																background: themeMatch.preview.canvas,
																borderColor: themeMatch.preview.accent,
															}}
														>
															<span
																className="palette-theme-swatch-dot"
																style={{ background: themeMatch.swatch }}
															/>
														</span>
													) : group === "actions" ? (
														<Command size={13.5} strokeWidth={1.7} />
													) : group === "layouts" ? (
														<Layers size={13.5} strokeWidth={1.7} />
													) : group === "inspector" ? (
														<PanelRight size={13.5} strokeWidth={1.7} />
													) : group === "workspaces" ? (
														<Folder size={13.5} strokeWidth={1.7} />
													) : (
														<MessageSquare size={13.5} strokeWidth={1.7} />
													)}
												</span>
												<span className="palette-row-main">
													<span className="palette-row-title">{item.title}</span>
													{item.subtitle ? (
														<span className="palette-row-sub mono">{item.subtitle}</span>
													) : null}
												</span>
											</span>
											{item.badge ? (
												<span className={`kbd-hint mono${item.active ? " active" : ""}`}>
													{item.badge}
												</span>
											) : null}
										</button>
									);
								})}
							</div>
						))
					)}
				</div>

				<div className="palette-footer" aria-hidden="true">
					<span className="palette-hint">
						<span className="kbd-hint mono">↑↓</span>
						<span>{t("palette.hintNavigate")}</span>
					</span>
					<span className="palette-hint">
						<span className="kbd-hint mono">↵</span>
						<span>{t("palette.hintSelect")}</span>
					</span>
					<span className="palette-hint">
						<span className="kbd-hint mono">ESC</span>
						<span>{t("palette.hintClose")}</span>
					</span>
				</div>
			</div>
		</div>
	);
}
