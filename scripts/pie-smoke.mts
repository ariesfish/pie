/**
 * pi-smoke: hermetic end-to-end check of the daemon + wire protocol.
 *
 * Boots a daemon with a temporary Pi agent dir (no ~/.pi/agent writes, no LLM
 * calls), then drives the protocol over a real WebSocket: hello, workspace,
 * session create/attach/snapshot/stats/models/list. Exit 0 = healthy.
 *
 * For a live check with a real model, start the daemon (`npm run daemon`) and
 * chat from the demo page instead.
 */

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocket } from "ws";
import { VERSION as PI_VERSION } from "@earendil-works/pi-coding-agent";
import { DaemonServer } from "../packages/daemon/src/server/server.js";
import { DAEMON_VERSION } from "../packages/daemon/src/version.js";

const PORT = 8799;
const TOKEN = "smoke-token";

function ok(label: string, detail = ""): void {
	console.log(`  ✓ ${label}${detail ? ` (${detail})` : ""}`);
}
function fail(label: string, err: unknown): never {
	console.error(`  ✗ ${label}: ${String(err)}`);
	process.exit(1);
}

const dir = mkdtempSync(join(tmpdir(), "pie-smoke-"));
mkdirSync(join(dir, "agent-home", "sessions"), { recursive: true });
const workspace = join(dir, "workspace");
mkdirSync(workspace, { recursive: true });
process.env.PI_CODING_AGENT_DIR = join(dir, "agent-home");

const server = new DaemonServer({
	listenHost: "127.0.0.1",
	listenPort: PORT,
	token: TOKEN,
	agentDir: join(dir, "agent-home"),
	servePage: true,
	piVersion: PI_VERSION,
	piAgentDir: join(dir, "agent-home"),
});

