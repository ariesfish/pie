/**
 * Lightweight `@` workspace file mention popover mounted above the Composer
 * card (feature-pi-native-governance/T-004).
 */
import { Pressable, ScrollView, Text, View } from "react-native";
import { File } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, useUnistyles } from "react-native-unistyles";

export interface FileMentionPopoverProps {
	items: readonly string[];
	activeIndex: number;
	loading?: boolean;
	onSelect: (filePath: string) => void;
}

export function FileMentionPopover({
	items,
	activeIndex,
	loading = false,
	onSelect,
}: FileMentionPopoverProps) {
	const { t } = useTranslation();
	const { theme } = useUnistyles();

	return (
		<View style={styles.menu} testID="composer-file-mention-menu">
			<Text style={styles.header}>{t("chat.mentionTitle")}</Text>
			{items.length === 0 ? (
				<Text style={styles.empty}>
					{loading ? t("chat.mentionLoading") : t("chat.mentionEmpty")}
				</Text>
			) : (
				<ScrollView style={styles.scroll} keyboardShouldPersistTaps="always">
					{items.map((filePath, index) => {
						const active = index === activeIndex;
						return (
							<Pressable
								key={filePath}
								accessibilityRole="button"
								accessibilityLabel={`@${filePath}`}
								testID={`composer-file-mention-item-${index}`}
								onPress={() => onSelect(filePath)}
								style={({ pressed }) => [
									styles.item,
									(active || pressed) && styles.itemActive,
								]}
							>
								<File size={13} color={theme.colors.foregroundMuted} strokeWidth={1.5} />
								<Text style={styles.itemPath} numberOfLines={1}>
									{filePath}
								</Text>
							</Pressable>
						);
					})}
				</ScrollView>
			)}
		</View>
	);
}

const styles = StyleSheet.create((theme) => ({
	menu: {
		position: "absolute",
		bottom: "100%",
		left: 0,
		right: 0,
		marginBottom: theme.spacing[1.5],
		backgroundColor: theme.colors.surface0,
		borderRadius: theme.borderRadius.lg,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.borderAccent,
		padding: theme.spacing[1],
		zIndex: 45,
		...theme.shadow.md,
	},
	header: {
		color: theme.colors.foregroundExtraMuted,
		fontSize: theme.fontSize.sm,
		fontWeight: theme.fontWeight.medium,
		paddingHorizontal: theme.spacing[2],
		paddingTop: theme.spacing[1],
		paddingBottom: theme.spacing[0.5],
	},
	scroll: {
		maxHeight: 220,
	},
	item: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.spacing[2],
		minHeight: { xs: 44, md: 30 },
		paddingHorizontal: theme.spacing[2],
		paddingVertical: theme.spacing[1],
		borderRadius: theme.borderRadius.md,
	},
	itemActive: {
		backgroundColor: theme.colors.surface2,
	},
	itemPath: {
		flex: 1,
		color: theme.colors.foreground,
		fontSize: theme.fontSize.ui,
		fontFamily: theme.fontFamily.mono,
	},
	empty: {
		color: theme.colors.foregroundMuted,
		fontSize: theme.fontSize.sm,
		paddingHorizontal: theme.spacing[2],
		paddingVertical: theme.spacing[2],
	},
}));
