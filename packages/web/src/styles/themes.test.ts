import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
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

describe("@pie/web themes", () => {
	it("exposes all 5 DESIGN.md v2.0 themes with obsidian default and 1..5 shortcuts", () => {
		expect(DEFAULT_THEME_ID).toBe("obsidian");
		expect(THEME_IDS).toEqual(["obsidian", "emerald", "violet", "precisionLight", "warmPaper"]);
		expect(THEME_LIST.map((t) => t.shortcut)).toEqual(["1", "2", "3", "4", "5"]);
		expect(resolveThemeFromShortcutKey("1")).toBe("obsidian");
		expect(resolveThemeFromShortcutKey("4")).toBe("precisionLight");
		expect(resolveThemeFromShortcutKey("5")).toBe("warmPaper");
		expect(resolveThemeFromShortcutKey("9")).toBeNull();
		expect(isThemeId("emerald")).toBe(true);
		expect(isThemeId("unknown")).toBe(false);
	});

	it("matches tokens.css blocks and index.html pre-paint list (single source of truth)", () => {
		const tokensCss = readFileSync(resolve(import.meta.dirname, "tokens.css"), "utf8");
		const indexHtml = readFileSync(resolve(import.meta.dirname, "../../index.html"), "utf8");

		for (const theme of THEME_LIST) {
			const blockRegex = new RegExp(`data-theme="${theme.id}"\\]\\s*\\{([\\s\\S]*?)\\}`);
			const match = tokensCss.match(blockRegex);
			expect(match, `missing tokens.css block for ${theme.id}`).toBeTruthy();
			const block = match![1]!;
			expect(block).toContain(`--accent: ${theme.swatch};`);
			expect(block).toContain("--accent-ink:");
			expect(indexHtml).toContain(`"${theme.id}"`);
		}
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
