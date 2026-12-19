import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronDown, GitBranch, PanelRight, Search } from "lucide-react";

import { useDaemonStore } from "../stores/daemon-store";
import { useSessionStore } from "../stores/session-store";
import { useShellUiStore } from "../stores/shell-ui-store";
import { getThemeMeta, THEME_LIST } from "../styles/themes";

export interface TopBarProps {
	onOpenCommandPalette?: () => void;
	activeLayoutName?: string;
}

export function TopBar({ onOpenCommandPalette, activeLayoutName }: TopBarProps) {
	const { t } = useTranslation();
	const themeId = useShellUiStore((s) => s.theme);
	const setTheme = useShellUiStore((s) => s.setTheme);
	const inspectorOpen = useShellUiStore((s) => s.inspectorOpen);
	const toggleInspector = useShellUiStore((s) => s.toggleInspector);

	const status = useDaemonStore((s) => s.status);
	const activeWorkspaceId = useDaemonStore((s) => s.activeWorkspaceId);
	const activeWorkspaceName = useDaemonStore((s) => s.activeWorkspaceName);
	const activeBranch = useDaemonStore((s) => s.activeBranch);

	const isStreaming = useSessionStore((s) => s.isStreaming);
	const activeTools = useSessionStore((s) => s.activeTools);
	const pendingPermissions = useSessionStore((s) => s.permissions.length);

	const [themeMenuOpen, setThemeMenuOpen] = useState(false);
	const themeAnchorRef = useRef<HTMLDivElement | null>(null);
	const themeTriggerRef = useRef<HTMLButtonElement | null>(null);
	const menuItemRefs = useRef<Array<HTMLButtonElement | null>>([]);

	useEffect(() => {
		if (!themeMenuOpen) return;
		const activeIdx = THEME_LIST.findIndex((item) => item.id === themeId);
		menuItemRefs.current[Math.max(0, activeIdx)]?.focus();

		const onPointerDown = (ev: MouseEvent) => {
			if (!themeAnchorRef.current?.contains(ev.target as Node)) {
				setThemeMenuOpen(false);
			}
		};
		const onKeyDown = (ev: KeyboardEvent) => {
			if (ev.key === "Escape") {
				setThemeMenuOpen(false);
				themeTriggerRef.current?.focus();
			}
		};
		window.addEventListener("mousedown", onPointerDown);
		window.addEventListener("keydown", onKeyDown);
		return () => {
			window.removeEventListener("mousedown", onPointerDown);
			window.removeEventListener("keydown", onKeyDown);
		};
	}, [themeMenuOpen, themeId]);

	const handleMenuKeyDown = (ev: ReactKeyboardEvent<HTMLDivElement>) => {
		const count = THEME_LIST.length;
		const currentIdx = menuItemRefs.current.findIndex((el) => el === document.activeElement);
		if (ev.key === "ArrowDown") {
			ev.preventDefault();
			menuItemRefs.current[(currentIdx + 1 + count) % count]?.focus();
		} else if (ev.key === "ArrowUp") {
			ev.preventDefault();
			menuItemRefs.current[(currentIdx - 1 + count) % count]?.focus();
		} else if (ev.key === "Home") {
			ev.preventDefault();
			menuItemRefs.current[0]?.focus();
		} else if (ev.key === "End") {
			ev.preventDefault();
			menuItemRefs.current[count - 1]?.focus();
		}
	};

	const activeTheme = getThemeMeta(themeId);
	const workspaceLabel = activeWorkspaceName ?? activeWorkspaceId ?? t("topbar.noWorkspace");
	const runningToolCount = Object.values(activeTools).filter(
		(tool) => tool.status === "running",
	).length;

	const dotClass =
		status === "connected"
			? "pulse-dot ok"
			: status === "connecting"
				? "pulse-dot warn"
				: "pulse-dot bad";

	const pillVariant =
		status !== "connected" || pendingPermissions > 0 ? "warn-status" : "accent-status";

	const pillDotClass =
		status !== "connected" || pendingPermissions > 0 ? "pulse-dot warn" : "pulse-dot";

	const statusText =
		status === "connecting"
			? t("topbar.connecting")
			: status !== "connected"
				? t("topbar.disconnected")
				: pendingPermissions > 0
					? t("topbar.pending")
					: isStreaming
						? runningToolCount > 0
							? t("topbar.runningTools", { count: runningToolCount })
							: t("topbar.running")
						: t("topbar.ready");

	return (
		<header className="topbar" data-testid="web-topbar">
			<div className="topbar-left">
				<div className="brand-mark">
					<span className="brand-glyph mono" aria-hidden="true">
						π
					</span>
					<span>Pie</span>
				</div>

				<div className="ws-crumb" title={activeWorkspaceId ?? undefined}>
					<span className={dotClass} aria-hidden="true" />
					<span className="ws-crumb-name">{workspaceLabel}</span>
					{activeBranch ? (
						<span className="branch-tag mono">
							<GitBranch size={11} strokeWidth={1.7} />
							<span>{activeBranch}</span>
						</span>
					) : null}
				</div>

				<span className={`hdr-chip ${pillVariant}`} data-testid="daemon-status-pill">
					<span className={pillDotClass} />
					<span className="mono">{statusText}</span>
				</span>
			</div>

			<div className="topbar-right">
				<div className="menu-anchor" ref={themeAnchorRef}>
					<button
						ref={themeTriggerRef}
						type="button"
						className="hdr-chip"
						data-testid="theme-switcher"
						aria-haspopup="menu"
						aria-label={t("topbar.themeLabel", { theme: activeTheme.label })}
						aria-expanded={themeMenuOpen}
						onClick={() => setThemeMenuOpen((v) => !v)}
					>
						<span className="swatch" style={{ background: activeTheme.swatch }} />
						<strong>{activeTheme.label}</strong>
						<ChevronDown size={13} strokeWidth={1.6} />
					</button>

					{themeMenuOpen ? (
						<div
							className="menu-popover"
							role="menu"
							data-testid="theme-menu"
							onKeyDown={handleMenuKeyDown}
						>
							{THEME_LIST.map((item, idx) => (
								<button
									key={item.id}
									ref={(el) => {
										menuItemRefs.current[idx] = el;
									}}
									type="button"
									role="menuitemradio"
									aria-checked={item.id === themeId}
									data-testid={`theme-option-${item.id}`}
									className={`menu-item${item.id === themeId ? " active" : ""}`}
									onClick={() => {
										setTheme(item.id);
										setThemeMenuOpen(false);
										themeTriggerRef.current?.focus();
									}}
								>
									<span className="menu-item-left">
										<span className="swatch" style={{ background: item.swatch }} />
										<span>{item.label}</span>
									</span>
									<span className="menu-item-left">
										<span className="kbd-hint mono">{item.shortcut}</span>
										{item.id === themeId ? <Check size={13} strokeWidth={2} /> : null}
									</span>
								</button>
							))}
						</div>
					) : null}
				</div>

				<button
					type="button"
					className="hdr-chip"
					aria-label={t("topbar.layoutLabel")}
					title={t("topbar.layoutLabel")}
					data-testid="layout-switcher"
					disabled
				>
					<span>{activeLayoutName ?? t("topbar.codingLayout")}</span>
					<ChevronDown size={13} strokeWidth={1.6} />
				</button>

				<button
					type="button"
					className="hdr-chip"
					aria-label={t("topbar.commandLabel")}
					title={t("topbar.commandLabel")}
					disabled={!onOpenCommandPalette}
					onClick={onOpenCommandPalette}
				>
					<Search size={13} strokeWidth={1.6} />
					<span>{t("common.command")}</span>
					<span className="kbd-hint mono">⌘K</span>
				</button>

				<button
					type="button"
					className={`icon-btn${inspectorOpen ? " active" : ""}`}
					aria-label={t("topbar.toggleInspector")}
					aria-pressed={inspectorOpen}
					onClick={toggleInspector}
					title={t("topbar.toggleInspector")}
				>
					<PanelRight size={15} strokeWidth={1.6} />
				</button>
			</div>
		</header>
	);
}
