// [pie] W4c-2/W4d + feature-pi-native-governance/T-004 web image attach surfaces.
// Picker, clipboard paste, and drag-and-drop all share `readImageFiles` with
// size/count guardrails and `DESIGN.md` v1.8 theme tokens.
import { useCallback, useRef } from "react";
import { AttachTrigger } from "./attach-ui";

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

export { AttachStrip } from "./attach-ui";

export function AttachButton(props: {
	label: string;
	currentCount?: number;
	onAttach(result: ReadImageFilesResult): void;
}) {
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

	return <AttachTrigger label={props.label} onPress={openPicker} />;
}
