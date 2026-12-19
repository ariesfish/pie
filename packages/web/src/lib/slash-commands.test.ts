import { describe, expect, it } from "vitest";
import {
	BUILTIN_SLASH_COMMANDS,
	extractSlashQuery,
	filterSlashCommands,
	mergeSlashCommands,
	parseSlashInput,
} from "./slash-commands";

describe("@pie/web slash-commands", () => {
	it("keeps built-in slash commands minimal (only actions without UI controls)", () => {
		expect(BUILTIN_SLASH_COMMANDS.map((c) => c.name)).toEqual(["compact", "clear"]);
	});

	it("extracts autocomplete query only on single-token leading slash input", () => {
		expect(extractSlashQuery("/")).toBe("");
		expect(extractSlashQuery("/com")).toBe("com");
		expect(extractSlashQuery("/compact keep auth")).toBeNull();
		expect(extractSlashQuery("hello /compact")).toBeNull();
		expect(extractSlashQuery("/com\nline2")).toBeNull();
	});

	it("parses slash command name and argument cleanly", () => {
		expect(parseSlashInput("/compact keep auth notes")).toEqual({
			name: "compact",
			arg: "keep auth notes",
			raw: "/compact keep auth notes",
		});
		expect(parseSlashInput("/clear")).toEqual({
			name: "clear",
			arg: "",
			raw: "/clear",
		});
		expect(parseSlashInput("plain message")).toBeNull();
	});

	it("merges builtin and daemon commands and ranks prefix matches first", () => {
		const merged = mergeSlashCommands([
			{ name: "skill:code-review", description: "Run review", source: "skill" },
			{ name: "plan", description: "Write plan", source: "prompt" },
		]);
		const matched = filterSlashCommands(merged, "com");
		expect(matched[0]?.name).toBe("compact");

		const skillMatch = filterSlashCommands(merged, "skill:");
		expect(skillMatch[0]?.name).toBe("skill:code-review");
	});
});
