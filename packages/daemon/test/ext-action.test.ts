import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HostSession, HostSessionError } from "../src/core/host-session.js";
import type { WireEvent } from "../src/pi/events.js";

const SAMPLE_EXTENSION_JS = `
export default function (pi) {
  const items = [{ id: "t1", title: "Review ADR-0009", done: false }];
  pi.registerTool({
    name: "todos_list",
    label: "List todos",
    description: "Read current todos",
    parameters: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async execute() {
      return {
        content: [{ type: "text", text: JSON.stringify(items) }],
        details: { items: items.slice() },
      };
    },
  });
  pi.registerTool({
    name: "todos_add",
    label: "Add todo",
    description: "Append a todo item",
    parameters: {
      type: "object",
      properties: { title: { type: "string" } },
      required: ["title"],
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    async execute(_id, params) {
      const next = { id: "t" + (items.length + 1), title: String(params.title || ""), done: false };
      items.push(next);
      return {
        content: [{ type: "text", text: "added " + next.id }],
        details: { item: next, count: items.length },
      };
    },
  });
}
`;

describe("HostSession deterministic Extension Actions (ADR-0009, T-005)", () => {
	let root: string;
	let agentDir: string;
	let workspaceDir: string;
	const hosts: HostSession[] = [];

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "pie-ext-action-"));
		agentDir = join(root, "agent");
		workspaceDir = join(root, "workspace");
		mkdirSync(join(agentDir, "sessions"), { recursive: true });
		mkdirSync(join(workspaceDir, ".pi", "extensions"), { recursive: true });
		writeFileSync(
			join(workspaceDir, ".pi", "extensions", "demo-todos.js"),
			SAMPLE_EXTENSION_JS,
			"utf8",
		);
	});

	afterEach(() => {
		while (hosts.length > 0) hosts.pop()?.dispose();
		rmSync(root, { recursive: true, force: true });
	});

	it("lists only extension-registered tools (never built-in bash) and invokes deterministically without an LLM turn", async () => {
		const events: WireEvent[] = [];
		const host = await HostSession.open({
			cwd: workspaceDir,
			agentDir,
			mode: "new",
			permissionMode: "off",
			emit: (ev) => events.push(ev),
		});
		hosts.push(host);

		const actions = host.listExtensionActions();
		expect(actions.map((a) => a.name).sort()).toEqual(["todos_add", "todos_list"]);
		expect(actions.some((a) => a.name === "bash")).toBe(false);

		const added = await host.invokeExtensionAction("todos_add", { title: "Ship T-005" });
		expect(added.action).toBe("todos_add");
		expect(added.details).toMatchObject({ count: 2, item: { title: "Ship T-005" } });

		const listed = await host.invokeExtensionAction("todos_list", {});
		expect((listed.details as { items: unknown[] }).items).toHaveLength(2);

		// Confirm zero LLM run events were emitted.
		expect(events.some((e) => e.ev === "session.run.started")).toBe(false);

		// Unknown action & built-in bash are both rejected as not_found.
		await expect(host.invokeExtensionAction("bash", { command: "echo hi" })).rejects.toMatchObject({
			code: "not_found",
		});
		await expect(host.invokeExtensionAction("no_such_action", {})).rejects.toBeInstanceOf(
			HostSessionError,
		);
	});

	it("enforces ADR-0002 annotations permission gating (read-only allowed, destructive requires approval)", async () => {
		const permRequests: Array<{ requestId: string; toolName: string }> = [];
		let autoDecision: "allow" | "deny" = "deny";
		const host = await HostSession.open({
			cwd: workspaceDir,
			agentDir,
			mode: "new",
			permissionMode: "annotations",
			permissionTimeoutMs: 5000,
			emit: (ev) => {
				if (ev.ev === "session.permission.request") {
					const data = ev.data as { requestId: string; toolName: string };
					permRequests.push(data);
					queueMicrotask(() => {
						host.permissionGate.respond(data.requestId, autoDecision);
					});
				}
			},
		});
		hosts.push(host);

		// Read-only action runs without prompting.
		const ro = await host.invokeExtensionAction("todos_list", {});
		expect((ro.details as { items: unknown[] }).items).toHaveLength(1);
		expect(permRequests).toHaveLength(0);

		// Destructive action denied by user blocks execution.
		autoDecision = "deny";
		await expect(host.invokeExtensionAction("todos_add", { title: "Blocked" })).rejects.toMatchObject(
			{ code: "permission_denied" },
		);
		expect(permRequests).toHaveLength(1);
		expect(permRequests[0]?.toolName).toBe("todos_add");

		// Destructive action approved by user executes cleanly.
		autoDecision = "allow";
		const ok = await host.invokeExtensionAction("todos_add", { title: "Approved" });
		expect((ok.details as { count: number }).count).toBe(2);
	});

	it("rejects project extension actions when projectTrusted is false", async () => {
		const host = await HostSession.open({
			cwd: workspaceDir,
			agentDir,
			mode: "new",
			permissionMode: "off",
			projectTrusted: false,
			emit: () => {},
		});
		hosts.push(host);

		expect(host.listExtensionActions()).toEqual([]);
		await expect(host.invokeExtensionAction("todos_list", {})).rejects.toMatchObject({
			code: "not_found",
		});
	});
});
