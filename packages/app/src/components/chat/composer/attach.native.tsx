// [pie] W4d + feature-pi-native-governance/T-004 native image attach surfaces.
import { useRef } from "react";
import { Alert } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { AttachTrigger } from "./attach-ui";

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

export { AttachStrip } from "./attach-ui";

export function AttachButton(props: {
	label: string;
	currentCount?: number;
	onAttach(result: ReadImageFilesResult): void;
}) {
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

	return <AttachTrigger label={props.label} onPress={() => void pick()} />;
}
