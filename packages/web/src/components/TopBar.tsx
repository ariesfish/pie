import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Check, ChevronDown, Layers, PanelRight, RotateCcw, Search } from "lucide-react";

import { useDaemonStore } from "../stores/daemon-store";
import { useLayoutStore } from "../stores/layout-store";
import { useSessionStore } from "../stores/session-store";
import { useShellUiStore } from "../stores/shell-ui-store";

export interface TopBarProps {
	onOpenCommandPalette?: () => void;
	onSelectLayout?: (layoutId: string) => void;
	onEscapeLayout?: () => void;
}

export function TopBar({
	onOpenCommandPalette,
	onSelectLayout,
	onEscapeLayout,
}: TopBarProps) {
	const { t } = useTranslation();
	const inspectorOpen = useShellUiStore((s) => s.inspectorOpen);
	const toggleInspector = useShellUiStore((s) => s.toggleInspector);

	const status = useDaemonStore((s) => s.status);
	const isStreaming = useSessionStore((s) => s.isStreaming);
	const activeTools = useSessionStore((s) => s.activeTools);
	const pendingPermissions = useSessionStore((s) => s.permissions.length);

	const layouts = useLayoutStore((s) => s.layouts);
	const activeLayoutId = useLayoutStore((s) => s.activeLayoutId);
	const activeDocument = useLayoutStore((s) => s.activeDocument);

	const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
	const [layoutMenuPos, setLayoutMenuPos] = useState<{ top: number; left: number } | null>(null);
	const layoutAnchorRef = useRef<HTMLDivElement | null>(null);
	const layoutTriggerRef = useRef<HTMLButtonElement | null>(null);
	const layoutMenuRef = useRef<HTMLDivElement | null>(null);
	const layoutItemRefs = useRef<Array<HTMLButtonElement | null>>([]);

	useLayoutEffect(() => {
		if (!layoutMenuOpen) {
			setLayoutMenuPos(null);
			return;
		}
		const syncPos = () => {
			const rect = layoutTriggerRef.current?.getBoundingClientRect();
			if (!rect) return;
			const maxLeft = Math.max(8, window.innerWidth - 260);
			setLayoutMenuPos({
				top: rect.bottom + 6,
				left: Math.min(Math.max(8, rect.left), maxLeft),
			});
		};
		syncPos();
		window.addEventListener("resize", syncPos);
		return () => window.removeEventListener("resize", syncPos);
	}, [layoutMenuOpen]);

	useEffect(() => {
		if (!layoutMenuOpen) return;
		const activeIdx = layouts.findIndex((item) => item.id === activeLayoutId);
		window.setTimeout(() => {
			layoutItemRefs.current[Math.max(0, activeIdx)]?.focus();
		}, 0);

		const onPointerDown = (ev: MouseEvent) => {
			const target = ev.target as Node;
			if (
				!layoutAnchorRef.current?.contains(target) &&
				!layoutMenuRef.current?.contains(target)
			) {
				setLayoutMenuOpen(false);
			}
		};
		const onKeyDown = (ev: KeyboardEvent) => {
			if (ev.key === "Escape") {
				setLayoutMenuOpen(false);
				layoutTriggerRef.current?.focus();
			}
		};
		const onBlur = () => setLayoutMenuOpen(false);
		window.addEventListener("mousedown", onPointerDown);
		window.addEventListener("keydown", onKeyDown);
		window.addEventListener("blur", onBlur);
		return () => {
			window.removeEventListener("mousedown", onPointerDown);
			window.removeEventListener("keydown", onKeyDown);
			window.removeEventListener("blur", onBlur);
		};
	}, [layoutMenuOpen, layouts, activeLayoutId]);

	const handleLayoutMenuKeyDown = (ev: ReactKeyboardEvent<HTMLDivElement>) => {
		const items = layoutItemRefs.current.filter((el): el is HTMLButtonElement => el !== null);
		if (items.length === 0) return;
		const idx = items.findIndex((el) => el === document.activeElement);
		if (ev.key === "ArrowDown") {
			ev.preventDefault();
			items[(idx + 1 + items.length) % items.length]?.focus();
		} else if (ev.key === "ArrowUp") {
			ev.preventDefault();
			items[(idx - 1 + items.length) % items.length]?.focus();
		} else if (ev.key === "Home") {
			ev.preventDefault();
			items[0]?.focus();
		} else if (ev.key === "End") {
			ev.preventDefault();
			items[items.length - 1]?.focus();
		}
	};

	const activeLayoutLabel =
		layouts.find((l) => l.id === activeLayoutId)?.name ??
		activeDocument.name ??
		t("topbar.codingLayout");

	const runningToolCount = Object.values(activeTools).filter(
		(tool) => tool.status === "running",
	).length;

	const dotClass =
		status === "connected"
			? "pulse-dot ok"
			: status === "connecting"
				? "pulse-dot warn"
				: "pulse-dot bad";

	const showStatusPill =
		status !== "connected" || pendingPermissions > 0 || isStreaming;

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
				<div
					className="brand-mark"
					title={t("topbar.brandStatus", { status: statusText })}
					data-testid="brand-mark"
				>
					<span className="brand-glyph mono" aria-hidden="true">
						π
						<span className={`brand-status-dot ${dotClass}`} />
					</span>
					<span className="brand-name">Pie</span>
				</div>

				<span className="topbar-sep" aria-hidden="true" />

				<div className="menu-anchor" ref={layoutAnchorRef}>
					<button
						ref={layoutTriggerRef}
						type="button"
						className={`topbar-trigger${layoutMenuOpen ? " active" : ""}`}
						aria-haspopup="menu"
						aria-label={t("topbar.layoutLabel", { layout: activeLayoutLabel })}
						aria-expanded={layoutMenuOpen}
						data-testid="layout-switcher"
						disabled={!onSelectLayout}
						onClick={() => setLayoutMenuOpen((v) => !v)}
					>
						<Layers size={13} strokeWidth={1.7} aria-hidden="true" />
						<span>{activeLayoutLabel}</span>
						<ChevronDown size={13} strokeWidth={1.7} className="picker-caret" aria-hidden="true" />
					</button>

					{layoutMenuOpen && onSelectLayout && typeof document !== "undefined"
						? createPortal(
								<div
									ref={layoutMenuRef}
									className="menu-popover menu-popover-portal"
									style={
										layoutMenuPos
											? { top: layoutMenuPos.top, left: layoutMenuPos.left }
											: { top: 50, left: 12 }
									}
									role="menu"
									data-testid="layout-menu"
									onKeyDown={handleLayoutMenuKeyDown}
								>
									{layouts.map((item, idx) => (
										<button
											key={item.id}
											ref={(el) => {
												layoutItemRefs.current[idx] = el;
											}}
											type="button"
											role="menuitemradio"
											aria-checked={item.id === activeLayoutId}
											data-testid={`layout-option-${item.id}`}
											className={`menu-item${item.id === activeLayoutId ? " active" : ""}`}
											onClick={() => {
												onSelectLayout(item.id);
												setLayoutMenuOpen(false);
												layoutTriggerRef.current?.focus();
											}}
										>
											<span className="menu-item-left">
												<span>{item.name}</span>
											</span>
											<span className="menu-item-left">
												<span className="kbd-hint mono">{item.tier}</span>
												{item.id === activeLayoutId ? <Check size={13} strokeWidth={2} /> : null}
											</span>
										</button>
									))}
									{activeLayoutId !== "coding" && onEscapeLayout ? (
										<>
											<div className="menu-divider" role="separator" />
											<button
												ref={(el) => {
													layoutItemRefs.current[layouts.length] = el;
												}}
												type="button"
												role="menuitem"
												className="menu-item"
												data-testid="layout-reset-coding"
												onClick={() => {
													onEscapeLayout();
													setLayoutMenuOpen(false);
													layoutTriggerRef.current?.focus();
												}}
											>
												<span className="menu-item-left">
													<RotateCcw size={13} />
													<span>{t("topbar.resetLayout")}</span>
												</span>
											</button>
										</>
									) : null}
								</div>,
								document.body,
							)
						: null}
				</div>

				{showStatusPill ? (
					<span className={`hdr-chip ${pillVariant}`} data-testid="daemon-status-pill">
						<span className={pillDotClass} />
						<span className="mono">{statusText}</span>
					</span>
				) : null}
			</div>

			<div className="topbar-right">
				<button
					type="button"
					className="cmd-trigger"
					aria-label={t("topbar.commandLabel")}
					title={t("topbar.commandLabel")}
					data-testid="command-palette-trigger"
					disabled={!onOpenCommandPalette}
					onClick={onOpenCommandPalette}
				>
					<span className="cmd-trigger-left">
						<Search size={13} strokeWidth={1.7} aria-hidden="true" />
						<span>{t("common.command")}</span>
					</span>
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
					<PanelRight size={15} strokeWidth={1.7} />
				</button>
			</div>
		</header>
	);
}
