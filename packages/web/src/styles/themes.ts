/**
 * DESIGN.md v2.0 five WCAG AA themes.
 * Palette hex values live solely in `tokens.css` (single source of truth).
 */

export const THEME_IDS = [
	"obsidian",
	"emerald",
	"violet",
	"precisionLight",
	"warmPaper",
] as const;

export type ThemeId = (typeof THEME_IDS)[number];

export const DEFAULT_THEME_ID: ThemeId = "obsidian";
export const THEME_STORAGE_KEY = "pie-web-theme";

export interface ThemeMeta {
	id: ThemeId;
	label: string;
	mode: "dark" | "light";
	/** Swatch preview dot color matching `--accent` in `tokens.css`. */
	swatch: string;
	shortcut: "1" | "2" | "3" | "4" | "5";
}

export const THEME_LIST: readonly ThemeMeta[] = [
	{ id: "obsidian", label: "Obsidian Signal", mode: "dark", swatch: "#38BDF8", shortcut: "1" },
	{ id: "emerald", label: "Carbon Emerald", mode: "dark", swatch: "#34D399", shortcut: "2" },
	{ id: "violet", label: "Midnight Violet", mode: "dark", swatch: "#A78BFA", shortcut: "3" },
	{ id: "precisionLight", label: "Precision Light", mode: "light", swatch: "#2563EB", shortcut: "4" },
	{ id: "warmPaper", label: "Warm Paper", mode: "light", swatch: "#B54A25", shortcut: "5" },
];

const THEME_BY_ID = new Map<string, ThemeMeta>(THEME_LIST.map((t) => [t.id, t]));

export function isThemeId(value: unknown): value is ThemeId {
	return typeof value === "string" && THEME_BY_ID.has(value);
}

export function getThemeMeta(id: ThemeId): ThemeMeta {
	return THEME_BY_ID.get(id) ?? THEME_LIST[0]!;
}

export function readPersistedTheme(): ThemeId {
	if (typeof localStorage === "undefined") return DEFAULT_THEME_ID;
	try {
		const raw = localStorage.getItem(THEME_STORAGE_KEY);
		return isThemeId(raw) ? raw : DEFAULT_THEME_ID;
	} catch {
		return DEFAULT_THEME_ID;
	}
}

export function writePersistedTheme(id: ThemeId): void {
	if (typeof localStorage === "undefined") return;
	try {
		localStorage.setItem(THEME_STORAGE_KEY, id);
	} catch {
		// Ignore private-mode storage failures.
	}
}

export function applyThemeToDocument(id: ThemeId): void {
	if (typeof document === "undefined") return;
	document.documentElement.dataset.theme = id;
}

export function resolveThemeFromShortcutKey(key: string): ThemeId | null {
	const found = THEME_LIST.find((t) => t.shortcut === key);
	return found ? found.id : null;
}
