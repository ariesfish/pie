/**
 * Workspace header bar — shared by the desktop `workspace_header` built-in
 * block and the compact companion shell (single source of truth, CONSTRAINTS C8).
 *
 * Desktop enhancements (feature-workbench-hardening/T-001 & T-002):
 * - Compact `session.ext.status` chips when an extension publishes status text.
 * - Restrained layout switcher button (secondary hairline chrome, zero accent
 *   fill) listing resolved layouts across all four tiers.
 * - Conditional workspace navigation menu on the left when the active desktop
 *   layout omits the `sidebar` block (e.g. `assistant`), preventing dead ends
 *   while keeping the default `coding` header clean.
 */
import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import {
	Activity,
	Check,
	ChevronDown,
	FolderOpen,
	Layers,
	MessageSquare,
	PanelLeft,
	PanelsTopLeft,
	Plus,
	RotateCw,
	Search,
	Settings,
} from "lucide-react-native";
import { useRouter } from "expo-router";
import { useTranslation } from "react-i18next";
import { StyleSheet, useUnistyles } from "react-native-unistyles";
import { findLayoutNode, resolveNodeState } from "@pie/protocol";

import { useCommandCenterStore } from "@/command-center/command-center-store";
import { MobileSessionsButton } from "@/components/layout/app-container";
import { HeaderPopover } from "@/components/layout/header-popover";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useConnectionStore } from "@/stores/connection-store";
import { useDesktopLayoutStore } from "@/stores/desktop-layout-store";
import { sessionTitle, useSessionListStore } from "@/stores/session-list-store";
import { useTabsStore } from "@/stores/tabs-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

