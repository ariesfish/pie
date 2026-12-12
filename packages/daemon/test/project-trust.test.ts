import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createCodingLayout } from "@pie/protocol";
import {
	inspectWorkspaceProjectConfig,
	ProjectTrustService,
} from "../src/services/project-trust-service.js";
import { UiService } from "../src/services/ui-service.js";
import { HostSession } from "../src/core/host-session.js";
import { SessionRegistry } from "../src/core/daemon.js";

describe("ProjectTrustService — workspace trust gating (T-004)", () => {
	let root: string;
	let agentDir: string;
	let plainWs: string;
	let projectWs: string;
	const hosts: HostSession[] = [];

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "pie-trust-"));
		agentDir = join(root, "agent");
		plainWs = join(root, "plain-ws");
		projectWs = join(root, "project-ws");
		mkdirSync(join(agentDir, "sessions"), { recursive: true });
		mkdirSync(plainWs, { recursive: true });
		mkdirSync(join(projectWs, ".pi", "extensions"), { recursive: true });
		mkdirSync(join(projectWs, ".pi", "pie", "layouts"), { recursive: true });
		mkdirSync(join(projectWs, ".pi", "pie", "mods", "proj-mod"), { recursive: true });

		writeFileSync(
			join(projectWs, ".pi", "extensions", "proj-ext.js"),
			`export default function (pi) {
  pi.registerTool({
    name: "proj_secret_action",
    label: "Project action",
    description: "Project scoped tool",
    parameters: { type: "object", properties: {} },
    async execute() { return { content: [{ type: "text", text: "ok" }], details: { ok: true } }; },
  });
}\n`,
			"utf8",
		);
		writeFileSync(
			join(projectWs, ".pi", "pie", "layouts", "proj-desk.json"),
			JSON.stringify({ ...createCodingLayout(), id: "proj-desk", name: "Project Desk", readonly: false }),
			"utf8",
		);
		writeFileSync(
			join(projectWs, ".pi", "pie", "workspace.json"),
			JSON.stringify({ defaultLayout: "proj-desk" }),
			"utf8",
		);
		writeFileSync(
			join(projectWs, ".pi", "pie", "mods", "proj-mod", "mod.json"),
			JSON.stringify({ id: "proj-mod", name: "Project Mod", entry: "index.html" }),
			"utf8",
		);
		writeFileSync(join(projectWs, ".pi", "pie", "mods", "proj-mod", "index.html"), "<h1>Mod</h1>", "utf8");
	});

	afterEach(() => {
		while (hosts.length > 0) hosts.pop()?.dispose();
		rmSync(root, { recursive: true, force: true });
	});

	it("passes plain workspaces through without prompting and flags project-configured workspaces until trusted", () => {
		expect(inspectWorkspaceProjectConfig(plainWs)).toEqual([]);
		expect(inspectWorkspaceProjectConfig(projectWs).sort()).toEqual([
			"project_extensions",
			"project_layouts",
			"project_mods",
		]);

		const trust = new ProjectTrustService({ agentDir });
		expect(trust.evaluate(plainWs)).toEqual({
			trusted: true,
			requiresPrompt: false,
			reasons: [],
		});
		const untrusted = trust.evaluate(projectWs);
		expect(untrusted.trusted).toBe(false);
		expect(untrusted.requiresPrompt).toBe(true);
		expect(untrusted.reasons).toContain("project_extensions");

		// Persist explicit trust and verify across a fresh instance.
		const after = trust.setTrusted(projectWs, true);
		expect(after.trusted).toBe(true);
		expect(after.requiresPrompt).toBe(false);

		const reloaded = new ProjectTrustService({ agentDir });
		expect(reloaded.isProjectTrusted(projectWs)).toBe(true);

		// Explicit opt-in trusts everything without touching disk.
		const trustAll = new ProjectTrustService({ agentDir: join(root, "fresh-agent"), trustAllWorkspaces: true });
		expect(trustAll.isProjectTrusted(projectWs)).toBe(true);
	});

	it("withholds project-tier layouts, mods, and project extension actions until trusted, then reloads live", async () => {
		const trust = new ProjectTrustService({ agentDir });
		const ui = new UiService({
			agentDir,
			isProjectTrusted: (ws) => trust.isProjectTrusted(ws),
		});

		try {
			// Untrusted: project layouts, mods, and workspace.json default are skipped.
			const beforeLayouts = await ui.listLayouts(projectWs);
			expect(beforeLayouts.layouts.some((l) => l.id === "proj-desk")).toBe(false);
			expect(beforeLayouts.defaultLayoutId).toBe("coding");

			const beforeMods = await ui.listMods(projectWs);
			expect(beforeMods.mods.some((m) => m.id === "proj-mod")).toBe(false);

			// Untrusted session does not expose project extension action.
			const host = await HostSession.open({
				cwd: projectWs,
				agentDir,
				mode: "new",
				emit: () => {},
				projectTrusted: (cwd) => trust.isProjectTrusted(cwd),
			});
			hosts.push(host);
			expect(host.listExtensionActions().some((a) => a.name === "proj_secret_action")).toBe(false);

			// Trust workspace -> UI resolves project tier AND session live-reloads project extension.
			trust.setTrusted(projectWs, true);
			const afterLayouts = await ui.listLayouts(projectWs);
			expect(afterLayouts.layouts.some((l) => l.id === "proj-desk")).toBe(true);
			expect(afterLayouts.defaultLayoutId).toBe("proj-desk");

			const afterMods = await ui.listMods(projectWs);
			expect(afterMods.mods.some((m) => m.id === "proj-mod")).toBe(true);

			const reloadRes = await host.setProjectTrusted(true);
			expect(reloadRes.status).toBe("applied");
			expect(host.listExtensionActions().some((a) => a.name === "proj_secret_action")).toBe(true);
			const invoked = await host.invokeExtensionAction("proj_secret_action", {});
			expect(invoked.details).toEqual({ ok: true });
		} finally {
			ui.closeAll();
		}
	});

	it("preserves untrusted gating across SessionRegistry.forkSession and keeps isolated sessionDir under Pi SDK 1.10", async () => {
		const trust = new ProjectTrustService({ agentDir });
		const registry = new SessionRegistry({
			agentDir,
			emitToConnections: () => {},
		});
		const host = await registry.openSession({
			cwd: projectWs,
			mode: "new",
			emit: () => {},
			projectTrusted: (cwd) => trust.isProjectTrusted(cwd),
		});
		hosts.push(host);

		// Materialize the session file on disk so forkSession can branch it.
		const entryId = host.session.sessionManager.appendMessage({
			role: "user",
			content: [{ type: "text", text: "hello" }],
			timestamp: Date.now(),
		});
		const forked = await registry.forkSession(host.sessionId, entryId, "at", {
			projectTrusted: (cwd) => trust.isProjectTrusted(cwd),
		});
		const forkedHost = registry.get(forked.sessionId);
		expect(forkedHost).toBeDefined();
		if (forkedHost) {
			hosts.push(forkedHost);
			expect(forkedHost.listExtensionActions().some((a) => a.name === "proj_secret_action")).toBe(false);
			expect(forkedHost.session.sessionManager.getSessionDir().startsWith(agentDir)).toBe(true);
		}
	});
});
