/**
 * Daemon UI hosting service (ADR-0009, feature-composable-ui/T-002).
 *
 * Resolves desktop layouts and external Mods across four precedence tiers:
 *   project (<workspace>/.pi/pie) > global (<agentDir>/pie) > installed Pi Packages > shipped.
 *
 * Protects shipped defaults via clone-before-edit, persists per-workspace
 * default layout bindings and shared UI state atomically, watches writable
 * directories to push debounced `ui.changed` events, and retains the last
 * known-good definition while emitting `*.error` diagnostics on broken edits.
 */

import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	watch,
	writeFileSync,
	type FSWatcher,
} from "node:fs";
import { randomBytes } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
	createCodingLayout,
	UI_MOD_PERMISSIONS,
	validateDesktopLayout,
	type DesktopLayoutDocument,
	type UiChangedData,
	type UiChangedKind,
	type UiDiagnosticError,
	type UiLayoutSummary,
	type UiLayoutTemplateKind,
	type UiModManifest,
	type UiModPermission,
	type UiModSummary,
	type UiModTemplateKind,
	type UiResourceTier,
	type UiRuntimeDiagnostic,
	type UiRuntimeDiagnosticKind,
} from "@pie/protocol";
import { buildLayoutTemplateDocument, buildModScaffoldFiles } from "./ui-scaffolds.js";

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const FORBIDDEN_IDS = new Set(["__proto__", "prototype", "constructor"]);
const VALID_PERMISSIONS = new Set<string>(UI_MOD_PERMISSIONS);
const VALID_RUNTIME_DIAGNOSTIC_KINDS = new Set<UiRuntimeDiagnosticKind>([
	"runtime_error",
	"unhandled_rejection",
	"csp_violation",
	"bridge_error",
	"console_error",
	"load_error",
]);
const MAX_RUNTIME_DIAGNOSTICS = 50;
const WATCH_DEBOUNCE_MS = 150;

export class UiServiceError extends Error {
	constructor(
		readonly code: string,
		message: string,
	) {
		super(message);
		this.name = "UiServiceError";
	}
}

export interface UiServiceOptions {
	agentDir: string;
	/** Resolves installed local paths of Pi Packages for the given workspace. */
	listPackageDirs?: (workspaceDir?: string) => Promise<string[]>;
	/** Returns whether project-level `.pi/pie/` layouts and Mods are trusted for a workspace. */
	isProjectTrusted?: (workspaceDir: string) => boolean;
}

export interface ResolvedLayoutEntry {
	summary: UiLayoutSummary;
	layout: DesktopLayoutDocument;
}

export interface ShippedModSpec {
	manifest: UiModManifest;
	sourceDir: string;
}

interface WatchGroup {
	watchedDirs: Set<string>;
	watchers: FSWatcher[];
	timer: ReturnType<typeof setTimeout> | null;
	pendingKinds: Set<UiChangedKind>;
}

function isSafeId(id: string): boolean {
	return SAFE_ID.test(id) && !FORBIDDEN_IDS.has(id);
}

