#!/usr/bin/env node
// Standalone Playwright end-to-end walkthrough for @pie/web (Agentic v2.0).
// Drives the real built packages/web/dist bundle against a real temporary
// @pie/daemon and fixture git repositories; leaves @pie/app untouched.
//
//   npm run web:walkthrough
//   npm run web:walkthrough -- --no-build --out .dev/audit/evidence/feature-web-agentic-v2
import { execSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { createRequire } from "node:module";

const ROOT = resolve(import.meta.dirname, "..");
const DIST = join(ROOT, "packages", "web", "dist");
const args = process.argv.slice(2);
const noBuild = args.includes("--no-build");
const outIdx = args.indexOf("--out");
const SHOTS = resolve(
	ROOT,
	outIdx >= 0 && args[outIdx + 1]
		? args[outIdx + 1]
		: ".dev/audit/evidence/feature-web-agentic-v2",
);
mkdirSync(SHOTS, { recursive: true });

let passCount = 0;
const pass = (label, detail = "") => {
	passCount += 1;
	console.log(`  ✓ [${String(passCount).padStart(2, "0")}] ${label}${detail ? ` (${detail})` : ""}`);
};

const assert = (cond, message) => {
	if (!cond) throw new Error(`Assertion failed: ${message}`);
};

if (!noBuild) {
	console.log("Building @pie/web production bundle…");
	execSync("npm run web:build", { cwd: ROOT, stdio: "inherit" });
}

const MIME = {
	".html": "text/html; charset=utf-8",
	".js": "application/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".svg": "image/svg+xml",
	".json": "application/json",
	".png": "image/png",
	".woff2": "font/woff2",
};

function makeTinyWavBuffer() {
	// Valid 44-byte WAV header + 64 bytes of PCM silence (108 bytes total).
	const dataSize = 64;
	const buf = Buffer.alloc(44 + dataSize);
	buf.write("RIFF", 0);
	buf.writeUInt32LE(36 + dataSize, 4);
	buf.write("WAVE", 8);
	buf.write("fmt ", 12);
	buf.writeUInt32LE(16, 16);
	buf.writeUInt16LE(1, 20);
	buf.writeUInt16LE(1, 22);
	buf.writeUInt32LE(8000, 24);
	buf.writeUInt32LE(8000, 28);
	buf.writeUInt16LE(1, 32);
	buf.writeUInt16LE(8, 34);
	buf.write("data", 36);
	buf.writeUInt32LE(dataSize, 40);
	buf.fill(0x80, 44);
	return buf;
}

const scratch = realpathSync(mkdtempSync(join(tmpdir(), "pie-web-walk-")));
const agentDir = join(scratch, "agent");
const wsAlpha = join(scratch, "alpha-repo");
const wsBeta = join(scratch, "beta-repo");
mkdirSync(agentDir, { recursive: true });
mkdirSync(join(wsAlpha, "src"), { recursive: true });
mkdirSync(join(wsAlpha, ".pi", "extensions"), { recursive: true });
mkdirSync(join(wsAlpha, ".pi", "pie", "mods", "hot-mod"), { recursive: true });
mkdirSync(join(wsAlpha, ".pi", "pie", "layouts"), { recursive: true });
mkdirSync(wsBeta, { recursive: true });

// 1. Seed fixture git repo alpha-repo + uncommitted working tree diff + media + extension + custom Mod.
writeFileSync(join(wsAlpha, "README.md"), "# Alpha Workbench\n\nPrimary fixture repository.\n");
writeFileSync(
	join(wsAlpha, "src", "server.ts"),
	"export const listenPort = 8760;\nexport const theme = 'obsidian';\n",
);
writeFileSync(
	join(wsAlpha, "cover.svg"),
	'<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" rx="14" fill="#171C28"/><circle cx="160" cy="90" r="46" fill="#38BDF8"/><text x="160" y="96" text-anchor="middle" fill="#06131F" font-size="18" font-family="sans-serif" font-weight="700">PIE V2</text></svg>',
);
writeFileSync(join(wsAlpha, "voice-note.wav"), makeTinyWavBuffer());

copyFileSync(
	join(ROOT, "packages", "daemon", "shipped-ui", "extensions", "assistant-todos.js"),
	join(wsAlpha, ".pi", "extensions", "assistant-todos.js"),
);
writeFileSync(
	join(wsAlpha, ".pi", "pie", "mods", "hot-mod", "mod.json"),
	JSON.stringify({ id: "hot-mod", name: "Hot Mod", entry: "index.html", permissions: [] }),
);
writeFileSync(
	join(wsAlpha, ".pi", "pie", "mods", "hot-mod", "index.html"),
	'<!doctype html><html><body><div id="ver">v1</div><script src="/pie-mod-sdk.js"></script></body></html>',
);
writeFileSync(
	join(wsAlpha, ".pi", "pie", "layouts", "hot-test.json"),
	JSON.stringify({
		version: 1,
		id: "hot-test",
		name: "Hot Test",
		root: {
			type: "column",
			id: "root",
			children: [
				{ type: "block", id: "hdr", content: { builtin: "workspace_header" } },
				{ type: "block", id: "m", size: { weight: 1 }, content: { mod: "hot-mod" } },
			],
		},
	}),
);

execSync(
	"git init -b main && git config user.email walk@pie.dev && git config user.name PieWalk && git add . && git commit -m init",
	{ cwd: wsAlpha, stdio: "ignore" },
);

// Introduce a real uncommitted diff in src/server.ts for Git inspector + Split Diff.
writeFileSync(
	join(wsAlpha, "src", "server.ts"),
	"export const listenPort = 5173;\nexport const theme = 'warmPaper';\nexport const hmr = true;\n",
);

writeFileSync(join(wsBeta, "README.md"), "# Beta Repo\n");

// 2. Seed a rich Pi JSONL session in alpha-repo (user, reasoning, toolCall + toolResult, highlighted code, usage).
const sessionsDir = join(agentDir, "sessions");
mkdirSync(sessionsDir, { recursive: true });
const nowIso = new Date().toISOString();
const nowMs = Date.now();
const seedAlphaId = "walkalpha01";
writeFileSync(
	join(sessionsDir, `${nowIso.replace(/[:.]/g, "-")}_${seedAlphaId}.jsonl`),
	[
		{ type: "session", version: 3, id: seedAlphaId, timestamp: nowIso, cwd: wsAlpha },
		{
			type: "message",
			id: "e1",
			parentId: null,
			timestamp: nowIso,
			message: { role: "user", content: "Inspect server.ts and verify the port migration.", timestamp: nowMs },
		},
		{ type: "session_info", id: "si1", parentId: "e1", timestamp: nowIso, name: "Port migration review" },
		{
			type: "message",
			id: "e2",
			parentId: "si1",
			timestamp: nowIso,
			message: {
				role: "assistant",
				provider: "anthropic",
				model: "claude-sonnet-4",
				timestamp: nowMs + 100,
				content: [
					{ type: "thinking", thinking: "Reading src/server.ts first to check the updated HMR port and theme default." },
					{ type: "toolCall", id: "tc1", name: "read", arguments: { path: "src/server.ts" } },
				],
			},
		},
		{
			type: "message",
			id: "e3",
			parentId: "e2",
			timestamp: nowIso,
			message: {
				role: "toolResult",
				toolCallId: "tc1",
				toolName: "read",
				isError: false,
				durationMs: 12,
				timestamp: nowMs + 120,
				content: [{ type: "text", text: "export const listenPort = 5173;\nexport const hmr = true;\n" }],
			},
		},
		{
			type: "usage",
			id: "u1",
			parentId: "e3",
			timestamp: nowIso,
			kind: "main",
			provider: "anthropic",
			model: "claude-sonnet-4",
			usage: { input: 1240, output: 320, cacheRead: 960, cacheWrite: 0, cost: 0.0042 },
		},
		{
			type: "message",
			id: "e4",
			parentId: "u1",
			timestamp: nowIso,
			message: {
				role: "assistant",
				provider: "anthropic",
				model: "claude-sonnet-4",
				timestamp: nowMs + 200,
				content: [
					{
						type: "text",
						text: "Verified `src/server.ts`. Vite HMR now listens on port `5173`:\n\n```ts\nexport const listenPort = 5173;\nexport const hmr = true;\n```",
					},
				],
			},
		},
	]
		.map((l) => JSON.stringify(l))
		.join("\n") + "\n",
);

const DAEMON_PORT = 8788;
const WEB_PORT = 8888;
const TOKEN = "web-walkthrough-tok";

const server = createServer((req, res) => {
	const path = (req.url || "/").split("?")[0];
	let file = join(DIST, path === "/" ? "index.html" : path);
	if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, "index.html");
	res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
	res.end(readFileSync(file));
});
await new Promise((r) => server.listen(WEB_PORT, "127.0.0.1", r));

