import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	BUILTIN_BLOCK_KINDS,
	createCodingLayout,
	LAYOUT_COLOR_TOKENS,
	LAYOUT_ESCAPE_SHORTCUT,
	UI_MOD_PERMISSIONS,
} from "@pie/protocol";
import { PIE_MOD_SDK_SOURCE } from "../src/services/ui-http-service.js";
import { buildLayoutTemplateDocument } from "../src/services/ui-scaffolds.js";
import {
	generatePieModDts,
	generatePieUiAgentsMd,
	syncGeneratedUiDocs,
} from "../src/services/ui-docs-generator.js";
import { validateUiPath } from "../src/services/ui-validator.js";

describe("Agent self-authoring UI loop (T-007): generated docs & headless validator", () => {
	let root: string;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "pie-ui-authoring-"));
	});

	afterEach(() => {
		rmSync(root, { recursive: true, force: true });
	});

	it("generates AGENTS.md and pie-mod.d.ts strictly synced with protocol constants and SDK", () => {
		const agentsMd = generatePieUiAgentsMd();
		const dts = generatePieModDts();

		for (const kind of BUILTIN_BLOCK_KINDS) {
			expect(agentsMd).toContain(kind);
		}
		for (const token of LAYOUT_COLOR_TOKENS) {
			expect(agentsMd).toContain(token);
		}
		for (const perm of UI_MOD_PERMISSIONS) {
			expect(agentsMd).toContain(perm);
		}
		expect(agentsMd).toContain(LAYOUT_ESCAPE_SHORTCUT);

		// Drift guard: every method declared on PieModApi in pie-mod.d.ts must exist in PIE_MOD_SDK_SOURCE.
		const methods = [
			"getState",
			"getProps",
			"getTheme",
			"onInit",
			"onState",
			"onTheme",
			"run",
			"setShared",
			"listFiles",
			"readFile",
			"writeFile",
			"getMediaUrl",
			"getMediaTicket",
			"invokeAction",
			"reportError",
		];
		for (const method of methods) {
			expect(dts).toContain(`${method}(`);
			expect(PIE_MOD_SDK_SOURCE).toContain(`${method}:`);
		}
		expect(agentsMd).toContain("runtime-diagnostics.json");
		expect(agentsMd).toContain("mod.runtime.log");
		// Embedded browser SDK must always parse cleanly as valid JavaScript.
		expect(() => new vm.Script(PIE_MOD_SDK_SOURCE, { filename: "pie-mod-sdk.js" })).not.toThrow();

		const written = syncGeneratedUiDocs(root);
		expect(existsSync(written.agentsMdPath)).toBe(true);
		expect(existsSync(written.dtsPath)).toBe(true);
		expect(readFileSync(written.agentsMdPath, "utf8")).toBe(agentsMd);
		expect(readFileSync(written.dtsPath, "utf8")).toBe(dts);
	});

	it("validates valid and broken layouts and Mods with exact diagnostics", () => {
		// Valid layout
		const validLayoutPath = join(root, "coding-copy.json");
		writeFileSync(
			validLayoutPath,
			JSON.stringify({ ...createCodingLayout(), id: "coding-copy", readonly: false }),
			"utf8",
		);
		const okLayout = validateUiPath(validLayoutPath);
		expect(okLayout.ok).toBe(true);
		expect(okLayout.kind).toBe("layout");

		// Broken layout (rebinds escape shortcut + mismatched filename)
		const badLayoutPath = join(root, "bad.json");
		writeFileSync(
			badLayoutPath,
			JSON.stringify({
				...createCodingLayout(),
				id: "other-id",
				keys: { [LAYOUT_ESCAPE_SHORTCUT]: "layout.reset" },
			}),
			"utf8",
		);
		const badLayout = validateUiPath(badLayoutPath);
		expect(badLayout.ok).toBe(false);
		expect(badLayout.errors.some((e) => e.includes(LAYOUT_ESCAPE_SHORTCUT))).toBe(true);
		expect(badLayout.errors.some((e) => e.includes("does not match filename"))).toBe(true);

		// Valid Mod directory
		const validModDir = join(root, "good-mod");
		mkdirSync(validModDir, { recursive: true });
		writeFileSync(
			join(validModDir, "mod.json"),
			JSON.stringify({
				id: "good-mod",
				name: "Good Mod",
				entry: "index.html",
				permissions: ["actions"],
			}),
			"utf8",
		);
		writeFileSync(join(validModDir, "index.html"), "<!doctype html><script src='/pie-mod-sdk.js'></script>", "utf8");
		writeFileSync(join(validModDir, "app.js"), "const x = 1 + 2;\n", "utf8");
		const okMod = validateUiPath(validModDir);
		expect(okMod.ok).toBe(true);
		expect(okMod.kind).toBe("mod");

		// Broken Mod directory (missing entry + JS syntax error)
		const badModDir = join(root, "bad-mod");
		mkdirSync(badModDir, { recursive: true });
		writeFileSync(
			join(badModDir, "mod.json"),
			JSON.stringify({ id: "bad-mod", name: "Bad Mod", entry: "missing.html" }),
			"utf8",
		);
		writeFileSync(join(badModDir, "broken.js"), "function nope( { return ??? }\n", "utf8");
		const badMod = validateUiPath(badModDir);
		expect(badMod.ok).toBe(false);
		expect(badMod.errors.some((e) => e.includes("missing.html"))).toBe(true);
		expect(badMod.errors.some((e) => e.includes("broken.js"))).toBe(true);
	});

	it("validates ES module syntax, warns on missing SDK script, and cross-checks Layout Mod references", () => {
		// Valid ESM Mod without SDK script -> passes with explicit warning.
		const esmOkDir = join(root, "esm-ok");
		mkdirSync(esmOkDir, { recursive: true });
		writeFileSync(
			join(esmOkDir, "mod.json"),
			JSON.stringify({ id: "esm-ok", name: "ESM OK", entry: "index.html" }),
			"utf8",
		);
		writeFileSync(join(esmOkDir, "index.html"), "<!doctype html><script type='module' src='./mod.js'></script>", "utf8");
		writeFileSync(join(esmOkDir, "mod.js"), "export const answer = 42;\n", "utf8");
		const esmOk = validateUiPath(esmOkDir);
		expect(esmOk.ok).toBe(true);
		expect(esmOk.warnings.some((w) => w.includes("/pie-mod-sdk.js"))).toBe(true);

		// Broken ESM Mod -> caught by Node native module checker instead of silently skipped.
		const esmBadDir = join(root, "esm-bad");
		mkdirSync(esmBadDir, { recursive: true });
		writeFileSync(
			join(esmBadDir, "mod.json"),
			JSON.stringify({ id: "esm-bad", name: "ESM Bad", entry: "index.html" }),
			"utf8",
		);
		writeFileSync(join(esmBadDir, "index.html"), "<!doctype html><script src='/pie-mod-sdk.js'></script>", "utf8");
		writeFileSync(join(esmBadDir, "broken.mjs"), "export const broken = (1 + ;\n", "utf8");
		const esmBad = validateUiPath(esmBadDir);
		expect(esmBad.ok).toBe(false);
		expect(esmBad.errors.some((e) => e.includes("broken.mjs"))).toBe(true);

		// Layout referencing a missing Mod fails when workspace/agent context is given,
		// while a layout referencing an existing shipped Mod (`media-preview`) passes.
		const wsDir = join(root, "ws");
		const layoutsDir = join(wsDir, ".pi", "pie", "layouts");
		mkdirSync(layoutsDir, { recursive: true });
		const missingModLayout = join(layoutsDir, "missing-mod.json");
		writeFileSync(
			missingModLayout,
			JSON.stringify({
				version: 1,
				id: "missing-mod",
				name: "Missing Mod",
				root: { type: "block", id: "slot", content: { mod: "does-not-exist" } },
			}),
			"utf8",
		);
		const badRef = validateUiPath(missingModLayout, { workspaceDir: wsDir });
		expect(badRef.ok).toBe(false);
		expect(badRef.errors.some((e) => e.includes('unknown Mod "does-not-exist"'))).toBe(true);

		const okRefLayout = join(layoutsDir, "shipped-ref.json");
		writeFileSync(
			okRefLayout,
			JSON.stringify({
				version: 1,
				id: "shipped-ref",
				name: "Shipped Ref",
				root: { type: "block", id: "slot", content: { mod: "media-preview" } },
			}),
			"utf8",
		);
		const okRef = validateUiPath(okRefLayout, { workspaceDir: wsDir });
		expect(okRef.ok).toBe(true);

		// Low-contrast custom appearance produces a warning while dark high-contrast passes cleanly.
		const lowContrastLayout = join(layoutsDir, "low-contrast.json");
		writeFileSync(
			lowContrastLayout,
			JSON.stringify({
				version: 1,
				id: "low-contrast",
				name: "Low Contrast",
				appearance: { surface0: "#111318", foreground: "#222731" },
				root: { type: "block", id: "slot", content: { builtin: "session" } },
			}),
			"utf8",
		);
		const lowRes = validateUiPath(lowContrastLayout, { workspaceDir: wsDir });
		expect(lowRes.ok).toBe(true);
		expect(lowRes.warnings.some((w) => w.includes("low contrast"))).toBe(true);
	});

	it("ships valid dual-session layout, dual-session scaffold template, and multi-session ModBridge docs", () => {
		const shippedDual = join(process.cwd(), "packages/daemon/shipped-ui/layouts/dual-session.json");
		expect(existsSync(shippedDual)).toBe(true);
		const check = validateUiPath(shippedDual);
		expect(check.ok).toBe(true);
		expect(check.warnings).toEqual([]);

		const templated = buildLayoutTemplateDocument({
			id: "team-dual",
			name: "Team Dual",
			template: "dual-session",
		});
		const tempPath = join(root, "team-dual.json");
		writeFileSync(tempPath, JSON.stringify(templated, null, 2), "utf8");
		const tplCheck = validateUiPath(tempPath);
		expect(tplCheck.ok).toBe(true);

		const agentsMd = generatePieUiAgentsMd();
		const dts = generatePieModDts();
		expect(agentsMd).toContain("layout.bindSession");
		expect(dts).toContain("attachedSessions");
		expect(dts).toContain("layout.bindSession");
		expect(dts).toContain("sessionId?: string");
		// Verify updated PIE_MOD_SDK_SOURCE still compiles cleanly in V8.
		expect(() => new vm.Script(PIE_MOD_SDK_SOURCE)).not.toThrow();
	});
});
