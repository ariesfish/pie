export type PaletteGroup =
	| "actions"
	| "themes"
	| "layouts"
	| "inspector"
	| "workspaces"
	| "sessions";

export interface PaletteItem {
	id: string;
	group: PaletteGroup;
	title: string;
	subtitle?: string;
	keywords?: string;
	badge?: string;
	active?: boolean;
	run: () => void | Promise<void>;
}

/**
 * Lightweight fuzzy + substring matcher:
 * - exact prefix match scores highest (3)
 * - substring match scores medium (2)
 * - ordered character subsequence match scores base (1)
 * - non-match returns 0
 */
export function scorePaletteMatch(query: string, item: PaletteItem): number {
	const q = query.trim().toLowerCase();
	if (!q) return 1;
	const haystack = `${item.title} ${item.subtitle ?? ""} ${item.keywords ?? ""} ${item.group}`.toLowerCase();
	if (item.title.toLowerCase().startsWith(q)) {
		return 300 - Math.min(item.title.length, 90);
	}
	const idx = haystack.indexOf(q);
	if (idx >= 0) return 200 - Math.min(idx, 100);

	let qi = 0;
	for (let hi = 0; hi < haystack.length && qi < q.length; hi += 1) {
		if (haystack[hi] === q[qi]) qi += 1;
	}
	return qi === q.length ? 100 : 0;
}

export function filterPaletteItems(items: readonly PaletteItem[], query: string): PaletteItem[] {
	const trimmed = query.trim();
	if (!trimmed) return [...items];
	return items
		.map((item) => ({ item, score: scorePaletteMatch(trimmed, item) }))
		.filter((entry) => entry.score > 0)
		.sort((a, b) => b.score - a.score)
		.map((entry) => entry.item);
}
