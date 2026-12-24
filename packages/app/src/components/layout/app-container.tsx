// Ported from getpaseo/paseo (Apache-2.0) — packages/app/src/components/layout/app-container.tsx
// (Pie adaptation: desktop row = left sidebar | routed content; compact row =
// the ported mobile-panels shell — sessions drawer (left), explorer drawer
// (right), home surface in the middle with edge-swipe open gestures.)
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import { usePathname } from "expo-router";
import { useTranslation } from "react-i18next";
import { StyleSheet, useUnistyles } from "react-native-unistyles";
import { ArrowLeft, Menu } from "lucide-react-native";
import { GestureDetector, Gesture } from "react-native-gesture-handler";

import { LeftSidebar } from "@/components/layout/left-sidebar";
import { ExplorerPane } from "@/components/layout/explorer-pane";
import { useTabsStore } from "@/stores/tabs-store";
import {
	InspectorModeControl,
	type InspectorMode,
} from "@/components/workspace/inspector-modes";
import { SIDEBAR_WIDTH } from "@/constants/layout";
import {
	MobilePanelOverlay,
} from "@/mobile-panels/presentation";
import { MobilePanelsProvider } from "@/mobile-panels/provider";
import { useCloseExplorerGesture, useCloseSessionsGesture, useOpenExplorerGesture, useOpenSessionsGesture } from "@/mobile-panels/gestures";

const rowStyle = { flex: 1, flexDirection: "row" } as const;
const flexStyle = { flex: 1 } as const;
const fillStyle = { flex: 1 } as const;

export function AppContainer({
	children,
	chromeEnabled,
	isCompactLayout,
}: {
	children: ReactNode;
	chromeEnabled: boolean;
	isCompactLayout: boolean;
}) {
	const pathname = usePathname();
	const sidebarVisible = useTabsStore((s) => s.sidebarVisible);

	if (isCompactLayout) {
		// Compact shell: the mobile-panels gesture system (W1) — sessions on the
		// left, explorer on the right, routed content in the middle. Gesture
		// surfaces only exist once the chrome (connection) is up.
		return chromeEnabled ? <MobileShell>{children}</MobileShell> : <View style={fillStyle}>{children}</View>;
	}

	// Desktop workspace routes (/w/[workspaceId]) render their own full-window
	// declarative Layout tree (including the `sidebar` built-in block in the
	// shipped `coding` layout), so AppContainer stays out of the way there.
	if (chromeEnabled && pathname.startsWith("/w/")) {
		return <View style={styles.surfaceFill}>{children}</View>;
	}

	return (
		<View style={styles.surfaceFill}>
			<View style={rowStyle}>
				<View
					style={[styles.sidebarColumn, chromeEnabled && sidebarVisible ? null : styles.hidden]}
				>
					{chromeEnabled && sidebarVisible ? <LeftSidebar /> : null}
				</View>
				<View style={flexStyle}>{children}</View>
			</View>
		</View>
	);
}

function MobileShell({ children }: { children: ReactNode }) {
	return (
		<MobilePanelsProvider>
			<MobileShellSurface>{children}</MobileShellSurface>
		</MobilePanelsProvider>
	);
}

function MobileShellSurface({ children }: { children: ReactNode }) {
	const closeSessions = useCloseSessionsGesture();
	const closeExplorer = useCloseExplorerGesture();

	return (
		<View style={fillStyle}>
			<MobilePanelOverlay panel="sessions" closeGesture={closeSessions.gesture}>
				<LeftSidebar />
			</MobilePanelOverlay>
			<MobilePanelOverlay panel="explorer" closeGesture={closeExplorer.gesture}>
				<MobileExplorerRail />
			</MobilePanelOverlay>
			<MobileHomeSurface>{children}</MobileHomeSurface>
		</View>
	);
}

/** Center surface: both open-gestures (edge swipes) are active simultaneously. */
function MobileHomeSurface({ children }: { children: ReactNode }) {
	const openSessions = useOpenSessionsGesture(true);
	const openExplorer = useOpenExplorerGesture({
		enabled: true,
		onOpen: () => useTabsStore.getState().showMobileExplorer(),
	});

	return (
		<GestureDetector gesture={Gesture.Simultaneous(openSessions, openExplorer)}>
			{/* GestureDetector needs a native child to attach handlers on web —
			 * without the View wrap the gesture silently never attaches. */}
			<View style={fillStyle} collapsable={false}>
				{children}
			</View>
		</GestureDetector>
	);
}

/** Compact explorer drawer: the shared inspector mode control + content. */
function MobileExplorerRail() {
	const { theme } = useUnistyles();
	const { t } = useTranslation();
	const explorerMode = useTabsStore((s) => s.explorerMode);
	const setExplorerMode = useTabsStore((s) => s.setExplorerMode);
	const mode: InspectorMode = explorerMode ?? "files";

	return (
		<View style={styles.explorerRail}>
			<View style={styles.drawerTitle}>
				<Pressable style={styles.headerIcon} accessibilityRole="button" accessibilityLabel={t("common.back")}
					onPress={() => useTabsStore.getState().showMobileHome()}>
					<ArrowLeft size={21} color={theme.colors.phoneInk} />
				</Pressable>
				<Text style={styles.drawerText}>{t(`workspace.rail.${mode}`)}</Text>
			</View>
			<InspectorModeControl mode={mode} onChange={setExplorerMode} />
			<ExplorerPane mode={mode} />
		</View>
	);
}

/** Compact header affordance: open the sessions drawer. */
export function MobileSessionsButton() {
	const { theme } = useUnistyles();
	const { t } = useTranslation();
	const showMobileSessions = useTabsStore((s) => s.showMobileSessions);
	return (
		<Pressable
			accessibilityRole="button"
			onPress={showMobileSessions}
			accessibilityLabel={t("sessions.title")}
			style={styles.headerIcon}
		>
			<Menu size={22} color={theme.colors.phoneInk} strokeWidth={1.5} />
		</Pressable>
	);
}

const styles = StyleSheet.create((theme) => ({
	surfaceFill: {
		flex: 1,
		backgroundColor: theme.colors.surface0,
	},
	sidebarColumn: {
		width: SIDEBAR_WIDTH,
		borderRightWidth: theme.borderWidth[1],
		borderRightColor: theme.colors.border,
		backgroundColor: theme.colors.surfaceSidebar,
	},
	hidden: {
		display: "none",
	},
	drawerTitle: { flexDirection: "row", alignItems: "center", minHeight: 56, paddingHorizontal: theme.spacing[2] },
	drawerText: { fontSize: theme.fontSize.xl, fontWeight: theme.fontWeight.semibold, color: theme.colors.phoneInk },
	explorerRail: {
		flex: 1,
		backgroundColor: theme.colors.phonePaper,
	},
	headerIcon: {
		width: { xs: 44, md: 28 },
		height: { xs: 44, md: 28 },
		alignItems: "center",
		justifyContent: "center",
		borderRadius: theme.borderRadius.full,
	},
}));