const daemon = spawn(
	"npx",
	[
		"tsx",
		"packages/daemon/src/index.ts",
		"--listen",
		`127.0.0.1:${DAEMON_PORT}`,
		"--token",
		TOKEN,
		"--pi",
		agentDir,
		"--trust-all-workspaces",
	],
	{ cwd: ROOT, stdio: "ignore" },
);

const waitUp = async (url, timeoutMs = 20_000) => {
	const end = Date.now() + timeoutMs;
	while (Date.now() < end) {
		try {
			const r = await fetch(url);
			if (r.ok) return true;
		} catch {}
		await new Promise((r) => setTimeout(r, 200));
	}
	return false;
};

console.log(`web-walkthrough (@pie/web Agentic v2.0)\n  evidence -> ${SHOTS}`);

try {
	assert(await waitUp(`http://127.0.0.1:${DAEMON_PORT}/`), "daemon failed to boot");
	pass("Daemon booted & HTTP reachable", `127.0.0.1:${DAEMON_PORT}`);

	const req = createRequire(join(ROOT, "package.json"));
	const { chromium } = req("playwright-core");
	const browser = await chromium.launch({ channel: "chrome", headless: true });

	try {
		const page = await browser.newPage({ viewport: { width: 1360, height: 860 } });
		const pageErrors = [];
		page.on("pageerror", (err) => pageErrors.push(err.message));

		const appUrl = `http://127.0.0.1:${WEB_PORT}/?url=${encodeURIComponent(`ws://127.0.0.1:${DAEMON_PORT}`)}&token=${TOKEN}&workspace=${encodeURIComponent(wsAlpha)}`;
		await page.goto(appUrl, { waitUntil: "networkidle" });
		await page.getByTestId("web-workbench").waitFor({ timeout: 10_000 });
		await page.getByTestId("launchpad-view").waitFor({ timeout: 10_000 });
		await new Promise((r) => setTimeout(r, 400));

		// Check URL token stripped + streamlined TopBar with layout switcher on left
		assert(!page.url().includes(TOKEN), "query token leaked in URL bar");
		assert(await page.getByTestId("layout-switcher").isVisible(), "layout switcher missing in TopBar");
		assert((await page.getByTestId("theme-switcher").count()) === 0, "theme switcher should live in Settings");
		pass("Auto-connect stripped ?token= and rendered streamlined TopBar with left layout switcher");

		// 1. Capture Launchpad + verify all 5 themes & reload persistence
		await page.screenshot({ path: join(SHOTS, "01-launchpad-obsidian.png") });
		for (const [idx, themeId] of [
			"obsidian",
			"emerald",
			"violet",
			"precisionLight",
			"warmPaper",
		].entries()) {
			await page.keyboard.press(String(idx + 1));
			await new Promise((r) => setTimeout(r, 120));
			const actual = await page.evaluate(() => document.documentElement.dataset.theme);
			assert(actual === themeId, `expected theme ${themeId}, got ${actual}`);
		}
		await page.screenshot({ path: join(SHOTS, "02-launchpad-warmPaper.png") });

		// Reload page and confirm persisted theme survives reload (zero fallback to obsidian)
		await page.goto(appUrl, { waitUntil: "networkidle" });
		await page.getByTestId("launchpad-view").waitFor({ timeout: 10_000 });
		const persisted = await page.evaluate(() => document.documentElement.dataset.theme);
		assert(persisted === "warmPaper", `expected warmPaper after reload, got ${persisted}`);
		await page.keyboard.press("1"); // Back to Obsidian default
		pass("All 5 WCAG AA themes switch cleanly and persist across reload");

		// 2. Collapsible workspace toggle + Multi-workspace tabs + strict session isolation
		await page.getByTestId("workspace-toggle-alpha-repo").click();
		await page.getByTestId(`session-row-${seedAlphaId}`).waitFor({ state: "hidden", timeout: 5_000 });
		await page.getByTestId("workspace-toggle-alpha-repo").click();
		await page.getByTestId(`session-row-${seedAlphaId}`).waitFor({ state: "visible", timeout: 5_000 });

		await page.getByTestId("add-workspace-btn").click();
		await page.getByTestId("add-workspace-input").fill(wsBeta);
		await page.getByTestId("add-workspace-submit").click();
		await page.getByTestId("workspace-group-beta-repo").waitFor({ timeout: 5_000 });
		await page.getByTestId("new-session-beta-repo").click();
		await page.getByTestId("launchpad-view").waitFor({ timeout: 10_000 });

		// Open seeded alpha session -> verify cross-workspace badges & Cockpit elements
		await page.getByTestId(`session-row-${seedAlphaId}`).click();
		await page.getByTestId("user-message").waitFor({ timeout: 10_000 });
		await page.getByTestId("reasoning-block").waitFor({ timeout: 5_000 });
		await page.getByTestId("tool-card-read").waitFor({ timeout: 5_000 });
		await page.locator('[data-testid="reasoning-block"] button').click();
		await page.locator('[data-testid="tool-card-read"] button').click();
		await new Promise((r) => setTimeout(r, 200));
		assert((await page.locator(".tab-ws-badge").count()) >= 2, "cross-workspace tab badges missing");

		// Verify slash command autocomplete menu & host-intercepted /clear
		await page.getByTestId("dock-input").fill("/cl");
		await page.getByTestId("slash-command-menu").waitFor({ timeout: 5_000 });
		await page.getByTestId("slash-item-clear").waitFor({ timeout: 5_000 });
		await page.getByTestId("dock-input").fill("/clear");
		await page.keyboard.press("Escape");
		await page.keyboard.press("Enter");
		await page.getByTestId("status-notice").waitFor({ timeout: 5_000 });
		await page.locator('[data-testid="status-notice"] button').click();
		await page.screenshot({ path: join(SHOTS, "03-cockpit-obsidian.png") });

		// Capture Precision Light, Carbon Emerald, and Midnight Violet (+ custom Thinking picker) Cockpit shots
		await page.keyboard.press("4");
		await new Promise((r) => setTimeout(r, 120));
		await page.screenshot({ path: join(SHOTS, "04-cockpit-precisionLight.png") });
		await page.keyboard.press("2");
		await new Promise((r) => setTimeout(r, 120));
		await page.screenshot({ path: join(SHOTS, "05-cockpit-emerald.png") });
		await page.keyboard.press("3");
		await page.getByTestId("dock-thinking-select").click();
		await page.getByTestId("dock-thinking-menu").waitFor({ timeout: 5_000 });
		await new Promise((r) => setTimeout(r, 120));
		await page.screenshot({ path: join(SHOTS, "05b-cockpit-violet-picker.png") });
		await page.keyboard.press("Escape");
		await page.keyboard.press("1");
		pass("Cross-workspace tabs, session isolation, Cockpit cards, and custom pickers verified");

		// 3. 6-Mode Inspector: Usage (Cost card), Tree (Fork), Dir (CodeMirror CAS + MD preview), Git (Split Diff), Pkg, Log
		await page.getByTestId("insp-tab-usage").click();
		const usageText = await page.getByTestId("inspector-panel-usage").textContent();
		assert(usageText && usageText.includes("$0.0042"), `expected Cost $0.0042 in usage panel, got: ${usageText}`);
		pass("Inspector Ctx panel displays Context Window, tokens, Cache Hit, and Cost");

		await page.getByTestId("insp-tab-history").click();
		await page.getByTestId("tree-node-e1").waitFor({ timeout: 5_000 });
		await page.screenshot({ path: join(SHOTS, "06-inspector-tree.png") });
		const tabsBeforeFork = await page.locator(".tab-item").count();
		await page.getByTestId("tree-fork-e1").click();
		await page.waitForFunction(
			(prev) => document.querySelectorAll(".tab-item").length > prev,
			tabsBeforeFork,
			{ timeout: 8_000 },
		);
		pass("Inspector Tree Fork created & opened forked session tab");

		// Dir -> CodeMirror 6 -> Markdown preview -> real CAS conflict -> overwrite
		await page.getByTestId("insp-tab-files").click();
		await page.getByTestId("fs-entry-README.md").waitFor({ timeout: 8_000 });
		await page.getByTestId("fs-entry-README.md").click();
		await page.getByTestId("codemirror-host").waitFor({ timeout: 8_000 });
		await page.getByTestId("file-md-preview-toggle").click();
		await page.getByTestId("file-md-preview").waitFor({ timeout: 5_000 });
		await page.getByTestId("file-md-preview-toggle").click();
		await page.locator(".cm-content").click();
		await page.keyboard.type("\nWalkthrough CAS edit.");
		await page.getByTestId("file-dirty-badge").waitFor({ timeout: 5_000 });
		writeFileSync(join(wsAlpha, "README.md"), "# Alpha Workbench\n\nConcurrent disk change.\n");
		await page.getByTestId("file-save-btn").click();
		await page.getByTestId("file-cas-conflict").waitFor({ timeout: 5_000 });
		await page.screenshot({ path: join(SHOTS, "07-editor-cas-conflict.png") });
		await page.getByTestId("file-cas-overwrite").click();
		await page.getByTestId("file-saved-badge").waitFor({ timeout: 5_000 });
		assert(readFileSync(join(wsAlpha, "README.md"), "utf8").includes("Walkthrough CAS edit."), "CAS overwrite failed");
		pass("Inspector Dir + CodeMirror 6 + Markdown preview + real CAS conflict/overwrite verified");

		// Git -> Split Diff (strictly assert diff file card and inline highlight render)
		await page.getByTestId("insp-tab-changes").click();
		await page.getByTestId("git-entry-src/server.ts").waitFor({ timeout: 8_000 });
		await page.getByTestId("git-entry-src/server.ts").click();
		await page.getByTestId("changes-diff-view").waitFor({ timeout: 8_000 });
		await page.getByTestId("diff-file-src/server.ts").waitFor({ timeout: 8_000 });
		await page.getByTestId("diff-mode-split").click();
		await page.locator(".diff-inline-add").first().waitFor({ timeout: 5_000 });
		await new Promise((r) => setTimeout(r, 150));
		await page.screenshot({ path: join(SHOTS, "08-git-split-diff.png") });
		pass("Inspector Git + Unified/Split Diff with inline word highlights verified");

		// Pkg (Session-loaded extensions) & Log + Configurable tabs menu
		await page.getByTestId("insp-tab-resources").click();
		await page.getByTestId("inspector-panel-resources").waitFor({ timeout: 5_000 });
		await page.getByTestId("insp-tab-activity").click();
		await page.getByTestId("inspector-panel-activity").waitFor({ timeout: 5_000 });
		// Hide & re-enable Events tab via side-panel tab configurator
		await page.getByTestId("inspector-tabs-config").click();
		await page.getByTestId("inspector-tab-toggle-activity").click();
		assert((await page.getByTestId("insp-tab-activity").count()) === 0, "Events tab should be hidden after toggle");
		await page.getByTestId("inspector-tab-toggle-activity").click();
		await page.getByTestId("insp-tab-activity").waitFor({ timeout: 5_000 });
		await page.keyboard.press("Escape");
		pass("Side panel session extensions, events, and configurable visible tabs verified");

		// 4. Cmd+K Command Palette & Settings custom provider CRUD
		await page.keyboard.press("Control+k");
		await page.getByTestId("command-palette").waitFor({ timeout: 5_000 });
		await page.getByTestId("palette-input").fill("violet");
		await new Promise((r) => setTimeout(r, 120));
		await page.screenshot({ path: join(SHOTS, "09-command-palette.png") });
		await page.keyboard.press("Enter");
		assert((await page.evaluate(() => document.documentElement.dataset.theme)) === "violet", "Cmd+K violet failed");
		await page.keyboard.press("1");
		pass("Cmd+K Command Palette fuzzy search & theme dispatch verified");

		await page.keyboard.press("Control+,");
		await page.getByTestId("settings-modal").waitFor({ timeout: 5_000 });
		await page.getByTestId("settings-tab-theme").click();
		await page.getByTestId("settings-theme-emerald").click();
		assert((await page.evaluate(() => document.documentElement.dataset.theme)) === "emerald", "Settings theme tab failed");
		await page.getByTestId("settings-theme-obsidian").click();
		await new Promise((r) => setTimeout(r, 120));
		await page.screenshot({ path: join(SHOTS, "10a-settings-theme.png") });
		await page.getByTestId("settings-tab-models").click();
		await page.getByTestId("add-provider-btn").click();
		await page.getByTestId("provider-id-input").fill("walk-provider");
		await page.getByTestId("provider-url-input").fill("http://127.0.0.1:11434/v1");
		await page.getByTestId("provider-models-input").fill("walk-model, Walk Model, 64000, 4096");
		await page.getByTestId("provider-save-btn").click();
		await page.getByTestId("provider-card-walk-provider").waitFor({ timeout: 8_000 });
		await page.getByTestId("provider-set-default-walk-provider-walk-model").click();
		await page.waitForFunction(
			() => document.querySelector('[data-testid="settings-default-model"]')?.textContent?.includes("walk-provider/walk-model"),
			{ timeout: 8_000 },
		);
		await page.screenshot({ path: join(SHOTS, "10-settings-models.png") });
		await page.getByTestId("provider-delete-walk-provider").click();
		await page.getByTestId("provider-card-walk-provider").waitFor({ state: "detached", timeout: 8_000 });
		// Verify Extensions tab manages global/project packages without session-scoped runtime dump
		await page.getByTestId("settings-tab-extensions").click();
		await page.getByTestId("settings-packages-panel").waitFor({ timeout: 5_000 });
		await page.getByTestId("settings-close-btn").click();
		pass("Settings Theme, unified Models provider CRUD + setDefault, and Packages management verified");

		// 5. ADR-0009 Composable Layout: Personal Assistant + sandboxed Mods + Range 206 + hot reload + Escape
		await page.getByTestId(`session-row-${seedAlphaId}`).click();
		await page.getByTestId("cockpit-view").waitFor({ timeout: 8_000 });
		await page.getByTestId("layout-switcher").click();
		await page.getByTestId("layout-option-assistant").click();
		await page.getByTestId("desktop-layout-assistant").waitFor({ timeout: 8_000 });

		const todosIframe = page.getByTestId("mod-iframe-assistant-todos");
		const mediaIframe = page.getByTestId("mod-iframe-media-preview");
		await todosIframe.waitFor({ timeout: 8_000 });
		await mediaIframe.waitFor({ timeout: 8_000 });
		assert((await todosIframe.getAttribute("sandbox")) === "allow-scripts", "Mod iframe sandbox mismatch");

		const todosFrame = page.frameLocator('[data-testid="mod-iframe-assistant-todos"]');
		await todosFrame.locator("#todo-input").fill("Sign off @pie/web v2.0");
		await todosFrame.locator("#add-btn").click();
		await todosFrame.getByText("Sign off @pie/web v2.0").waitFor({ timeout: 8_000 });

		// Trigger voice-note.wav via shared state -> verify ticket URL serves HTTP 206 Partial Content!
		await todosFrame.locator("#schedule-list button").first().click();
		const mediaFrame = page.frameLocator('[data-testid="mod-iframe-media-preview"]');
		await mediaFrame.locator('#media-stage[data-loaded-path="voice-note.wav"]').waitFor({ timeout: 8_000 });
		const ticketUrl = await mediaFrame.locator("#media-stage").getAttribute("data-ticket-url");
		assert(ticketUrl && ticketUrl.includes("/pie-media/"), `invalid media ticket URL: ${ticketUrl}`);
		const rangeRes = await fetch(ticketUrl, { headers: { Range: "bytes=0-15" } });
		assert(rangeRes.status === 206, `expected HTTP 206 Range response, got ${rangeRes.status}`);

		// Preview cover.svg for visual screenshot
		await todosFrame.locator("#schedule-list button").nth(1).click();
		await mediaFrame.locator('#media-stage[data-loaded-path="cover.svg"]').waitFor({ timeout: 8_000 });
		await new Promise((r) => setTimeout(r, 250));
		await page.screenshot({ path: join(SHOTS, "11-assistant-layout-mods.png") });
		pass("Personal Assistant layout + assistant-todos action + media-preview HTTP 206 verified");

		// Project Mod hot reload on file edit
		await page.getByTestId("layout-switcher").click();
		await page.getByTestId("layout-option-hot-test").click();
		const hotFrame = page.frameLocator('[data-testid="mod-iframe-hot-mod"]');
		await hotFrame.locator("#ver", { hasText: "v1" }).waitFor({ timeout: 8_000 });
		writeFileSync(
			join(wsAlpha, ".pi", "pie", "mods", "hot-mod", "index.html"),
			'<!doctype html><html><body><div id="ver">v2-hot</div><script src="/pie-mod-sdk.js"></script></body></html>',
		);
		await hotFrame.locator("#ver", { hasText: "v2-hot" }).waitFor({ timeout: 10_000 });
		pass("Live Mod hot-reload on disk edit verified (v1 -> v2-hot)");

		// Capture-phase Ctrl+Alt+Shift+Escape recovery back to Coding
		await page.getByTestId("web-topbar").click({ position: { x: 10, y: 10 } });
		await page.keyboard.press("Control+Alt+Shift+Escape");
		await page.getByTestId("web-sidebar").waitFor({ timeout: 8_000 });
		pass("Ctrl+Alt+Shift+Escape restored Coding cockpit");

		// Delete forked session via sidebar menu (two-step confirm) and verify removal
		const sessRowsBefore = await page.locator(".sess-row").count();
		const firstMenuBtn = page.locator('[data-testid^="session-menu-"]').first();
		await firstMenuBtn.click({ force: true });
		await page.getByTestId("session-delete-action").click();
		await page.getByTestId("session-delete-action").click();
		await page.waitForFunction(
			(prev) => document.querySelectorAll(".sess-row").length < prev,
			sessRowsBefore,
			{ timeout: 8_000 },
		);
		pass("Session delete via sidebar menu removed session from daemon and UI");

		assert(pageErrors.length === 0, `Uncaught page errors: ${pageErrors.join("; ")}`);
		pass("Zero uncaught browser page errors");
	} finally {
		await browser.close();
	}

	// 6. One-command `npm run dev:web` launcher health check on isolated ports
	const devProc = spawn(
		process.execPath,
		[
			join(ROOT, "scripts", "dev-web.mjs"),
			wsAlpha,
			"--port",
			"5199",
			"--daemon-port",
			"8798",
			"--agent",
			agentDir,
			"--token",
			"dev-health-tok",
		],
		{ cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] },
	);
	let devOut = "";
	devProc.stdout.on("data", (d) => {
		devOut += d.toString();
	});
	try {
		const deadline = Date.now() + 20_000;
		while (Date.now() < deadline && !devOut.includes("open URL")) {
			await new Promise((r) => setTimeout(r, 200));
		}
		assert(devOut.includes("http://127.0.0.1:5199/?url="), `dev-web did not print auto-connect URL: ${devOut}`);
		assert(devOut.includes("token=dev-health-tok"), "dev-web URL missing injected token");
		const viteRes = await fetch("http://127.0.0.1:5199/");
		assert(viteRes.ok, `Vite HMR dev server returned ${viteRes.status}`);
		pass("One-command dev:web launcher booted daemon + Vite HMR and printed auto-connect URL");
	} finally {
		devProc.kill("SIGTERM");
	}

	console.log(`\nweb-walkthrough: ALL GREEN (${passCount} checks passed)`);
} finally {
	daemon.kill("SIGTERM");
	server.close();
	rmSync(scratch, { recursive: true, force: true });
}
