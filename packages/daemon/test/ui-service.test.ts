import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { DesktopLayoutDocument, UiChangedData } from "@pie/protocol";
import { UiService, UiServiceError } from "../src/services/ui-service.js";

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
});