try {
	console.log(`pi-smoke (daemon v${DAEMON_VERSION})`);
	const bound = await server.start();
	ok(`listening on ${bound.host}:${bound.port}`);

	// P0 static page serves.
	const page = await fetch(`http://127.0.0.1:${PORT}/?token=${TOKEN}`);
	const html = await page.text();
	if (page.status !== 200 || !html.includes("pie")) throw new Error("demo page missing");
	ok("HTTP demo page serves");

	// Wire flow over a real WebSocket.
	const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
	await new Promise((resolve, reject) => {
		ws.on("open", resolve);
		ws.on("error", reject);
	});

	let next = 0;
	const pending = new Map<string, { resolve: (d: unknown) => void; reject: (e: Error) => void }>();
	const events: Array<{ ev: string; data: Record<string, unknown> }> = [];
	ws.on("message", (chunk) => {
		const text = typeof chunk === "string" ? chunk : Buffer.from(chunk as ArrayBuffer).toString("utf8");
		for (const line of text.split("\n")) {
			if (!line.trim()) continue;
			const pkt = JSON.parse(line) as Record<string, any>;
			if (pkt.helloAck) {
				const p = pending.get("hello");
				pending.delete("hello");
				p?.resolve(pkt.helloAck);
			} else if (pkt.fatal) {
				const p = pending.get("hello");
				pending.delete("hello");
				p?.reject(new Error(`fatal: ${pkt.fatal.code} ${pkt.fatal.message}`));
			} else if (pkt.ev !== undefined) {
				events.push({ ev: pkt.ev, data: pkt.data });
			} else if (pkt.id) {
				const p = pending.get(pkt.id);
				if (p) {
					pending.delete(pkt.id);
					if (pkt.ok) p.resolve(pkt.data);
					else p.reject(new Error(`${pkt.error.code}: ${pkt.error.message}`));
				}
			}
		}
	});
	const request = (cmd: string, args: Record<string, unknown> = {}) =>
		new Promise<Record<string, any>>((resolve, reject) => {
			const id = `c-${++next}`;
			pending.set(id, { resolve: resolve as never, reject });
			ws.send(JSON.stringify({ id, cmd, args }) + "\n");
		});

	// Hello
	const hello = new Promise<Record<string, any>>((resolve, reject) => {
		pending.set("hello", { resolve: resolve as never, reject });
	});
	ws.send(
		JSON.stringify({
			hello: {
				v: 1,
				client: { kind: "cli", version: "0.1.0", platform: process.platform },
				caps: ["treeSync"],
				auth: { method: "token", token: TOKEN },
			},
		}) + "\n",
	);
	const ack = await hello;
	ok("hello/helloAck", `serverId ${String(ack.serverId).slice(0, 14)}…`);

	const status = await request("daemon.status");
	ok("daemon.status", `daemon v${String(status.version)}, pi ${String(status.pi.version)}`);

	await request("workspace.open", { path: workspace });
	ok("workspace.open");

	const created = await request("session.create", { workspaceId: workspace });
	const sessionId = created.sessionId as string;
	ok("session.create", `id ${sessionId.slice(0, 8)}…`);

	const attach = await request("session.attach", { sessionId });
	if (attach.presentation !== "readwrite") throw new Error("expected readwrite presentation");
	ok("session.attach", `leaf ${String(attach.leafId)}`);

	await new Promise((resolve) => {
		const check = () => {
			if (events.some((e) => e.ev === "session.snapshot")) resolve(null);
			else setTimeout(check, 20);
		};
		check();
	});
	const snap = events.find((e) => e.ev === "session.snapshot");
	const snapshotData = snap!.data.snapshot as Record<string, any>;
	if (snapshotData.sessionId !== sessionId) throw new Error("snapshot sessionId mismatch");
	ok("session.snapshot", `tree ${snapshotData.tree.length} nodes, entries ${snapshotData.entries.length}`);

	const stats = await request("session.stats", { sessionId });
	ok("session.stats", `${String(stats.totalMessages)} messages`);

	const models = await request("models.list", { workspaceId: workspace, sessionId });
	ok("models.list", `${models.models.length} models`);

	const listed = await request("session.list", { workspaceId: workspace });
	const mine = (listed.sessions as Array<Record<string, unknown>>).filter((s) => s.sessionId === sessionId);
	if (mine.length !== 1) throw new Error("created session missing from session.list");
	ok("session.list", "created session present");

	// --- P1: tree / fork / navigate / resources --------------------------------
	// Fixture session on disk (session-format.md shape, version 3).
	const fixtureDir = join(dir, "agent-home", "sessions", "--smoke-fixture--");
	mkdirSync(fixtureDir, { recursive: true });
	const fixturePath = join(fixtureDir, "2026-10-11T00-00-00-000Z_smokefix1.jsonl");
	writeFileSync(
		fixturePath,
		[
			JSON.stringify({ type: "session", version: 3, id: "smokefix1", timestamp: "2026-10-11T00:00:00.000Z", cwd: workspace }),
			JSON.stringify({ type: "message", id: "s1", parentId: null, timestamp: "2026-10-11T00:00:01.000Z", message: { role: "user", content: "smoke fixture", timestamp: 1 } }),
			JSON.stringify({ type: "message", id: "s2", parentId: "s1", timestamp: "2026-10-11T00:00:02.000Z", message: { role: "assistant", content: [{ type: "text", text: "reply" }], provider: "fake", model: "fake", timestamp: 2 } }),
		].join("\n") + "\n",
	);
	const attached = await request("session.attach", { sessionId: "smokefix1", path: fixturePath });
	ok("session.attach by path", `leaf ${String(attached.leafId).slice(0, 8)}…`);

	const tree = await request("session.tree", { sessionId: "smokefix1" });
	if (!Array.isArray(tree.tree) || tree.tree.length < 3) throw new Error("session.tree returned no tree");
	ok("session.tree", `${tree.tree.length} nodes`);

	const forked = await request("session.forkAt", { sessionId: "smokefix1", entryId: "s2", position: "at" });
	if (typeof forked.sessionId !== "string") throw new Error("forkAt failed");
	ok("session.forkAt", `new session ${String(forked.sessionId).slice(0, 8)}…`);

	const navd = await request("session.navigate", { sessionId: "smokefix1", entryId: "s2" });
	ok("session.navigate", `cancelled=${String(navd.cancelled)}`);

	const resources = await request("resources.overview", { sessionId: "smokefix1" });
	ok("resources.overview", `${(resources.commands as unknown[]).length} commands, ${(resources.extensions as unknown[]).length} extensions`);

	const forkPreview = await request("session.forkPreview", { sessionId: "smokefix1" });
	ok("session.forkPreview", `${(forkPreview.items as unknown[]).length} fork points`);

	// --- P2b-1: workspace fs + git observation --------------------------------
	// Real git repo fixture in the smoke workspace.
	const { execFile: execCb } = await import("node:child_process");
	const { promisify } = await import("node:util");
	const exec = promisify(execCb);
	await exec("git", ["init", "-q"], { cwd: workspace });
	await exec("git", ["config", "user.email", "smoke@t"], { cwd: workspace });
	await exec("git", ["config", "user.name", "smoke"], { cwd: workspace });
	writeFileSync(join(workspace, "committed.ts"), "export const a = 1;\n");
	mkdirSync(join(workspace, "src"), { recursive: true });
	await exec("git", ["add", "-A"], { cwd: workspace });
	await exec("git", ["commit", "-qm", "init"], { cwd: workspace });
	writeFileSync(join(workspace, "committed.ts"), "export const a = 2;\n");
	writeFileSync(join(workspace, "untracked.ts"), "const u = 1;\n");
	// Project-local skill, present before the first session.create so its
	// resourceLoader discovers it.
	mkdirSync(join(workspace, ".pi", "skills"), { recursive: true });
	writeFileSync(
		join(workspace, ".pi", "skills", "smoke-skill.md"),
		"---\nname: smoke-skill\ndescription: smoke test skill\n---\n\nUseful body text.\n",
	);

	const fsList = await request("fs.list", { workspaceId: workspace });
	const names = (fsList.entries as Array<Record<string, unknown>>).map((e) => e.name);
	if (!names.includes("committed.ts") || names.includes(".git")) throw new Error("fs.list wrong shape");
	ok("fs.list", `${names.length} entries, .git ignored`);

	const fsRead = await request("fs.read", { workspaceId: workspace, path: "committed.ts" });
	if (fsRead.text !== "export const a = 2;\n") throw new Error("fs.read content mismatch");
	ok("fs.read", `${String(fsRead.bytes)} bytes, not truncated`);

	const watchRes = await request("fs.watch", { workspaceId: workspace });
	ok("fs.watch", `id ${String(watchRes.watchId)}`);

	const gitStatus = await request("git.status", { workspaceId: workspace });
	const statusPaths = (gitStatus.entries as Array<Record<string, unknown>>).map((e) => e.path);
	if (!statusPaths.includes("committed.ts") || !statusPaths.includes("untracked.ts")) {
		throw new Error("git.status missing entries");
	}
	ok("git.status", `branch ${String(gitStatus.branch)}, ${statusPaths.length} entries`);

	const gitDiff = await request("git.diff", { workspaceId: workspace, path: "committed.ts" });
	const patch = String((gitDiff.files as Array<Record<string, unknown>>)[0]?.patch ?? "");
	if (!patch.includes("-export const a = 1;") || !patch.includes("+export const a = 2;")) {
		throw new Error("git.diff patch content mismatch");
	}
	ok("git.diff", `patch ${patch.split("\n").length} lines`);

	const gitDiffUntracked = await request("git.diff", {
		workspaceId: workspace,
		path: "untracked.ts",
		includeUntracked: true,
	});
	const uPatch = String((gitDiffUntracked.files as Array<Record<string, unknown>>)[0]?.patch ?? "");
	if (!uPatch.includes("+const u = 1;")) throw new Error("untracked diff patch missing");
	ok("git.diff includeUntracked", "synthesize add patch");

	// Watcher event end-to-end: touching a file under the workspace must
	// surface workspace.fs.changed on this connection.
	writeFileSync(join(workspace, "watched.txt"), "v1\n");
	const fsChanged = await new Promise<Record<string, unknown>>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error("workspace.fs.changed not received in 8s")), 8000);
		const tick = () => {
			// Wait for a batch that carries watched.txt — earlier batches from
			// git plumbing noise are legitimate and skew the first-hit.
			const hit = events.find(
				(e) => e.ev === "workspace.fs.changed" && JSON.stringify(e.data.paths ?? []).includes("watched.txt"),
			);
			if (hit) {
			 clearTimeout(timer);
				resolve(hit.data);
			} else setTimeout(tick, 50);
		};
		tick();
	});
	if (!String(fsChanged.paths ?? "").includes("watched.txt")) {
		throw new Error("workspace.fs.changed paths missing watched.txt");
	}
	ok("workspace.fs.changed event", `${(fsChanged.paths as unknown[]).length} paths batched`);

	const unwatch = await request("fs.unwatch", { watchId: watchRes.watchId });

	// --- P2c: packages + skills ------------------------------------------------
	// Local package fixture in the smoke workspace.
	const localPkg = join(dir, "smoke-local-pkg");
	mkdirSync(localPkg, { recursive: true });
	writeFileSync(
		join(localPkg, "package.json"),
		JSON.stringify({ name: "smoke-local-pkg", version: "1.0.0", pi: { skills: [] } }),
	);

	const cfg0 = await request("config.overview");
	ok("config.overview", `${cfg0.agentDir} (models ${cfg0.files.models.exists ? "present" : "absent"})`);
	await request("config.models.upsertProvider", {
		draft: {
			id: "smoke-model",
			baseUrl: "http://127.0.0.1:9/v1",
			api: "openai-completions",
			models: [{ id: "smoke-1", name: "Smoke" }],
		},
		expectedRevision: cfg0.files.models.revision,
	});
	const cfg1 = await request("config.overview");
	const smokeProvider = (cfg1.models.details as Array<{ id: string; modelCount: number }>).find(
		(provider) => provider.id === "smoke-model",
	);
	if (!smokeProvider || smokeProvider.modelCount !== 1) throw new Error("config upsert missing");
	ok("config.models.upsertProvider", "smoke-model/1 model");
	await request("config.models.removeProvider", {
		providerId: "smoke-model",
		expectedRevision: cfg1.files.models.revision,
	});
	ok("config.models.removeProvider", "smoke-model");
	const applied = await request("config.apply", { files: ["models"] });
	if (!Array.isArray(applied.sessions)) throw new Error("config.apply missing sessions");
	if (applied.sessions.some((session) => session.status === "error")) {
		throw new Error("config.apply failed for an open session");
	}
	ok("config.apply", `${applied.sessions.length} open sessions`);

	const pkgs0 = await request("packages.list", { workspaceId: workspace });
	ok("packages.list (empty)", `${(pkgs0.packages as unknown[]).length} configured`);

	await request("packages.install", { workspaceId: workspace, source: localPkg, project: true });
	const pkgs1 = await request("packages.list", { workspaceId: workspace });
	if ((pkgs1.packages as unknown[]).length !== 1) throw new Error("installed package not listed");
	ok("packages.install (local)", "1 configured");

	const rmPkg = await request("packages.remove", { workspaceId: workspace, source: localPkg, project: true });
	if (rmPkg.removed !== true) throw new Error("package remove failed");
	const pkgs2 = await request("packages.list", { workspaceId: workspace });
	if ((pkgs2.packages as unknown[]).length !== 0) throw new Error("package list not empty after remove");
	ok("packages.remove (local)", "0 configured");

	// A session created after the skill fixture exists picks it up
	// (the very first session predates .pi/skills in this workspace).
	const resourced = await request("session.create", { workspaceId: workspace });
	const resourcedId = resourced.sessionId as string;
	const skills = await request("skills.list", { sessionId: resourcedId });
	const skill = (skills.skills as Array<Record<string, unknown>>).find((x) => x.name === "smoke-skill");
	if (!skill) {
		console.error(
			"[smoke] skills.list returned:",
			JSON.stringify(
				(skills.skills as Array<Record<string, unknown>>).map((x) => x.name).slice(0, 8),
			),
		);
		throw new Error("smoke-skill missing from skills.list");
	}
	ok("skills.list", `${(skills.skills as unknown[]).length} skills, found fixture`);

	const skillBody = await request("skills.read", { sessionId: resourcedId, filePath: skill.filePath });
	if (!String(skillBody.content).includes("Useful body text.")) throw new Error("skills.read body mismatch");
	ok("skills.read", `${String(skillBody.content).length} chars`);

	const badRead = await request("skills.read", {
		sessionId: resourcedId,
		filePath: join(workspace, "committed.ts"),
	}).then(
		() => null,
		(e: Error) => e,
	);
	if (!badRead) throw new Error("skills.read must reject unknown paths");
	ok("skills.read (rejects unknown path)", badRead.message.slice(0, 40));
	ok("fs.unwatch", `${JSON.stringify(unwatch) === "{}" ? "ok" : "?"}`);

	// --- Composable UI hosting (feature-composable-ui/T-002) -------------------------
	const uiList = await request("ui.layouts.list", { workspaceId: workspace });
	if (uiList.defaultLayoutId !== "coding" || !uiList.layouts.some((l: any) => l.id === "coding")) {
		throw new Error("ui.layouts.list missing shipped coding layout");
	}
	ok("ui.layouts.list", `${uiList.layouts.length} layout(s), default=${uiList.defaultLayoutId}`);

	const cloned = await request("ui.layouts.clone", {
		workspaceId: workspace,
		sourceId: "coding",
		as: "smoke-focus",
		scope: "project",
	});
	if (cloned.summary.id !== "smoke-focus" || cloned.summary.tier !== "project") {
		throw new Error("ui.layouts.clone returned unexpected summary");
	}
	ok("ui.layouts.clone", `${cloned.summary.id} (${cloned.summary.tier})`);

	const boundLayout = await request("ui.workspace.setLayout", {
		workspaceId: workspace,
		layoutId: "smoke-focus",
	});
	if (boundLayout.defaultLayoutId !== "smoke-focus") {
		throw new Error("ui.workspace.setLayout did not persist binding");
	}
	ok("ui.workspace.setLayout", `bound=${boundLayout.defaultLayoutId}`);

	// Corrupt cloned layout on disk: daemon retains last good copy and reports diagnostics.
	const cloneFile = join(workspace, ".pi", "pie", "layouts", "smoke-focus.json");
	writeFileSync(cloneFile, "{ broken json", "utf8");
	const afterBroken = await request("ui.layouts.list", { workspaceId: workspace });
	const brokenDiag = afterBroken.errors.find((e: any) => e.id === "smoke-focus");
	if (!brokenDiag) throw new Error("expected diagnostic error for broken layout");
	const fallbackGet = await request("ui.layouts.get", {
		workspaceId: workspace,
		id: "smoke-focus",
	});
	if (!fallbackGet.layout || fallbackGet.layout.id !== "smoke-focus") {
		throw new Error("expected last-good layout fallback");
	}
	ok("ui.layouts fallback on invalid JSON", `error recorded, fallback kept`);

	const sharedSet = await request("ui.shared.set", {
		workspaceId: workspace,
		key: "smokeFlag",
		value: 42,
	});
	const sharedGet = await request("ui.shared.get", { workspaceId: workspace, key: "smokeFlag" });
	if (sharedSet.values.smokeFlag !== 42 || sharedGet.values.smokeFlag !== 42) {
		throw new Error("ui.shared round-trip mismatch");
	}
	const uiEvents = events.filter((e) => e.ev === "ui.changed");
	if (uiEvents.length === 0) throw new Error("expected at least one ui.changed event");
	ok("ui.shared + ui.changed", `${uiEvents.length} ui.changed event(s)`);

	// --- Local HTTP Range media + short-lived tickets (feature-composable-ui/T-003) ---
	writeFileSync(join(workspace, "sample.mp4"), Buffer.from("0123456789abcdefghij"), "utf8");
	const mediaTicket = await request("ui.media.ticket", {
		workspaceId: workspace,
		path: "sample.mp4",
	});
	if (!mediaTicket.urlPath || String(mediaTicket.urlPath).includes(TOKEN)) {
		throw new Error("media ticket missing or leaked daemon token");
	}
	const rangeRes = await fetch(`http://127.0.0.1:${PORT}${mediaTicket.urlPath}`, {
		headers: { Range: "bytes=2-7" },
	});
	const rangeBody = await rangeRes.text();
	if (rangeRes.status !== 206 || rangeBody !== "234567") {
		throw new Error(`expected 206 range body 234567, got ${rangeRes.status} ${rangeBody}`);
	}
	const traversalRejected = await request("ui.media.ticket", {
		workspaceId: workspace,
		path: "../agent-home/auth.json",
	}).then(
		() => false,
		() => true,
	);
	if (!traversalRejected) throw new Error("expected media ticket traversal rejection");
	ok("ui.media.ticket + HTTP Range 206 + traversal guard", `bytes 2-7="${rangeBody}"`);

	// --- Deterministic Extension Actions (feature-composable-ui/T-005) ----------------
	mkdirSync(join(workspace, ".pi", "extensions"), { recursive: true });
	writeFileSync(
		join(workspace, ".pi", "extensions", "smoke-action.js"),
		`export default function (pi) {
  pi.registerTool({
    name: "smoke_ping",
    label: "Smoke Ping",
    description: "Deterministic ping action",
    parameters: { type: "object", properties: { msg: { type: "string" } } },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async execute(_id, params) {
      return { content: [{ type: "text", text: "pong:" + (params.msg || "") }], details: { pong: params.msg } };
    },
  });
  pi.registerTool({
    name: "smoke_confirm",
    label: "Smoke Confirm",
    description: "Deterministic action requesting a blocking ext dialog",
    parameters: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async execute(_id, _params, _signal, _onUpdate, ctx) {
      const ok = await ctx.ui.confirm("Smoke confirm", "Approve test?");
      return { content: [{ type: "text", text: ok ? "confirmed" : "declined" }], details: { confirmed: ok } };
    },
  });
}\n`,
		"utf8",
	);
	const actionSess = await request("session.create", { workspaceId: workspace });
	await request("session.attach", { sessionId: actionSess.sessionId });
	const actList = await request("ext.action.list", { sessionId: actionSess.sessionId });
	if (!actList.actions.some((a: any) => a.name === "smoke_ping")) {
		throw new Error("ext.action.list missing smoke_ping");
	}
	const actRes = await request("ext.action.invoke", {
		sessionId: actionSess.sessionId,
		action: "smoke_ping",
		args: { msg: "pie" },
	});
	if (actRes.details?.pong !== "pie") {
		throw new Error(`unexpected ext.action.invoke details: ${JSON.stringify(actRes.details)}`);
	}
	ok("ext.action.list + ext.action.invoke", `action=smoke_ping pong=${actRes.details.pong}`);

	// --- Blocking Extension Dialog + settled broadcast (feature-workbench-hardening/T-001) ---
	const confirmPromise = request("ext.action.invoke", {
		sessionId: actionSess.sessionId,
		action: "smoke_confirm",
		args: {},
	});
	let dlgEvent: any = null;
	for (let i = 0; i < 40 && !dlgEvent; i++) {
		dlgEvent = events.find(
			(e) => e.ev === "session.ext.dialog" && e.data?.sessionId === actionSess.sessionId,
		);
		if (!dlgEvent) await new Promise((r) => setTimeout(r, 50));
	}
	if (!dlgEvent?.data?.requestId) {
		throw new Error("expected session.ext.dialog from smoke_confirm");
	}
	await request("ext.dialog.respond", {
		requestId: dlgEvent.data.requestId,
		confirmed: true,
	});
	const confirmRes = await confirmPromise;
	let settledDlg: any = null;
	for (let i = 0; i < 20 && !settledDlg; i++) {
		settledDlg = events.find(
			(e) =>
				e.ev === "session.ext.dialog.settled" &&
				e.data?.requestId === dlgEvent.data.requestId &&
				e.data?.source === "user",
		);
		if (!settledDlg) await new Promise((r) => setTimeout(r, 50));
	}
	if (!confirmRes.details?.confirmed || !settledDlg) {
		throw new Error(
			`unexpected confirm/settled: ${JSON.stringify({ confirmRes, settledDlg })}`,
		);
	}
	ok(
		"session.ext.dialog + ext.dialog.respond + session.ext.dialog.settled",
		`requestId=${dlgEvent.data.requestId} confirmed=true`,
	);

	// --- Shipped sample extension one-click install (feature-workbench-hardening/T-003) ---
	const sampleInstall = await request("ui.sampleExtension.install", {
		workspaceId: workspace,
		id: "assistant-todos",
	});
	if (sampleInstall.id !== "assistant-todos" || sampleInstall.reloadedSessions < 1) {
		throw new Error(`unexpected sample install result: ${JSON.stringify(sampleInstall)}`);
	}
	const todoRes = await request("ext.action.invoke", {
		sessionId: actionSess.sessionId,
		action: "assistant_todos_list",
		args: {},
	});
	if (!Array.isArray(todoRes.details?.items) || todoRes.details.items.length === 0) {
		throw new Error(`expected assistant_todos_list items after sample install: ${JSON.stringify(todoRes)}`);
	}
	ok(
		"ui.sampleExtension.install + session reload + assistant_todos_list",
		`reloaded=${sampleInstall.reloadedSessions} items=${todoRes.details.items.length}`,
	);

	// --- Project Trust gating (feature-workbench-hardening/T-004) --------------------
	const untrustedWs = join(dir, "untrusted-workspace");
	mkdirSync(join(untrustedWs, ".pi", "extensions"), { recursive: true });
	mkdirSync(join(untrustedWs, ".pi", "pie", "layouts"), { recursive: true });
	writeFileSync(
		join(untrustedWs, ".pi", "extensions", "untrusted-ext.js"),
		`export default function (pi) {
  pi.registerTool({
    name: "untrusted_ping",
    label: "Untrusted Ping",
    description: "Only available after explicit workspace trust",
    parameters: { type: "object", properties: {} },
    async execute() { return { content: [{ type: "text", text: "trusted" }], details: { trusted: true } }; },
  });
}\n`,
		"utf8",
	);
	writeFileSync(
		join(untrustedWs, ".pi", "pie", "layouts", "untrusted-desk.json"),
		JSON.stringify({
			version: 1,
			id: "untrusted-desk",
			name: "Untrusted Desk",
			root: { type: "block", id: "main", content: { builtin: "session" } },
		}),
		"utf8",
	);
	const untrustedOpen = await request("workspace.open", { path: untrustedWs });
	if (
		untrustedOpen.trusted !== false ||
		!untrustedOpen.pendingTrustReasons?.includes("project_extensions") ||
		!untrustedOpen.pendingTrustReasons?.includes("project_layouts")
	) {
		throw new Error(`expected untrusted workspace.open: ${JSON.stringify(untrustedOpen)}`);
	}
	const gatedLayouts = await request("ui.layouts.list", { workspaceId: untrustedWs });
	if (gatedLayouts.layouts.some((l: any) => l.id === "untrusted-desk")) {
		throw new Error("expected untrusted-desk layout to be withheld prior to workspace.trust");
	}
	const untrustedSess = await request("session.create", { workspaceId: untrustedWs });
	const gatedActions = await request("ext.action.list", { sessionId: untrustedSess.sessionId });
	if (gatedActions.actions.some((a: any) => a.name === "untrusted_ping")) {
		throw new Error("expected untrusted_ping action to be withheld prior to workspace.trust");
	}
	const trustedRes = await request("workspace.trust", { workspaceId: untrustedWs, trusted: true });
	if (!trustedRes.trusted || trustedRes.reloadedSessions < 1) {
		throw new Error(`expected workspace.trust unlock: ${JSON.stringify(trustedRes)}`);
	}
	const unlockedLayouts = await request("ui.layouts.list", { workspaceId: untrustedWs });
	if (!unlockedLayouts.layouts.some((l: any) => l.id === "untrusted-desk")) {
		throw new Error("expected untrusted-desk layout after workspace.trust");
	}
	const unlockedPing = await request("ext.action.invoke", {
		sessionId: untrustedSess.sessionId,
		action: "untrusted_ping",
		args: {},
	});
	if (!unlockedPing.details?.trusted) {
		throw new Error(`expected untrusted_ping after trust: ${JSON.stringify(unlockedPing)}`);
	}
	ok("workspace.trust gating + live unlock", `reloaded=${trustedRes.reloadedSessions}`);

	// --- Security & Governance (feature-pi-native-governance/T-002) ------------------
	const secBefore = await request("daemon.security.get", { workspaceId: untrustedWs });
	if (
		secBefore.permissionMode !== "off" ||
		!secBefore.trustedWorkspaces.some((e: any) => e.path.endsWith("untrusted-workspace"))
	) {
		throw new Error(`unexpected daemon.security.get before set: ${JSON.stringify(secBefore)}`);
	}
	const secAsk = await request("daemon.security.set", { permissionMode: "ask" });
	if (secAsk.permissionMode !== "ask" || secAsk.persistedMode !== "ask" || secAsk.updatedSessions < 1) {
		throw new Error(`unexpected daemon.security.set(ask): ${JSON.stringify(secAsk)}`);
	}
	const secOff = await request("daemon.security.set", { permissionMode: "off" });
	if (secOff.permissionMode !== "off" || secOff.persistedMode !== "off") {
		throw new Error(`unexpected daemon.security.set(off): ${JSON.stringify(secOff)}`);
	}
	const revokedRes = await request("workspace.trust", { workspaceId: untrustedWs, trusted: false });
	if (revokedRes.trusted !== false || revokedRes.reloadedSessions < 1) {
		throw new Error(`expected workspace.trust revoke: ${JSON.stringify(revokedRes)}`);
	}
	const postRevokeLayouts = await request("ui.layouts.list", { workspaceId: untrustedWs });
	if (postRevokeLayouts.layouts.some((l: any) => l.id === "untrusted-desk")) {
		throw new Error("expected untrusted-desk layout withheld again after revoke");
	}
	const postRevokeActions = await request("ext.action.list", { sessionId: untrustedSess.sessionId });
	if (postRevokeActions.actions.some((a: any) => a.name === "untrusted_ping")) {
		throw new Error("expected untrusted_ping action withheld again after revoke");
	}
	ok("daemon.security.get/set + workspace.trust revoke", `updated=${secAsk.updatedSessions} reloaded=${revokedRes.reloadedSessions}`);

	// --- Mod Authoring Studio & Clip Studio (feature-mod-authoring-studio/T-001..T-004) ---
	const scaffolded = await request("ui.mods.scaffold", {
		workspaceId: workspace,
		id: "smoke-canvas-mod",
		name: "Smoke Canvas",
		scope: "project",
		template: "canvas",
	});
	if (scaffolded.mod?.id !== "smoke-canvas-mod" || scaffolded.relativeEntryPath !== ".pi/pie/mods/smoke-canvas-mod/app.js") {
		throw new Error(`unexpected ui.mods.scaffold result: ${JSON.stringify(scaffolded)}`);
	}
	const createdLayout = await request("ui.layouts.create", {
		workspaceId: workspace,
		id: "smoke-studio",
		scope: "project",
		template: "studio",
		modId: "smoke-canvas-mod",
	});
	if (createdLayout.summary?.id !== "smoke-studio" || createdLayout.relativePath !== ".pi/pie/layouts/smoke-studio.json") {
		throw new Error(`unexpected ui.layouts.create result: ${JSON.stringify(createdLayout)}`);
	}
	ok("ui.mods.scaffold + ui.layouts.create", `mod=${scaffolded.mod.id} layout=${createdLayout.summary.id}`);

	const diagReport = await request("ui.diagnostics.report", {
		workspaceId: workspace,
		modId: "smoke-canvas-mod",
		kind: "csp_violation",
		message: "CSP blocked connect-src (https://blocked.example)",
		source: "app.js:12:4",
		fatal: false,
	});
	const diagList = await request("ui.diagnostics.list", {
		workspaceId: workspace,
		modId: "smoke-canvas-mod",
	});
	const snapPath = join(dir, "agent-home", "pie", "runtime-diagnostics.json");
	if (
		!diagReport.diagnostic?.id ||
		diagList.runtimeErrors.length !== 1 ||
		!existsSync(snapPath)
	) {
		throw new Error(`unexpected diagnostics round-trip: ${JSON.stringify({ diagReport, diagList })}`);
	}
	const diagCleared = await request("ui.diagnostics.clear", {
		workspaceId: workspace,
		modId: "smoke-canvas-mod",
	});
	if (diagCleared.cleared !== 1) {
		throw new Error(`expected 1 cleared diagnostic, got ${JSON.stringify(diagCleared)}`);
	}
	ok("ui.diagnostics.report/list/clear + disk snapshot", `cleared=${diagCleared.cleared}`);

	const clipLayouts = await request("ui.layouts.list", { workspaceId: workspace });
	const clipMods = await request("ui.mods.list", { workspaceId: workspace });
	if (
		!clipLayouts.layouts.some((l: any) => l.id === "clip-studio") ||
		!clipMods.mods.some((m: any) => m.id === "clip-timeline")
	) {
		throw new Error("shipped clip-studio layout or clip-timeline Mod missing");
	}
	const clipInstall = await request("ui.sampleExtension.install", {
		workspaceId: workspace,
		id: "clip-studio",
	});
	if (clipInstall.id !== "clip-studio" || clipInstall.reloadedSessions < 1) {
		throw new Error(`unexpected clip-studio install: ${JSON.stringify(clipInstall)}`);
	}
	const clipAdded = await request("ext.action.invoke", {
		sessionId: actionSess.sessionId,
		action: "clip_marker_add",
		args: { timeSec: 15.5, label: "Smoke cut", kind: "cut" },
	});
	const clipTrimmed = await request("ext.action.invoke", {
		sessionId: actionSess.sessionId,
		action: "clip_trim_set",
		args: { trimInSec: 5, trimOutSec: 45 },
	});
	if (
		!clipAdded.details?.marker?.id ||
		clipTrimmed.details?.project?.trimInSec !== 5 ||
		clipTrimmed.details?.project?.trimOutSec !== 45
	) {
		throw new Error(`unexpected clip-studio actions: ${JSON.stringify({ clipAdded, clipTrimmed })}`);
	}
	await request("ext.action.invoke", {
		sessionId: actionSess.sessionId,
		action: "clip_marker_remove",
		args: { id: clipAdded.details.marker.id },
	});
	ok("clip-studio shipped showcase + extension actions", `reloaded=${clipInstall.reloadedSessions}`);

	// --- Multi-Session Concurrent Layouts (feature-multi-session-layouts/T-005) ---
	if (!clipLayouts.layouts.some((l: any) => l.id === "dual-session")) {
		throw new Error("shipped dual-session layout missing from ui.layouts.list");
	}
	const createdDual = await request("ui.layouts.create", {
		workspaceId: workspace,
		id: "smoke-dual",
		name: "Smoke Dual",
		scope: "project",
		template: "dual-session",
	});
	if (createdDual.summary?.id !== "smoke-dual") {
		throw new Error(`unexpected dual-session create result: ${JSON.stringify(createdDual)}`);
	}
	const dualA = await request("session.create", { workspaceId: workspace });
	const dualB = await request("session.create", { workspaceId: workspace });
	const evCursor = events.length;
	await request("session.attach", { sessionId: dualA.sessionId, as: "readwrite" });
	await request("session.attach", { sessionId: dualB.sessionId, as: "readwrite" });
	const snapWait = await new Promise<{ a: boolean; b: boolean }>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error("dual concurrent session snapshots timed out")), 6000);
		const tick = () => {
			const slice = events.slice(evCursor);
			const a = slice.some(
				(e) => e.ev === "session.snapshot" && (e.data.snapshot as any)?.sessionId === dualA.sessionId,
			);
			const b = slice.some(
				(e) => e.ev === "session.snapshot" && (e.data.snapshot as any)?.sessionId === dualB.sessionId,
			);
			if (a && b) {
				clearTimeout(timer);
				resolve({ a, b });
			} else {
				setTimeout(tick, 40);
			}
		};
		tick();
	});
	if (!snapWait.a || !snapWait.b) {
		throw new Error("expected concurrent snapshots for both attached sessions");
	}
	await request("session.detach", { sessionId: dualA.sessionId });
	await request("session.detach", { sessionId: dualB.sessionId });
	ok("multi-session concurrent attach + dual-session layout/template", `${dualA.sessionId} + ${dualB.sessionId}`);

	ws.close();
	await server.stop();
	rmSync(dir, { recursive: true, force: true });
	console.log("pi-smoke: ALL GREEN");
	process.exit(0);
} catch (err) {
	fail("smoke", err);
}