function atomicWriteText(targetPath: string, content: string): void {
	mkdirSync(dirname(targetPath), { recursive: true });
	const tmp = `${targetPath}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
	writeFileSync(tmp, content, "utf8");
	renameSync(tmp, targetPath);
}

function removeIfExists(filePath: string): void {
	if (existsSync(filePath)) {
		try {
			rmSync(filePath, { force: true });
		} catch {
			// Best-effort cleanup of diagnostic files.
		}
	}
}

function isValidRelativeEntry(entry: string): boolean {
	if (!entry || entry.startsWith("/") || entry.startsWith("\\")) return false;
	const parts = entry.split(/[\\/]/);
	return parts.every((p) => p !== "" && p !== "." && p !== "..");
}

function isValidAllowlistOrigin(origin: string): boolean {
	try {
		const parsed = new URL(origin);
		if (parsed.protocol === "https:") return true;
		if (
			parsed.protocol === "http:" &&
			(parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")
		) {
			return true;
		}
		return false;
	} catch {
		return false;
	}
}

export function validateModManifest(
	input: unknown,
	fallbackId?: string,
): { ok: true; manifest: UiModManifest } | { ok: false; errors: string[] } {
	const errors: string[] = [];
	if (!input || typeof input !== "object" || Array.isArray(input)) {
		return { ok: false, errors: ["mod.json must be a JSON object"] };
	}
	const raw = input as Record<string, unknown>;
	const id = typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : fallbackId ?? "";
	if (!id || !isSafeId(id)) {
		errors.push(`id: invalid mod id "${String(raw.id)}"`);
	}
	const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : id;
	const entry =
		typeof raw.entry === "string" && raw.entry.trim() ? raw.entry.trim() : "index.html";
	if (!isValidRelativeEntry(entry)) {
		errors.push(`entry: must be a safe relative path, got "${entry}"`);
	}
	const permissions: UiModPermission[] = [];
	if (raw.permissions !== undefined) {
		if (!Array.isArray(raw.permissions)) {
			errors.push("permissions: must be an array");
		} else {
			for (const p of raw.permissions) {
				if (typeof p !== "string" || !VALID_PERMISSIONS.has(p)) {
					errors.push(`permissions: unknown permission "${String(p)}"`);
				} else if (!permissions.includes(p as UiModPermission)) {
					permissions.push(p as UiModPermission);
				}
			}
		}
	}
	const networkAllowlist: string[] = [];
	if (raw.networkAllowlist !== undefined) {
		if (!Array.isArray(raw.networkAllowlist)) {
			errors.push("networkAllowlist: must be an array");
		} else {
			for (const item of raw.networkAllowlist) {
				if (typeof item !== "string" || !isValidAllowlistOrigin(item)) {
					errors.push(`networkAllowlist: invalid origin "${String(item)}"`);
				} else {
					networkAllowlist.push(item);
				}
			}
		}
	}
	if (errors.length > 0) return { ok: false, errors };
	const manifest: UiModManifest = {
		id,
		name,
		entry,
		permissions,
		networkAllowlist,
	};
	if (typeof raw.version === "string" && raw.version.trim()) {
		manifest.version = raw.version.trim();
	}
	return { ok: true, manifest };
}

export class UiService {
	private readonly shippedLayouts = new Map<string, DesktopLayoutDocument>();
	private readonly shippedMods = new Map<string, ShippedModSpec>();
	private readonly shippedExtensions = new Map<string, string>();
	private readonly lastGoodLayouts = new Map<string, ResolvedLayoutEntry>();
	private readonly lastGoodMods = new Map<string, UiModSummary>();
	private readonly runtimeDiagnostics = new Map<string, UiRuntimeDiagnostic[]>();
	private readonly watchGroups = new Map<string, WatchGroup>();
	private diagnosticSeq = 0;
	private broadcaster: ((ev: UiChangedData) => void) | null = null;

	constructor(private readonly opts: UiServiceOptions) {
		const coding = createCodingLayout();
		this.shippedLayouts.set(coding.id, coding);
		this.loadShippedSamples();
	}

	private loadShippedSamples(): void {
		const shippedRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "shipped-ui");
		const layoutsDir = join(shippedRoot, "layouts");
		if (existsSync(layoutsDir)) {
			for (const file of readdirSync(layoutsDir).sort()) {
				if (!file.endsWith(".json")) continue;
				try {
					const parsed = JSON.parse(readFileSync(join(layoutsDir, file), "utf8"));
					const check = validateDesktopLayout({ ...parsed, readonly: true });
					if (check.ok) {
						this.shippedLayouts.set(check.layout.id, check.layout);
					}
				} catch {
					// Ignore unreadable bundled sample layout.
				}
			}
		}
		const modsDir = join(shippedRoot, "mods");
		if (existsSync(modsDir)) {
			for (const entry of readdirSync(modsDir).sort()) {
				const modDir = join(modsDir, entry);
				const manifestPath = join(modDir, "mod.json");
				if (!existsSync(manifestPath)) continue;
				try {
					const parsed = JSON.parse(readFileSync(manifestPath, "utf8"));
					const check = validateModManifest(parsed, entry);
					if (check.ok) {
						this.shippedMods.set(check.manifest.id, {
							manifest: check.manifest,
							sourceDir: modDir,
						});
					}
				} catch {
					// Ignore unreadable bundled sample mod.
				}
			}
		}
		const extsDir = join(shippedRoot, "extensions");
		if (existsSync(extsDir)) {
			for (const file of readdirSync(extsDir).sort()) {
				if (!file.endsWith(".js")) continue;
				const id = file.slice(0, -".js".length);
				if (!isSafeId(id)) continue;
				this.shippedExtensions.set(id, join(extsDir, file));
			}
		}
	}

	/**
	 * Copies an allowlisted shipped sample Pi extension (e.g. `assistant-todos`)
	 * into `<workspace>/.pi/extensions/<id>.js` without overwriting an existing
	 * user-edited copy. Rejects unknown ids and path traversal.
	 */
	installSampleExtension(
		workspaceDir: string,
		id: string,
	): { id: string; installedPath: string; alreadyInstalled: boolean } {
		if (!isSafeId(id) || !this.shippedExtensions.has(id)) {
			throw new UiServiceError("not_found", `Unknown sample extension "${id}"`);
		}
		const srcPath = this.shippedExtensions.get(id)!;
		if (!existsSync(srcPath)) {
			throw new UiServiceError("not_found", `Sample extension file missing for "${id}"`);
		}
		const targetPath = join(resolve(workspaceDir), ".pi", "extensions", `${id}.js`);
		if (existsSync(targetPath)) {
			return { id, installedPath: targetPath, alreadyInstalled: true };
		}
		const source = readFileSync(srcPath, "utf8");
		atomicWriteText(targetPath, source);
		return { id, installedPath: targetPath, alreadyInstalled: false };
	}

	/** Register additional read-only shipped layouts (e.g. sample `assistant` in T-006). */
	registerShippedLayout(doc: DesktopLayoutDocument): void {
		const check = validateDesktopLayout({ ...doc, readonly: true });
		if (!check.ok) {
			throw new UiServiceError("invalid_layout", check.errors.join("; "));
		}
		this.shippedLayouts.set(check.layout.id, check.layout);
	}

	/** Register a read-only shipped Mod directory (e.g. sample Mods in T-006). */
	registerShippedMod(spec: ShippedModSpec): void {
		this.shippedMods.set(spec.manifest.id, spec);
	}

	setBroadcaster(cb: ((ev: UiChangedData) => void) | null): void {
		this.broadcaster = cb;
	}

	globalPieDir(): string {
		return join(this.opts.agentDir, "pie");
	}

	projectPieDir(workspaceDir: string): string {
		return join(resolve(workspaceDir), ".pi", "pie");
	}

	// -------------------------------------------------------------------------
	// Four-tier resolution: layouts
	// -------------------------------------------------------------------------

	private async resolveAllLayouts(workspaceDir?: string): Promise<{
		map: Map<string, ResolvedLayoutEntry>;
		errors: UiDiagnosticError[];
	}> {
		const map = new Map<string, ResolvedLayoutEntry>();
		const errors: UiDiagnosticError[] = [];
		const scopeKey = workspaceDir ? resolve(workspaceDir) : "__global__";

		// Tier 1 (lowest): shipped read-only defaults
		for (const [id, layout] of this.shippedLayouts) {
			map.set(id, {
				summary: { id, name: layout.name, tier: "shipped", readonly: true },
				layout,
			});
		}

		// Tier 2: installed Pi Packages (`<pkg>/pie/layouts/*.json`)
		const pkgDirs = this.opts.listPackageDirs
			? await this.opts.listPackageDirs(workspaceDir).catch(() => [])
			: [];
		for (const pkgDir of pkgDirs) {
			this.scanLayoutsDir(join(pkgDir, "pie", "layouts"), "package", true, scopeKey, map, errors);
		}

		// Tier 3: global (`<agentDir>/pie/layouts/*.json`)
		this.scanLayoutsDir(
			join(this.globalPieDir(), "layouts"),
			"global",
			false,
			scopeKey,
			map,
			errors,
		);

		// Tier 4 (highest): project (`<workspace>/.pi/pie/layouts/*.json`) — gated by project trust.
		if (workspaceDir && this.projectUiAllowed(workspaceDir)) {
			this.scanLayoutsDir(
				join(this.projectPieDir(workspaceDir), "layouts"),
				"project",
				false,
				scopeKey,
				map,
				errors,
			);
		}

		return { map, errors };
	}

	private scanLayoutsDir(
		dir: string,
		tier: UiResourceTier,
		readonlyTier: boolean,
		scopeKey: string,
		out: Map<string, ResolvedLayoutEntry>,
		errors: UiDiagnosticError[],
	): void {
		if (!existsSync(dir)) return;
		let entries: string[];
		try {
			entries = readdirSync(dir).sort();
		} catch {
			return;
		}
		for (const file of entries) {
			if (!file.endsWith(".json")) continue;
			const idFromFile = file.slice(0, -".json".length);
			if (!isSafeId(idFromFile)) continue;
			const fullPath = join(dir, file);
			const errorFile = join(dir, `${idFromFile}.error`);
			const cacheKey = `${scopeKey}\0${tier}\0${idFromFile}`;

			// Protect shipped `coding` layout from being shadowed by disk edits.
			if (idFromFile === "coding" && tier !== "shipped") {
				const msg = 'Cannot override shipped "coding" layout; clone it to a new name instead.';
				if (!readonlyTier) atomicWriteText(errorFile, `${msg}\n`);
				errors.push({
					kind: "layout",
					id: idFromFile,
					tier,
					path: fullPath,
					errorFile: readonlyTier ? undefined : errorFile,
					message: msg,
				});
				continue;
			}

			let parsed: unknown;
			try {
				parsed = JSON.parse(readFileSync(fullPath, "utf8"));
			} catch (err) {
				const message = `Invalid JSON in ${file}: ${err instanceof Error ? err.message : String(err)}`;
				this.recordLayoutFailure(
					idFromFile,
					tier,
					readonlyTier,
					fullPath,
					errorFile,
					cacheKey,
					message,
					out,
					errors,
				);
				continue;
			}

			const clonedFrom =
				parsed &&
				typeof parsed === "object" &&
				typeof (parsed as { clonedFrom?: unknown }).clonedFrom === "string"
					? (parsed as { clonedFrom: string }).clonedFrom
					: undefined;

			const check = validateDesktopLayout(parsed);
			if (!check.ok) {
				const message = check.errors.join("; ");
				this.recordLayoutFailure(
					idFromFile,
					tier,
					readonlyTier,
					fullPath,
					errorFile,
					cacheKey,
					message,
					out,
					errors,
				);
				continue;
			}

			if (check.layout.id !== idFromFile) {
				const message = `Layout id "${check.layout.id}" does not match filename "${file}"`;
				this.recordLayoutFailure(
					idFromFile,
					tier,
					readonlyTier,
					fullPath,
					errorFile,
					cacheKey,
					message,
					out,
					errors,
				);
				continue;
			}

			if (!readonlyTier) removeIfExists(errorFile);
			const layout: DesktopLayoutDocument = readonlyTier
				? { ...check.layout, readonly: true }
				: { ...check.layout, readonly: false };
			const resolved: ResolvedLayoutEntry = {
				summary: {
					id: layout.id,
					name: layout.name,
					tier,
					readonly: readonlyTier,
					sourcePath: fullPath,
					...(clonedFrom ? { clonedFrom } : {}),
				},
				layout,
			};
			this.lastGoodLayouts.set(cacheKey, resolved);
			out.set(layout.id, resolved);
		}
	}

	private recordLayoutFailure(
		id: string,
		tier: UiResourceTier,
		readonlyTier: boolean,
		fullPath: string,
		errorFile: string,
		cacheKey: string,
		message: string,
		out: Map<string, ResolvedLayoutEntry>,
		errors: UiDiagnosticError[],
	): void {
		if (!readonlyTier) {
			try {
				atomicWriteText(errorFile, `${message}\n`);
			} catch {
				// Ignore write failure on read-only paths.
			}
		}
		errors.push({
			kind: "layout",
			id,
			tier,
			path: fullPath,
			errorFile: readonlyTier ? undefined : errorFile,
			message,
		});
		// Retain last known-good version from this tier if available; otherwise leave
		// any lower-tier valid version intact and annotate it with the error.
		const lastGood = this.lastGoodLayouts.get(cacheKey);
		if (lastGood) {
			out.set(id, {
				summary: { ...lastGood.summary, error: message },
				layout: lastGood.layout,
			});
		} else {
			const lower = out.get(id);
			if (lower) {
				out.set(id, {
					summary: { ...lower.summary, error: message },
					layout: lower.layout,
				});
			}
		}
	}

	async listLayouts(workspaceDir?: string): Promise<{
		layouts: UiLayoutSummary[];
		defaultLayoutId: string;
		errors: UiDiagnosticError[];
	}> {
		const { map, errors } = await this.resolveAllLayouts(workspaceDir);
		const defaultLayoutId = this.resolveWorkspaceDefaultLayout(workspaceDir, map);
		const layouts = [...map.values()]
			.map((e) => e.summary)
			.sort((a, b) => (a.id === "coding" ? -1 : b.id === "coding" ? 1 : a.id.localeCompare(b.id)));
		return { layouts, defaultLayoutId, errors };
	}

	async getLayout(workspaceDir: string | undefined, id: string): Promise<ResolvedLayoutEntry> {
		if (!isSafeId(id)) {
			throw new UiServiceError("invalid_args", `Invalid layout id "${id}"`);
		}
		const { map } = await this.resolveAllLayouts(workspaceDir);
		const entry = map.get(id);
		if (!entry) {
			throw new UiServiceError("not_found", `Layout "${id}" not found`);
		}
		return entry;
	}

	async cloneLayout(
		workspaceDir: string | undefined,
		sourceId: string,
		asId: string,
		scope: "global" | "project" = "global",
	): Promise<ResolvedLayoutEntry> {
		if (!isSafeId(asId)) {
			throw new UiServiceError("invalid_args", `Invalid target layout id "${asId}"`);
		}
		if (asId === "coding" || this.shippedLayouts.has(asId)) {
			throw new UiServiceError("forbidden", `Cannot overwrite shipped layout "${asId}"`);
		}
		if (scope === "project" && !workspaceDir) {
			throw new UiServiceError("invalid_args", "workspaceId is required for project scope clone");
		}
		const source = await this.getLayout(workspaceDir, sourceId);
		const targetBase =
			scope === "project" ? this.projectPieDir(workspaceDir!) : this.globalPieDir();
		const targetPath = join(targetBase, "layouts", `${asId}.json`);
		if (existsSync(targetPath)) {
			throw new UiServiceError("conflict", `Layout "${asId}" already exists in ${scope} scope`);
		}

		const clonedDoc: DesktopLayoutDocument & { clonedFrom: string } = {
			...structuredClone(source.layout),
			id: asId,
			name: asId,
			readonly: false,
			clonedFrom: sourceId,
		};
		atomicWriteText(targetPath, `${JSON.stringify(clonedDoc, null, 2)}\n`);
		this.ensureWatch(workspaceDir);
		this.emitChanged(workspaceDir, ["layouts"]);
		return this.getLayout(workspaceDir, asId);
	}

	async createLayout(
		workspaceDir: string | undefined,
		opts: {
			id: string;
			name?: string;
			scope?: "global" | "project";
			template?: UiLayoutTemplateKind;
			modId?: string;
		},
	): Promise<ResolvedLayoutEntry & { relativePath?: string }> {
		const id = opts.id.trim();
		const scope: "global" | "project" = opts.scope === "project" ? "project" : "global";
		const template: UiLayoutTemplateKind =
			opts.template === "studio" || opts.template === "dual-session"
				? opts.template
				: "split-mod";
		if (!isSafeId(id)) {
			throw new UiServiceError("invalid_args", `Invalid layout id "${opts.id}"`);
		}
		if (id === "coding" || this.shippedLayouts.has(id)) {
			throw new UiServiceError("forbidden", `Cannot overwrite shipped layout "${id}"`);
		}
		if (scope === "project" && !workspaceDir) {
			throw new UiServiceError("invalid_args", "workspaceId is required for project scope layout");
		}
		let modId: string | undefined;
		if (opts.modId?.trim()) {
			const cleanModId = opts.modId.trim();
			if (!isSafeId(cleanModId)) {
				throw new UiServiceError("invalid_args", `Invalid modId "${opts.modId}"`);
			}
			const foundMod = await this.getMod(workspaceDir, cleanModId);
			if (!foundMod) {
				throw new UiServiceError("not_found", `Mod "${cleanModId}" not found`);
			}
			modId = cleanModId;
		}
		const targetBase =
			scope === "project" ? this.projectPieDir(workspaceDir!) : this.globalPieDir();
		const targetPath = join(targetBase, "layouts", `${id}.json`);
		if (existsSync(targetPath)) {
			throw new UiServiceError("conflict", `Layout "${id}" already exists in ${scope} scope`);
		}

		const doc = buildLayoutTemplateDocument({
			id,
			name: opts.name?.trim() || id,
			template,
			modId,
		});
		const check = validateDesktopLayout(doc);
		if (!check.ok) {
			throw new UiServiceError("invalid_layout", check.errors.join("; "));
		}
		atomicWriteText(targetPath, `${JSON.stringify(doc, null, 2)}\n`);
		this.ensureWatch(workspaceDir);
		this.emitChanged(workspaceDir, ["layouts"]);
		const resolved = await this.getLayout(workspaceDir, id);
		return {
			...resolved,
			...(scope === "project" ? { relativePath: `.pi/pie/layouts/${id}.json` } : {}),
		};
	}

	async scaffoldMod(
		workspaceDir: string | undefined,
		opts: {
			id: string;
			name?: string;
			scope?: "global" | "project";
			template?: UiModTemplateKind;
			permissions?: UiModPermission[];
		},
	): Promise<{
		mod: UiModSummary;
		files: string[];
		entryPath: string;
		relativeEntryPath?: string;
	}> {
		const id = opts.id.trim();
		const scope: "global" | "project" = opts.scope === "project" ? "project" : "global";
		const template: UiModTemplateKind = opts.template === "canvas" ? "canvas" : "starter";
		if (!isSafeId(id)) {
			throw new UiServiceError("invalid_args", `Invalid mod id "${opts.id}"`);
		}
		if (this.shippedMods.has(id)) {
			throw new UiServiceError("forbidden", `Cannot overwrite shipped Mod "${id}"`);
		}
		if (scope === "project" && !workspaceDir) {
			throw new UiServiceError("invalid_args", "workspaceId is required for project scope Mod");
		}
		const permissions: UiModPermission[] = [];
		for (const p of opts.permissions ?? []) {
			if (!VALID_PERMISSIONS.has(p)) {
				throw new UiServiceError("invalid_args", `Unknown Mod permission "${String(p)}"`);
			}
			if (!permissions.includes(p)) permissions.push(p);
		}

		const targetBase =
			scope === "project" ? this.projectPieDir(workspaceDir!) : this.globalPieDir();
		const modDir = join(targetBase, "mods", id);
		if (existsSync(join(modDir, "mod.json"))) {
			throw new UiServiceError("conflict", `Mod "${id}" already exists in ${scope} scope`);
		}

		const scaffold = buildModScaffoldFiles({
			id,
			name: opts.name?.trim() || id,
			template,
			permissions,
		});
		const manifestPath = join(modDir, "mod.json");
		const htmlPath = join(modDir, "index.html");
		const jsPath = join(modDir, "app.js");
		atomicWriteText(manifestPath, `${JSON.stringify(scaffold.manifest, null, 2)}\n`);
		atomicWriteText(htmlPath, scaffold.html);
		atomicWriteText(jsPath, scaffold.js);
		this.ensureWatch(workspaceDir);
		this.emitChanged(workspaceDir, ["mods"]);

		const mod = await this.getMod(workspaceDir, id);
		if (!mod) {
			throw new UiServiceError("not_found", `Scaffolded Mod "${id}" could not be resolved`);
		}
		return {
			mod,
			files: [manifestPath, htmlPath, jsPath],
			entryPath: jsPath,
			...(scope === "project" ? { relativeEntryPath: `.pi/pie/mods/${id}/app.js` } : {}),
		};
	}

	// -------------------------------------------------------------------------
	// Four-tier resolution: Mods
	// -------------------------------------------------------------------------

	async listMods(workspaceDir?: string): Promise<{
		mods: UiModSummary[];
		errors: UiDiagnosticError[];
	}> {
		const map = new Map<string, UiModSummary>();
		const errors: UiDiagnosticError[] = [];
		const scopeKey = workspaceDir ? resolve(workspaceDir) : "__global__";

		for (const [id, spec] of this.shippedMods) {
			map.set(id, {
				...spec.manifest,
				tier: "shipped",
				readonly: true,
				sourceDir: spec.sourceDir,
			});
		}

		const pkgDirs = this.opts.listPackageDirs
			? await this.opts.listPackageDirs(workspaceDir).catch(() => [])
			: [];
		for (const pkgDir of pkgDirs) {
			this.scanModsDir(join(pkgDir, "pie", "mods"), "package", true, scopeKey, map, errors);
		}

		this.scanModsDir(join(this.globalPieDir(), "mods"), "global", false, scopeKey, map, errors);

		if (workspaceDir && this.projectUiAllowed(workspaceDir)) {
			this.scanModsDir(
				join(this.projectPieDir(workspaceDir), "mods"),
				"project",
				false,
				scopeKey,
				map,
				errors,
			);
		}

		const mods = [...map.values()].sort((a, b) => a.id.localeCompare(b.id));
		return { mods, errors };
	}

	async getMod(workspaceDir: string | undefined, id: string): Promise<UiModSummary | null> {
		if (!isSafeId(id)) return null;
		const { mods } = await this.listMods(workspaceDir);
		return mods.find((m) => m.id === id) ?? null;
	}

	private scanModsDir(
		dir: string,
		tier: UiResourceTier,
		readonlyTier: boolean,
		scopeKey: string,
		out: Map<string, UiModSummary>,
		errors: UiDiagnosticError[],
	): void {
		if (!existsSync(dir)) return;
		let entries: string[];
		try {
			entries = readdirSync(dir).sort();
		} catch {
			return;
		}
		for (const name of entries) {
			if (!isSafeId(name)) continue;
			const modDir = join(dir, name);
			try {
				if (!statSync(modDir).isDirectory()) continue;
			} catch {
				continue;
			}
			const manifestPath = join(modDir, "mod.json");
			const errorFile = join(modDir, "mod.error");
			const cacheKey = `${scopeKey}\0${tier}\0${name}`;

			if (!existsSync(manifestPath)) continue;
			let parsed: unknown;
			try {
				parsed = JSON.parse(readFileSync(manifestPath, "utf8"));
			} catch (err) {
				const message = `Invalid JSON in mod.json: ${err instanceof Error ? err.message : String(err)}`;
				this.recordModFailure(
					name,
					tier,
					readonlyTier,
					manifestPath,
					errorFile,
					cacheKey,
					message,
					out,
					errors,
				);
				continue;
			}

			const check = validateModManifest(parsed, name);
			if (!check.ok) {
				this.recordModFailure(
					name,
					tier,
					readonlyTier,
					manifestPath,
					errorFile,
					cacheKey,
					check.errors.join("; "),
					out,
					errors,
				);
				continue;
			}

			if (!readonlyTier) removeIfExists(errorFile);
			const summary: UiModSummary = {
				...check.manifest,
				tier,
				readonly: readonlyTier,
				sourceDir: modDir,
			};
			this.lastGoodMods.set(cacheKey, summary);
			out.set(summary.id, summary);
		}
	}

	private recordModFailure(
		id: string,
		tier: UiResourceTier,
		readonlyTier: boolean,
		manifestPath: string,
		errorFile: string,
		cacheKey: string,
		message: string,
		out: Map<string, UiModSummary>,
		errors: UiDiagnosticError[],
	): void {
		if (!readonlyTier) {
			try {
				atomicWriteText(errorFile, `${message}\n`);
			} catch {
				// Ignore write failure on read-only paths.
			}
		}
		errors.push({
			kind: "mod",
			id,
			tier,
			path: manifestPath,
			errorFile: readonlyTier ? undefined : errorFile,
			message,
		});
		const lastGood = this.lastGoodMods.get(cacheKey);
		if (lastGood) {
			out.set(id, { ...lastGood, error: message });
		} else {
			const lower = out.get(id);
			if (lower) out.set(id, { ...lower, error: message });
		}
	}

	// -------------------------------------------------------------------------
	// Workspace default layout binding
	// -------------------------------------------------------------------------

	private bindingsPath(): string {
		return join(this.globalPieDir(), "workspace-bindings.json");
	}

	private readBindings(): Record<string, string> {
		const path = this.bindingsPath();
		if (!existsSync(path)) return {};
		try {
			const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
			if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
			const out: Record<string, string> = {};
			for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
				if (typeof v === "string" && isSafeId(v)) out[k] = v;
			}
			return out;
		} catch {
			return {};
		}
	}

	private readProjectDefaultLayout(workspaceDir: string): string | null {
		const path = join(this.projectPieDir(workspaceDir), "workspace.json");
		if (!existsSync(path)) return null;
		try {
			const raw = JSON.parse(readFileSync(path, "utf8")) as { defaultLayout?: unknown };
			if (typeof raw?.defaultLayout === "string" && isSafeId(raw.defaultLayout)) {
				return raw.defaultLayout;
			}
			return null;
		} catch {
			return null;
		}
	}

	private resolveWorkspaceDefaultLayout(
		workspaceDir: string | undefined,
		resolvedLayouts: Map<string, ResolvedLayoutEntry>,
	): string {
		if (!workspaceDir) return "coding";
		const key = resolve(workspaceDir);
		const bindings = this.readBindings();
		if (Object.hasOwn(bindings, key)) {
			const bound = bindings[key]!;
			if (resolvedLayouts.has(bound)) return bound;
		}
		const projectDefault = this.projectUiAllowed(key) ? this.readProjectDefaultLayout(key) : null;
		if (projectDefault && resolvedLayouts.has(projectDefault)) {
			return projectDefault;
		}
		return "coding";
	}

	async setWorkspaceLayout(
		workspaceDir: string,
		layoutId: string | null,
	): Promise<{ workspaceId: string; defaultLayoutId: string }> {
		const key = resolve(workspaceDir);
		const { map } = await this.resolveAllLayouts(key);
		if (layoutId !== null) {
			if (!isSafeId(layoutId) || !map.has(layoutId)) {
				throw new UiServiceError("not_found", `Layout "${String(layoutId)}" not found`);
			}
		}
		const bindings = this.readBindings();
		if (layoutId === null) {
			delete bindings[key];
		} else {
			bindings[key] = layoutId;
		}
		atomicWriteText(this.bindingsPath(), `${JSON.stringify(bindings, null, 2)}\n`);
		const defaultLayoutId = this.resolveWorkspaceDefaultLayout(key, map);
		this.emitChanged(key, ["binding"]);
		return { workspaceId: workspaceDir, defaultLayoutId };
	}

	// -------------------------------------------------------------------------
	// Shared UI state (persisted atomically under <agentDir>/pie/shared.json)
	// -------------------------------------------------------------------------

	private sharedPath(): string {
		return join(this.globalPieDir(), "shared.json");
	}

	private readAllShared(): Record<string, Record<string, unknown>> {
		const path = this.sharedPath();
		if (!existsSync(path)) return {};
		try {
			const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
			if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
			const out: Record<string, Record<string, unknown>> = {};
			for (const [bucket, val] of Object.entries(raw as Record<string, unknown>)) {
				if (FORBIDDEN_IDS.has(bucket)) continue;
				if (val && typeof val === "object" && !Array.isArray(val)) {
					out[bucket] = { ...(val as Record<string, unknown>) };
				}
			}
			return out;
		} catch {
			return {};
		}
	}

	getShared(workspaceDir?: string, key?: string): { values: Record<string, unknown> } {
		const bucket = workspaceDir ? resolve(workspaceDir) : "__global__";
		const all = this.readAllShared();
		const map = Object.hasOwn(all, bucket) ? all[bucket]! : {};
		if (key !== undefined) {
			return {
				values: Object.hasOwn(map, key) ? { [key]: map[key] } : {},
			};
		}
		return { values: { ...map } };
	}

	setShared(
		workspaceDir: string | undefined,
		key: string,
		value: unknown,
	): { values: Record<string, unknown> } {
		if (!key.trim() || FORBIDDEN_IDS.has(key)) {
			throw new UiServiceError("invalid_args", `Invalid shared state key "${key}"`);
		}
		const bucket = workspaceDir ? resolve(workspaceDir) : "__global__";
		const all = this.readAllShared();
		const nextBucket = Object.hasOwn(all, bucket) ? { ...all[bucket]! } : {};
		if (value === undefined) {
			delete nextBucket[key];
		} else {
			nextBucket[key] = value;
		}
		all[bucket] = nextBucket;
		atomicWriteText(this.sharedPath(), `${JSON.stringify(all, null, 2)}\n`);
		this.emitChanged(workspaceDir, ["shared"]);
		return { values: nextBucket };
	}

	// -------------------------------------------------------------------------
	// Mod runtime diagnostics feed & disk mirror (feature-mod-authoring-studio/T-001)
	// -------------------------------------------------------------------------

	private runtimeDiagnosticsPath(): string {
		return join(this.globalPieDir(), "runtime-diagnostics.json");
	}

	private persistRuntimeDiagnosticsSnapshot(): void {
		const workspaces: Record<string, UiRuntimeDiagnostic[]> = {};
		for (const [bucket, items] of this.runtimeDiagnostics) {
			if (items.length > 0) workspaces[bucket] = items;
		}
		const payload = {
			updatedAt: new Date().toISOString(),
			workspaces,
		};
		try {
			atomicWriteText(this.runtimeDiagnosticsPath(), `${JSON.stringify(payload, null, 2)}\n`);
		} catch {
			// Best-effort diagnostic snapshot write.
		}
	}

	private async syncModRuntimeLog(
		workspaceDir: string | undefined,
		modId: string,
		bucket: string,
	): Promise<void> {
		const mod = await this.getMod(workspaceDir, modId);
		if (!mod || mod.readonly || !mod.sourceDir) return;
		const logPath = join(mod.sourceDir, "mod.runtime.log");
		const entries = (this.runtimeDiagnostics.get(bucket) ?? []).filter((d) => d.modId === modId);
		if (entries.length === 0) {
			removeIfExists(logPath);
			return;
		}
		const lines = entries.map((d) => {
			const header = `[${d.timestamp}] [${d.kind}${d.fatal ? ":fatal" : ""}] ${d.message}`;
			const extra = [d.source ? `  at ${d.source}` : "", d.detail ? `  detail: ${d.detail}` : ""]
				.filter(Boolean)
				.join("\n");
			return extra ? `${header}\n${extra}` : header;
		});
		try {
			atomicWriteText(logPath, `${lines.join("\n")}\n`);
		} catch {
			// Best-effort mirror into writable Mod directory.
		}
	}

	async reportRuntimeDiagnostic(
		workspaceDir: string | undefined,
		input: {
			modId: string;
			nodeId?: string;
			layoutId?: string;
			kind: UiRuntimeDiagnosticKind;
			message: string;
			detail?: string;
			source?: string;
			fatal?: boolean;
		},
	): Promise<UiRuntimeDiagnostic> {
		const modId = input.modId.trim();
		if (!modId || !isSafeId(modId)) {
			throw new UiServiceError("invalid_args", `Invalid modId "${input.modId}"`);
		}
		if (!VALID_RUNTIME_DIAGNOSTIC_KINDS.has(input.kind)) {
			throw new UiServiceError("invalid_args", `Invalid diagnostic kind "${String(input.kind)}"`);
		}
		const message = input.message.trim().slice(0, 500);
		if (!message) {
			throw new UiServiceError("invalid_args", "Diagnostic message must not be empty");
		}
		const bucket = workspaceDir ? resolve(workspaceDir) : "__global__";
		const diagnostic: UiRuntimeDiagnostic = {
			id: `diag-${Date.now().toString(36)}-${++this.diagnosticSeq}`,
			modId,
			...(input.nodeId?.trim() ? { nodeId: input.nodeId.trim().slice(0, 80) } : {}),
			...(input.layoutId?.trim() ? { layoutId: input.layoutId.trim().slice(0, 80) } : {}),
			kind: input.kind,
			message,
			...(input.detail?.trim() ? { detail: input.detail.trim().slice(0, 1500) } : {}),
			...(input.source?.trim() ? { source: input.source.trim().slice(0, 240) } : {}),
			fatal: Boolean(input.fatal),
			timestamp: new Date().toISOString(),
		};

		const list = this.runtimeDiagnostics.get(bucket) ?? [];
		list.push(diagnostic);
		if (list.length > MAX_RUNTIME_DIAGNOSTICS) {
			list.splice(0, list.length - MAX_RUNTIME_DIAGNOSTICS);
		}
		this.runtimeDiagnostics.set(bucket, list);
		this.persistRuntimeDiagnosticsSnapshot();
		await this.syncModRuntimeLog(workspaceDir, modId, bucket);
		this.emitChanged(workspaceDir, ["diagnostics"]);
		return diagnostic;
	}

	async listDiagnostics(
		workspaceDir?: string,
		opts?: { modId?: string; limit?: number },
	): Promise<{
		staticErrors: UiDiagnosticError[];
		runtimeErrors: UiRuntimeDiagnostic[];
	}> {
		const [layoutsRes, modsRes] = await Promise.all([
			this.listLayouts(workspaceDir),
			this.listMods(workspaceDir),
		]);
		const staticErrors = [...layoutsRes.errors, ...modsRes.errors];
		const bucket = workspaceDir ? resolve(workspaceDir) : "__global__";
		let runtimeErrors = [...(this.runtimeDiagnostics.get(bucket) ?? [])];
		if (opts?.modId) {
			runtimeErrors = runtimeErrors.filter((d) => d.modId === opts.modId);
		}
		// Return newest first for convenient UI & agent inspection.
		runtimeErrors.reverse();
		if (opts?.limit && Number.isFinite(opts.limit) && opts.limit > 0) {
			runtimeErrors = runtimeErrors.slice(0, Math.floor(opts.limit));
		}
		return { staticErrors, runtimeErrors };
	}

	async clearRuntimeDiagnostics(
		workspaceDir?: string,
		modId?: string,
	): Promise<{ cleared: number }> {
		const bucket = workspaceDir ? resolve(workspaceDir) : "__global__";
		const existing = this.runtimeDiagnostics.get(bucket) ?? [];
		if (existing.length === 0) return { cleared: 0 };

		const touchedMods = new Set<string>();
		let remaining: UiRuntimeDiagnostic[];
		if (modId) {
			remaining = existing.filter((d) => {
				if (d.modId === modId) {
					touchedMods.add(d.modId);
					return false;
				}
				return true;
			});
		} else {
			for (const d of existing) touchedMods.add(d.modId);
			remaining = [];
		}

		const cleared = existing.length - remaining.length;
		if (cleared === 0) return { cleared: 0 };

		if (remaining.length === 0) {
			this.runtimeDiagnostics.delete(bucket);
		} else {
			this.runtimeDiagnostics.set(bucket, remaining);
		}
		this.persistRuntimeDiagnosticsSnapshot();
		for (const id of touchedMods) {
			await this.syncModRuntimeLog(workspaceDir, id, bucket);
		}
		this.emitChanged(workspaceDir, ["diagnostics"]);
		return { cleared };
	}

	// -------------------------------------------------------------------------
	// File watching & debounced hot-reload push
	// -------------------------------------------------------------------------

	ensureWatch(workspaceDir?: string): void {
		const key = workspaceDir ? resolve(workspaceDir) : "__global__";
		let group = this.watchGroups.get(key);
		if (!group) {
			group = {
				watchedDirs: new Set(),
				watchers: [],
				timer: null,
				pendingKinds: new Set(),
			};
			this.watchGroups.set(key, group);
		}

		const scheduleKind = (kind: UiChangedKind) => {
			group!.pendingKinds.add(kind);
			if (group!.timer) clearTimeout(group!.timer);
			group!.timer = setTimeout(() => {
				group!.timer = null;
				const kinds = [...group!.pendingKinds];
				group!.pendingKinds.clear();
				void this.flushWatch(workspaceDir, kinds);
			}, WATCH_DEBOUNCE_MS);
		};

		const dirsToWatch: Array<{ dir: string; defaultKind: UiChangedKind }> = [];
		const globalDir = this.globalPieDir();
		for (const [sub, kind] of [
			["layouts", "layouts"],
			["mods", "mods"],
		] as const) {
			const gSub = join(globalDir, sub);
			if (existsSync(gSub)) dirsToWatch.push({ dir: gSub, defaultKind: kind });
			if (workspaceDir) {
				const pSub = join(this.projectPieDir(workspaceDir), sub);
				if (existsSync(pSub)) dirsToWatch.push({ dir: pSub, defaultKind: kind });
			}
		}

		for (const item of dirsToWatch) {
			if (group.watchedDirs.has(item.dir)) continue;
			const watcher = this.watchDir(item.dir, (filename) => {
				if (filename) {
					const base = basename(filename);
					if (
						base.endsWith(".error") ||
						base.endsWith(".runtime.log") ||
						base === "runtime-diagnostics.json" ||
						base.includes(".tmp-")
					) {
						return;
					}
				}
				scheduleKind(item.defaultKind);
			});
			if (watcher) {
				group.watchedDirs.add(item.dir);
				group.watchers.push(watcher);
			}
		}

		// Watch existing parent directories non-recursively so newly created
		// `.pi`, `pie`, `layouts`, or `mods` folders auto-attach recursive watchers.
		const parentWatches: Array<{ dir: string; filter: (name: string | null) => boolean }> = [
			{
				dir: globalDir,
				filter: (name) => name === null || name === "layouts" || name === "mods",
			},
		];
		if (workspaceDir) {
			const wsReal = resolve(workspaceDir);
			const dotPi = join(wsReal, ".pi");
			const pieDir = this.projectPieDir(wsReal);
			parentWatches.push(
				{ dir: wsReal, filter: (name) => name === null || name === ".pi" },
				{ dir: dotPi, filter: (name) => name === null || name === "pie" },
				{
					dir: pieDir,
					filter: (name) => name === null || name === "layouts" || name === "mods",
				},
			);
		}
		for (const pw of parentWatches) {
			const parentWatchKey = `parent:${pw.dir}`;
			if (!existsSync(pw.dir) || group.watchedDirs.has(parentWatchKey)) continue;
			const watcher = this.watchDirShallow(pw.dir, (filename) => {
				if (!pw.filter(filename)) return;
				this.ensureWatch(workspaceDir);
				if (filename === "layouts" || filename === null) scheduleKind("layouts");
				if (filename === "mods" || filename === null) scheduleKind("mods");
				if (filename === "pie" || filename === ".pi") {
					scheduleKind("layouts");
					scheduleKind("mods");
				}
			});
			if (watcher) {
				group.watchedDirs.add(parentWatchKey);
				group.watchers.push(watcher);
			}
		}
	}

	private watchDirShallow(
		dir: string,
		onChange: (filename: string | null) => void,
	): FSWatcher | null {
		try {
			const watcher = watch(dir, (_event, filename) => {
				onChange(typeof filename === "string" ? filename : null);
			});
			watcher.on("error", () => {});
			return watcher;
		} catch {
			return null;
		}
	}

	private watchDir(
		dir: string,
		onChange: (filename: string | null) => void,
	): FSWatcher | null {
		try {
			const watcher = watch(dir, { recursive: true }, (_event, filename) => {
				onChange(typeof filename === "string" ? filename : null);
			});
			watcher.on("error", () => {
				// Ignore transient watcher errors on deleted directories.
			});
			return watcher;
		} catch {
			try {
				const watcher = watch(dir, (_event, filename) => {
					onChange(typeof filename === "string" ? filename : null);
				});
				watcher.on("error", () => {});
				return watcher;
			} catch {
				return null;
			}
		}
	}

	private async flushWatch(
		workspaceDir: string | undefined,
		kinds: UiChangedKind[],
	): Promise<void> {
		if (kinds.length === 0) return;
		const errors: UiDiagnosticError[] = [];
		if (kinds.includes("layouts")) {
			const res = await this.listLayouts(workspaceDir);
			errors.push(...res.errors);
		}
		if (kinds.includes("mods")) {
			const res = await this.listMods(workspaceDir);
			errors.push(...res.errors);
			const bucket = workspaceDir ? resolve(workspaceDir) : "__global__";
			const existing = this.runtimeDiagnostics.get(bucket);
			if (existing && existing.length > 0) {
				const modIds = [...new Set(existing.map((d) => d.modId))];
				this.runtimeDiagnostics.delete(bucket);
				this.persistRuntimeDiagnosticsSnapshot();
				for (const id of modIds) {
					await this.syncModRuntimeLog(workspaceDir, id, bucket);
				}
				if (!kinds.includes("diagnostics")) kinds.push("diagnostics");
			}
		}
		this.broadcaster?.({
			workspaceId: workspaceDir,
			kinds,
			errors,
		});
	}

	private emitChanged(workspaceDir: string | undefined, kinds: UiChangedKind[]): void {
		this.broadcaster?.({
			workspaceId: workspaceDir,
			kinds,
			errors: [],
		});
	}

	/**
	 * Re-scans resolved layouts and Mods after a Pi Package install/remove/update
	 * and broadcasts `ui.changed` so connected clients hot-reload package UI assets.
	 */
	private projectUiAllowed(workspaceDir: string): boolean {
		return this.opts.isProjectTrusted ? this.opts.isProjectTrusted(workspaceDir) : true;
	}

	/**
	 * Re-scans resolved layouts, Mods, and workspace default binding after a
	 * project trust status change and broadcasts `ui.changed`.
	 */
	async notifyTrustChange(workspaceDir: string): Promise<void> {
		const [layoutsRes, modsRes] = await Promise.all([
			this.listLayouts(workspaceDir),
			this.listMods(workspaceDir),
		]);
		this.broadcaster?.({
			workspaceId: workspaceDir,
			kinds: ["layouts", "mods", "binding"],
			errors: [...layoutsRes.errors, ...modsRes.errors],
		});
	}

	async notifyPackageChange(workspaceDir?: string): Promise<void> {
		const [layoutsRes, modsRes] = await Promise.all([
			this.listLayouts(workspaceDir),
			this.listMods(workspaceDir),
		]);
		this.broadcaster?.({
			workspaceId: workspaceDir,
			kinds: ["layouts", "mods"],
			errors: [...layoutsRes.errors, ...modsRes.errors],
		});
	}

	closeAll(): void {
		for (const group of this.watchGroups.values()) {
			if (group.timer) clearTimeout(group.timer);
			for (const w of group.watchers) {
				try {
					w.close();
				} catch {
					// Ignore close errors.
				}
			}
		}
		this.watchGroups.clear();
	}
}
