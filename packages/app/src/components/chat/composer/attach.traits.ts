// Shared attachment traits & pure guardrails (feature-pi-native-governance/T-004).
export interface ComposerAttachment {
	data: string;
	mimeType: string;
	preview: string;
}

export const MAX_COMPOSER_IMAGES = 8;
export const MAX_COMPOSER_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MiB per image
export const MAX_COMPOSER_IMAGE_MB = 5;

export type AttachmentRejection = "too_large" | "too_many" | "unsupported_type";

export interface AttachmentValidationResult<T> {
	accepted: T[];
	rejections: AttachmentRejection[];
	oversizedCount: number;
	overLimitCount: number;
	nonImageCount: number;
}

export interface ReadImageFilesResult {
	attachments: ComposerAttachment[];
	oversizedCount: number;
	overLimitCount: number;
	nonImageCount: number;
}

export interface ReadImageFilesResult {
	attachments: ComposerAttachment[];
	oversizedCount: number;
	overLimitCount: number;
	nonImageCount: number;
}

export interface ImageFileLike {
	type: string;
	size: number;
}

/**
 * Validates incoming image files against mime type, per-file size limit, and
 * remaining attachment slots without mutating caller inputs.
 */
export function validateIncomingImageFiles<T extends ImageFileLike>(
	files: readonly T[],
	currentCount: number,
	limits: { maxImages?: number; maxBytes?: number } = {},
): AttachmentValidationResult<T> {
	const maxImages = limits.maxImages ?? MAX_COMPOSER_IMAGES;
	const maxBytes = limits.maxBytes ?? MAX_COMPOSER_IMAGE_BYTES;
	const accepted: T[] = [];
	const rejectionSet = new Set<AttachmentRejection>();
	let oversizedCount = 0;
	let overLimitCount = 0;
	let nonImageCount = 0;
	let remaining = Math.max(0, maxImages - currentCount);

	for (const file of files) {
		if (!file.type || !file.type.startsWith("image/")) {
			nonImageCount += 1;
			rejectionSet.add("unsupported_type");
			continue;
		}
		if (file.size > maxBytes) {
			oversizedCount += 1;
			rejectionSet.add("too_large");
			continue;
		}
		if (remaining <= 0) {
			overLimitCount += 1;
			rejectionSet.add("too_many");
			continue;
		}
		accepted.push(file);
		remaining -= 1;
	}

	return {
		accepted,
		rejections: [...rejectionSet],
		oversizedCount,
		overLimitCount,
		nonImageCount,
	};
}