export function WorkspaceHeaderBar({ workspaceName: explicitName }: { workspaceName?: string }) {
	const { theme } = useUnistyles();
	const { t } = useTranslation();
	const router = useRouter();
	const isCompact = useIsCompactFormFactor();
	const openCommandCenter = useCommandCenterStore((s) => s.openCommandCenter);
	const workspaceId = useWorkspaceStore((s) => s.workspaceId);

	const conn = useConnectionStore((s) => s.conn);
	const activeSessionId = useConnectionStore((s) => s.sessionId);
	const extStatuses = useConnectionStore((s) => s.extStatuses);

	const activeLayout = useDesktopLayoutStore((s) => s.getActiveLayout());
	const activeInteraction = useDesktopLayoutStore((s) => s.getActiveInteraction());
	const layoutSummaries = useDesktopLayoutStore((s) => s.layoutSummaries);
	const runLayoutCommand = useDesktopLayoutStore((s) => s.runCommand);
	const switchAndBindLayout = useDesktopLayoutStore((s) => s.switchAndBindLayout);
	const escapeToCodingLayout = useDesktopLayoutStore((s) => s.escapeToCodingLayout);

	const sessions = useSessionListStore((s) => s.sessions);

	const [layoutMenuOpen, setLayoutMenuOpen] = useState(false);
	const [navMenuOpen, setNavMenuOpen] = useState(false);
	const [switcherFocused, setSwitcherFocused] = useState(false);

	const sidebarNode = findLayoutNode(activeLayout.root, "sidebar");
	const inspectorNode = findLayoutNode(activeLayout.root, "inspector");

	const sidebarVisible = sidebarNode
		? !resolveNodeState(sidebarNode, activeInteraction).hidden
		: false;

	const railVisible =
		!isCompact && inspectorNode
			? !resolveNodeState(inspectorNode, activeInteraction).hidden
			: false;

	const workspaceName =
		explicitName ??
		(workspaceId ?? "Pie").split("/").filter(Boolean).pop() ??
		"Pie";

	const activeStatuses = Object.values(extStatuses).filter(
		(entry) => entry.sessionId === activeSessionId && entry.text.trim().length > 0,
	);

	// Desktop layouts without a `sidebar` node (e.g. `assistant`) need an
	// explicit entry to switch sessions, workspaces, or open settings.
	const showSidebarlessNav = !isCompact && !sidebarNode;

	const workspaceSessions = workspaceId
		? sessions
				.filter(
					(s) =>
						s.workspaceId === workspaceId ||
						s.workspaceId.startsWith(`${workspaceId}/`),
				)
				.slice()
				.sort((a, b) => (a.modified < b.modified ? 1 : -1))
				.slice(0, 8)
		: [];

	const handleToggleSidebar = () => {
		if (sidebarNode) {
			runLayoutCommand("layout.toggle", { id: "sidebar" });
		}
	};

	const handleToggleExplorer = () => {
		if (isCompact) {
			useTabsStore.getState().toggleMobileExplorer();
			return;
		}
		if (inspectorNode) {
			runLayoutCommand("layout.toggle", { id: "inspector" });
		}
	};

	const handleSelectLayout = (layoutId: string) => {
		setLayoutMenuOpen(false);
		void switchAndBindLayout(conn, layoutId);
	};

	const handleResetCoding = () => {
		setLayoutMenuOpen(false);
		escapeToCodingLayout();
	};

	const handleOpenWorkbenchSettings = () => {
		setLayoutMenuOpen(false);
		router.push({ pathname: "/settings", params: { tab: "extensions" } });
	};

	const handleSelectSession = (sessionId: string, path: string) => {
		setNavMenuOpen(false);
		useTabsStore.getState().openSession(sessionId);
		void useConnectionStore.getState().switchSession(sessionId, path || undefined);
	};

	const handleNewSession = () => {
		setNavMenuOpen(false);
		if (workspaceId) {
			void useConnectionStore.getState().startSession(workspaceId);
		}
	};

	return (
		<View style={styles.headerRow}>
			<View style={styles.headerLeft}>
				{!isCompact && sidebarNode ? (
					<HeaderIcon
						label={t("panels.sidebar")}
						onPress={handleToggleSidebar}
						active={sidebarVisible}
					>
						<PanelLeft
							size={14}
							color={sidebarVisible ? theme.colors.foreground : theme.colors.foregroundMuted}
							strokeWidth={1.5}
						/>
					</HeaderIcon>
				) : null}
				{showSidebarlessNav ? (
					<HeaderIcon
						label={t("layout.workspaceNav")}
						testID="layout-nav-trigger"
						active={navMenuOpen}
						onPress={() => {
							setLayoutMenuOpen(false);
							setNavMenuOpen((v) => !v);
						}}
					>
						<Layers
							size={14}
							color={navMenuOpen ? theme.colors.foreground : theme.colors.foregroundMuted}
							strokeWidth={1.5}
						/>
					</HeaderIcon>
				) : null}
				<Text style={styles.workspace} numberOfLines={1}>
					{workspaceName}
				</Text>
				{isCompact ? <MobileSessionsButton /> : null}
			</View>
			<View style={styles.headerActions}>
				{!isCompact && activeStatuses.length > 0 ? (
					<View style={styles.extStatusStrip} testID="ext-status-strip">
						{activeStatuses.slice(0, 3).map((entry) => (
							<View key={`${entry.sessionId}:${entry.key}`} style={styles.extStatusChip}>
								<Text style={styles.extStatusText} numberOfLines={1}>
									{entry.text}
								</Text>
							</View>
						))}
					</View>
				) : null}
				{!isCompact ? (
					<Pressable
						accessibilityRole="button"
						accessibilityLabel={t("layout.switchLayout")}
						accessibilityState={{ expanded: layoutMenuOpen }}
						testID="layout-switcher-trigger"
						hitSlop={4}
						onPress={() => {
							setNavMenuOpen(false);
							setLayoutMenuOpen((v) => !v);
						}}
						onFocus={() => setSwitcherFocused(true)}
						onBlur={() => setSwitcherFocused(false)}
						style={({ pressed }) => [
							styles.layoutSwitcherBtn,
							layoutMenuOpen && styles.headerIconOn,
							switcherFocused && styles.headerIconFocused,
							pressed && styles.pressed,
						]}
					>
						<PanelsTopLeft size={13} color={theme.colors.foregroundMuted} strokeWidth={1.5} />
						<Text style={styles.layoutSwitcherText} numberOfLines={1}>
							{activeLayout.name}
						</Text>
						<ChevronDown size={12} color={theme.colors.foregroundMuted} strokeWidth={1.5} />
					</Pressable>
				) : null}
				<HeaderIcon label={t("commandCenter.open")} onPress={openCommandCenter}>
					<Search size={14} color={theme.colors.foregroundMuted} strokeWidth={1.5} />
				</HeaderIcon>
				{isCompact || inspectorNode ? (
					<HeaderIcon
						label={t("panels.explorer")}
						onPress={handleToggleExplorer}
						active={railVisible}
					>
						<Activity
							size={14}
							color={railVisible ? theme.colors.foreground : theme.colors.foregroundMuted}
							strokeWidth={1.5}
						/>
					</HeaderIcon>
				) : null}
			</View>

			<HeaderPopover
				open={layoutMenuOpen}
				align="right"
				testID="layout-switcher-menu"
				onClose={() => setLayoutMenuOpen(false)}
			>
				<Text style={styles.menuSectionLabel}>{t("layout.section")}</Text>
				<ScrollView style={styles.menuScroll}>
					{layoutSummaries.map((item) => {
						const isActive = item.id === activeLayout.id;
						return (
							<Pressable
								key={item.id}
								accessibilityRole="button"
								accessibilityLabel={t("layout.switchTo", { name: item.name })}
								testID={`layout-menu-item-${item.id}`}
								onPress={() => handleSelectLayout(item.id)}
								style={({ pressed }) => [
									styles.menuItem,
									isActive && styles.menuItemSelected,
									pressed && styles.pressed,
								]}
							>
								<View style={styles.menuItemMain}>
									<Text
										style={[styles.menuItemText, isActive && styles.menuItemTextSelected]}
										numberOfLines={1}
									>
										{item.name}
									</Text>
									<Text style={styles.menuTierBadge}>
										{t(`layout.tier.${item.tier}` as never)}
									</Text>
								</View>
								{isActive ? (
									<Check size={13} color={theme.colors.foreground} strokeWidth={1.75} />
								) : null}
							</Pressable>
						);
					})}
				</ScrollView>
				<View style={styles.menuDivider} />
				<Pressable
					accessibilityRole="button"
					accessibilityLabel={t("layout.resetCoding")}
					testID="layout-menu-reset"
					onPress={handleResetCoding}
					style={({ pressed }) => [styles.menuItem, pressed && styles.pressed]}
				>
					<RotateCw size={13} color={theme.colors.foregroundMuted} strokeWidth={1.5} />
					<Text style={styles.menuItemText}>{t("layout.resetCoding")}</Text>
				</Pressable>
				<Pressable
					accessibilityRole="button"
					accessibilityLabel={t("layout.manageWorkbench")}
					testID="layout-menu-manage"
					onPress={handleOpenWorkbenchSettings}
					style={({ pressed }) => [styles.menuItem, pressed && styles.pressed]}
				>
					<Settings size={13} color={theme.colors.foregroundMuted} strokeWidth={1.5} />
					<Text style={styles.menuItemText}>{t("layout.manageWorkbench")}</Text>
				</Pressable>
			</HeaderPopover>

			<HeaderPopover
				open={navMenuOpen}
				align="left"
				testID="layout-nav-menu"
				onClose={() => setNavMenuOpen(false)}
			>
				<Text style={styles.menuSectionLabel}>{t("layout.navSessions")}</Text>
				<ScrollView style={styles.menuScroll}>
					{workspaceSessions.length === 0 ? (
						<Text style={styles.menuEmpty}>{t("agentList.empty")}</Text>
					) : (
						workspaceSessions.map((s) => {
							const title = sessionTitle(s) || t("agentList.untitled");
							const isActive = s.sessionId === activeSessionId;
							return (
								<Pressable
									key={s.sessionId}
									accessibilityRole="button"
									accessibilityLabel={title}
									onPress={() => handleSelectSession(s.sessionId, s.path)}
									style={({ pressed }) => [
										styles.menuItem,
										isActive && styles.menuItemSelected,
										pressed && styles.pressed,
									]}
								>
									<MessageSquare
										size={13}
										color={isActive ? theme.colors.foreground : theme.colors.foregroundMuted}
										strokeWidth={1.5}
									/>
									<Text
										style={[styles.menuItemText, isActive && styles.menuItemTextSelected]}
										numberOfLines={1}
									>
										{title}
									</Text>
								</Pressable>
							);
						})
					)}
				</ScrollView>
				<Pressable
					accessibilityRole="button"
					accessibilityLabel={t("agentList.newSession")}
					testID="layout-nav-new-session"
					onPress={handleNewSession}
					style={({ pressed }) => [styles.menuItem, pressed && styles.pressed]}
				>
					<Plus size={13} color={theme.colors.foregroundMuted} strokeWidth={1.5} />
					<Text style={styles.menuItemText}>{t("agentList.newSession")}</Text>
				</Pressable>
				<View style={styles.menuDivider} />
				<Pressable
					accessibilityRole="button"
					accessibilityLabel={t("layout.navWorkspaces")}
					testID="layout-nav-workspaces"
					onPress={() => {
						setNavMenuOpen(false);
						router.push("/workspaces");
					}}
					style={({ pressed }) => [styles.menuItem, pressed && styles.pressed]}
				>
					<FolderOpen size={13} color={theme.colors.foregroundMuted} strokeWidth={1.5} />
					<Text style={styles.menuItemText}>{t("layout.navWorkspaces")}</Text>
				</Pressable>
				<Pressable
					accessibilityRole="button"
					accessibilityLabel={t("layout.navSettings")}
					testID="layout-nav-settings"
					onPress={() => {
						setNavMenuOpen(false);
						router.push("/settings");
					}}
					style={({ pressed }) => [styles.menuItem, pressed && styles.pressed]}
				>
					<Settings size={13} color={theme.colors.foregroundMuted} strokeWidth={1.5} />
					<Text style={styles.menuItemText}>{t("layout.navSettings")}</Text>
				</Pressable>
			</HeaderPopover>
		</View>
	);
}

