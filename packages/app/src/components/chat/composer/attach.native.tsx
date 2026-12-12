// [pie] W4d + feature-pi-native-governance/T-004 native image attach surfaces.
import { useRef } from "react";
import { Alert, Image, Pressable, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { ImagePlus, X } from "lucide-react-native";
import { StyleSheet, useUnistyles } from "react-native-unistyles";

import {
	MAX_COMPOSER_IMAGES,
	type ComposerAttachment,
	type ReadImageFilesResult,
} from "./attach.traits";

export type { ComposerAttachment, ReadImageFilesResult } from "./attach.traits";

export async function readImageFiles(
	_files: readonly File[],
	_currentCount: number,
): Promise<ReadImageFilesResult> {
	return { attachments: [], oversizedCount: 0, overLimitCount: 0, nonImageCount: 0 };
}

export function AttachStrip(props: {
	images: ComposerAttachment[];
	onRemove(index: number): void;
	label: string;
}) {
	const { theme } = useUnistyles();
	if (props.images.length === 0) return null;
	return (
		<View style={styles.imageStrip} testID="composer-attach-strip">
			{props.images.map((img, i) => (
				<View
					key={`${i}:${img.preview.slice(-24)}`}
					style={styles.thumbWrap}
					testID={`composer-attach-thumb-${i}`}
				>
					<Image source={{ uri: img.preview }} style={styles.thumbImg} />
					<Pressable
						style={styles.thumbRemove}
						accessibilityLabel={props.label}
						onPress={() => props.onRemove(i)}
					>
						<X size={10} color={theme.colors.accentForeground} strokeWidth={2} />
					</Pressable>
				</View>
			))}
		</View>
	);
}

export function AttachButton(props: {
	label: string;
	currentCount?: number;
	onAttach(result: ReadImageFilesResult): void;
}) {
	const { theme } = useUnistyles();
	const [permission, requestPermission] = ImagePicker.useMediaLibraryPermissions();
	const pickingRef = useRef(false);

	const pick = async () => {
		if (pickingRef.current) return;
		pickingRef.current = true;
		try {
			let perm = permission;
			if (!perm || perm.status === ImagePicker.PermissionStatus.UNDETERMINED || !perm.granted) {
				perm = await requestPermission();
			}
			if (!perm?.granted) {
				Alert.alert("Photos access needed", "Allow photo library access to attach images.");
				return;
			}
			const result = await ImagePicker.launchImageLibraryAsync({
				mediaTypes: ["images"],
				allowsMultipleSelection: true,
				quality: 0.8,
				base64: true,
			});
			if (result.canceled) return;
			const remaining = Math.max(0, MAX_COMPOSER_IMAGES - (props.currentCount ?? 0));
			let overLimitCount = 0;
			const attachments: ComposerAttachment[] = [];
			for (const asset of result.assets) {
				if (!asset.base64) continue;
				if (attachments.length >= remaining) {
					overLimitCount += 1;
					continue;
				}
				const mimeType = asset.mimeType ?? "image/jpeg";
				attachments.push({
					data: asset.base64,
					mimeType,
					preview: `data:${mimeType};base64,${asset.base64}`,
				});
			}
			if (attachments.length > 0 || overLimitCount > 0) {
				props.onAttach({
					attachments,
					oversizedCount: 0,
					overLimitCount,
					nonImageCount: 0,
				});
			}
		} finally {
			pickingRef.current = false;
		}
	};

	return (
		<Pressable style={styles.attachBtn} accessibilityLabel={props.label} onPress={() => void pick()}>
			<ImagePlus size={16} color={theme.colors.foregroundMuted} strokeWidth={1.5} />
		</Pressable>
	);
}

const styles = StyleSheet.create((theme) => ({
	imageStrip: {
		flexDirection: "row",
		flexWrap: "wrap",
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
		top: 3,
		right: 3,
		width: 16,
		height: 16,
		borderRadius: theme.borderRadius.full,
		backgroundColor: theme.colors.scrim,
		alignItems: "center",
		justifyContent: "center",
	},
	attachBtn: {
		alignSelf: "flex-end",
		padding: theme.spacing[2],
		borderRadius: theme.borderRadius.md,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.border,
		marginBottom: theme.spacing[1],
	},
}));
