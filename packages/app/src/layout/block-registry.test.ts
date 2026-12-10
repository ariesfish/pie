import { afterEach, describe, expect, it } from "vitest";
import { BUILTIN_BLOCK_KINDS, type BuiltinBlockKind } from "@pie/protocol";
import { getBuiltinBlockManifest, listBuiltinBlockManifests } from "./block-manifest";
import {
	clearBuiltinBlocksForTests,
	getBuiltinBlock,
	listBuiltinBlocks,
	registerBuiltinBlocks,
	type BuiltinBlockProps,
} from "./block-registry";

describe("builtin block manifest and registry", () => {
	afterEach(() => {
		clearBuiltinBlocksForTests();
	});

	it("declares a manifest for every BuiltinBlockKind", () => {
		const all = listBuiltinBlockManifests();
		expect(all.map((m) => m.kind).sort()).toEqual([...BUILTIN_BLOCK_KINDS].sort());
		for (const kind of BUILTIN_BLOCK_KINDS) {
			const manifest = getBuiltinBlockManifest(kind);
			expect(manifest.kind).toBe(kind);
			expect(manifest.labelKey.length).toBeGreaterThan(0);
		}
	});

	it("registers an exhaustive component map and resolves blocks with manifest metadata", () => {
		const Stub = (_props: BuiltinBlockProps) => null;
		const map = Object.fromEntries(
			BUILTIN_BLOCK_KINDS.map((kind) => [kind, Stub]),
		) as Record<BuiltinBlockKind, typeof Stub>;

		registerBuiltinBlocks(map);

		expect(listBuiltinBlocks()).toHaveLength(BUILTIN_BLOCK_KINDS.length);
		const session = getBuiltinBlock("session");
		expect(session?.component).toBe(Stub);
		expect(session?.supportsFloating).toBe(true);
		expect(getBuiltinBlock("sidebar")?.supportsFloating).toBe(false);
	});
});
