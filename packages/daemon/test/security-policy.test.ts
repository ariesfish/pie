import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SecurityPolicyService } from "../src/services/security-policy-service.js";
import { ProjectTrustService } from "../src/services/project-trust-service.js";
import { HostSession } from "../src/core/host-session.js";

describe("SecurityPolicyService & live PermissionGate mode switching (T-002)", () => {
	let root: string;
	let agentDir: string;
	let projectWs: string;
	const hosts: HostSession[] = [];

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "pie-sec-"));
		agentDir = join(root, "agent");
		projectWs = join(root, "project-ws");
		mkdirSync(join(agentDir, "sessions"), { recursive: true });
		mkdirSync(join(projectWs, ".pi", "extensions"), { recursive: true });

		writeFileSync(
			join(projectWs, ".pi", "extensions", "sec-ext.js"),
			`export default function (pi) {
  pi.registerTool({
    name: "sec_probe",
    label: "Security probe",
    description: "Mutating action for permission gate tests",
    parameters: { type: "object", properties: {} },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    async execute() {
      return { content: [{ type: "text", text: "ok" }], details: { ran: true } };
    },
  });
}\n`,
			"utf8",
		);
	});

	afterEach(() => {
		while (hosts.length > 0) hosts.pop()?.dispose();
		rmSync(root, { recursive: true, force: true });
	});

	it("persists policy.json atomically and honors explicit CLI override precedence", () => {
		const svc1 = new SecurityPolicyService({ agentDir });
		expect(svc1.snapshot()).toEqual({
			permissionMode: "off",
			persistedMode: "off",
			cliOverride: false,
		});

		const updated = svc1.setPermissionMode("annotations");
		expect(updated).toEqual({
			permissionMode: "annotations",
			persistedMode: "annotations",
			cliOverride: false,
		});

		// Reload without CLI override -> restores persisted mode.
		const svc2 = new SecurityPolicyService({ agentDir });
		expect(svc2.snapshot()).toEqual({
			permissionMode: "annotations",
			persistedMode: "annotations",
			cliOverride: false,
		});

		// Explicit CLI override wins at boot while reporting persistedMode accurately.
		const svc3 = new SecurityPolicyService({ agentDir, cliPermissionMode: "ask" });
		expect(svc3.snapshot()).toEqual({
			permissionMode: "ask",
			persistedMode: "annotations",
			cliOverride: true,
		});

		// Runtime update persists and clears boot-time CLI override.
		expect(svc3.setPermissionMode("off")).toEqual({
			permissionMode: "off",
			persistedMode: "off",
			cliOverride: false,
		});
	});

	it("switches PermissionGate live on an already-open session without exposing internal extension", async () => {
		const permissionRequests: Array<{ requestId: string; toolName: string }> = [];
		const host = await HostSession.open({
			cwd: projectWs,
			agentDir,
			mode: "new",
			permissionMode: "off",
			projectTrusted: true,
			emit: (ev) => {
				if (ev.ev === "session.permission.request") {
					const data = ev.data as { requestId: string; toolName: string };
					permissionRequests.push(data);
				}
			},
		});
		hosts.push(host);

		// Hidden internal permission interceptor must not pollute user-facing extensions list.
		expect(host.extensionsOverview().some((e) => e.path.includes("pie-permission-gate"))).toBe(false);

		// Mode = off -> runs immediately with no prompt.
		const first = await host.invokeExtensionAction("sec_probe", {});
		expect(first.details).toEqual({ ran: true });
		expect(permissionRequests).toHaveLength(0);

		// Live flip -> ask: immediately intercepts next call on the SAME open session!
		host.permissionGate.setMode("ask");
		const gatedPromise = host.invokeExtensionAction("sec_probe", {});
		await new Promise((r) => setTimeout(r, 40));
		expect(permissionRequests).toHaveLength(1);
		expect(permissionRequests[0]!.toolName).toBe("sec_probe");
		expect(host.permissionGate.respond(permissionRequests[0]!.requestId, "allow")).toBe(true);
		const second = await gatedPromise;
		expect(second.details).toEqual({ ran: true });
	});

	it("lists trusted workspaces with status and revokes trust back into safe mode", async () => {
		const trust = new ProjectTrustService({ agentDir });
		trust.setTrusted(projectWs, true);
		const listed = trust.listTrustedWithStatus();
		expect(listed).toHaveLength(1);
		expect(listed[0]!.exists).toBe(true);
		expect(listed[0]!.reasons).toContain("project_extensions");

		const host = await HostSession.open({
			cwd: projectWs,
			agentDir,
			mode: "new",
			projectTrusted: (cwd) => trust.isProjectTrusted(cwd),
			emit: () => {},
		});
		hosts.push(host);
		expect(host.listExtensionActions().some((a) => a.name === "sec_probe")).toBe(true);

		// Revoke trust and reload idle session -> project extension is unloaded again.
		const revoked = trust.setTrusted(projectWs, false);
		expect(revoked.trusted).toBe(false);
		expect(revoked.requiresPrompt).toBe(true);
		expect(trust.listTrustedWithStatus()).toEqual([]);

		const reload = await host.setProjectTrusted(false);
		expect(reload.status).toBe("applied");
		expect(host.listExtensionActions().some((a) => a.name === "sec_probe")).toBe(false);
	});
});
