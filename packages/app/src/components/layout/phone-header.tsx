import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { ChevronDown, Ellipsis, Plus, Search } from "lucide-react-native";
import { StyleSheet, useUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { useCommandCenterStore } from "@/command-center/command-center-store";
import { PhoneMark } from "@/components/ui/phone-mark";
import { PhoneOption, PhoneSheet } from "@/components/ui/phone-sheet";
import { useTabsStore } from "@/stores/tabs-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { MobileSessionsButton } from "./app-container";

type Page = {
	tabId: string;
	title: string;
	icon: React.ComponentType<{ size: number; color: string }>;
};

export function PhoneHeader({ pages, activeId }: { pages: Page[]; activeId: string | null }) {
	const { t } = useTranslation();
	const {
		theme: { colors },
	} = useUnistyles();
	const [open, setOpen] = useState(false);
	const path = useWorkspaceStore((s) => s.workspaceId);
	const workspace = path?.split("/").filter(Boolean).pop() ?? "Pie";
	const active = pages.find((page) => page.tabId === activeId);
	const title = active && active.title !== t("agentList.untitled") ? active.title : workspace;
	const choose = (action: () => void) => {
		setOpen(false);
		action();
	};
	return (
		<View style={styles.header}>
			<MobileSessionsButton />
			<Pressable
				accessibilityRole="button"
				accessibilityLabel={title}
				accessibilityHint={t("phone.switchTabs")}
				accessibilityState={{ expanded: open }}
				testID="phone-tabs"
				onPress={() => setOpen(true)}
				style={({ pressed }) => [styles.center, pressed && styles.pressed]}
			>
				<PhoneMark small />
				<Text numberOfLines={1} style={styles.title}>
					{title}
				</Text>
				<ChevronDown size={15} color={colors.foregroundMuted} />
			</Pressable>
			<Pressable
				accessibilityRole="button"
				accessibilityLabel={t("panels.explorer")}
				style={({ pressed }) => [styles.icon, pressed && styles.pressed]}
				onPress={() => useTabsStore.getState().toggleMobileExplorer()}
			>
				<Ellipsis size={22} color={colors.phoneInk} />
			</Pressable>
			{open && (
				<PhoneSheet title={workspace} onClose={() => setOpen(false)}>
					<PhoneOption
						label={t("agentList.newSession")}
						icon={<Plus size={20} color={colors.phoneTint} />}
						onPress={() => choose(() => useTabsStore.getState().openNew())}
					/>
					<PhoneOption
						label={t("commandCenter.open")}
						icon={<Search size={19} color={colors.phoneInk} />}
						onPress={() => choose(() => useCommandCenterStore.getState().openCommandCenter())}
					/>
					{pages.map(({ tabId, title, icon: Icon }) => (
						<PhoneOption
							key={tabId}
							selected={tabId === activeId}
							label={title}
							icon={<Icon size={18} color={colors.phoneInk} />}
							onPress={() => choose(() => useTabsStore.getState().setActive(tabId))}
						/>
					))}
				</PhoneSheet>
			)}
		</View>
	);
}

const styles = StyleSheet.create((theme) => ({
	header: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		minHeight: 60,
		paddingHorizontal: theme.spacing[2],
		backgroundColor: theme.colors.phonePaper,
	},
	icon: {
		width: 44,
		minHeight: 44,
		alignItems: "center",
		justifyContent: "center",
		borderRadius: theme.borderRadius.full,
	},
	center: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "center",
		gap: theme.spacing[2],
		flexShrink: 1,
		minHeight: 44,
		paddingHorizontal: theme.spacing[2],
		borderRadius: theme.borderRadius.full,
	},
	pressed: { backgroundColor: theme.colors.phoneWash },
	title: {
		flexShrink: 1,
		color: theme.colors.phoneInk,
		fontSize: theme.fontSize.xl,
		fontWeight: theme.fontWeight.semibold,
	},
}));
