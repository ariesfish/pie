import { describe, expect, it } from "vitest";
import {
	extractSlashQuery,
	filterSlashCommands,
	mergeSlashCommands,
	parseSlashInput,
} from "./slash-commands";

describe("@pie/web slash-commands", () => {
	it("extracts autocomplete query only on single-token leading slash input", () => {
		expect(extractSlashQuery("/")).toBe("");
		expect(extractSlashQuery("/mod")).toBe("mod");
		expect(extractSlashQuery("/model gpt")).toBeNull();
		expect(extractSlashQuery("hello /model")).toBeNull();
		expect(extractSlashQuery("/mod\nline2")).toBeNull();
	});

	it("parses slash command name and argument cleanly", () => {
		expect(parseSlashInput("/model deepseek")).toEqual({
			name: "model",
			arg: "deepseek",
			raw: "/model deepseek",
		});
		expect(parseSlashInput("/compact")).toEqual({
			name: "compact",
			arg: "",
			raw: "/compact",
		});
		expect(parseSlashInput("plain message")).toBeNull();
	});

	it("merges builtin and daemon commands and ranks prefix matches first", () => {
		const merged = mergeSlashCommands([
			{ name: "skill:code-review", description: "Run review", source: "skill" },
			{ name: "plan", description: "Write plan", source: "prompt" },
		]);
		const matched = filterSlashCommands(merged, "mod");
		expect(matched[0]?.name).toBe("model");

		const skillMatch = filterSlashCommands(merged, "skill:");
		expect(skillMatch[0]?.name).toBe("skill:code-review");
	});
});
