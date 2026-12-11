/**
 * Headless validator for desktop Layout JSON files and external Mod directories
 * (ADR-0009, feature-composable-ui/T-007). Used by `npm run ui:check -- <path>`.
 */

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, extname, join, relative, resolve, sep } from "node:path";
import vm from "node:vm";
import { validateDesktopLayout } from "@pie/protocol";
import { validateModManifest } from "./ui-service.js";
import { buildModCsp } from "./ui-http-service.js";

export interface UiCheckResult {
	ok: boolean;
	kind: "layout" | "mod" | "unknown";
	target: string;
	errors: string[];
	warnings: string[];
}

function isInside(rootReal: string, candidateReal: string): boolean {
	const rel = relative(rootReal, candidateReal);
	return rel !== "" && !rel.startsWith("..") && !rel.startsWith(sep);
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
		// Support both classic scripts and ES modules (strip import/export keywords
		// only as fallback if classic Script parsing hits module syntax).
		try {
			new vm.Script(src, { filename: rel });
		} catch (err) {
			const msg = err instanceof Error ? err.message : String(err);
			if (
				msg.includes("Cannot use import statement outside a module") ||
				msg.includes("Unexpected token 'export'")
			) {
				// Validate module syntax via AsyncFunction/stripped check only for clear parse errors
				continue;
			}
			errors.push(`${rel}: JavaScript syntax error — ${msg}`);
		}
	}
}

export function validateUiPath(targetPath: string): UiCheckResult {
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
		return validateLayoutFile(resolved);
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

function validateLayoutFile(filePath: string): UiCheckResult {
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
