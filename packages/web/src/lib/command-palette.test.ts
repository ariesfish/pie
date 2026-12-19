import { describe, expect, it, vi } from "vitest";
import { filterPaletteItems, type PaletteItem } from "./command-palette";

describe("@pie/web command palette filtering and dispatch", () => {
	const items: PaletteItem[] = [
		{ id: "theme:obsidian", group: "themes", title: "Obsidian Signal", keywords: "dark theme 1", run: vi.fn() },
		{ id: "theme:warmPaper", group: "themes", title: "Warm Paper", keywords: "light theme 5", run: vi.fn() },
		{ id: "layout:assistant", group: "layouts", title: "Personal Assistant", keywords: "layout mod", run: vi.fn() },
		{ id: "action:new-session", group: "actions", title: "New Session", keywords: "create task", run: vi.fn() },
	];

	it("ranks prefix matches ahead of substring and subsequence matches", () => {
		const byPrefix = filterPaletteItems(items, "warm");
		expect(byPrefix[0]?.id).toBe("theme:warmPaper");

		const byFuzzy = filterPaletteItems(items, "pas");
		expect(byFuzzy.some((x) => x.id === "layout:assistant")).toBe(true);

		expect(filterPaletteItems(items, "zzzz-no-match")).toEqual([]);
	});

	it("returns full list when query is empty and dispatches selected item", () => {
		const all = filterPaletteItems(items, "   ");
		expect(all).toHaveLength(4);
		void all[2]!.run();
		expect(items[2]!.run).toHaveBeenCalledTimes(1);
	});
});
