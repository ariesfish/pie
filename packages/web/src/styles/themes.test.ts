import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseThemeVarsFromCss } from "../layout/mod-bridge";
import {
	DEFAULT_THEME_ID,
	THEME_IDS,
	THEME_LIST,
	THEME_STORAGE_KEY,
	isThemeId,
	readPersistedTheme,
	resolveThemeFromShortcutKey,
	writePersistedTheme,
} from "./themes";

function hexToRgb(hex: string): [number, number, number] {
	const clean = hex.trim().replace(/^#/, "");
	return [
		parseInt(clean.slice(0, 2), 16),
		parseInt(clean.slice(2, 4), 16),
		parseInt(clean.slice(4, 6), 16),
	];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
	const f = (c: number) => {
		const s = c / 255;
		return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

function contrastRatio(hexA: string, hexB: string): number {
	const la = relativeLuminance(hexToRgb(hexA));
	const lb = relativeLuminance(hexToRgb(hexB));
	return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

describe("@pie/web themes", () => {
	it("exposes all 5 DESIGN.md v2.1 theme personas with obsidian default and 1..5 shortcuts", () => {
		expect(DEFAULT_THEME_ID).toBe("obsidian");
		expect(THEME_IDS).toEqual(["obsidian", "emerald", "violet", "precisionLight", "warmPaper"]);
		expect(THEME_LIST.map((t) => t.shortcut)).toEqual(["1", "2", "3", "4", "5"]);
		expect(new Set(THEME_LIST.map((t) => t.styleName)).size).toBe(5);
		expect(resolveThemeFromShortcutKey("1")).toBe("obsidian");
		expect(resolveThemeFromShortcutKey("4")).toBe("precisionLight");
		expect(resolveThemeFromShortcutKey("5")).toBe("warmPaper");
		expect(resolveThemeFromShortcutKey("9")).toBeNull();
		expect(isThemeId("emerald")).toBe(true);
		expect(isThemeId("unknown")).toBe(false);
	});

	it("matches tokens.css blocks, enforces WCAG AA >= 4.5:1 contrast, and differentiates personas", () => {
		const tokensCss = readFileSync(resolve(import.meta.dirname, "tokens.css"), "utf8");
		const indexHtml = readFileSync(resolve(import.meta.dirname, "../../index.html"), "utf8");
		const parsed = parseThemeVarsFromCss(tokensCss);

		const radiiSet = new Set<string>();
		const canvasBgSet = new Set<string>();

		for (const theme of THEME_LIST) {
			const vars = parsed[theme.id];
			expect(vars, `missing tokens.css block for ${theme.id}`).toBeTruthy();
			expect(vars!["--accent"]).toBe(theme.swatch);
			expect(vars!["--s0"]).toBe(theme.preview.canvas);
			expect(vars!["--s1"]).toBe(theme.preview.rail);
			expect(vars!["--fg"]).toBe(theme.preview.fg);
			expect(indexHtml).toContain(`"${theme.id}"`);

			// Persona structural differentiation tokens must be declared.
			expect(vars!["--r-md"]).toBeTruthy();
			expect(vars!["--font-display"]).toBeTruthy();
			expect(vars!["--font-chrome"]).toBeTruthy();
			radiiSet.add(`${vars!["--r-sm"]}/${vars!["--r-lg"]}`);
			canvasBgSet.add(vars!["--canvas-bg"] ?? "");

			// WCAG AA >= 4.5:1 verification across primary/secondary/tertiary text & semantic chips.
			const pairs: Array<[string, string, string]> = [
				["fg on s0", vars!["--fg"]!, vars!["--s0"]!],
				["fg on s1", vars!["--fg"]!, vars!["--s1"]!],
				["fg on s2", vars!["--fg"]!, vars!["--s2"]!],
				["fg on code", vars!["--fg"]!, vars!["--code"]!],
				["fg on card-bg", vars!["--fg"]!, vars!["--card-bg"]!],
				["fg2 on s0", vars!["--fg2"]!, vars!["--s0"]!],
				["fg2 on s1", vars!["--fg2"]!, vars!["--s1"]!],
				["fg2 on s2", vars!["--fg2"]!, vars!["--s2"]!],
				["fg3 on s0", vars!["--fg3"]!, vars!["--s0"]!],
				["fg3 on s1", vars!["--fg3"]!, vars!["--s1"]!],
				["fg3 on s2", vars!["--fg3"]!, vars!["--s2"]!],
				["fg3 on s3", vars!["--fg3"]!, vars!["--s3"]!],
				["on-accent on accent", vars!["--on-accent"]!, vars!["--accent"]!],
				["accent-ink on s0", vars!["--accent-ink"]!, vars!["--s0"]!],
				["accent-ink on s1", vars!["--accent-ink"]!, vars!["--s1"]!],
				["accent-ink on s2", vars!["--accent-ink"]!, vars!["--s2"]!],
				["ok on ok-soft", vars!["--ok"]!, vars!["--ok-soft"]!],
				["warn on warn-soft", vars!["--warn"]!, vars!["--warn-soft"]!],
				["bad on bad-soft", vars!["--bad"]!, vars!["--bad-soft"]!],
			];
			for (const [label, fg, bg] of pairs) {
				expect(
					contrastRatio(fg, bg),
					`${theme.id}: ${label} (${fg} on ${bg}) below WCAG AA 4.5:1`,
				).toBeGreaterThanOrEqual(4.5);
			}
		}

		// Ensure the 5 themes genuinely differ in geometry, typography voice, and canvas surface.
		expect(radiiSet.size).toBeGreaterThanOrEqual(4);
		expect(canvasBgSet.size).toBe(5);
		expect(parsed.emerald!["--font-chrome"]).toContain("--font-mono");
		expect(parsed.warmPaper!["--font-display"]).toContain("--font-serif");
		expect(indexHtml).toContain(`"${THEME_STORAGE_KEY}"`);
	});

	it("persists and restores valid themes from localStorage with safe fallback", () => {
		const store = new Map<string, string>();
		const fakeStorage = {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => {
				store.set(k, v);
			},
			removeItem: (k: string) => {
				store.delete(k);
			},
		};
		const prev = (globalThis as { localStorage?: unknown }).localStorage;
		Object.defineProperty(globalThis, "localStorage", {
			configurable: true,
			value: fakeStorage,
		});
		try {
			expect(readPersistedTheme()).toBe("obsidian");
			writePersistedTheme("warmPaper");
			expect(store.get(THEME_STORAGE_KEY)).toBe("warmPaper");
			expect(readPersistedTheme()).toBe("warmPaper");

			store.set(THEME_STORAGE_KEY, "invalid-theme");
			expect(readPersistedTheme()).toBe("obsidian");
		} finally {
			Object.defineProperty(globalThis, "localStorage", { configurable: true, value: prev });
		}
	});
});
