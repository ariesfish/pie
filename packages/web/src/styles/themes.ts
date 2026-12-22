/**
 * DESIGN.md v2.1 five distinct design-language personas (all WCAG AA >= 4.74:1).
 * Palette hex values live solely in `tokens.css` (single source of truth) and
 * mirror here solely for theme swatches & Settings visual preview cards.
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

export interface ThemePreviewSpec {
	canvas: string;
	rail: string;
	card: string;
	border: string;
	fg: string;
	fgMuted: string;
	accent: string;
	radius: number;
	fontVoice: "sans" | "mono" | "serif";
}

export interface ThemeMeta {
	id: ThemeId;
	label: string;
	mode: "dark" | "light";
	/** Design-language profile from ui-design style library. */
	styleName: string;
	/** Swatch preview dot color matching `--accent` in `tokens.css`. */
	swatch: string;
	shortcut: "1" | "2" | "3" | "4" | "5";
	/** Miniature UI preview palette for Settings -> Theme cards. */
	preview: ThemePreviewSpec;
}

export const THEME_LIST: readonly ThemeMeta[] = [
	{
		id: "obsidian",
		label: "Obsidian Signal",
		mode: "dark",
		styleName: "Noir Technical",
		swatch: "#38BDF8",
		shortcut: "1",
		preview: {
			canvas: "#0A0B0F",
			rail: "#111319",
			card: "#181C24",
			border: "#222631",
			fg: "#EDF2F7",
			fgMuted: "#8994A6",
			accent: "#38BDF8",
			radius: 6,
			fontVoice: "sans",
		},
	},
	{
		id: "emerald",
		label: "Carbon Emerald",
		mode: "dark",
		styleName: "Neon Terminal",
		swatch: "#22E59B",
		shortcut: "2",
		preview: {
			canvas: "#050807",
			rail: "#0A100D",
			card: "#111A16",
			border: "#284236",
			fg: "#E6F4EE",
			fgMuted: "#7E9C8F",
			accent: "#22E59B",
			radius: 2,
			fontVoice: "mono",
		},
	},
	{
		id: "violet",
		label: "Midnight Violet",
		mode: "dark",
		styleName: "Twilight Studio",
		swatch: "#C084FC",
		shortcut: "3",
		preview: {
			canvas: "#141224",
			rail: "#1B1831",
			card: "#242041",
			border: "#443D74",
			fg: "#F3F0FC",
			fgMuted: "#9D96C2",
			accent: "#C084FC",
			radius: 10,
			fontVoice: "sans",
		},
	},
	{
		id: "precisionLight",
		label: "Precision Light",
		mode: "light",
		styleName: "Swiss Studio",
		swatch: "#2563EB",
		shortcut: "4",
		preview: {
			canvas: "#FFFFFF",
			rail: "#F6F7FA",
			card: "#ECEFF5",
			border: "#CBD3E1",
			fg: "#0F172A",
			fgMuted: "#536075",
			accent: "#2563EB",
			radius: 6,
			fontVoice: "sans",
		},
	},
	{
		id: "warmPaper",
		label: "Warm Paper",
		mode: "light",
		styleName: "Warm Editorial",
		swatch: "#B54A25",
		shortcut: "5",
		preview: {
			canvas: "#FAF7F2",
			rail: "#F2ECE2",
			card: "#FFFDF9",
			border: "#CEC2AE",
			fg: "#211C17",
			fgMuted: "#60574C",
			accent: "#B54A25",
			radius: 9,
			fontVoice: "serif",
		},
	},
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
