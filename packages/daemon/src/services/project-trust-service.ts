/**
 * Project trust service (feature-workbench-hardening/T-004).
 *
 * Inspects workspaces for project-scoped executable/UI configs
 * (`.pi/extensions/`, `.pi/pie/layouts/`, `.pi/pie/mods/`, `.pi/settings.json`
 * extensions/packages) and persists explicit user trust decisions atomically
 * under `<agentDir>/pie/trusted-workspaces.json`.
 *
 * Plain workspaces without project-level `.pi/` extensions or UI assets pass
 * through without interrupting the user.
 */
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	renameSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import type { ProjectTrustReason, TrustedWorkspaceEntry } from "@pie/protocol";

export interface WorkspaceTrustEvaluation {
	trusted: boolean;
	requiresPrompt: boolean;
	reasons: ProjectTrustReason[];
}

export interface ProjectTrustServiceOptions {
	agentDir: string;
	/** Explicit opt-in for automated/CI runs; defaults to false. */
	trustAllWorkspaces?: boolean;
}

function canonicalDir(dir: string): string {
	const abs = resolve(dir);
	try {
		return realpathSync(abs);
	} catch {
		return abs;
	}
}

function atomicWriteJson(targetPath: string, payload: unknown): void {
	mkdirSync(dirname(targetPath), { recursive: true });
	const tmp = `${targetPath}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
	writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
	renameSync(tmp, targetPath);
}

/**
 * Inspects a workspace for project-level Pi extensions, packages, layouts, or Mods.
 */
export function inspectWorkspaceProjectConfig(workspaceDir: string): ProjectTrustReason[] {
	const reasons: ProjectTrustReason[] = [];
	const root = canonicalDir(workspaceDir);

	// 1. `.pi/extensions/` containing at least one non-dot entry
	const extDir = join(root, ".pi", "extensions");
	if (existsSync(extDir)) {
		try {
			const entries = readdirSync(extDir).filter((name) => !name.startsWith("."));
			if (entries.length > 0) reasons.push("project_extensions");
		} catch {
			// Ignore unreadable directory.
		}
	}

	// 2. `.pi/pie/layouts/*.json`
	const layoutsDir = join(root, ".pi", "pie", "layouts");
	if (existsSync(layoutsDir)) {
		try {
			const entries = readdirSync(layoutsDir).filter((name) => name.endsWith(".json"));
			if (entries.length > 0) reasons.push("project_layouts");
		} catch {
			// Ignore unreadable directory.
		}
	}

	// 3. `.pi/pie/mods/<name>/mod.json`
	const modsDir = join(root, ".pi", "pie", "mods");
	if (existsSync(modsDir)) {
		try {
			const entries = readdirSync(modsDir);
			const hasMod = entries.some((name) => {
				const dir = join(modsDir, name);
				try {
					return statSync(dir).isDirectory() && existsSync(join(dir, "mod.json"));
				} catch {
					return false;
				}
			});
			if (hasMod) reasons.push("project_mods");
		} catch {
			// Ignore unreadable directory.
		}
	}

	// 4. `.pi/settings.json` declaring extensions or packages
	const projectSettings = join(root, ".pi", "settings.json");
	if (existsSync(projectSettings)) {
		try {
			const parsed = JSON.parse(readFileSync(projectSettings, "utf8")) as {
				extensions?: unknown;
				packages?: unknown;
			};
			const hasExts = Array.isArray(parsed?.extensions) && parsed.extensions.length > 0;
			const hasPkgs = Array.isArray(parsed?.packages) && parsed.packages.length > 0;
			if (hasExts || hasPkgs) reasons.push("project_settings");
		} catch {
			// Malformed settings.json is ignored here.
		}
	}

	return reasons;
}

export class ProjectTrustService {
	private readonly trustAll: boolean;

	constructor(private readonly opts: ProjectTrustServiceOptions) {
		this.trustAll = Boolean(opts.trustAllWorkspaces);
	}

	private storePath(): string {
		return join(this.opts.agentDir, "pie", "trusted-workspaces.json");
	}

	private readTrustedSet(): Set<string> {
		const path = this.storePath();
		if (!existsSync(path)) return new Set();
		try {
			const raw = JSON.parse(readFileSync(path, "utf8")) as { trusted?: unknown };
			if (!raw || !Array.isArray(raw.trusted)) return new Set();
			return new Set(
				raw.trusted
					.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
					.map((item) => canonicalDir(item)),
			);
		} catch {
			return new Set();
		}
	}

	private writeTrustedSet(set: Set<string>): void {
		atomicWriteJson(this.storePath(), {
			version: 1,
			trusted: [...set].sort(),
		});
	}

	evaluate(workspaceDir: string): WorkspaceTrustEvaluation {
		if (this.trustAll) {
			return { trusted: true, requiresPrompt: false, reasons: [] };
		}
		const reasons = inspectWorkspaceProjectConfig(workspaceDir);
		if (reasons.length === 0) {
			return { trusted: true, requiresPrompt: false, reasons: [] };
		}
		const key = canonicalDir(workspaceDir);
		const trustedSet = this.readTrustedSet();
		if (trustedSet.has(key)) {
			return { trusted: true, requiresPrompt: false, reasons };
		}
		return { trusted: false, requiresPrompt: true, reasons };
	}

	isProjectTrusted(workspaceDir?: string): boolean {
		if (!workspaceDir) return true;
		return this.evaluate(workspaceDir).trusted;
	}

	get trustAllWorkspaces(): boolean {
		return this.trustAll;
	}

	listTrustedWithStatus(): TrustedWorkspaceEntry[] {
		const trusted = [...this.readTrustedSet()].sort();
		return trusted.map((path) => {
			const exists = existsSync(path);
			return {
				path,
				exists,
				reasons: exists ? inspectWorkspaceProjectConfig(path) : [],
			};
		});
	}

	setTrusted(workspaceDir: string, trusted: boolean): WorkspaceTrustEvaluation {
		const key = canonicalDir(workspaceDir);
		const set = this.readTrustedSet();
		if (trusted) set.add(key);
		else set.delete(key);
		this.writeTrustedSet(set);
		return this.evaluate(workspaceDir);
	}
}
