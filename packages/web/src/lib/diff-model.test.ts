import { describe, expect, it } from "vitest";
import {
	buildSplitRows,
	collapseUnchangedRows,
	computeInlineDiff,
	parseUnifiedPatch,
} from "./diff-model";

describe("@pie/web diff-model", () => {
	it("parses unified patch hunks with accurate line numbers and stats", () => {
		const patch = [
			"@@ -10,5 +10,6 @@ function greet()",
			" const prefix = 'hi';",
			"-const name = 'world';",
			"+const name = 'pie';",
			"+const excited = true;",
			" return prefix + name;",
		].join("\n");

		const parsed = parseUnifiedPatch(patch);
		expect(parsed.additions).toBe(2);
		expect(parsed.deletions).toBe(1);
		expect(parsed.hunks).toHaveLength(1);
		const lines = parsed.hunks[0]!.lines;
		expect(lines.map((l) => [l.kind, l.oldLine, l.newLine])).toEqual([
			["context", 10, 10],
			["del", 11, null],
			["add", null, 11],
			["add", null, 12],
			["context", 12, 13],
		]);
	});

	it("highlights intra-line changed spans between paired del/add lines", () => {
		const { oldSpans, newSpans } = computeInlineDiff(
			"const port = 8760;",
			"const port = 5173;",
		);
		expect(oldSpans.some((s) => s.changed && s.text.includes("8760"))).toBe(true);
		expect(newSpans.some((s) => s.changed && s.text.includes("5173"))).toBe(true);
		expect(oldSpans.map((s) => s.text).join("")).toBe("const port = 8760;");
		expect(newSpans.map((s) => s.text).join("")).toBe("const port = 5173;");
	});

	it("builds paired split rows and folds long runs of unchanged context lines", () => {
		const lines = [
			{ kind: "add" as const, text: "top", oldLine: null, newLine: 1 },
			...Array.from({ length: 12 }, (_, i) => ({
				kind: "context" as const,
				text: `ctx-${i}`,
				oldLine: i + 1,
				newLine: i + 2,
			})),
			{ kind: "del" as const, text: "old", oldLine: 13, newLine: null },
			{ kind: "add" as const, text: "new", oldLine: null, newLine: 14 },
		];

		const split = buildSplitRows(lines);
		// The del+add pair merges into a single side-by-side row with inline highlights.
		const lastRow = split[split.length - 1]!;
		expect(lastRow.left?.kind).toBe("del");
		expect(lastRow.right?.kind).toBe("add");
		expect(lastRow.leftSpans?.some((s) => s.changed)).toBe(true);
		expect(lastRow.rightSpans?.some((s) => s.changed)).toBe(true);

		// Long run of 12 context lines collapses with 3 lines kept on each edge (6 hidden).
		const folded = collapseUnchangedRows(lines, 3);
		const foldChunk = folded.find((item) => item.type === "fold");
		expect(foldChunk).toBeTruthy();
		expect(foldChunk?.type === "fold" ? foldChunk.lines.length : 0).toBe(6);
	});
});
