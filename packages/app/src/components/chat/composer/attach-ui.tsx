import { Image, Pressable, ScrollView, View } from "react-native";
import { ImagePlus, Plus, X } from "lucide-react-native";
import { StyleSheet, useUnistyles } from "react-native-unistyles";
import { useIsCompactFormFactor } from "@/constants/layout";
import type { ComposerAttachment } from "./attach.traits";

export function AttachTrigger({ label, onPress }: { label: string; onPress: () => void }) {
	const { theme } = useUnistyles();
	const compact = useIsCompactFormFactor();
	return (
		<Pressable
			accessibilityRole="button"
			style={compact ? styles.phoneAttach : styles.attachBtn}
			accessibilityLabel={label}
			onPress={onPress}
		>
			{compact ? (
				<Plus size={26} color={theme.colors.phoneInk} strokeWidth={1.6} />
			) : (
				<ImagePlus size={16} color={theme.colors.foregroundMuted} strokeWidth={1.5} />
			)}
		</Pressable>
	);
}

export function AttachStrip(props: {
	images: ComposerAttachment[];
	onRemove(index: number): void;
	label: string;
}) {
	const compact = useIsCompactFormFactor();
	const { theme } = useUnistyles();
	if (props.images.length === 0) return null;
	const thumbs = props.images.map((img, i) => (
		<View
			key={`${i}:${img.preview.slice(-24)}`}
			style={styles.thumbWrap}
			testID={`composer-attach-thumb-${i}`}
		>
			<Image source={{ uri: img.preview }} style={styles.thumbImg} />
			<Pressable
				style={styles.thumbRemove}
				accessibilityRole="button"
				accessibilityLabel={props.label}
				onPress={() => props.onRemove(i)}
			>
				<View style={styles.badge}>
					<X size={compact ? 14 : 10} color={theme.colors.accentForeground} strokeWidth={2} />
				</View>
			</Pressable>
		</View>
	));
	if (!compact) {
		return (
			<View style={[styles.imageStrip, styles.wrap]} testID="composer-attach-strip">
				{thumbs}
			</View>
		);
	}
	return (
		<ScrollView
			horizontal
			keyboardShouldPersistTaps="handled"
			contentContainerStyle={styles.imageStrip}
			testID="composer-attach-strip"
		>
			{thumbs}
		</ScrollView>
	);
}

const styles = StyleSheet.create((theme) => ({
	wrap: { flexWrap: "wrap" },
	imageStrip: {
		flexDirection: "row",
		gap: theme.spacing[2],
		paddingHorizontal: theme.spacing[3],
		paddingTop: theme.spacing[2],
	},
	thumbWrap: {
		position: "relative",
		borderRadius: theme.borderRadius.md,
		overflow: "hidden",
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.border,
	},
	thumbImg: { width: 64, height: 64 },
	thumbRemove: {
		position: "absolute",
		top: 0,
		right: 0,
		width: { xs: 44, md: 22 },
		height: { xs: 44, md: 22 },
		padding: theme.spacing[1],
		alignItems: "flex-end",
	},
	badge: {
		width: { xs: 22, md: 16 },
		height: { xs: 22, md: 16 },
		borderRadius: theme.borderRadius.full,
		backgroundColor: theme.colors.scrim,
		alignItems: "center",
		justifyContent: "center",
	},
	phoneAttach: { width: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
	attachBtn: {
		alignSelf: "flex-end",
		padding: theme.spacing[2],
		borderRadius: theme.borderRadius.md,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.border,
		marginBottom: theme.spacing[1],
	},
}));
