/**
 * Headless validator for desktop Layout JSON files and external Mod directories
 * (ADR-0009, feature-composable-ui/T-007, feature-workbench-hardening/T-005).
 * Used by `npm run ui:check -- [--workspace <dir>] [--agent-dir <dir>] <path>`.
 */

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import {
	validateDesktopLayout,
	type DesktopLayoutDocument,
	type LayoutNode,
} from "@pie/protocol";
import { validateModManifest } from "./ui-service.js";
import { buildModCsp } from "./ui-http-service.js";

export interface UiCheckOptions {
	workspaceDir?: string;
	agentDir?: string;
}

export interface UiCheckResult {
	ok: boolean;
	kind: "layout" | "mod" | "unknown";
	target: string;
	errors: string[];
	warnings: string[];
}

function hexLuminance(hex: string): number | null {
	const raw = hex.trim();
	if (!raw.startsWith("#")) return null;
	const body = raw.slice(1);
	let r: number;
	let g: number;
	let b: number;
	if (body.length === 3 && /^[0-9a-fA-F]{3}$/.test(body)) {
		r = Number.parseInt(body[0]! + body[0]!, 16) / 255;
		g = Number.parseInt(body[1]! + body[1]!, 16) / 255;
		b = Number.parseInt(body[2]! + body[2]!, 16) / 255;
	} else if (body.length === 6 && /^[0-9a-fA-F]{6}$/.test(body)) {
		r = Number.parseInt(body.slice(0, 2), 16) / 255;
		g = Number.parseInt(body.slice(2, 4), 16) / 255;
		b = Number.parseInt(body.slice(4, 6), 16) / 255;
	} else {
		return null;
	}
	const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
	return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatioHex(a: string, b: string): number | null {
	const la = hexLuminance(a);
	const lb = hexLuminance(b);
	if (la === null || lb === null) return null;
	const hi = Math.max(la, lb);
	const lo = Math.min(la, lb);
	return (hi + 0.05) / (lo + 0.05);
}

function isInside(rootReal: string, candidateReal: string): boolean {
	const rel = relative(rootReal, candidateReal);
	return rel !== "" && !rel.startsWith("..") && !rel.startsWith(sep);
}

function checkAppearanceContrast(layout: DesktopLayoutDocument, warnings: string[]): void {
	const app = layout.appearance;
	if (!app) return;
	const bg = app.surface0 ?? "#FFFFFF";
	const fg = app.foreground ?? "#14161A";
	const muted = app.foregroundMuted ?? "#4B5361";
	const fgRatio = contrastRatioHex(fg, bg);
	if (fgRatio !== null && fgRatio < 4.5) {
		warnings.push(
			`appearance.foreground (${fg}) on appearance.surface0 (${bg}) has low contrast ${fgRatio.toFixed(2)}:1 (recommended >= 4.5:1)`,
		);
	}
	const mutedRatio = contrastRatioHex(muted, bg);
	if (mutedRatio !== null && mutedRatio < 4.5) {
		warnings.push(
			`appearance.foregroundMuted (${muted}) on appearance.surface0 (${bg}) has low contrast ${mutedRatio.toFixed(2)}:1 (recommended >= 4.5:1)`,
		);
	}
}

function checkEsmSyntax(src: string, rel: string, errors: string[]): void {
	try {
		execFileSync(process.execPath, ["--input-type=module", "--check"], {
			input: src,
			stdio: ["pipe", "pipe", "pipe"],
			encoding: "utf8",
		});
	} catch (err) {
		const stderr =
			err && typeof err === "object" && "stderr" in err && typeof err.stderr === "string"
				? err.stderr.trim()
				: err instanceof Error
					? err.message
					: String(err);
		const summary = stderr
			.split("\n")
			.map((l) => l.trim())
			.filter(Boolean)
			.slice(-2)
			.join(" — ");
		errors.push(`${rel}: ES module syntax error — ${summary || "invalid syntax"}`);
	}
}

function checkJsSyntaxInDir(rootDir: string, currentDir: string, errors: string[]): void {
	for (const entry of readdirSync(currentDir)) {
		const full = join(currentDir, entry);
		let st;
		try {
			st = statSync(full);
		} catch {
			continue;
		}
		if (st.isDirectory()) {
			if (entry === "node_modules" || entry.startsWith(".")) continue;
			checkJsSyntaxInDir(rootDir, full, errors);
			continue;
		}
		const ext = extname(entry).toLowerCase();
		if (ext !== ".js" && ext !== ".mjs") continue;
		const rel = relative(rootDir, full);
		const src = readFileSync(full, "utf8");
		if (ext === ".mjs") {
			checkEsmSyntax(src, rel, errors);
			continue;
		}
		try {
			new vm.Script(src, { filename: rel });
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			if (
				msg.includes("Cannot use import statement outside a module") ||
				msg.includes("Unexpected token 'export'")
			) {
				checkEsmSyntax(src, rel, errors);
				continue;
			}
			errors.push(`${rel}: JavaScript syntax error — ${msg}`);
		}
	}
}

function collectLayoutModIds(layout: DesktopLayoutDocument): string[] {
	const found = new Set<string>();
	const walk = (node: LayoutNode) => {
		if (node.floating) {
			for (const item of node.floating) {
				if ("mod" in item.content) found.add(item.content.mod);
			}
		}
		if (node.type === "block") {
			if ("mod" in node.content) found.add(node.content.mod);
			return;
		}
		for (const child of node.children) walk(child);
	};
	walk(layout.root);
	return [...found].sort();
}

function collectModsInDir(dir: string, out: Set<string>): void {
	if (!existsSync(dir)) return;
	let entries: string[];
	try {
		entries = readdirSync(dir);
	} catch {
		return;
	}
	for (const entry of entries) {
		const modDir = join(dir, entry);
		const manifestPath = join(modDir, "mod.json");
		if (!existsSync(manifestPath)) continue;
		try {
			const parsed = JSON.parse(readFileSync(manifestPath, "utf8"));
			const check = validateModManifest(parsed, entry);
			if (check.ok) out.add(check.manifest.id);
		} catch {
			// Broken manifests are not valid resolved Mods.
		}
	}
}

function collectAvailableModIds(filePath: string, opts?: UiCheckOptions): Set<string> {
	const available = new Set<string>();
	const shippedModsDir = resolve(
		dirname(fileURLToPath(import.meta.url)),
		"..",
		"..",
		"shipped-ui",
		"mods",
	);
	collectModsInDir(shippedModsDir, available);

	// Sibling `../mods` relative to a `layouts/<name>.json` directory.
	const parentDir = dirname(filePath);
	if (basename(parentDir) === "layouts") {
		collectModsInDir(join(dirname(parentDir), "mods"), available);
	}
	if (opts?.agentDir) {
		collectModsInDir(join(resolve(opts.agentDir), "pie", "mods"), available);
	}
	if (opts?.workspaceDir) {
		collectModsInDir(join(resolve(opts.workspaceDir), ".pi", "pie", "mods"), available);
	}
	return available;
}

export function validateUiPath(targetPath: string, opts?: UiCheckOptions): UiCheckResult {
	const resolved = resolve(targetPath);
	if (!existsSync(resolved)) {
		return {
			ok: false,
			kind: "unknown",
			target: resolved,
			errors: [`Path does not exist: ${resolved}`],
			warnings: [],
		};
	}

	const st = statSync(resolved);
	if (st.isFile()) {
		return validateLayoutFile(resolved, opts);
	}
	if (st.isDirectory()) {
		return validateModDir(resolved);
	}
	return {
		ok: false,
		kind: "unknown",
		target: resolved,
		errors: [`Unsupported path type: ${resolved}`],
		warnings: [],
	};
}

function validateLayoutFile(filePath: string, opts?: UiCheckOptions): UiCheckResult {
	const errors: string[] = [];
	const warnings: string[] = [];
	const name = basename(filePath);
	if (!name.endsWith(".json")) {
		errors.push(`Layout file must end with .json (got "${name}")`);
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(readFileSync(filePath, "utf8"));
	} catch (err) {
		return {
			ok: false,
			kind: "layout",
			target: filePath,
			errors: [`Invalid JSON: ${err instanceof Error ? err.message : String(err)}`],
			warnings,
		};
	}

	const check = validateDesktopLayout(parsed);
	if (!check.ok) {
		errors.push(...check.errors);
	}
	const expectedId = name.endsWith(".json") ? name.slice(0, -".json".length) : name;
	if (
		parsed &&
		typeof parsed === "object" &&
		typeof (parsed as { id?: unknown }).id === "string" &&
		(parsed as { id: string }).id.trim() !== expectedId
	) {
		errors.push(
			`Layout id "${(parsed as { id: string }).id}" does not match filename "${name}"`,
		);
	}

	// Cross-check referenced `{ mod }` ids and appearance contrast.
	if (check.ok) {
		checkAppearanceContrast(check.layout, warnings);
		const referencedMods = collectLayoutModIds(check.layout);
		const hasResolutionContext =
			Boolean(opts?.workspaceDir) ||
			Boolean(opts?.agentDir) ||
			basename(dirname(filePath)) === "layouts";
		if (referencedMods.length > 0 && hasResolutionContext) {
			const available = collectAvailableModIds(filePath, opts);
			for (const modId of referencedMods) {
				if (!available.has(modId)) {
					errors.push(
						`Layout references unknown Mod "${modId}" (not found in shipped, sibling, global, or project mods)`,
					);
				}
			}
		}
	}

	return {
		ok: errors.length === 0,
		kind: "layout",
		target: filePath,
		errors,
		warnings,
	};
}

function validateModDir(dirPath: string): UiCheckResult {
	const errors: string[] = [];
	const warnings: string[] = [];
	const manifestPath = join(dirPath, "mod.json");
	if (!existsSync(manifestPath)) {
		return {
			ok: false,
			kind: "mod",
			target: dirPath,
			errors: [`Missing mod.json in ${dirPath}`],
			warnings,
		};
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(readFileSync(manifestPath, "utf8"));
	} catch (err) {
		return {
			ok: false,
			kind: "mod",
			target: dirPath,
			errors: [`Invalid JSON in mod.json: ${err instanceof Error ? err.message : String(err)}`],
			warnings,
		};
	}

	const check = validateModManifest(parsed, basename(dirPath));
	if (!check.ok) {
		errors.push(...check.errors);
	} else {
		const rootReal = realpathSync(dirPath);
		const entryFull = resolve(rootReal, check.manifest.entry);
		if (!existsSync(entryFull)) {
			errors.push(`Mod entry file "${check.manifest.entry}" does not exist in ${dirPath}`);
		} else if (!isInside(rootReal, realpathSync(entryFull))) {
			errors.push(`Mod entry file "${check.manifest.entry}" escapes Mod directory`);
		} else {
			const entryExt = extname(entryFull).toLowerCase();
			if (entryExt === ".html" || entryExt === ".htm") {
				const html = readFileSync(entryFull, "utf8");
				if (!html.includes("/pie-mod-sdk.js")) {
					warnings.push(
						`Mod entry "${check.manifest.entry}" does not include <script src="/pie-mod-sdk.js"></script>; window.pie Bridge and --pie-* CSS vars will not initialize automatically.`,
					);
				}
			}
		}
		if (
			check.manifest.networkAllowlist.length > 0 &&
			!check.manifest.permissions.includes("network")
		) {
			warnings.push(
				'networkAllowlist is set without "network" in permissions; external connect-src stays blocked.',
			);
		}
		// Ensure CSP builds cleanly for this manifest.
		buildModCsp(
			{ ...check.manifest, tier: "project", readonly: false, sourceDir: dirPath },
			"http://127.0.0.1:8760",
		);
	}

	checkJsSyntaxInDir(dirPath, dirPath, errors);

	return {
		ok: errors.length === 0,
		kind: "mod",
		target: dirPath,
		errors,
		warnings,
	};
}
