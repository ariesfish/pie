// [pie] W4c-2/W4d + feature-pi-native-governance/T-004 web image attach surfaces.
// Picker, clipboard paste, and drag-and-drop all share `readImageFiles` with
// size/count guardrails and `DESIGN.md` v1.8 theme tokens.
import { useCallback, useRef } from "react";
import { Image, Pressable, View } from "react-native";
import { ImagePlus, X } from "lucide-react-native";
import { StyleSheet, useUnistyles } from "react-native-unistyles";

import {
	validateIncomingImageFiles,
	type ComposerAttachment,
	type ReadImageFilesResult,
} from "./attach.traits";

export type { ComposerAttachment, ReadImageFilesResult } from "./attach.traits";

export async function readImageFiles(
	files: readonly File[],
	currentCount: number,
): Promise<ReadImageFilesResult> {
	const { accepted, oversizedCount, overLimitCount, nonImageCount } = validateIncomingImageFiles(
		files,
		currentCount,
	);
	if (accepted.length === 0) {
		return { attachments: [], oversizedCount, overLimitCount, nonImageCount };
	}

	const loaded = await Promise.all(
		accepted.map(
			(file) =>
				new Promise<ComposerAttachment | null>((resolve) => {
					const reader = new FileReader();
					reader.onload = () => {
						const url = typeof reader.result === "string" ? reader.result : null;
						if (!url) return resolve(null);
						resolve({
							data: url.slice(url.indexOf(",") + 1),
							mimeType: file.type,
							preview: url,
						});
					};
					reader.onerror = () => resolve(null);
					reader.readAsDataURL(file);
				}),
		),
	);
	return {
		attachments: loaded.filter((x): x is ComposerAttachment => x != null),
		oversizedCount,
		overLimitCount,
		nonImageCount,
	};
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
	const pickerRef = useRef<HTMLInputElement | null>(null);
	const propsRef = useRef(props);
	propsRef.current = props;

	const openPicker = useCallback(() => {
		if (pickerRef.current) {
			pickerRef.current.value = "";
			pickerRef.current.click();
			return;
		}
		const input = document.createElement("input");
		input.type = "file";
		input.accept = "image/*";
		input.multiple = true;
		input.style.display = "none";
		input.addEventListener("change", () => {
			const files = input.files;
			if (!files || files.length === 0) return;
			void readImageFiles(Array.from(files), propsRef.current.currentCount ?? 0).then(
				(result) => {
					if (
						result.attachments.length > 0 ||
						result.oversizedCount > 0 ||
						result.overLimitCount > 0 ||
						result.nonImageCount > 0
					) {
						propsRef.current.onAttach(result);
					}
				},
			);
		});
		document.body.appendChild(input);
		pickerRef.current = input;
		input.click();
	}, []);

	return (
		<Pressable
			style={styles.attachBtn}
			accessibilityLabel={props.label}
			onPress={openPicker}
		>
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
