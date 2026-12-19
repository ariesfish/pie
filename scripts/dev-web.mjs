#!/usr/bin/env node
// One-command local dev launcher for @pie/web (Agentic v2.0):
// Boots local @pie/daemon + @pie/web Vite HMR dev server and prints a ready
// auto-connect URL (no manual token paste).
//
//   npm run dev:web
//   npm run dev:web /path/to/project
//   npm run dev:web /path/to/project -- --port 5173 --daemon-port 8760 --open
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";

const USAGE =
	"usage: npm run dev:web [workspace-path] [-- --port 5173 --daemon-port 8760 --agent <dir> --permission off|annotations|ask --token <tok> --open]";

function parsePort(raw, flagName) {
	if (!/^\d+$/.test(String(raw))) {
		console.error(`✗ invalid --${flagName} "${raw}" (must be an integer 1..65535)`);
		process.exit(2);
	}
	const num = Number(raw);
	if (!Number.isInteger(num) || num < 1 || num > 65535) {
		console.error(`✗ invalid --${flagName} "${raw}" (must be an integer 1..65535)`);
		process.exit(2);
	}
	return num;
}

const VALUE_FLAGS = new Set(["--port", "--daemon-port", "--agent", "--permission", "--token"]);
const args = process.argv.slice(2);
const flags = new Map();
const positionals = [];
let openBrowser = false;

for (let i = 0; i < args.length; i += 1) {
	const arg = args[i];
	if (arg === "--help" || arg === "-h") {
		console.log(USAGE);
		process.exit(0);
	}
	if (arg === "--open") {
		openBrowser = true;
		continue;
	}
	if (VALUE_FLAGS.has(arg)) {
		const next = args[i + 1];
		if (!next || next.startsWith("--")) {
			console.error(`✗ missing value for ${arg}\n${USAGE}`);
			process.exit(2);
		}
		flags.set(arg, next);
		i += 1;
		continue;
	}
	if (arg.startsWith("-")) {
		console.error(`✗ unknown option "${arg}"\n${USAGE}`);
		process.exit(2);
	}
	positionals.push(arg);
}

const workspacePath = resolve(positionals[0] ?? process.cwd());
if (!existsSync(workspacePath)) {
	console.error(`✗ workspace not found: ${workspacePath}`);
	process.exit(1);
}

const agentDir = resolve(flags.get("--agent") ?? join(homedir(), ".pi", "agent"));
if (!existsSync(agentDir)) {
	mkdirSync(agentDir, { recursive: true });
}

const webPort = parsePort(flags.get("--port") ?? "5173", "port");
const daemonPort = parsePort(flags.get("--daemon-port") ?? "8760", "daemon-port");
const permission = flags.get("--permission") ?? "off";
if (!["off", "annotations", "ask"].includes(permission)) {
	console.error(`✗ invalid --permission "${permission}" (off | annotations | ask)`);
	process.exit(2);
}

const token = flags.get("--token") ?? randomBytes(12).toString("hex");
const repoRoot = resolve(import.meta.dirname, "..");
const req = createRequire(join(repoRoot, "package.json"));
const node = process.execPath;

const children = [];
let shuttingDown = false;
const shutdown = (exitCode = 0) => {
	if (shuttingDown) return;
	shuttingDown = true;
	for (const child of children) {
		try {
			child.kill("SIGTERM");
		} catch {
			// Ignore already-exited child.
		}
	}
	process.exit(exitCode);
};
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

const daemonArgs = [
	"--import",
	req.resolve("tsx"),
	"packages/daemon/src/index.ts",
	"--listen",
	`127.0.0.1:${daemonPort}`,
	"--token",
	token,
	"--pi",
	agentDir,
];
if (permission !== "off") daemonArgs.push("--permission", permission);

const daemon = spawn(node, daemonArgs, { cwd: repoRoot, stdio: "inherit" });
children.push(daemon);

const viteBin = join(repoRoot, "node_modules", "vite", "bin", "vite.js");
const vite = spawn(
	node,
	[viteBin, "--host", "127.0.0.1", "--port", String(webPort), "--strictPort"],
	{
		cwd: join(repoRoot, "packages", "web"),
		stdio: "inherit",
	},
);
children.push(vite);

let failedChild = null;
const trackExit = (name, child) => {
	child.on("exit", (code, signal) => {
		if (!shuttingDown) {
			failedChild = `${name} exited unexpectedly (code=${code ?? "null"}, signal=${signal ?? "null"})`;
		}
	});
};
trackExit("daemon", daemon);
trackExit("vite", vite);

const appUrl = `http://127.0.0.1:${webPort}/?url=${encodeURIComponent(`ws://127.0.0.1:${daemonPort}`)}&token=${encodeURIComponent(token)}&workspace=${encodeURIComponent(workspacePath)}`;

async function waitReady(url, timeoutMs) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (failedChild) return false;
		try {
			const res = await fetch(url);
			if (res.ok && !failedChild) return true;
		} catch {
			// Retry until listening.
		}
		await new Promise((r) => setTimeout(r, 200));
	}
	return false;
}

const [daemonUp, webUp] = await Promise.all([
	waitReady(`http://127.0.0.1:${daemonPort}/`, 20_000),
	waitReady(`http://127.0.0.1:${webPort}/`, 20_000),
]);

if (failedChild || !daemonUp || !webUp) {
	console.error(`✗ startup failed: ${failedChild ?? `timeout (daemon=${daemonUp}, web=${webUp})`}`);
	shutdown(1);
}

console.log(`
πie web dev (Agentic v2.0 + Vite HMR)
  workspace  ${workspacePath}
  agent dir  ${agentDir}
  daemon     ws://127.0.0.1:${daemonPort}
  permission ${permission}
  open URL   ${appUrl}

  Press Ctrl-C to stop both daemon and Vite.
`);

if (openBrowser) {
	const opener =
		process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
	spawn(opener, [appUrl], { stdio: "ignore" });
}
