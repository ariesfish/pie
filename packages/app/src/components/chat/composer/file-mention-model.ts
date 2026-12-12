/**
 * Pure `@` workspace file mention detection, ranking, and text replacement
 * (feature-pi-native-governance/T-004). Zero React Native imports so it stays
 * trivially unit-testable.
 */

export interface ActiveFileMention {
	/** Index of the `@` character in `text`. */
	start: number;
	/** Exclusive end index (cursor position) in `text`. */
	end: number;
	/** Substring after `@` up to cursor. */
	query: string;
}

/**
 * Detects an active `@query` mention ending at `cursorPos`.
 * Requires `@` to be at position 0 or preceded by whitespace so emails like
 * `user@example.com` never trigger the popover.
 */
export function detectFileMention(text: string, cursorPos: number): ActiveFileMention | null {
	const end = Math.max(0, Math.min(cursorPos, text.length));
	const before = text.slice(0, end);
	let i = before.length - 1;
	while (i >= 0 && !/\s/.test(before[i]!)) {
		if (before[i] === "@") {
			const prev = i > 0 ? before[i - 1]! : "";
			if (i === 0 || /\s/.test(prev)) {
				const query = before.slice(i + 1);
				// Avoid triggering if the token already contains another `@`.
				if (query.includes("@")) return null;
				return { start: i, end, query };
			}
			return null;
		}
		i -= 1;
	}
	return null;
}

/**
 * Replaces the active `@query` span with `@<filePath> ` and returns the updated
 * draft text and next cursor position.
 */
export function applyFileMention(
	text: string,
	mention: Pick<ActiveFileMention, "start" | "end">,
	filePath: string,
): { nextText: string; nextCursor: number } {
	const prefix = text.slice(0, mention.start);
	const suffix = text.slice(mention.end);
	const inserted = `@${filePath}`;
	const needsSpace = suffix.length === 0 || !/^\s/.test(suffix);
	const spacer = needsSpace ? " " : "";
	const nextText = `${prefix}${inserted}${spacer}${suffix}`;
	const advanceAfterSpace = needsSpace || suffix.startsWith(" ") ? 1 : 0;
	return {
		nextText,
		nextCursor: prefix.length + inserted.length + advanceAfterSpace,
	};
}

function basenameOf(path: string): string {
	const idx = path.lastIndexOf("/");
	return idx >= 0 ? path.slice(idx + 1) : path;
}

/**
 * Ranks workspace-relative POSIX file paths against a `@` query:
 *   0: basename starts with query
 *   1: full path starts with query
 *   2: basename contains query
 *   3: full path contains query
 */
export function filterWorkspaceFiles(
	files: readonly string[],
	query: string,
	limit = 8,
): string[] {
	const q = query.trim().toLowerCase();
	if (!q) {
		return [...files].sort((a, b) => a.localeCompare(b)).slice(0, limit);
	}
	const ranked: Array<{ path: string; tier: number }> = [];
	for (const path of files) {
		const lowerPath = path.toLowerCase();
		const lowerBase = basenameOf(lowerPath);
		if (lowerBase.startsWith(q)) {
			ranked.push({ path, tier: 0 });
		} else if (lowerPath.startsWith(q)) {
			ranked.push({ path, tier: 1 });
		} else if (lowerBase.includes(q)) {
			ranked.push({ path, tier: 2 });
		} else if (lowerPath.includes(q)) {
			ranked.push({ path, tier: 3 });
		}
	}
	ranked.sort((a, b) => {
		if (a.tier !== b.tier) return a.tier - b.tier;
		if (a.path.length !== b.path.length) return a.path.length - b.path.length;
		return a.path.localeCompare(b.path);
	});
	return ranked.slice(0, limit).map((r) => r.path);
}
