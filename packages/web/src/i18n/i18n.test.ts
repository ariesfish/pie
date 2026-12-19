import { describe, expect, it } from "vitest";
import { en } from "./en";
import { zhCN } from "./zh-CN";

function keyPaths(value: unknown, prefix = ""): string[] {
	if (!value || typeof value !== "object") return [prefix];
	return Object.entries(value as Record<string, unknown>)
		.flatMap(([key, child]) => keyPaths(child, prefix ? `${prefix}.${key}` : key))
		.sort();
}

describe("@pie/web i18n resources", () => {
	it("keeps zh-CN and en key sets identical", () => {
		expect(keyPaths(zhCN)).toEqual(keyPaths(en));
	});
});
