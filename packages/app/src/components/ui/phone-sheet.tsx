import type { ReactNode } from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StyleSheet, useUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react-native";

export function PhoneSheet({
	title,
	onClose,
	children,
}: {
	title: string;
	onClose: () => void;
	children: ReactNode;
}) {
	const { theme } = useUnistyles();
	const { t } = useTranslation();
	const insets = useSafeAreaInsets();
	return (
		<Modal transparent animationType="fade" onRequestClose={onClose}>
			<View
				style={[
					styles.layer,
					{ paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right },
				]}
			>
				<Pressable accessible={false} style={styles.backdrop} onPress={onClose} />
				<View style={[styles.sheet, { paddingBottom: insets.bottom + theme.spacing[3] }]}>
					<View style={styles.header}>
						<Text numberOfLines={1} style={styles.title}>
							{title}
						</Text>
						<Pressable
							accessibilityRole="button"
							accessibilityLabel={t("common.close")}
							style={styles.close}
							onPress={onClose}
						>
							<X size={20} color={theme.colors.phoneInk} />
						</Pressable>
					</View>
					<ScrollView keyboardShouldPersistTaps="handled">{children}</ScrollView>
				</View>
			</View>
		</Modal>
	);
}

export function PhoneOption({
	label,
	icon,
	selected,
	onPress,
}: {
	label: string;
	icon?: ReactNode;
	selected?: boolean;
	onPress: () => void;
}) {
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={label}
			accessibilityState={{ selected }}
			onPress={onPress}
			style={({ pressed }) => [styles.option, (pressed || selected) && styles.selected]}
		>
			{icon}
			<Text style={styles.label}>{label}</Text>
		</Pressable>
	);
}

const styles = StyleSheet.create((theme) => ({
	backdrop: { position: "absolute", top: 0, bottom: 0, left: 0, right: 0 },
	layer: { flex: 1, backgroundColor: theme.colors.scrim, justifyContent: "flex-end" },
	sheet: {
		maxHeight: "80%",
		backgroundColor: theme.colors.phonePaper,
		borderTopLeftRadius: theme.borderRadius["2xl"],
		borderTopRightRadius: theme.borderRadius["2xl"],
		paddingHorizontal: theme.spacing[3],
		paddingTop: theme.spacing[2],
	},
	header: {
		flexDirection: "row",
		alignItems: "center",
		paddingLeft: theme.spacing[3],
		marginBottom: theme.spacing[2],
	},
	title: {
		flex: 1,
		color: theme.colors.phoneInk,
		fontSize: theme.fontSize.xl,
		fontWeight: theme.fontWeight.semibold,
	},
	close: { width: 44, minHeight: 44, justifyContent: "center", alignItems: "center" },
	option: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.spacing[3],
		minHeight: 48,
		paddingHorizontal: theme.spacing[3],
		paddingVertical: theme.spacing[2],
		borderRadius: theme.borderRadius.xl,
	},
	selected: { backgroundColor: theme.colors.phoneMist },
	label: { flex: 1, fontSize: theme.fontSize.content, color: theme.colors.phoneInk },
}));
