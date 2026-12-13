import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DesktopLayoutDocument, UiChangedData } from "@pie/protocol";
import { UiService, UiServiceError } from "../src/services/ui-service.js";
import { validateUiPath } from "../src/services/ui-validator.js";

function makeLayout(id: string, name: string): DesktopLayoutDocument {
	return {
		version: 1,
		id,
		name,
		root: {
			type: "row",
			id: "root",
			children: [
				{
					type: "block",
					id: "chat",
					size: { weight: 1 },
					content: { builtin: "session" },
				},
			],
		},
	};
}

function writeJson(filePath: string, data: unknown): void {
	mkdirSync(join(filePath, ".."), { recursive: true });
	writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
}

describe("UiService — four-tier resolution, clone protection, fallback, and watch", () => {
	let root: string;
	let agentDir: string;
	let workspaceDir: string;
	let pkgDir: string;
	let service: UiService;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "pie-ui-service-"));
		agentDir = join(root, "agent");
		workspaceDir = join(root, "workspace");
		pkgDir = join(root, "pkg-demo");
		mkdirSync(agentDir, { recursive: true });
		mkdirSync(workspaceDir, { recursive: true });
		mkdirSync(pkgDir, { recursive: true });
		service = new UiService({
			agentDir,
			listPackageDirs: async () => [pkgDir],
		});
	});

	afterEach(() => {
		service.closeAll();
		rmSync(root, { recursive: true, force: true });
	});

	it("resolves layouts and mods with precedence project > global > package > shipped", async () => {
		// Package tier adds `focus` layout and `todos` mod.
		writeJson(join(pkgDir, "pie", "layouts", "focus.json"), makeLayout("focus", "Package Focus"));
		writeJson(join(pkgDir, "pie", "mods", "todos", "mod.json"), {
			id: "todos",
			name: "Package Todos",
			entry: "index.html",
		});

		// Global tier overrides `focus` and adds `notes` mod.
		writeJson(join(agentDir, "pie", "layouts", "focus.json"), makeLayout("focus", "Global Focus"));
		writeJson(join(agentDir, "pie", "mods", "notes", "mod.json"), {
			id: "notes",
			name: "Global Notes",
			entry: "index.html",
			permissions: ["read_fs"],
		});

		// Project tier overrides `focus` and `todos`.
		writeJson(
			join(workspaceDir, ".pi", "pie", "layouts", "focus.json"),
			makeLayout("focus", "Project Focus"),
		);
		writeJson(join(workspaceDir, ".pi", "pie", "mods", "todos", "mod.json"), {
			id: "todos",
			name: "Project Todos",
			entry: "index.html",
			permissions: ["actions"],
			networkAllowlist: ["https://api.example.com"],
		});

		const layouts = await service.listLayouts(workspaceDir);
		const coding = layouts.layouts.find((l) => l.id === "coding");
		const focus = layouts.layouts.find((l) => l.id === "focus");
		expect(coding).toMatchObject({ tier: "shipped", readonly: true });
		expect(focus).toMatchObject({
			tier: "project",
			name: "Project Focus",
			readonly: false,
		});

		const mods = await service.listMods(workspaceDir);
		expect(mods.mods.find((m) => m.id === "todos")).toMatchObject({
			tier: "project",
			name: "Project Todos",
			permissions: ["actions"],
			networkAllowlist: ["https://api.example.com"],
		});
		expect(mods.mods.find((m) => m.id === "notes")).toMatchObject({
			tier: "global",
			name: "Global Notes",
		});
	});

	it("protects shipped coding layout and clones it into a writable personal copy", async () => {
		// Cannot clone onto reserved shipped id `coding`.
		await expect(
			service.cloneLayout(workspaceDir, "coding", "coding", "global"),
		).rejects.toBeInstanceOf(UiServiceError);

		const cloned = await service.cloneLayout(workspaceDir, "coding", "my-coding", "project");
		expect(cloned.summary).toMatchObject({
			id: "my-coding",
			tier: "project",
			readonly: false,
			clonedFrom: "coding",
		});
		expect(cloned.layout.id).toBe("my-coding");
		expect(cloned.layout.readonly).toBe(false);
		expect(existsSync(join(workspaceDir, ".pi", "pie", "layouts", "my-coding.json"))).toBe(true);

		// Refuses overwriting an existing target in the same scope.
		await expect(
			service.cloneLayout(workspaceDir, "coding", "my-coding", "project"),
		).rejects.toBeInstanceOf(UiServiceError);
	});

	it("retains the last known-good layout and writes *.error when a disk file breaks, clearing it once fixed", async () => {
		const layoutPath = join(workspaceDir, ".pi", "pie", "layouts", "focus.json");
		const errorPath = join(workspaceDir, ".pi", "pie", "layouts", "focus.error");

		writeJson(layoutPath, makeLayout("focus", "Good Focus"));
		const good = await service.getLayout(workspaceDir, "focus");
		expect(good.layout.name).toBe("Good Focus");
		expect(existsSync(errorPath)).toBe(false);

		// Corrupt the file on disk.
		writeFileSync(layoutPath, "{ broken json", "utf8");
		const listed = await service.listLayouts(workspaceDir);
		expect(listed.errors.some((e) => e.id === "focus" && e.kind === "layout")).toBe(true);
		expect(existsSync(errorPath)).toBe(true);
		expect(readFileSync(errorPath, "utf8").length).toBeGreaterThan(0);

		// Last known-good version is still served so the window never goes blank.
		const fallback = await service.getLayout(workspaceDir, "focus");
		expect(fallback.layout.name).toBe("Good Focus");
		expect(fallback.summary.error).toBeTruthy();

		// Fixing the file clears the .error file and serves the updated document.
		writeJson(layoutPath, makeLayout("focus", "Recovered Focus"));
		const recovered = await service.getLayout(workspaceDir, "focus");
		expect(recovered.layout.name).toBe("Recovered Focus");
		expect(recovered.summary.error).toBeUndefined();
		expect(existsSync(errorPath)).toBe(false);
	});

	it("persists workspace default layout bindings and shared state across restarts", async () => {
		writeJson(join(workspaceDir, ".pi", "pie", "layouts", "focus.json"), makeLayout("focus", "Focus"));
		writeJson(join(workspaceDir, ".pi", "pie", "workspace.json"), { defaultLayout: "focus" });

		// Project-level workspace.json default applies when no user override exists.
		const initial = await service.listLayouts(workspaceDir);
		expect(initial.defaultLayoutId).toBe("focus");

		// Explicit user binding overrides workspace.json and persists on disk.
		await service.setWorkspaceLayout(workspaceDir, "coding");
		await service.setShared(workspaceDir, "todoFilter", "open");

		const freshService = new UiService({
			agentDir,
			listPackageDirs: async () => [pkgDir],
		});
		try {
			const reloaded = await freshService.listLayouts(workspaceDir);
			expect(reloaded.defaultLayoutId).toBe("coding");

			// Clearing user binding falls back to workspace.json default again.
			const cleared = await freshService.setWorkspaceLayout(workspaceDir, null);
			expect(cleared.defaultLayoutId).toBe("focus");

			const shared = freshService.getShared(workspaceDir);
			expect(shared.values.todoFilter).toBe("open");
		} finally {
			freshService.closeAll();
		}
	});

	it("pushes debounced ui.changed events when watched layout files change", async () => {
		const layoutsDir = join(workspaceDir, ".pi", "pie", "layouts");
		mkdirSync(layoutsDir, { recursive: true });

		const events: UiChangedData[] = [];
		service.setBroadcaster((ev) => events.push(ev));
		service.ensureWatch(workspaceDir);
		// Let macOS FSEvents finish subscribing before writing the file.
		await new Promise((resolve) => setTimeout(resolve, 60));

		writeJson(join(layoutsDir, "live.json"), makeLayout("live", "Live Layout"));

		const deadline = Date.now() + 2500;
		while (!events.some((e) => e.kinds.includes("layouts")) && Date.now() < deadline) {
			await new Promise((resolve) => setTimeout(resolve, 40));
		}
		expect(events.some((e) => e.kinds.includes("layouts"))).toBe(true);
	});

	it("broadcasts ui.changed for layouts and mods when notified of package changes", async () => {
		const events: UiChangedData[] = [];
		service.setBroadcaster((ev) => events.push(ev));

		writeJson(join(pkgDir, "pie", "layouts", "pkg-board.json"), makeLayout("pkg-board", "Package Board"));
		await service.notifyPackageChange(workspaceDir);

		expect(events).toHaveLength(1);
		expect(events[0]!.workspaceId).toBe(workspaceDir);
		expect(events[0]!.kinds).toEqual(["layouts", "mods"]);
	});

	it("auto-attaches watchers when project .pi/pie/mods is created after ensureWatch", async () => {
		const events: UiChangedData[] = [];
		service.setBroadcaster((ev) => events.push(ev));
		// Watch before `.pi/pie/mods` exists at all.
		service.ensureWatch(workspaceDir);
		await new Promise((resolve) => setTimeout(resolve, 60));

		const modDir = join(workspaceDir, ".pi", "pie", "mods", "late-mod");
		mkdirSync(modDir, { recursive: true });
		writeJson(join(modDir, "mod.json"), { id: "late-mod", name: "Late Mod", entry: "index.html" });
		writeFileSync(join(modDir, "index.html"), "<!doctype html><h1>Late</h1>", "utf8");

		const deadline = Date.now() + 2500;
		while (!events.some((e) => e.kinds.includes("mods")) && Date.now() < deadline) {
			await new Promise((resolve) => setTimeout(resolve, 40));
		}
		expect(events.some((e) => e.kinds.includes("mods"))).toBe(true);
	});

	it("installs allowlisted shipped sample extensions without overwriting existing edits and rejects unknown ids", () => {
		const first = service.installSampleExtension(workspaceDir, "assistant-todos");
		expect(first.alreadyInstalled).toBe(false);
		expect(existsSync(first.installedPath)).toBe(true);

		writeFileSync(first.installedPath, "// user custom edit\n", "utf8");
		const second = service.installSampleExtension(workspaceDir, "assistant-todos");
		expect(second.alreadyInstalled).toBe(true);
		expect(readFileSync(first.installedPath, "utf8")).toBe("// user custom edit\n");

		expect(() => service.installSampleExtension(workspaceDir, "../secret")).toThrow(UiServiceError);
		expect(() => service.installSampleExtension(workspaceDir, "nonexistent")).toThrow(UiServiceError);
	});

	it("records bounded Mod runtime diagnostics, mirrors runtime-diagnostics.json and mod.runtime.log, and clears cleanly", async () => {
		const modDir = join(workspaceDir, ".pi", "pie", "mods", "diag-mod");
		mkdirSync(modDir, { recursive: true });
		writeFileSync(
			join(modDir, "mod.json"),
			JSON.stringify({ id: "diag-mod", name: "Diag Mod", entry: "index.html" }),
			"utf8",
		);
		writeFileSync(join(modDir, "index.html"), "<!doctype html><script src='/pie-mod-sdk.js'></script>", "utf8");

		const events: Array<{ kinds: string[] }> = [];
		service.setBroadcaster((ev) => events.push({ kinds: ev.kinds }));

		const first = await service.reportRuntimeDiagnostic(workspaceDir, {
			modId: "diag-mod",
			nodeId: "slot_1",
			layoutId: "coding",
			kind: "csp_violation",
			message: "CSP blocked connect-src (https://evil.example)",
			detail: "violatedDirective=connect-src",
			fatal: false,
		});
		expect(first.modId).toBe("diag-mod");
		expect(first.fatal).toBe(false);
		expect(events.some((e) => e.kinds.includes("diagnostics"))).toBe(true);

		const snapPath = join(agentDir, "pie", "runtime-diagnostics.json");
		const modLogPath = join(modDir, "mod.runtime.log");
		expect(existsSync(snapPath)).toBe(true);
		expect(existsSync(modLogPath)).toBe(true);
		expect(readFileSync(modLogPath, "utf8")).toContain("csp_violation");
		expect(readFileSync(snapPath, "utf8")).toContain("https://evil.example");

		// Ring buffer caps at 50 entries and returns newest first.
		for (let i = 0; i < 55; i += 1) {
			await service.reportRuntimeDiagnostic(workspaceDir, {
				modId: "diag-mod",
				kind: "console_error",
				message: `burst-${i}`,
				fatal: false,
			});
		}
		const listed = await service.listDiagnostics(workspaceDir, { modId: "diag-mod" });
		expect(listed.runtimeErrors).toHaveLength(50);
		expect(listed.runtimeErrors[0]!.message).toBe("burst-54");

		const cleared = await service.clearRuntimeDiagnostics(workspaceDir, "diag-mod");
		expect(cleared.cleared).toBe(50);
		expect(existsSync(modLogPath)).toBe(false);
		const afterClear = await service.listDiagnostics(workspaceDir);
		expect(afterClear.runtimeErrors).toHaveLength(0);

		await expect(
			service.reportRuntimeDiagnostic(workspaceDir, {
				modId: "../escape",
				kind: "runtime_error",
				message: "nope",
			}),
		).rejects.toThrow(UiServiceError);
	});

	it("scaffolds starter/canvas Mods and creates split-mod/studio Layouts passing ui:check", async () => {
		const starter = await service.scaffoldMod(workspaceDir, {
			id: "notes-mod",
			name: "Notes Mod",
			scope: "project",
			template: "starter",
			permissions: ["read_fs"],
		});
		expect(starter.mod.id).toBe("notes-mod");
		expect(starter.mod.tier).toBe("project");
		expect(starter.relativeEntryPath).toBe(".pi/pie/mods/notes-mod/app.js");
		const starterCheck = validateUiPath(starter.mod.sourceDir!);
		expect(starterCheck.ok).toBe(true);
		expect(starterCheck.warnings).toHaveLength(0);

		const canvas = await service.scaffoldMod(workspaceDir, {
			id: "board-mod",
			scope: "global",
			template: "canvas",
		});
		expect(canvas.mod.tier).toBe("global");
		const canvasCheck = validateUiPath(canvas.mod.sourceDir!);
		expect(canvasCheck.ok).toBe(true);
		expect(canvasCheck.warnings).toHaveLength(0);

		// Reject duplicate & shipped Mod ids
		await expect(
			service.scaffoldMod(workspaceDir, { id: "notes-mod", scope: "project" }),
		).rejects.toThrow(UiServiceError);
		await expect(
			service.scaffoldMod(workspaceDir, { id: "media-preview", scope: "project" }),
		).rejects.toThrow(UiServiceError);

		// Create studio layout referencing scaffolded Mod
		const studio = await service.createLayout(workspaceDir, {
			id: "notes-studio",
			scope: "project",
			template: "studio",
			modId: "notes-mod",
		});
		expect(studio.summary.id).toBe("notes-studio");
		expect(studio.relativePath).toBe(".pi/pie/layouts/notes-studio.json");
		const studioCheck = validateUiPath(studio.summary.sourcePath!, {
			workspaceDir,
			agentDir,
		});
		expect(studioCheck.ok).toBe(true);
		expect(studioCheck.warnings).toHaveLength(0);

		// Reject shipped `coding` & missing modId
		await expect(
			service.createLayout(workspaceDir, { id: "coding", scope: "project" }),
		).rejects.toThrow(UiServiceError);
		await expect(
			service.createLayout(workspaceDir, { id: "broken-ref", scope: "project", modId: "missing-mod" }),
		).rejects.toThrow(UiServiceError);
	});

	it("discovers shipped clip-studio layout & clip-timeline Mod and runs clip-studio extension actions", async () => {
		const { layouts } = await service.listLayouts(workspaceDir);
		const clipLayout = layouts.find((l) => l.id === "clip-studio");
		expect(clipLayout).toMatchObject({ id: "clip-studio", tier: "shipped", readonly: true });

		const { mods } = await service.listMods(workspaceDir);
		const clipMod = mods.find((m) => m.id === "clip-timeline");
		expect(clipMod).toMatchObject({
			id: "clip-timeline",
			tier: "shipped",
			readonly: true,
			permissions: ["media", "actions"],
		});

		const installed = service.installSampleExtension(workspaceDir, "clip-studio");
		expect(installed.alreadyInstalled).toBe(false);
		expect(existsSync(installed.installedPath)).toBe(true);

		// Load installed extension factory and invoke all 4 actions against workspaceDir.
		const mod = (await import(/* @vite-ignore */ pathToFileURL(installed.installedPath).href)) as {
			default: (pi: { registerTool: (def: unknown) => void }) => void;
		};
		const tools = new Map<
			string,
			{ execute: (id: string, params: Record<string, unknown>, s: unknown, u: unknown, ctx: { cwd: string }) => Promise<{ details: { project: { mediaPath: string; trimInSec: number; trimOutSec: number; markers: Array<{ id: string; label: string; timeSec: number; kind: string }> }; marker?: { id: string } } }> }
		>();
		mod.default({
			registerTool: (def) => {
				const d = def as { name: string };
				tools.set(d.name, def as never);
			},
		});
		expect([...tools.keys()].sort()).toEqual([
			"clip_marker_add",
			"clip_marker_remove",
			"clip_project_get",
			"clip_trim_set",
		]);

		const initial = await tools.get("clip_project_get")!.execute("t1", {}, undefined, undefined, { cwd: workspaceDir });
		expect(initial.details.project.markers.length).toBe(3);

		const added = await tools.get("clip_marker_add")!.execute(
			"t2",
			{ timeSec: 12.25, label: "Key transition", kind: "cut" },
			undefined,
			undefined,
			{ cwd: workspaceDir },
		);
		expect(added.details.project.markers.some((m) => m.label === "Key transition")).toBe(true);
		const markerId = added.details.marker!.id;

		const trimmed = await tools.get("clip_trim_set")!.execute(
			"t3",
			{ trimInSec: 8, trimOutSec: 40, mediaPath: "media/demo.mp4" },
			undefined,
			undefined,
			{ cwd: workspaceDir },
		);
		expect(trimmed.details.project.trimInSec).toBe(8);
		expect(trimmed.details.project.trimOutSec).toBe(40);
		expect(trimmed.details.project.mediaPath).toBe("media/demo.mp4");

		const removed = await tools.get("clip_marker_remove")!.execute(
			"t4",
			{ id: markerId },
			undefined,
			undefined,
			{ cwd: workspaceDir },
		);
		expect(removed.details.project.markers.some((m) => m.id === markerId)).toBe(false);
		expect(existsSync(join(workspaceDir, ".pi", "clip-project.json"))).toBe(true);
	});
});