function HeaderIcon({
	children,
	onPress,
	active,
	label,
	testID,
}: {
	children: ReactNode;
	onPress: () => void;
	active?: boolean;
	label: string;
	testID?: string;
}) {
	const [focused, setFocused] = useState(false);
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={label}
			accessibilityState={active !== undefined ? { selected: active } : undefined}
			testID={testID}
			hitSlop={6}
			onPress={onPress}
			onFocus={() => setFocused(true)}
			onBlur={() => setFocused(false)}
			style={({ pressed }) => [
				styles.headerIcon,
				active && styles.headerIconOn,
				focused && styles.headerIconFocused,
				pressed && styles.pressed,
			]}
		>
			{children}
		</Pressable>
	);
}

const styles = StyleSheet.create((theme) => ({
	headerRow: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: theme.spacing[2],
		paddingHorizontal: theme.spacing[1],
		paddingVertical: theme.spacing[1],
		minHeight: 34,
		borderBottomWidth: theme.borderWidth[1],
		borderBottomColor: theme.colors.border,
		backgroundColor: theme.colors.background,
	},
	headerLeft: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.spacing[1],
		flexShrink: 1,
	},
	workspace: {
		color: theme.colors.foreground,
		fontSize: theme.fontSize.base,
		fontWeight: theme.fontWeight.semibold,
	},
	headerActions: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.spacing[1],
	},
	extStatusStrip: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.spacing[1],
		marginRight: theme.spacing[1],
	},
	extStatusChip: {
		maxWidth: 180,
		paddingHorizontal: theme.spacing[2],
		paddingVertical: theme.spacing[0.5],
		borderRadius: theme.borderRadius.sm,
		backgroundColor: theme.colors.surface1,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.border,
	},
	extStatusText: {
		color: theme.colors.foregroundMuted,
		fontSize: theme.fontSize.sm,
	},
	layoutSwitcherBtn: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.spacing[1.5],
		height: 28,
		maxWidth: 180,
		paddingHorizontal: theme.spacing[2],
		borderRadius: theme.borderRadius.md,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.border,
		backgroundColor: theme.colors.surface0,
	},
	layoutSwitcherText: {
		color: theme.colors.foreground,
		fontSize: theme.fontSize.ui,
		fontWeight: theme.fontWeight.medium,
		flexShrink: 1,
	},
	headerIcon: {
		width: { xs: 44, md: 28 },
		height: { xs: 44, md: 28 },
		alignItems: "center",
		justifyContent: "center",
		borderRadius: theme.borderRadius.md,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.border,
	},
	headerIconOn: {
		backgroundColor: theme.colors.surface2,
		borderColor: theme.colors.border,
	},
	headerIconFocused: {
		borderWidth: theme.borderWidth[2],
		borderColor: theme.colors.accent,
	},
	menuSectionLabel: {
		color: theme.colors.foregroundExtraMuted,
		fontSize: theme.fontSize.sm,
		fontWeight: theme.fontWeight.semibold,
		paddingHorizontal: theme.spacing[3],
		paddingVertical: theme.spacing[1],
	},
	menuScroll: {
		maxHeight: 220,
	},
	menuItem: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.spacing[2],
		minHeight: 32,
		paddingHorizontal: theme.spacing[3],
		paddingVertical: theme.spacing[1.5],
	},
	menuItemSelected: {
		backgroundColor: theme.colors.surface2,
	},
	menuItemMain: {
		flex: 1,
		flexDirection: "row",
		alignItems: "center",
		gap: theme.spacing[1.5],
		minWidth: 0,
	},
	menuItemText: {
		flex: 1,
		color: theme.colors.foreground,
		fontSize: theme.fontSize.ui,
	},
	menuItemTextSelected: {
		fontWeight: theme.fontWeight.medium,
	},
	menuTierBadge: {
		color: theme.colors.foregroundExtraMuted,
		fontSize: theme.fontSize.sm,
	},
	menuEmpty: {
		color: theme.colors.foregroundExtraMuted,
		fontSize: theme.fontSize.sm,
		paddingHorizontal: theme.spacing[3],
		paddingVertical: theme.spacing[1.5],
	},
	menuDivider: {
		height: theme.borderWidth[1],
		backgroundColor: theme.colors.border,
		marginVertical: theme.spacing[1],
	},
	pressed: {
		opacity: 0.75,
	},
}));
