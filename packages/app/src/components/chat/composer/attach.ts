// [pie] W4 attach platform dispatcher.
import { Platform } from "react-native";

import {
	AttachStrip as NativeStrip,
	AttachButton as NativeAttacher,
	readImageFiles as nativeReadImageFiles,
} from "./attach.native";
import {
	AttachStrip as WebStrip,
	AttachButton as WebAttacher,
	readImageFiles as webReadImageFiles,
} from "./attach.web";

export const AttachStrip = Platform.OS === "web" ? WebStrip : NativeStrip;
export const AttachButton = Platform.OS === "web" ? WebAttacher : NativeAttacher;
export const readImageFiles = Platform.OS === "web" ? webReadImageFiles : nativeReadImageFiles;
export {
	MAX_COMPOSER_IMAGE_BYTES,
	MAX_COMPOSER_IMAGE_MB,
	MAX_COMPOSER_IMAGES,
	validateIncomingImageFiles,
	type AttachmentValidationResult,
	type ComposerAttachment,
	type ReadImageFilesResult,
} from "./attach.traits";
