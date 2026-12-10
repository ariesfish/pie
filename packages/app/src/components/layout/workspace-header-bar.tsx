/**
 * Workspace header bar — shared by the desktop `workspace_header` built-in
 * block and the compact companion shell (single source of truth, CONSTRAINTS C8).
 */
import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { Activity, PanelLeft, Search } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, useUnistyles } from "react-native-unistyles";
import { findLayoutNode, resolveNodeState } from "@pie/protocol";

import { useCommandCenterStore } from "@/command-center/command-center-store";
import { MobileSessionsButton } from "@/components/layout/app-container";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useDesktopLayoutStore } from "@/stores/desktop-layout-store";
import { useTabsStore } from "@/stores/tabs-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

export function WorkspaceHeaderBar({ workspaceName: explicitName }: { workspaceName?: string }) {
	const { theme } = useUnistyles();
	const { t } = useTranslation();
	const isCompact = useIsCompactFormFactor();
	const openCommandCenter = useCommandCenterStore((s) => s.openCommandCenter);
	const workspaceId = useWorkspaceStore((s) => s.workspaceId);

	const activeLayout = useDesktopLayoutStore((s) => s.getActiveLayout());
	const activeInteraction = useDesktopLayoutStore((s) => s.getActiveInteraction());
	const runLayoutCommand = useDesktopLayoutStore((s) => s.runCommand);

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
				<Text style={styles.workspace} numberOfLines={1}>
					{workspaceName}
				</Text>
				{isCompact ? <MobileSessionsButton /> : null}
			</View>
			<View style={styles.headerActions}>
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
		</View>
	);
}

function HeaderIcon({
	children,
	onPress,
	active,
	label,
}: {
	children: ReactNode;
	onPress: () => void;
	active?: boolean;
	label: string;
}) {
	const [focused, setFocused] = useState(false);
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={label}
			accessibilityState={active !== undefined ? { selected: active } : undefined}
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
		paddingVertical: 4,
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
	pressed: {
		opacity: 0.7,
	},
}));
