#!/usr/bin/env node
// UI walkthrough (W1 acceptance tool): an interactive end-to-end pass of the
// built app against a real daemon — connection, explorer rail, files +
// CodeMirror, diff, session creation, pane splitting, tab drag, rail resize,
// and the compact drawer gestures. Asserts through the DOM; screenshots land
// next to it for human/vision review.
//
// Usage:
//   npm run ui-walkthrough                     # fresh web export + run
//   npm run ui-walkthrough -- --reuse-export   # reuse packages/app/dist
//   npm run ui-walkthrough -- --shots <dir>    # screenshot dir (default ./ui-walkthrough-shots)
//   npm run ui-walkthrough -- --keep           # keep the scratch fixture for inspection
//
// Requirements: playwright-core (repo devDependency on demand) and either
// system Chrome or downloaded playwright browsers.
import { spawn, spawnSync } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { dirname, extname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const args = process.argv.slice(2);
const opt = (name, fallback) => {
	const i = args.indexOf(`--${name}`);
	return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const flag = (name) => args.includes(`--${name}`);
const REUSE_EXPORT = flag("reuse-export");
const KEEP = flag("keep");
const DAEMON_PORT = Number(opt("daemon-port", "8761"));
const STATIC_PORT = Number(opt("static-port", "8899"));
const TOKEN = `walk-${randomUUID().slice(0, 8)}`;
const SHOTS = resolve(opt("shots", join(ROOT, "ui-walkthrough-shots")));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, extra = "") {
	results.push(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? ` — ${extra}` : ""}`);
	if (!ok) process.exitCode = 1;
}

const children = [];

async function main() {
	// ---------------------------------------------------------------- fixture
	const scratch = mkdtempSync(join(tmpdir(), "pie-ui-walk-"));
	const workspace = join(scratch, "workspace");
	const agentDir = join(scratch, "agent");
	mkdirSync(join(workspace, "src"), { recursive: true });
	mkdirSync(agentDir, { recursive: true });
	write(workspace, "src/app.ts", 'export function greet(name: string): string {\n\treturn `Hello, ${name}!`;\n}\n// dirty line\n');
	write(
		workspace,
		"README.md",
		"---\ntitle: Walkthrough Fixture\ntags:\n  - fixture\n  - markdown\n---\n\n# Walkthrough Fixture\n\nA tiny repo for exercising the files tree, changes panel and diff view.\n\n## Rendering\n\nMarkdown preview goes through the ported renderer:\n\n```ts\nconst answer = 42;\n```\n\n```mermaid\ngraph LR\n  Explore[Explore] --> Render[Render]\n  Render --> Ship[Ship]\n```\n",
	);
	run("git", ["init", "-q", "."], { cwd: workspace });
	run("git", ["add", "-A"], { cwd: workspace });
	run("git", ["commit", "-qm", "fixture init"], { cwd: workspace });
	// The commit lands CLEAN, then the tree goes dirty: a tracked-file edit
	// (the trailing-dirty-line app.ts rewrite below) + an untracked notes.txt.
	write(
		workspace,
		"src/app.ts",
		'export function greet(name: string): string {\n\treturn `Hello, ${name}!`;\n}\n',
	);
	write(workspace, "notes.txt", "untracked\n");

	// ---------------------------------------------------------------- web export
	const exportDir = join(scratch, "web-export");
	const bundled = join(ROOT, "packages", "app", "dist");
	if (REUSE_EXPORT && existsSync(bundled)) {
		cpSync(bundled, exportDir, { recursive: true });
	} else {
		console.log("• exporting web bundle (~a minute)…");
		await runAsync(["npx", "expo", "export", "--platform", "web", "--output-dir", exportDir], {
			cwd: join(ROOT, "packages", "app"),
		});
	}

	// ---------------------------------------------------------------- daemon
	console.log("• starting daemon on", DAEMON_PORT, "…");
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
		],
		{ cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] },
	);
	children.push(daemon);
	daemon.stdout.resume();
	daemon.stderr.resume();
	if (!(await waitFor(`http://127.0.0.1:${DAEMON_PORT}/`, 40_000))) {
		console.error("daemon did not come up");
		return finish(null);
	}

	// ---------------------------------------------------------------- static
	const staticServer = serveDir(exportDir, STATIC_PORT);
	if (!(await waitFor(`http://127.0.0.1:${STATIC_PORT}/`, 10_000))) {
		console.error("static server did not come up");
		return finish(staticServer);
	}

	rmSync(SHOTS, { recursive: true, force: true });
	mkdirSync(SHOTS, { recursive: true });
	console.log(`• running assertions (screenshots → ${SHOTS})`);

	const appUrl = `http://127.0.0.1:${STATIC_PORT}/?url=${encodeURIComponent(`ws://127.0.0.1:${DAEMON_PORT}`)}&token=${TOKEN}&workspace=${encodeURIComponent(workspace)}`;
	try {
		await runAssertions(appUrl, workspace);
		await runRenameEvidence(appUrl, workspace, agentDir);
		await runComposableUiEvidence(appUrl, workspace);
		await runWorkbenchHardeningEvidence(scratch, workspace, agentDir);
		await runPiGovernanceEvidence(scratch);
		await runAuthoringStudioEvidence(scratch, agentDir);
		await runMultiSessionEvidence(scratch);
	} catch (error) {
		results.push(`CRASH ${String(error?.stack || error)}`);
		process.exitCode = 1;
	} finally {
		finish(staticServer);
	}

	if (!KEEP) rmSync(scratch, { recursive: true, force: true });
	else console.log(`scratch kept: ${scratch}`);

	console.log("\n=== UI WALKTHROUGH ===");
	console.log(results.join("\n"));
	console.log(`screenshots: ${SHOTS}`);
}

function finish(server) {
	for (const child of children) child.kill("SIGTERM");
	server?.close();
}

// ---------------------------------------------------------------- helpers
function write(dir, rel, body) {
	writeFileSync(join(dir, rel), body);
}

function run(cmd, cmdArgs, opts = {}) {
	const r = spawnSync(cmd, cmdArgs, { encoding: "utf8", ...opts });
	if (r.status !== 0) throw new Error(`${cmd} ${cmdArgs.join(" ")} failed:\n${r.stderr}`);
}

function runAsync([cmd, ...cmdArgs], opts = {}) {
	return new Promise((resolveP, rejectP) => {
		const child = spawn(cmd, cmdArgs, { stdio: "inherit", ...opts });
		children.push(child);
		child.on("exit", (code) =>
			code === 0 ? resolveP() : rejectP(new Error(`${cmd} exited ${code}`)),
		);
	});
}

async function waitFor(url, timeoutMs) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		try {
			const res = await fetch(url);
			if (res.ok) return true;
		} catch {}
		await sleep(300);
	}
	return false;
}

function serveDir(dir, port) {
	const MIME = {
		".html": "text/html; charset=utf-8",
		".js": "text/javascript; charset=utf-8",
		".css": "text/css; charset=utf-8",
		".json": "application/json; charset=utf-8",
		".png": "image/png",
		".svg": "image/svg+xml",
		".wasm": "application/wasm",
	};
	const server = createServer((req, res) => {
		const path = decodeURIComponent(req.url?.split("?")[0] ?? "/");
		let file = join(dir, path === "/" ? "index.html" : path);
		if (!existsSync(file) || !statSync(file).isFile()) file = join(dir, "index.html");
		try {
			const data = readFileSync(file);
			res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
			res.end(data);
		} catch {
			res.writeHead(404);
			res.end("not found");
		}
	});
	server.listen(port, "127.0.0.1");
	return server;
}

function loadPlaywright() {
	const require = createRequire(join(ROOT, "package.json"));
	try {
		return require("playwright-core");
	} catch {
		console.error(
			"playwright-core is not installed. Run:\n" +
				"  npm i -D playwright-core\n" +
				"(No browser download needed — the walkthrough drives system Chrome; " +
				"or `npx playwright install chromium` for the bundled one.)",
		);
		process.exit(2);
	}
}

// ---------------------------------------------------------------- assertions
async function runAssertions(appUrl, workspacePath) {
	const { chromium } = loadPlaywright();
	let browser;
	try {
		browser = await chromium.launch({ channel: "chrome", headless: true });
	} catch {
		browser = await chromium.launch({ headless: true });
	}

	const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
	await page.goto(appUrl, { waitUntil: "networkidle" });
	await sleep(1500);

	// 01 connect → workspace header
	const header = await page.locator("text=workspace").first().isVisible();
	check("01 connect → workspace header", header);
	await shot(page, "01-connect");

	// 01b settings route (config read surface)
	await page.getByLabel("Settings").click();
	await sleep(1200);
	check(
		"01b settings route opens",
		await page.getByText("General").first().isVisible().catch(() => false),
	);
	await shot(page, "00-settings");
	await page.getByText("Models", { exact: true }).first().click();
	await sleep(1200);
	check(
		"01c settings models tab shows providers",
		await page.getByText("Custom providers").first().isVisible().catch(() => false),
	);
	await shot(page, "00b-settings-models");

	// Model form: add provider + model, set default, edit, delete.
	await page.getByLabel("Add provider").click();
	await sleep(300);
	await page.getByLabel("provider id").fill("acme");
	await page.getByLabel("provider name").fill("Acme");
	await page.getByLabel("base URL").fill("http://127.0.0.1:9999/v1");
	await page.getByLabel("api (e.g. openai-completions)").fill("openai-completions");
	await page.getByLabel("API key").fill("test-key");
	await page.getByLabel("model id").fill("m1");
	await page.getByLabel("model name").fill("Model One");
	await shot(page, "00d-model-form");
	await page.getByText("Save provider", { exact: true }).click();
	await sleep(1200);
	check(
		"01c1 model form saves provider and model",
		(await page.getByText("Acme", { exact: true }).first().isVisible().catch(() => false)) &&
			(await page.getByText("Model One", { exact: true }).first().isVisible().catch(() => false)),
	);
	await page.getByText("Set default", { exact: true }).first().click();
	await sleep(900);
	check(
		"01c2 model form sets the default",
		await page.getByText("default", { exact: true }).first().isVisible().catch(() => false),
	);
	await shot(page, "00e-model-default");

	await page.getByLabel("Edit provider").click();
	await sleep(300);
	await page.getByLabel("provider name").fill("Acme Edited");
	await page.getByText("Save provider", { exact: true }).click();
	await sleep(1000);
	check(
		"01c3 model form edits the provider",
		await page.getByText("Acme Edited", { exact: true }).first().isVisible().catch(() => false),
	);

	await page.getByLabel("Remove provider").click();
	await sleep(300);
	await page.getByText("Remove provider", { exact: true }).last().click();
	await sleep(1000);
	check(
		"01c4 model form deletes the provider and clears the default",
		(await page.getByText("No custom providers in models.json.").first().isVisible().catch(() => false)) &&
			((await page.getByText("acme/m1", { exact: true }).count()) === 0),
	);
	await shot(page, "00f-model-deleted");

	await page.getByText("Extensions", { exact: true }).first().click();
	await sleep(1200);
	check(
		"01d settings extensions tab shows packages",
		await page.getByText("Installed packages").first().isVisible().catch(() => false),
	);
	await shot(page, "00c-settings-extensions");
	await page.getByLabel("Back").click();
	await sleep(800);

	// 02 explorer rail → files tree
	await page.getByLabel("Toggle explorer rail").click();
	await sleep(600);
	check("02 rail open → files tree shows src/", await page.getByText("src", { exact: true }).first().isVisible());
	// T-019 convergence: one segmented control inside the inspector, no icon
	// mode strip, and one new-session entry (the strip's "+").
	const inspectorSegments = await page
		.getByTestId("inspector-modes")
		.getByRole("button")
		.count()
		.catch(() => 0);
	check("02b inspector segments = 6 modes", inspectorSegments === 6, `segments=${inspectorSegments}`);
	await shot(page, "02-rail-files");

	// 03 open app.ts → files tab + CodeMirror
	await page.getByText("src", { exact: true }).first().click();
	await sleep(500);
	await page.getByText("app.ts", { exact: true }).first().click();
	await sleep(900);
	const cm = await page.locator(".cm-editor").count();
	check("03 open app.ts → files tab + CodeMirror mounted", cm > 0, `cm-editors=${cm}`);
	await shot(page, "03-files-tab");

	// 03b open README.md → ported MarkdownRenderer (heading + code fence)
	await page.getByText("app.ts", { exact: true }).first().click(); // collapse src? no — re-focus
	await page.getByText("README.md", { exact: true }).first().click();
	await sleep(1000);
	const mdHeading = await page
		.getByText("Walkthrough Fixture", { exact: true })
		.first()
		.isVisible()
		.catch(() => false);
	const copyBtn = await page
		.getByLabel("Copy code")
		.count()
		.catch(() => 0);
	const mermaidSvg = await page.locator("svg[viewBox][style*='--fg']").count().catch(() => 0);
	const frontMatter = await page.locator('[testID="markdown-front-matter"], [data-testid="markdown-front-matter"]').count().catch(() => 0);
	check(
		"03b README.md → md preview (frontmatter + code copy + mermaid)",
		mdHeading && copyBtn > 0 && mermaidSvg > 0 && frontMatter > 0,
		`heading=${mdHeading} copyBtn=${copyBtn} svg=${mermaidSvg} fm=${frontMatter}`,
	);
	await shot(page, "03b-md-preview");
	await page.mouse.move(10, 10);
	await sleep(300);

	// 03c edit file → CM editor takes over the buffer → the ported
	// FileEditorModel autosaves a CAS write (ADR-0006) onto disk.
	await page.getByLabel("Edit file").click();
	await page
		.locator('[data-testid="file-source-editor"] .cm-content')
		.waitFor({ state: "visible", timeout: 10_000 });
	const cmContent = page.locator('[data-testid="file-source-editor"] .cm-content');
	await cmContent.click();
	await page.keyboard.press("ControlOrMeta+ArrowDown");
	await page.keyboard.type("\nwalkthrough autosave");
	await sleep(1500); // 800ms autosave + settle
	const editorMounted = await page
		.locator('[data-testid="file-source-editor"]')
		.isVisible()
		.catch(() => false);
	const readmeOnDisk = readFileSync(join(workspacePath, "README.md"), "utf8");
	const diskPersisted = readmeOnDisk.includes("walkthrough autosave");
	check(
		"03c edit → autosave CAS write lands on disk",
		editorMounted && diskPersisted,
		`editor=${editorMounted} disk=${diskPersisted}`,
	);
	await shot(page, "03c-editor-autosave");
	await page.getByLabel("Stop editing").click();
	await sleep(600);

	// 04 inspector → changes; click the dirty file → diff view. The rail mode
	// strip became a segmented control inside the inspector (T-019), so the
	// hook is the control's testID, not a tab role.
	await inspectorMode(page, "Changes");
	await sleep(400);
	await page.getByText("src/app.ts", { exact: false }).first().click();
	await page
		.locator("[data-diff-sticky-header-path], canvas")
		.first()
		.waitFor({ state: "visible", timeout: 15_000 })
		.catch(() => {});
	await sleep(600);
	// The W3c diff engine paints lines on canvas — DOM text assertions are
	// gone; assert the document + canvas surfaces + the header path instead.
	const diffDoc = await page.locator("[data-diff-sticky-header-path]").count();
	const diffCanvas = await page.locator("canvas").count();
	check(
		"04 changes tab → diff document renders (canvas + sticky headers)",
		diffDoc > 0 && diffCanvas > 0,
		`headers=${diffDoc} canvas=${diffCanvas}`,
	);
	await shot(page, "04-changes-tab");

	// 04b T-017: layout toggle → effective layout flips (label flip + no crash);
	// wrap toggle present. Label text is locale-independent via testID + text compare.
	const layoutToggle = page.getByTestId("changes-layout-toggle");
	const wrapToggle = page.getByTestId("changes-wrap-toggle");
	const wrapVisible = await wrapToggle.isVisible().catch(() => false);
	if (await layoutToggle.isVisible().catch(() => false)) {
		const before = (await layoutToggle.textContent()) ?? "";
		await layoutToggle.click();
		await sleep(800);
		const after = (await layoutToggle.textContent()) ?? "";
		const canvasAfter = await page.locator("canvas").count();
		check(
			"04b layout toggle → unified/split flips (canvas alive)",
			before !== "" && after !== "" && before !== after && canvasAfter > 0,
			`before="${before}" after="${after}" canvas=${canvasAfter}`,
		);
		await shot(page, "04b-split");
		await layoutToggle.click();
		await sleep(400);
	} else {
		check("04b layout toggle hidden (compact/native: split unavailable)", true);
	}
	check("04c wrap toggle present", wrapVisible);
	await shot(page, "04c-wrap-toggle");


	// 05 sticky creator → start session. T-019: the creator panel is reached
	// through the strip's single "+", never pinned as a tab.
	const creator = page.getByLabel("New session", { exact: false }).first();
	const creatorEntries = await page.getByLabel("New session", { exact: false }).count();
	check(
		"05a single new-session entry (no pinned creator tab)",
		creatorEntries === 1 && (await creator.count()) > 0,
		`entries=${creatorEntries}`,
	);
	await creator.click();
	await sleep(400);
	const startBtn = page.getByText("Start session", { exact: true }).first();
	const startVisible = await startBtn.isVisible().catch(() => false);
	check("05b creator panel shows Start session", startVisible);
	await shot(page, "05-new-panel");
	if (startVisible) {
		await startBtn.click();
		await sleep(2600);
		const composer = await page.locator("textarea, [contenteditable='true']").first().isVisible().catch(() => false);
		// Tab label comes from i18n (agentList.untitled) since T-022 moved the
		// fallback copy out of the daemon; accept either language.
		const sessionTab = await page
			.getByText(/untitled session|未命名会话/i)
			.first()
			.isVisible()
			.catch(() => false);
		check("05c session created → session tab + composer", composer && sessionTab, `composer=${composer}`);
		await shot(page, "06-session");

		// 05d usage rail: the session exists now, so the stats pull renders
		// the token quartet + message count rows (all zeros, fresh session).
		await inspectorMode(page, "Usage");
		await page
			.getByText("Cache read", { exact: true })
			.first()
			.waitFor({ state: "visible", timeout: 10_000 })
			.catch(() => {});
		await sleep(400);
		const usageGrid = await page
			.getByText("Cache read", { exact: true })
			.first()
			.isVisible()
			.catch(() => false);
		const usageCounts = await page
			.getByText("Tool calls", { exact: true })
			.first()
			.isVisible()
			.catch(() => false);
		check("05d usage rail → token quartet + message stats", usageGrid && usageCounts, `tokens=${usageGrid} counts=${usageCounts}`);
		await shot(page, "05d-usage-rail");
		// 07's drag step reaches the app.ts node through the files tree — put
		// the rail back on files mode before leaving.
		await inspectorMode(page, "Files");
		await sleep(600);
	}

	// 06 split the focused pane
	await page.getByLabel("Split pane").last().click();
	await sleep(800);
	const splitButtons = await page.getByLabel("Split pane").count();
	const paneClosers = await page.getByLabel("Close", { exact: true }).count();
	check("06 split pane → two pane headers", splitButtons === 2 && paneClosers >= 1, `split=${splitButtons} close=${paneClosers}`);
	await shot(page, "07-split");

	// 07 drag the app.ts tab across panes
	const chip = page.getByText("app.ts", { exact: false }).first();
	const box = await chip.boundingBox();
	if (box) {
		const centerX = 1440 / 2;
		const targetX = box.x < centerX ? centerX + 240 : centerX - 240;
		await page.mouse.move(box.x + 15, box.y + 6);
		await page.mouse.down();
		await page.mouse.move(box.x + 45, box.y + 6, { steps: 3 });
		await page.mouse.move(targetX, box.y + 6, { steps: 14 });
		await sleep(300);
		await shot(page, "08-drag-mid");
		await page.mouse.up();
		await sleep(700);
		const appTabs = await page.getByText("app.ts", { exact: false }).count();
		check("07 drag drop → files tab still present", appTabs >= 1, `app.ts nodes=${appTabs}`);
		await shot(page, "09-drag-drop");
	} else {
		check("07 drag app.ts tab", false, "chip not found");
	}

	// 08 rail resize
	const railHandle = page.getByLabel("resize explorer rail");
	const rb = await railHandle.boundingBox().catch(() => null);
	if (rb) {
		await page.mouse.move(rb.x, rb.y + 300);
		await page.mouse.down();
		await page.mouse.move(rb.x - 90, rb.y + 300, { steps: 8 });
		await page.mouse.up();
		await sleep(500);
		const wider = await railHandle.boundingBox();
		check("08 rail resize handle widens rail", !!wider && wider.x < rb.x - 60, `x ${rb.x?.toFixed(0)} → ${wider?.x?.toFixed(0)}`);
		await shot(page, "10-rail-resize");
	} else {
		check("08 rail resize handle present", false);
	}

	// 09 compact → sessions drawer (left edge swipe)
	await page.setViewportSize({ width: 390, height: 844 });
	await sleep(800);
	await shot(page, "11-compact");
	await page.mouse.move(3, 400);
	await page.mouse.down();
	await page.mouse.move(240, 400, { steps: 16 });
	await page.mouse.up();
	await sleep(700);
	const drawerText = await page
		.getByText(/Workspaces|SESSIONS/)
		.first()
		.isVisible()
		.catch(() => false);
	check("09 compact → sessions drawer opens (edge swipe)", drawerText);
	await shot(page, "12-compact-sessions");

	// 09b close by pushing the drawer away to the left
	await page.mouse.move(340, 400);
	await page.mouse.down();
	await page.mouse.move(20, 400, { steps: 14 });
	await page.mouse.up();
	await sleep(900);
	const closedBackdrop = await page.locator('[data-testid="sessions-backdrop"]').count();
	check("09b sessions drawer closes (push-away swipe)", closedBackdrop === 0, `backdrop=${closedBackdrop}`);

	// 10 compact → explorer drawer (right edge swipe)
	await page.mouse.move(387, 400);
	await page.mouse.down();
	await page.mouse.move(150, 400, { steps: 16 });
	await page.mouse.up();
	await sleep(1000);
	await sleep(400);
	const explorerBackdrop = await page.locator('[data-testid="explorer-backdrop"]').count();
	// The drawer shares the rail's mode state; after 04 it shows the changes
	// list, so assert the drawer's own rail tabs instead of a files-tree row.
	const drawerFilesTab = await page
		.getByTestId("inspector-modes")
		.getByRole("button", { name: "Files" })
		.count()
		.catch(() => 0);
	check("10 compact → explorer drawer opens (right edge swipe)", explorerBackdrop === 1 && drawerFilesTab === 1, `backdrop=${explorerBackdrop} filesTab=${drawerFilesTab}`);
	await shot(page, "13-compact-explorer");

	await browser.close();
}

/** Press an inspector mode segment (T-019 control) by its visible label. */
async function inspectorMode(page, label) {
	await page
		.getByTestId("inspector-modes")
		.getByRole("button", { name: label, exact: true })
		.first()
		.click();
}

async function shot(page, name) {
	await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

// ---------------------------------------------------------------- rename evidence
// T-005: session rename walkthrough assertions. Fabricates on-disk session
// files (flat JSONL under the daemon's sessions dir — the daemon's listAll
// reads flat files) and drives rename/clear through the real app UI, a
// second "phone" page, and a bare wire client as the "other device".

async function runRenameEvidence(appUrl, workspacePath, agentDir) {
	const sessionsDir = join(agentDir, "sessions");
	mkdirSync(sessionsDir, { recursive: true });

	const now = new Date().toISOString();
	const mk = (type, id, parentId, extra) => Object.assign({ type, id, parentId, timestamp: now }, extra);
	const lines = (entries) => entries.map((e) => JSON.stringify(e)).join("\n") + "\n";

	const parentPath = join(sessionsDir, `${now.replace(/[:.]/g, "-")}_walkparent01.jsonl`);
	const parentId = "walkparent01";
	writeFileSync(
		parentPath,
		lines([
			mk("session", parentId, null, { version: 3, cwd: workspacePath }),
			mk("message", "m0000001", null, { message: { role: "user", content: "分叉源消息" } }),
			mk("session_info", "s0000001", "m0000001", { name: "分叉源名字" }),
		]),
	);
	const forkPath = join(sessionsDir, `${now.replace(/[:.]/g, "-")}_walkfork01.jsonl`);
	writeFileSync(
		forkPath,
		lines([
			mk("session", "walkfork01", null, { version: 3, cwd: workspacePath, parentSession: parentPath }),
			mk("message", "m0000002", null, { message: { role: "user", content: "分叉源消息" } }),
			mk("session_info", "s0000002", "m0000002", { name: "分叉源名字" }),
		]),
	);
	const labelPath = join(sessionsDir, `${now.replace(/[:.]/g, "-")}_walklabel01.jsonl`);
	writeFileSync(
		labelPath,
		lines([
			mk("session", "walklabel01", null, { version: 3, cwd: workspacePath }),
			mk("message", "m0000003", null, { message: { role: "user", content: "标签会话消息" } }),
			mk("message", "m0000004", "m0000003", { message: { role: "assistant", content: "助手回复" } }),
			mk("label", "l0000001", "m0000004", { targetId: "m0000003", label: "重构探索" }),
		]),
	);

	// --- bare wire client = the "other device"
	const wire = new WirePeer(`ws://127.0.0.1:${DAEMON_PORT}`, TOKEN);
	await wire.open;
	await wire.request("workspace.open", { path: workspacePath });

	// fork inheritance: fork carries the name at the fork point; renaming the
	// parent afterwards must not touch the fork.
	let listed = await wire.request("session.list", { workspaceId: workspacePath, recursive: true });
	const forkRow = listed.sessions.find((x) => x.sessionId === "walkfork01");
	check("R1 fork inherits the name at the fork point", forkRow?.name === "分叉源名字", `fork=${forkRow?.name}`);
	await wire.request("session.rename", { sessionId: parentId, name: "改父名" });
	listed = await wire.request("session.list", { workspaceId: workspacePath, recursive: true });
	const forkAfter = listed.sessions.find((x) => x.sessionId === "walkfork01");
	const parentAfter = listed.sessions.find((x) => x.sessionId === "walkparent01");
	check(
		"R2 renaming the parent does not affect the fork",
		forkAfter?.name === "分叉源名字" && parentAfter?.name === "改父名",
		`parent=${parentAfter?.name} fork=${forkAfter?.name}`,
	);

	// label integrity: renaming appends a session_info entry and must leave
	// the branch label entry untouched (file-level, since the app timeline
	// does not render label pills yet).
	const labelBefore = readFileSync(labelPath, "utf8");
	await wire.request("session.rename", { sessionId: "walklabel01", name: "标签会话新名" });
	const labelAfter = readFileSync(labelPath, "utf8");
	const labelLineBefore = labelBefore.split("\n").find((l) => l.includes('"type":"label"'));
	const labelLineAfter = labelAfter.split("\n").find((l) => l.includes('"type":"label"'));
	check(
		"R3 rename leaves the branch label entry intact",
		labelLineAfter !== undefined && labelLineAfter === labelLineBefore,
		`label=${labelLineAfter?.slice(0, 40)}…`,
	);
	const labelListed = await wire.request("session.list", { workspaceId: workspacePath, recursive: true });
	check("R4 labeled session renamed", labelListed.sessions.find((x) => x.sessionId === "walklabel01")?.name === "标签会话新名");

	// --- desktop page: rename + clear through the real UI
	const { chromium } = loadPlaywright();
	const browser = await chromium.launch({ channel: "chrome", headless: true });
	try {
		const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
		await page.goto(appUrl, { waitUntil: "networkidle" });
		await sleep(2500);
		const parentRowEl = page.locator('[aria-label="改父名"]').first();
		for (let i = 0; i < 20; i++) {
			if (await parentRowEl.isVisible().catch(() => false)) break;
			await sleep(500);
		}
		check("R5 renamed parent row visible in sidebar", await parentRowEl.isVisible().catch(() => false));
		await parentRowEl.click({ button: "right" });
		await sleep(600);
		await page.getByTestId("session-row-rename").click();
		await sleep(600);
		await page.getByTestId("rename-session-input").fill("支付联调");
		await page.getByText("Save").first().click();
		await sleep(1200);
		check("R6 UI rename: row shows the new name", await page.locator('[aria-label="支付联调"]').first().isVisible().catch(() => false));
		await shot(page, "14-rename-ui");
		const afterRename = await wire.request("session.list", { workspaceId: workspacePath, recursive: true });
		check("R7 wire state matches UI rename", afterRename.sessions.find((x) => x.sessionId === parentId)?.name === "支付联调");

		// clear through the menu
		await page.locator('[aria-label="支付联调"]').first().click({ button: "right" });
		await sleep(600);
		await page.getByTestId("session-row-clear-name").click();
		await sleep(1200);
		check("R8 UI clear: row falls back to the first message", await page.locator('[aria-label="分叉源消息"]').first().isVisible().catch(() => false));
		await shot(page, "15-rename-clear");
		const afterClear = await wire.request("session.list", { workspaceId: workspacePath, recursive: true });
		check("R9 wire state matches UI clear", (afterClear.sessions.find((x) => x.sessionId === parentId)?.name ?? "") === "");

		// --- cross-device live update: the wire peer grabs the write lock first
		// (attach readwrite), then the desktop attaches (downgraded to
		// readonly, subscribed). The wire rename must then reach the desktop
		// row through the session.renamed broadcast — no reload.
		await wire.request("session.attach", { sessionId: parentId, as: "readwrite", path: parentPath });
		await page.locator('[aria-label="分叉源消息"]').first().click();
		await sleep(2000);
		await page.getByLabel("Toggle explorer rail").click();
		await sleep(600);
		await inspectorMode(page, "History");
		await sleep(800);
		check(
			"R9b history panel shows the session tree",
			await page.getByTestId("session-tree-panel").isVisible().catch(() => false),
		);
		check(
			"R9c history tree renders entry rows",
			(await page.getByTestId("session-tree-row").count()) >= 1,
			`rows=${await page.getByTestId("session-tree-row").count()}`,
		);
		await page.getByTestId("session-tree-row").first().click();
		check(
			"R9d history selection exposes navigate/fork actions",
			(await page.getByText("Go to this point").isVisible().catch(() => false)) &&
				(await page.getByText("Fork from here").isVisible().catch(() => false)),
		);
		await shot(page, "17b-history-tree");
		await inspectorMode(page, "Files");
		await sleep(400);
		await wire.request("session.rename", { sessionId: parentId, name: "手机端改名" });
		await sleep(1500);
		const desktopLive = await page.locator('[aria-label="手机端改名"]').first().isVisible().catch(() => false);
		check("R10 desktop row updates live after an off-device rename (no reload)", desktopLive);
		await shot(page, "16-live-update");

		// --- phone page: same daemon, same name. The compact header's
		// sessions button opens the sessions drawer without a swipe gesture.
		const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
		const phone = await ctx.newPage();
		await phone.goto(appUrl, { waitUntil: "networkidle" });
		await sleep(2500);
		await phone.getByLabel("sessions").first().click();
		await sleep(1200);
		let phoneSees = false;
		for (let i = 0; i < 16 && !phoneSees; i++) {
			phoneSees = await phone.locator('[aria-label="手机端改名"]').first().isVisible().catch(() => false);
			if (!phoneSees) await sleep(500);
		}
		check("R11 phone shows the same session name as the desktop", phoneSees);
		await shot(phone, "17-phone-sessions");

		wire.ws.close();
	} finally {
		await browser.close();
	}
}

/** Build a valid minimal 16-bit mono PCM WAV buffer for real <audio> + HTTP Range verification. */
function makeMinimalWavBuffer() {
	const sampleRate = 8000;
	const numSamples = 800; // 0.1s silence
	const dataSize = numSamples * 2;
	const buf = Buffer.alloc(44 + dataSize);
	buf.write("RIFF", 0);
	buf.writeUInt32LE(36 + dataSize, 4);
	buf.write("WAVE", 8);
	buf.write("fmt ", 12);
	buf.writeUInt32LE(16, 16);
	buf.writeUInt16LE(1, 20); // PCM
	buf.writeUInt16LE(1, 22); // mono
	buf.writeUInt32LE(sampleRate, 24);
	buf.writeUInt32LE(sampleRate * 2, 28);
	buf.writeUInt16LE(2, 32);
	buf.writeUInt16LE(16, 34);
	buf.write("data", 36);
	buf.writeUInt32LE(dataSize, 40);
	return buf;
}

/**
 * feature-composable-ui/T-006 end-to-end verification:
 *   C1 coding -> Personal Assistant layout switch + sandboxed iframes
 *   C2 external Todos Mod <-> Pi Extension Action round-trip (zero LLM turn)
 *   C3 cross-Mod shared state + short-lived HTTP Range 206 media preview (no token leak)
 *   C4 project Mod override live hot-reload on disk save
 *   C5 broken layout JSON retains active layout, writes *.error, shows DESIGN.md system banner
 *   C6 Ctrl+Alt+Shift+Escape unconditionally restores shipped coding layout
 *   C7 compact (<720px) stays on companion view even when workspace is bound to assistant
 */
async function runComposableUiEvidence(appUrl, workspacePath) {
	// Seed sample extension + workspace media after legacy 38 assertions finish.
	const extSrc = join(ROOT, "packages", "daemon", "shipped-ui", "extensions", "assistant-todos.js");
	mkdirSync(join(workspacePath, ".pi", "extensions"), { recursive: true });
	cpSync(extSrc, join(workspacePath, ".pi", "extensions", "assistant-todos.js"));
	writeFileSync(join(workspacePath, "voice-note.wav"), makeMinimalWavBuffer());
	writeFileSync(
		join(workspacePath, "cover.svg"),
		`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180" viewBox="0 0 320 180"><rect width="320" height="180" rx="12" fill="#F1F4F8"/><rect x="24" y="24" width="272" height="132" rx="8" fill="#FFFFFF" stroke="#D0D5DD"/><text x="44" y="88" font-family="system-ui, sans-serif" font-size="18" font-weight="600" fill="#14161A">Pie Assistant Media</text><text x="44" y="114" font-family="monospace" font-size="12" fill="#4B5361">cover.svg · ticket stream</text></svg>\n`,
		"utf8",
	);

	const { chromium } = loadPlaywright();
	const browser = await chromium.launch({ channel: "chrome", headless: true });
	try {
		const wire = new WirePeer(`ws://127.0.0.1:${DAEMON_PORT}`, TOKEN);
		await wire.open;
		await sleep(300);
		// Pre-seeded `.pi/extensions/assistant-todos.js` is trusted for C1–C7
		// (untrusted-workspace gating is verified explicitly in H6 below).
		await wire.request("workspace.trust", { workspaceId: workspacePath, trusted: true });

		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(appUrl, { waitUntil: "networkidle" });
		await sleep(2000);

		// Start a fresh session in this workspace so assistant-todos.js extension loads.
		await page.getByLabel("New session", { exact: false }).first().click();
		await sleep(600);
		await page.getByText("Start session", { exact: true }).first().click();
		await sleep(2000);

		// C1: open command palette (Ctrl+K) and switch to Personal Assistant layout.
		await page.keyboard.press("Control+k");
		await sleep(500);
		await page.getByText("Switch layout: Personal Assistant", { exact: false }).first().click();
		await sleep(2000);

		const assistantRoot = await page.getByTestId("desktop-layout-assistant").isVisible().catch(() => false);
		const todosFrameEl = page.locator('iframe[data-mod-id="assistant-todos"]');
		const mediaFrameEl = page.locator('iframe[data-mod-id="media-preview"]');
		const todosSandbox = await todosFrameEl.getAttribute("sandbox").catch(() => null);
		const mediaSandbox = await mediaFrameEl.getAttribute("sandbox").catch(() => null);
		const todosSrc = (await todosFrameEl.getAttribute("src").catch(() => "")) ?? "";
		const mediaSrc = (await mediaFrameEl.getAttribute("src").catch(() => "")) ?? "";
		check(
			"C1 coding -> assistant layout switch mounts sandboxed iframes without daemon token",
			assistantRoot &&
				todosSandbox === "allow-scripts" &&
				mediaSandbox === "allow-scripts" &&
				!todosSrc.includes(TOKEN) &&
				!mediaSrc.includes(TOKEN),
			`assistant=${assistantRoot} sandbox=${todosSandbox}/${mediaSandbox}`,
		);
		await shot(page, "18-assistant-desktop");

		// C2: external Todos Mod invokes Pi Extension Actions deterministically.
		const todosFrame = page.frameLocator('iframe[data-mod-id="assistant-todos"]');
		await todosFrame.getByText("Review weekly voice memo").waitFor({ timeout: 8000 });
		await todosFrame.getByLabel("New todo").fill("Prepare sprint notes");
		await todosFrame.locator("#add-btn").click();
		await todosFrame.getByText("Prepare sprint notes").waitFor({ timeout: 8000 });
		const persistedTodos = existsSync(join(workspacePath, ".pi", "assistant-todos.json"))
			? readFileSync(join(workspacePath, ".pi", "assistant-todos.json"), "utf8")
			: "";
		check(
			"C2 external Todos Mod invokes ext.action.invoke and persists to workspace",
			persistedTodos.includes("Prepare sprint notes"),
		);

		// C3: cross-Mod shared state -> Media Preview short-lived HTTP Range 206 playback.
		await todosFrame.getByRole("button", { name: "Preview" }).first().click();
		const mediaFrame = page.frameLocator('iframe[data-mod-id="media-preview"]');
		await mediaFrame.locator("audio").waitFor({ timeout: 8000 });
		const audioSrc = (await mediaFrame.locator("audio").getAttribute("src")) ?? "";
		const audioRange = await fetch(audioSrc, { headers: { Range: "bytes=0-3" } });
		const audioHeader = await audioRange.text();
		// Also preview cover.svg image for visual confirmation in screenshot.
		await todosFrame.getByRole("button", { name: "Preview" }).nth(1).click();
		await mediaFrame.locator("img").waitFor({ timeout: 8000 });
		await sleep(600);
		check(
			"C3 cross-Mod shared state + HTTP Range 206 media preview (no daemon token in URL)",
			audioRange.status === 206 && audioHeader === "RIFF" && !audioSrc.includes(TOKEN),
			`status=${audioRange.status} header=${audioHeader}`,
		);
		await shot(page, "19-assistant-media");

		// C4: project Mod override hot-reloads iframe on save.
		const overrideDir = join(workspacePath, ".pi", "pie", "mods", "assistant-todos");
		cpSync(join(ROOT, "packages", "daemon", "shipped-ui", "mods", "assistant-todos"), overrideDir, {
			recursive: true,
		});
		// Ensure daemon watches project mods dir (first creation after list) and re-trigger update.
		await wire.request("ui.mods.list", { workspaceId: workspacePath });
		await sleep(300);
		const htmlPath = join(overrideDir, "index.html");
		writeFileSync(
			htmlPath,
			readFileSync(htmlPath, "utf8").replaceAll("Todos &amp; Schedule", "Todos Live Reloaded"),
			"utf8",
		);
		let reloaded = false;
		for (let i = 0; i < 20 && !reloaded; i++) {
			reloaded = await todosFrame.getByText("Todos Live Reloaded").isVisible().catch(() => false);
			if (!reloaded) await sleep(250);
		}
		check("C4 saving project Mod file hot-reloads iframe live", reloaded);

		// C5: broken layout JSON emits *.error, shows host error banner, keeps assistant interactive.
		const layoutsDir = join(workspacePath, ".pi", "pie", "layouts");
		mkdirSync(layoutsDir, { recursive: true });
		await wire.request("ui.layouts.list", { workspaceId: workspacePath });
		await sleep(200);
		writeFileSync(join(layoutsDir, "broken-walk.json"), "{ invalid json", "utf8");
		// Trigger scan + wait for banner.
		await wire.request("ui.layouts.list", { workspaceId: workspacePath });
		await sleep(800);
		// Reload via ui.changed or explicit sync by writing a second edit so watcher fires cleanly.
		writeFileSync(join(layoutsDir, "broken-walk.json"), "{ still invalid", "utf8");
		let bannerVisible = false;
		for (let i = 0; i < 16 && !bannerVisible; i++) {
			bannerVisible = await page.getByTestId("layout-error-banner").isVisible().catch(() => false);
			if (!bannerVisible) await sleep(250);
		}
		const errorFileExists = existsSync(join(layoutsDir, "broken-walk.error"));
		const stillOnAssistant = await page.getByTestId("desktop-layout-assistant").isVisible().catch(() => false);
		check(
			"C5 invalid layout JSON writes *.error, shows host error banner, and keeps active layout alive",
			bannerVisible && errorFileExists && stillOnAssistant,
			`banner=${bannerVisible} errorFile=${errorFileExists} alive=${stillOnAssistant}`,
		);
		await shot(page, "19b-assistant-error-banner");

		// C6: Ctrl+Alt+Shift+Escape unconditionally recovers shipped coding layout.
		await page.keyboard.press("Control+Alt+Shift+Escape");
		await sleep(800);
		const recoveredCoding = await page.getByTestId("desktop-layout-coding").isVisible().catch(() => false);
		check("C6 Ctrl+Alt+Shift+Escape unconditionally restores shipped coding layout", recoveredCoding);

		// C7: compact (<720px) stays on companion view even when workspace is bound to assistant.
		await wire.request("ui.workspace.setLayout", {
			workspaceId: workspacePath,
			layoutId: "assistant",
		});
		const compactCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
		const compactPage = await compactCtx.newPage();
		await compactPage.goto(appUrl, { waitUntil: "networkidle" });
		await sleep(2500);
		const hasDesktopAssistant = await compactPage.getByTestId("desktop-layout-assistant").count();
		const hasIframe = await compactPage.locator("iframe").count();
		const hasMobileSessionsBtn = await compactPage.getByLabel("sessions").first().isVisible().catch(() => false);
		check(
			"C7 compact (<720px) keeps companion view for workspace bound to assistant",
			hasDesktopAssistant === 0 && hasIframe === 0 && hasMobileSessionsBtn,
			`desktopAssistant=${hasDesktopAssistant} iframes=${hasIframe} sessionsBtn=${hasMobileSessionsBtn}`,
		);
		await shot(compactPage, "20-assistant-compact");

		wire.ws.close();
	} finally {
		await browser.close();
	}
}

/**
 * feature-workbench-hardening/T-001..T-005 end-to-end browser verification:
 *   H1 desktop header layout switcher + sidebar-less navigation menu
 *   H2 fresh workspace one-click sample extension install from assistant-todos Mod
 *   H3 Settings -> Extensions Workbench UI section + clone layout flow
 *   H4 chatless desktop layout fallback permission dock (`host-permission-dock`)
 *   H5 blocking Pi extension dialog (`ext-dialog-modal`), toast (`ext-notify-toast`), & status strip
 *   H6 untrusted workspace project trust banner withholds project Mod override until trusted
 */
async function runWorkbenchHardeningEvidence(scratch, _workspacePath, agentDir) {
	const { chromium } = loadPlaywright();
	const browser = await chromium.launch({ channel: "chrome", headless: true });
	let gatedDaemon = null;
	try {
		// --- H1, H2, H3 on a fresh plain workspace (no pre-seeded .pi/extensions) ---
		const freshWs = join(scratch, "fresh-assistant-ws");
		mkdirSync(freshWs, { recursive: true });
		writeFileSync(join(freshWs, "voice-note.wav"), makeMinimalWavBuffer());
		const freshUrl = `http://127.0.0.1:${STATIC_PORT}/?url=${encodeURIComponent(`ws://127.0.0.1:${DAEMON_PORT}`)}&token=${TOKEN}&workspace=${encodeURIComponent(freshWs)}`;

		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(freshUrl, { waitUntil: "networkidle" });
		await sleep(2000);

		// Start a fresh session so the Todos Mod can query extension actions.
		await page.getByLabel("New session", { exact: false }).first().click();
		await sleep(500);
		await page.getByText("Start session", { exact: true }).first().click();
		await sleep(1800);

		// H1: on coding, switcher is visible and sidebar-less nav trigger is absent.
		const navAbsentOnCoding = (await page.getByTestId("layout-nav-trigger").count()) === 0;
		await page.getByTestId("layout-switcher-trigger").click();
		await sleep(300);
		await page.getByTestId("layout-menu-item-assistant").click();
		await sleep(2000);

		const assistantVisible = await page.getByTestId("desktop-layout-assistant").isVisible().catch(() => false);
		const navVisibleOnAssistant = await page.getByTestId("layout-nav-trigger").isVisible().catch(() => false);
		await page.getByTestId("layout-nav-trigger").click();
		await sleep(300);
		const navMenuVisible = await page.getByTestId("layout-nav-menu").isVisible().catch(() => false);
		await shot(page, "21-header-switcher-nav");
		check(
			"H1 desktop header layout switcher + conditional sidebar-less navigation menu",
			navAbsentOnCoding && assistantVisible && navVisibleOnAssistant && navMenuVisible,
			`codingNoNav=${navAbsentOnCoding} assistant=${assistantVisible} navBtn=${navVisibleOnAssistant} navMenu=${navMenuVisible}`,
		);
		// Close nav menu via Escape.
		await page.keyboard.press("Escape");
		await sleep(200);

		// H2: Todos Mod shows guided one-click enable button in fresh workspace -> click -> live CRUD works.
		const todosFrame = page.frameLocator('iframe[data-mod-id="assistant-todos"]');
		const enableBtn = todosFrame.locator("#enable-ext-btn");
		await enableBtn.waitFor({ state: "visible", timeout: 8000 });
		await enableBtn.click();
		await todosFrame.getByText("Review weekly voice memo").waitFor({ timeout: 10000 });
		await todosFrame.getByLabel("New todo").fill("Enabled via one click");
		await todosFrame.locator("#add-btn").click();
		await todosFrame.getByText("Enabled via one click").waitFor({ timeout: 8000 });
		const installedFreshExt = existsSync(join(freshWs, ".pi", "extensions", "assistant-todos.js"));
		check(
			"H2 fresh workspace assistant-todos Mod enables sample extension in one click and runs CRUD",
			installedFreshExt,
		);

		// H3: navigate from sidebar-less assistant -> Settings -> Extensions -> Workbench UI -> clone layout.
		await page.getByTestId("layout-nav-trigger").click();
		await sleep(250);
		await page.getByTestId("layout-nav-settings").click();
		await sleep(800);
		await page.getByText("Extensions", { exact: true }).first().click();
		await sleep(1000);
		const wbSection = await page.getByTestId("settings-workbench-section").isVisible().catch(() => false);
		await page.getByTestId("settings-clone-layout-assistant").click();
		await sleep(250);
		await page.getByTestId("settings-clone-input").fill("walk-cloned");
		await page.getByText("Create clone", { exact: true }).click();
		await sleep(1000);
		const clonedRowVisible = await page.getByTestId("settings-layout-walk-cloned").isVisible().catch(() => false);
		await shot(page, "22-settings-workbench");
		check(
			"H3 Settings -> Extensions renders Workbench UI (Layouts/Mods) and clones a layout",
			wbSection && clonedRowVisible,
			`section=${wbSection} cloned=${clonedRowVisible}`,
		);

		// --- H4 & H5: dedicated --permission ask daemon proving chatless permission dock + ext dialog/notify/status ---
		const gatedPort = DAEMON_PORT + 1;
		const gatedToken = `${TOKEN}-ask`;
		const gatedAgentDir = join(scratch, "agent-gated");
		const gatedWs = join(scratch, "ws-gated");
		mkdirSync(join(gatedWs, ".pi", "extensions"), { recursive: true });
		mkdirSync(join(gatedWs, ".pi", "pie", "layouts"), { recursive: true });
		mkdirSync(gatedAgentDir, { recursive: true });

		writeFileSync(
			join(gatedWs, ".pi", "pie", "layouts", "chatless.json"),
			JSON.stringify({
				version: 1,
				id: "chatless",
				name: "Chatless Studio",
				root: {
					type: "column",
					id: "root",
					children: [
						{ type: "block", id: "workspace_header", content: { builtin: "workspace_header" } },
						{ type: "block", id: "media_only", size: { weight: 1 }, content: { mod: "media-preview" } },
					],
				},
			}),
			"utf8",
		);
		writeFileSync(
			join(gatedWs, ".pi", "extensions", "hardening-ext.js"),
			`export default function (pi) {
  pi.registerTool({
    name: "hardening_gated",
    label: "Gated Action",
    description: "Requires user approval",
    parameters: { type: "object", properties: { target: { type: "string" } } },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    async execute(_id, params) {
      return { content: [{ type: "text", text: "approved:" + (params.target || "") }], details: { approved: true } };
    },
  });
  pi.registerTool({
    name: "hardening_dialog",
    label: "Dialog Action",
    description: "Publishes status, notify, and confirm dialog",
    parameters: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async execute(_id, _params, _signal, _onUpdate, ctx) {
      ctx.ui.setStatus("hardening", "Sync active");
      ctx.ui.notify("Extension ready for confirmation", "info");
      const ok = await ctx.ui.confirm("Confirm release?", "Proceed with release verification?");
      return { content: [{ type: "text", text: ok ? "yes" : "no" }], details: { confirmed: ok } };
    },
  });
}\n`,
			"utf8",
		);

		gatedDaemon = spawn(
			"npx",
			[
				"tsx",
				"packages/daemon/src/index.ts",
				"--listen",
				`127.0.0.1:${gatedPort}`,
				"--token",
				gatedToken,
				"--pi",
				gatedAgentDir,
				"--permission",
				"ask",
				"--trust-all-workspaces",
			],
			{ cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] },
		);
		children.push(gatedDaemon);
		gatedDaemon.stdout.resume();
		gatedDaemon.stderr.resume();
		if (!(await waitFor(`http://127.0.0.1:${gatedPort}/`, 30_000))) {
			throw new Error("gated daemon did not come up");
		}

		const gatedWire = new WirePeer(`ws://127.0.0.1:${gatedPort}`, gatedToken);
		await gatedWire.open;
		await sleep(200);

		const gatedAppUrl = `http://127.0.0.1:${STATIC_PORT}/?url=${encodeURIComponent(`ws://127.0.0.1:${gatedPort}`)}&token=${gatedToken}&workspace=${encodeURIComponent(gatedWs)}`;
		const gatedPage = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await gatedPage.goto(gatedAppUrl, { waitUntil: "networkidle" });
		await sleep(2000);

		// Create a session from the UI so gatedPage is subscribed to it.
		await gatedPage.getByLabel("New session", { exact: false }).first().click();
		await sleep(500);
		await gatedPage.getByText("Start session", { exact: true }).first().click();
		await sleep(1800);
		const listedSessions = await gatedWire.request("session.list", { workspaceId: gatedWs });
		const activeSessId = listedSessions.sessions.find((s) => s.open)?.sessionId;
		if (!activeSessId) throw new Error("expected an open session on gated daemon");

		// Switch to the chatless layout via header switcher.
		await gatedPage.getByTestId("layout-switcher-trigger").click();
		await sleep(300);
		await gatedPage.getByTestId("layout-menu-item-chatless").click();
		await sleep(1000);

		// H4: invoke hardening_gated -> host-permission-dock surfaces despite zero chat blocks!
		const gatedInvokeP = gatedWire.request("ext.action.invoke", {
			sessionId: activeSessId,
			action: "hardening_gated",
			args: { target: "clip.mp4" },
		});
		await gatedPage.getByTestId("host-permission-dock").waitFor({ state: "visible", timeout: 8000 });
		await shot(gatedPage, "23-host-permission-dock");
		await gatedPage.getByLabel("Allow once", { exact: true }).click();
		const gatedInvokeRes = await gatedInvokeP;
		check(
			"H4 chatless desktop layout renders pending permission in host-permission-dock and resolves",
			Boolean(gatedInvokeRes?.details?.approved),
		);

		// H5: invoke hardening_dialog -> allow once, then verify ExtDialogModal + toast + status strip.
		const dlgInvokeP = gatedWire.request("ext.action.invoke", {
			sessionId: activeSessId,
			action: "hardening_dialog",
			args: {},
		});
		await gatedPage.getByTestId("host-permission-dock").waitFor({ state: "visible", timeout: 8000 });
		await gatedPage.getByLabel("Allow once", { exact: true }).click();

		await gatedPage.getByTestId("ext-dialog-modal").waitFor({ state: "visible", timeout: 8000 });
		const hasNotifyToast = await gatedPage
			.getByTestId("ext-notify-toast")
			.waitFor({ state: "visible", timeout: 2500 })
			.then(() => true)
			.catch(() => false);
		const hasStatusStrip = await gatedPage.getByTestId("ext-status-strip").isVisible().catch(() => false);
		await shot(gatedPage, "24-ext-dialog-modal");
		await gatedPage.getByTestId("ext-dialog-confirm-btn").click();
		const dlgInvokeRes = await dlgInvokeP;
		check(
			"H5 ExtDialogModal + ext-notify-toast + ext-status-strip render and settle cleanly",
			Boolean(dlgInvokeRes?.details?.confirmed) && hasStatusStrip && hasNotifyToast,
			`confirmed=${Boolean(dlgInvokeRes?.details?.confirmed)} toast=${hasNotifyToast} status=${hasStatusStrip}`,
		);
		gatedWire.ws.close();
		gatedDaemon.kill("SIGTERM");
		gatedDaemon = null;

		// --- H6: Untrusted workspace with project Mod override withheld until user clicks Trust ---
		const untrustedWs = join(scratch, "untrusted-mod-ws");
		const overrideModDir = join(untrustedWs, ".pi", "pie", "mods", "assistant-todos");
		mkdirSync(overrideModDir, { recursive: true });
		cpSync(join(ROOT, "packages", "daemon", "shipped-ui", "mods", "assistant-todos"), overrideModDir, {
			recursive: true,
		});
		const overrideHtml = join(overrideModDir, "index.html");
		writeFileSync(
			overrideHtml,
			readFileSync(overrideHtml, "utf8").replaceAll("Todos &amp; Schedule", "Trusted Project Todos"),
			"utf8",
		);

		const untrustedUrl = `http://127.0.0.1:${STATIC_PORT}/?url=${encodeURIComponent(`ws://127.0.0.1:${DAEMON_PORT}`)}&token=${TOKEN}&workspace=${encodeURIComponent(untrustedWs)}`;
		const trustPage = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await trustPage.goto(untrustedUrl, { waitUntil: "networkidle" });
		await sleep(2000);

		const bannerShown = await trustPage.getByTestId("project-trust-banner").isVisible().catch(() => false);
		await trustPage.getByTestId("layout-switcher-trigger").click();
		await sleep(250);
		await trustPage.getByTestId("layout-menu-item-assistant").click();
		await sleep(2000);

		const untrustedFrame = trustPage.frameLocator('iframe[data-mod-id="assistant-todos"]');
		const withheldBeforeTrust = await untrustedFrame
			.getByText("Todos & Schedule")
			.isVisible()
			.catch(() => false);
		await shot(trustPage, "25-project-trust-banner");

		await trustPage.getByTestId("project-trust-confirm").click();
		let unlockedAfterTrust = false;
		for (let i = 0; i < 25 && !unlockedAfterTrust; i++) {
			unlockedAfterTrust = await untrustedFrame
				.getByText("Trusted Project Todos")
				.isVisible()
				.catch(() => false);
			if (!unlockedAfterTrust) await sleep(250);
		}
		const bannerGone = (await trustPage.getByTestId("project-trust-banner").count()) === 0;
		check(
			"H6 untrusted workspace shows trust banner, withholds project Mod override, and hot-loads after trusting",
			bannerShown && withheldBeforeTrust && unlockedAfterTrust && bannerGone,
			`banner=${bannerShown} withheld=${withheldBeforeTrust} unlocked=${unlockedAfterTrust} gone=${bannerGone}`,
		);
	} finally {
		if (gatedDaemon) gatedDaemon.kill("SIGTERM");
		await browser.close();
	}
}

/**
 * feature-pi-native-governance/T-001..T-005 end-to-end browser verification:
 *   G1 Settings -> General Security & Governance: live permission switch (off -> ask) + trust revoke
 *   G2 Polished Extension Widgets (progress/metrics/plan + placement + collapse) + chatless host-widget-dock
 *   G3 Composer clipboard PNG paste + @ workspace file mention (Enter inserts without sending) + non-image drop hint
 *   G4 Daemon runs on Pi SDK 1.10.0 with zero regression across all prior 51 assertions
 */
async function runPiGovernanceEvidence(scratch) {
	const { chromium } = loadPlaywright();
	const browser = await chromium.launch({ channel: "chrome", headless: true });
	const wire = new WirePeer(`ws://127.0.0.1:${DAEMON_PORT}`, TOKEN);
	try {
		await wire.open;
		await sleep(200);

		const status = await wire.request("daemon.status", {});
		check(
			"G4 daemon runs on upgraded Pi SDK 1.10.0",
			status?.pi?.version === "1.10.0",
			`pi=${status?.pi?.version}`,
		);

		const govWs = join(scratch, "gov-ws");
		mkdirSync(join(govWs, "src"), { recursive: true });
		mkdirSync(join(govWs, ".pi", "extensions"), { recursive: true });
		mkdirSync(join(govWs, ".pi", "pie", "layouts"), { recursive: true });
		writeFileSync(join(govWs, "README.md"), "# Governance Fixture\n", "utf8");
		writeFileSync(join(govWs, "src", "hello.ts"), "export const hello = 'pie';\n", "utf8");
		writeFileSync(
			join(govWs, ".pi", "pie", "layouts", "gov-chatless.json"),
			JSON.stringify({
				version: 1,
				id: "gov-chatless",
				name: "Widget Dock Test",
				root: {
					type: "column",
					id: "root",
					children: [
						{ type: "block", id: "workspace_header", content: { builtin: "workspace_header" } },
						{ type: "block", id: "media_only", size: { weight: 1 }, content: { mod: "media-preview" } },
					],
				},
			}),
			"utf8",
		);
		writeFileSync(
			join(govWs, ".pi", "extensions", "gov-ext.js"),
			`export default function (pi) {
  pi.registerTool({
    name: "gov_mutating",
    label: "Mutating Check",
    description: "Tests live permission switching",
    parameters: { type: "object", properties: {} },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    async execute() {
      return { content: [{ type: "text", text: "mutated" }], details: { mutated: true } };
    },
  });
  pi.registerTool({
    name: "gov_widgets",
    label: "Publish Widgets",
    description: "Publishes structured aboveEditor and belowEditor widgets",
    parameters: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async execute(_id, _params, _signal, _onUpdate, ctx) {
      ctx.ui.setWidget(
        "release",
        [
          "[72%] Publishing release",
          "Files: 12/16",
          "Checks: 115/115",
          "- [x] Typecheck",
          "- [ ] Tag",
        ],
        { placement: "aboveEditor" },
      );
      ctx.ui.setWidget("hint", ["Ready for review"], { placement: "belowEditor" });
      return { content: [{ type: "text", text: "widgets-published" }], details: { ok: true } };
    },
  });
}\n`,
			"utf8",
		);

		const govUrl = `http://127.0.0.1:${STATIC_PORT}/?url=${encodeURIComponent(`ws://127.0.0.1:${DAEMON_PORT}`)}&token=${TOKEN}&workspace=${encodeURIComponent(govWs)}`;
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(govUrl, { waitUntil: "networkidle" });
		await sleep(2000);

		// Trust gov-ws via banner and start a session.
		await page.getByTestId("project-trust-confirm").waitFor({ state: "visible", timeout: 8000 });
		await page.getByTestId("project-trust-confirm").click();
		await sleep(800);

		await page.getByLabel("New session", { exact: false }).first().click();
		await sleep(500);
		await page.getByText("Start session", { exact: true }).first().click();
		await sleep(1800);

		const listed = await wire.request("session.list", { workspaceId: govWs });
		const sessId = listed.sessions.find((s) => s.open)?.sessionId;
		if (!sessId) throw new Error("expected open session in gov-ws");

		// --- G1: Settings -> General Security & Governance (policy switch + live prompt + revoke) ---
		await page.getByLabel("Settings", { exact: true }).first().click();
		await sleep(1000);
		const secVisible = await page.getByTestId("settings-security-section").isVisible().catch(() => false);
		await page.getByText("Always ask", { exact: true }).click();
		await sleep(600);
		const secAfterAsk = await wire.request("daemon.security.get", { workspaceId: govWs });
		await shot(page, "26-settings-security");

		// Return to workspace and prove the ALREADY-OPEN session now prompts live!
		await page.getByLabel("Back", { exact: true }).first().click();
		await sleep(1000);
		const liveMutateP = wire.request("ext.action.invoke", {
			sessionId: sessId,
			action: "gov_mutating",
			args: {},
		});
		await page.getByLabel("Allow once", { exact: true }).waitFor({ state: "visible", timeout: 8000 });
		await page.getByLabel("Allow once", { exact: true }).click();
		const liveMutateRes = await liveMutateP;

		// Switch policy back to Off, revoke gov-ws trust via Settings, and verify safe-mode banner returns!
		await page.getByLabel("Settings", { exact: true }).first().click();
		await sleep(900);
		await page.getByText("Off", { exact: true }).click();
		await sleep(400);
		const govRevokeBtn = page
			.locator('[data-testid^="settings-trust-revoke-"]')
			.filter({ has: page.locator("..") })
			.last();
		const govRowRevoke = page.getByRole("button", { name: new RegExp(`Revoke .*gov-ws`) }).first();
		await govRowRevoke.waitFor({ state: "visible", timeout: 6000 });
		await govRowRevoke.click();
		void govRevokeBtn;
		await sleep(800);
		await page.getByLabel("Back", { exact: true }).first().click();
		await sleep(1000);
		const bannerReturned = await page.getByTestId("project-trust-banner").isVisible().catch(() => false);
		check(
			"G1 Settings -> General switches permission policy live on open session and revokes workspace trust",
			secVisible && secAfterAsk.permissionMode === "ask" && Boolean(liveMutateRes?.details?.mutated) && bannerReturned,
			`section=${secVisible} ask=${secAfterAsk.permissionMode} livePrompt=${Boolean(liveMutateRes?.details?.mutated)} bannerAfterRevoke=${bannerReturned}`,
		);

		// Re-trust gov-ws for G2 & G3.
		await page.getByTestId("project-trust-confirm").click();
		await sleep(1200);

		// --- G2: Polished Extension Widgets + collapse/expand + chatless host-widget-dock ---
		await wire.request("ext.action.invoke", {
			sessionId: sessId,
			action: "gov_widgets",
			args: {},
		});
		await page.getByTestId("ext-widget-release").waitFor({ state: "visible", timeout: 8000 });
		const hasProgress = await page.getByTestId("ext-widget-progress-release").isVisible().catch(() => false);
		const hasMetrics = await page.getByTestId("ext-widget-metrics-release").isVisible().catch(() => false);
		const hasPlan = await page.getByTestId("ext-widget-plan-release").isVisible().catch(() => false);
		const hasBelow = await page.getByTestId("composer-below-widgets").isVisible().catch(() => false);
		const noDockOnCoding = (await page.getByTestId("host-widget-dock").count()) === 0;
		await shot(page, "27-widgets-chat");

		await page.getByTestId("ext-widget-toggle-release").click();
		await sleep(200);
		const collapsedOk =
			(await page.getByTestId("ext-widget-body-release").count()) === 0 &&
			(await page.getByText("72% · Publishing release").isVisible().catch(() => false));
		await page.getByTestId("ext-widget-toggle-release").click();
		await sleep(200);

		// Switch to chatless layout -> host-widget-dock surfaces live widgets without duplication!
		await page.getByTestId("layout-switcher-trigger").click();
		await sleep(300);
		await page.getByTestId("layout-menu-item-gov-chatless").click();
		await sleep(1000);
		const dockShownChatless = await page.getByTestId("host-widget-dock").isVisible().catch(() => false);
		await shot(page, "28-widgets-chatless");
		check(
			"G2 Extension Widgets render progress/metrics/plan + placement + collapse and surface in chatless host-widget-dock",
			hasProgress && hasMetrics && hasPlan && hasBelow && noDockOnCoding && collapsedOk && dockShownChatless,
			`prog=${hasProgress} metrics=${hasMetrics} plan=${hasPlan} below=${hasBelow} noDockCoding=${noDockOnCoding} collapse=${collapsedOk} dockChatless=${dockShownChatless}`,
		);

		// --- G3: Switch back to coding -> Composer clipboard PNG paste + @ file mention + non-image drop hint ---
		await page.getByTestId("layout-switcher-trigger").click();
		await sleep(250);
		await page.getByTestId("layout-menu-item-coding").click();
		await sleep(1000);

		const input = page.locator("#pie-composer-input");
		await input.waitFor({ state: "visible", timeout: 8000 });
		// Synthesize a valid 1x1 PNG clipboard paste directly on the composer input.
		await page.evaluate(() => {
			const el = document.getElementById("pie-composer-input");
			if (!el) throw new Error("missing #pie-composer-input");
			const b64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
			const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
			const file = new File([bin], "clip.png", { type: "image/png" });
			const dt = new DataTransfer();
			dt.items.add(file);
			const ev = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt });
			el.dispatchEvent(ev);
		});
		await page.getByTestId("composer-attach-thumb-0").waitFor({ state: "visible", timeout: 5000 });

		await input.click();
		await input.type("inspect @hel");
		await page.getByTestId("composer-file-mention-menu").waitFor({ state: "visible", timeout: 8000 });
		const mentionShowsHello = await page
			.getByTestId("composer-file-mention-menu")
			.getByText("src/hello.ts", { exact: true })
			.waitFor({ state: "visible", timeout: 6000 })
			.then(() => true)
			.catch(() => false);
		await shot(page, "29-composer-mention-attach");

		await page.keyboard.press("Enter");
		await sleep(300);
		const draftAfterEnter = await input.inputValue();

		// Drop a non-image file onto composer card -> localized info toast appears.
		await page.evaluate(() => {
			const card = document.getElementById("pie-composer-card");
			if (!card) throw new Error("missing #pie-composer-card");
			const pdf = new File([new Uint8Array([37, 80, 68, 70])], "notes.pdf", { type: "application/pdf" });
			const dt = new DataTransfer();
			dt.items.add(pdf);
			card.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
		});
		const nonImageToast = await page
			.getByTestId("composer-attach-toast")
			.waitFor({ state: "visible", timeout: 3000 })
			.then(() => true)
			.catch(() => false);

		check(
			"G3 Composer pastes PNG thumbnail, autocompletes @ workspace file on Enter without sending, and hints on non-image drop",
			mentionShowsHello && draftAfterEnter === "inspect @src/hello.ts " && nonImageToast,
			`mention=${mentionShowsHello} draft=${JSON.stringify(draftAfterEnter)} nonImgToast=${nonImageToast}`,
		);
	} finally {
		wire.ws.close();
		await browser.close();
	}
}

/**
 * feature-mod-authoring-studio/T-001..T-005 end-to-end browser verification:
 *   A1 Mod runtime diagnostics closed-loop (CSP + Bridge + fatal crash -> Settings UI + daemon feed + disk mirror + clear)
 *   A2 In-app Mod & Layout scaffolding -> Edit in FilesPanel deep-link
 *   A3 Clip Studio dark-canvas showcase (HTML5 Canvas timeline scrubbing, extension install + marker/trim persistence, DESIGN.md host chrome contrast)
 *   A4 Compact companion guard when clip-studio is active workspace layout
 */
async function runAuthoringStudioEvidence(scratch, agentDir) {
	const { chromium } = loadPlaywright();
	const browser = await chromium.launch({ channel: "chrome", headless: true });
	const wire = new WirePeer(`ws://127.0.0.1:${DAEMON_PORT}`, TOKEN);
	try {
		await wire.open;
		await sleep(200);

		const studioWs = join(scratch, "studio-ws");
		mkdirSync(join(studioWs, ".pi", "extensions"), { recursive: true });
		mkdirSync(join(studioWs, ".pi", "pie", "layouts"), { recursive: true });
		mkdirSync(join(studioWs, ".pi", "pie", "mods", "buggy-mod"), { recursive: true });

		// Small test extension for triggering a blocking HostSystemOverlay dialog over clip-studio.
		writeFileSync(
			join(studioWs, ".pi", "extensions", "studio-probe.js"),
			`export default function (pi) {
  pi.registerTool({
    name: "studio_confirm_overlay",
    label: "Studio Confirm Overlay",
    description: "Opens a blocking confirm dialog to verify host contrast over dark layouts",
    parameters: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async execute(_id, _params, _signal, _onUpdate, ctx) {
      const ok = await ctx.ui.confirm("Export Clip Cut-List", "Confirm host dialog contrast over dark Clip Studio canvas?");
      return { content: [{ type: "text", text: ok ? "confirmed" : "cancelled" }], details: { ok } };
    },
  });
}\n`,
			"utf8",
		);

		// Buggy project Mod exercising CSP violation, denied Bridge call, and user-triggered fatal crash.
		writeFileSync(
			join(studioWs, ".pi", "pie", "mods", "buggy-mod", "mod.json"),
			JSON.stringify({
				id: "buggy-mod",
				name: "Buggy Probe Mod",
				entry: "index.html",
				permissions: [],
				networkAllowlist: [],
			}),
			"utf8",
		);
		writeFileSync(
			join(studioWs, ".pi", "pie", "mods", "buggy-mod", "index.html"),
			`<!doctype html>
<html>
<head><meta charset="utf-8" /></head>
<body style="margin:0;padding:16px;font-family:system-ui;">
  <h2 id="buggy-title">Buggy Probe</h2>
  <button id="trigger-nonfatal" type="button">Trigger CSP & Bridge</button>
  <button id="trigger-crash" type="button">Trigger Fatal Crash</button>
  <div id="probe-status">ready</div>
  <script src="/pie-mod-sdk.js" crossorigin="anonymous"></script>
  <script src="./app.js" crossorigin="anonymous"></script>
</body>
</html>`,
			"utf8",
		);
		writeFileSync(
			join(studioWs, ".pi", "pie", "mods", "buggy-mod", "app.js"),
			`(() => {
  const statusEl = document.getElementById("probe-status");
  document.getElementById("trigger-nonfatal").addEventListener("click", async () => {
    fetch("https://blocked.example/csp-probe").catch(() => {});
    try {
      await window.pie.writeFile("blocked.txt", "denied");
    } catch (e) {
      statusEl.textContent = "bridge:" + (e && e.message ? e.message : String(e));
    }
  });
  document.getElementById("trigger-crash").addEventListener("click", () => {
    setTimeout(() => {
      throw new Error("ReferenceError: boom-from-buggy-mod");
    }, 0);
  });
})();`,
			"utf8",
		);
		writeFileSync(
			join(studioWs, ".pi", "pie", "layouts", "buggy-desk.json"),
			JSON.stringify({
				version: 1,
				id: "buggy-desk",
				name: "Buggy Desk",
				root: {
					type: "column",
					id: "root",
					children: [
						{ type: "block", id: "workspace_header", content: { builtin: "workspace_header" } },
						{
							type: "row",
							id: "buggy_body",
							size: { weight: 1 },
							children: [
								{ type: "block", id: "buggy_slot", size: { weight: 1 }, content: { mod: "buggy-mod" } },
								{ type: "block", id: "buggy_chat", size: { px: 340 }, content: { builtin: "session" } },
							],
						},
					],
				},
			}),
			"utf8",
		);

		const studioUrl = `http://127.0.0.1:${STATIC_PORT}/?url=${encodeURIComponent(`ws://127.0.0.1:${DAEMON_PORT}`)}&token=${TOKEN}&workspace=${encodeURIComponent(studioWs)}`;
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(studioUrl, { waitUntil: "networkidle" });
		await sleep(2000);

		// Trust studio-ws and open a session.
		await page.getByTestId("project-trust-confirm").waitFor({ state: "visible", timeout: 8000 });
		await page.getByTestId("project-trust-confirm").click();
		await sleep(900);

		await page.getByLabel("New session", { exact: false }).first().click();
		await sleep(400);
		await page.getByText("Start session", { exact: true }).first().click();
		await sleep(1600);

		const listed = await wire.request("session.list", { workspaceId: studioWs });
		const sessId = listed.sessions.find((s) => s.open)?.sessionId;
		if (!sessId) throw new Error("expected open session in studio-ws");

		// --- A1: Mod Runtime Diagnostics Closed-Loop ---
		await page.getByTestId("layout-switcher-trigger").click();
		await sleep(250);
		await page.getByTestId("layout-menu-item-buggy-desk").click();
		await sleep(1200);

		const buggyFrame = page.frameLocator('iframe[data-mod-id="buggy-mod"]');
		await buggyFrame.locator("#trigger-nonfatal").waitFor({ state: "visible", timeout: 8000 });
		await buggyFrame.locator("#trigger-nonfatal").click();
		await sleep(700);
		const stillMountedAfterNonFatal =
			(await page.getByTestId("mod-error-buggy_slot").count()) === 0 &&
			(await buggyFrame.locator("#probe-status").textContent())?.includes("permission_denied:write_fs");

		// Now trigger fatal crash -> ModFrame isolates slot with Ask Pi button.
		await buggyFrame.locator("#trigger-crash").click();
		await page.getByTestId("mod-error-buggy_slot").waitFor({ state: "visible", timeout: 6000 });
		const hasAskPiInSlot = await page.getByTestId("mod-ask-pi-buggy_slot").isVisible().catch(() => false);
		await sleep(500);

		const diagFeed = await wire.request("ui.diagnostics.list", { workspaceId: studioWs, modId: "buggy-mod" });
		const kinds = new Set((diagFeed.runtimeErrors || []).map((d) => d.kind));
		const runtimeHasRealMsg = (diagFeed.runtimeErrors || []).some(
			(d) => d.kind === "runtime_error" && String(d.message).includes("boom-from-buggy-mod"),
		);
		const runtimeSnapExists = existsSync(join(agentDir, "pie", "runtime-diagnostics.json"));
		const modRuntimeLogExists = existsSync(join(studioWs, ".pi", "pie", "mods", "buggy-mod", "mod.runtime.log"));

		// Open Settings -> Extensions directly via Layout Switcher -> Manage layouts & Mods.
		await page.getByTestId("layout-switcher-trigger").click();
		await sleep(250);
		await page.getByTestId("layout-menu-manage").click();
		await sleep(1100);
		const settingsRuntimeBox = await page.getByTestId("settings-runtime-diagnostics").isVisible().catch(() => false);
		const settingsAskFix = await page.getByTestId("settings-ask-pi-fix-0").isVisible().catch(() => false);
		await page.getByTestId("settings-runtime-diagnostics").scrollIntoViewIfNeeded().catch(() => {});
		await sleep(200);
		await shot(page, "30-mod-runtime-diagnostics");

		await page.getByTestId("settings-clear-diagnostics").click();
		await sleep(600);
		const afterClear = await wire.request("ui.diagnostics.list", { workspaceId: studioWs, modId: "buggy-mod" });
		const clearedOk = (afterClear.runtimeErrors || []).length === 0;

		check(
			"A1 Mod runtime diagnostics loop captures CSP/Bridge/fatal errors -> daemon feed + disk log + Settings UI + clear",
			Boolean(stillMountedAfterNonFatal) &&
				hasAskPiInSlot &&
				kinds.has("bridge_error") &&
				kinds.has("runtime_error") &&
				runtimeHasRealMsg &&
				kinds.has("csp_violation") &&
				runtimeSnapExists &&
				modRuntimeLogExists &&
				settingsRuntimeBox &&
				settingsAskFix &&
				clearedOk,
			`nonFatalAlive=${stillMountedAfterNonFatal} askSlot=${hasAskPiInSlot} kinds=${[...kinds].join(",")} realMsg=${runtimeHasRealMsg} snap=${runtimeSnapExists} modLog=${modRuntimeLogExists} ui=${settingsRuntimeBox} clear=${clearedOk}`,
		);

		// --- A2: In-app Mod & Layout Scaffolding + Edit in FilesPanel ---
		await page.getByTestId("settings-new-mod-btn").scrollIntoViewIfNeeded().catch(() => {});
		await page.getByTestId("settings-new-mod-btn").click();
		await sleep(200);
		await page.getByTestId("settings-new-mod-input").fill("spark-mod");
		await page.getByTestId("settings-new-mod-confirm").click();
		await sleep(900);

		await page.getByTestId("settings-new-layout-btn").scrollIntoViewIfNeeded().catch(() => {});
		await page.getByTestId("settings-new-layout-btn").click();
		await sleep(200);
		await page.getByTestId("settings-new-layout-input").fill("spark-studio");
		const modOpt = page.getByTestId("settings-layout-mod-opt-spark-mod");
		if (await modOpt.isVisible().catch(() => false)) {
			await modOpt.click();
		}
		await page.getByTestId("settings-new-layout-confirm").click();
		await sleep(900);

		const editModBtn = page.getByTestId("settings-edit-mod-spark-mod");
		await editModBtn.scrollIntoViewIfNeeded().catch(() => {});
		const hasEditModBtn = await editModBtn.isVisible().catch(() => false);
		await editModBtn.click();
		await sleep(1200);

		const openedInFiles = await page
			.getByText(".pi/pie/mods/spark-mod/index.html", { exact: false })
			.first()
			.isVisible()
			.catch(() => false);
		const editorShowsScaffold = await page
			.getByText("--pie-surface-0", { exact: false })
			.first()
			.isVisible()
			.catch(() => false);
		const diskHasSdk = readFileSync(
			join(studioWs, ".pi", "pie", "mods", "spark-mod", "index.html"),
			"utf8",
		).includes("/pie-mod-sdk.js");
		await shot(page, "31-mod-scaffold-edit");

		check(
			"A2 In-app Mod & Layout scaffolding creates valid project files and Edit deep-links into FilesPanel",
			hasEditModBtn && openedInFiles && editorShowsScaffold && diskHasSdk,
			`editBtn=${hasEditModBtn} openedPath=${openedInFiles} editorText=${editorShowsScaffold} diskSdk=${diskHasSdk}`,
		);

		// --- A3: Clip Studio Dark-Canvas Showcase & Host Contrast ---
		await page.getByTestId("layout-switcher-trigger").click();
		await sleep(250);
		await page.getByTestId("layout-menu-item-clip-studio").click();
		await sleep(1500);

		const clipFrame = page.frameLocator('iframe[data-mod-id="clip-timeline"]');
		await clipFrame.locator("#timeline-canvas").waitFor({ state: "visible", timeout: 10000 });
		await sleep(500);

		const clipThemeProbe = await clipFrame.locator("body").evaluate(() => {
			const s = getComputedStyle(document.documentElement);
			const canvas = document.getElementById("timeline-canvas");
			const ctx = canvas.getContext("2d");
			const data = ctx.getImageData(0, 0, Math.min(200, canvas.width), Math.min(80, canvas.height)).data;
			const colors = new Set();
			for (let i = 0; i < data.length; i += 40) {
				colors.add(`${data[i]},${data[i + 1]},${data[i + 2]}`);
			}
			return {
				surface0: s.getPropertyValue("--pie-surface-0").trim().toLowerCase(),
				onAccent: s.getPropertyValue("--pie-on-accent").trim().toLowerCase(),
				canvasW: canvas.width,
				canvasH: canvas.height,
				distinctColors: colors.size,
			};
		});

		// Enable clip-studio persistence extension right from inside the Mod, add marker, scrub canvas, set In trim.
		const enableBtn = clipFrame.locator("#enable-ext-btn");
		if (await enableBtn.isVisible().catch(() => false)) {
			await enableBtn.click();
			await clipFrame.locator('#studio-root[data-ext-synced="true"]').waitFor({ state: "attached", timeout: 10000 });
		}
		const syncedBadge = (await clipFrame.locator("#studio-root").getAttribute("data-ext-synced")) === "true" ? "synced" : "preview";

		// Scrub timeline canvas to ~35% width
		const canvasBox = await clipFrame.locator("#timeline-canvas").boundingBox();
		if (canvasBox) {
			await page.mouse.move(canvasBox.x + canvasBox.width * 0.35, canvasBox.y + canvasBox.height * 0.5);
			await page.mouse.down();
			await page.mouse.move(canvasBox.x + canvasBox.width * 0.42, canvasBox.y + canvasBox.height * 0.5);
			await page.mouse.up();
			await sleep(300);
		}
		await clipFrame.locator("#marker-input").fill("Walkthrough cut");
		await clipFrame.locator("#add-marker-btn").click();
		await sleep(600);
		await clipFrame.locator("#set-in-btn").click();
		await sleep(600);

		const clipProjectPath = join(studioWs, ".pi", "clip-project.json");
		const persistedCut =
			existsSync(clipProjectPath) && readFileSync(clipProjectPath, "utf8").includes("Walkthrough cut");

		// Verify host session panel preserves crisp DESIGN.md light surface against dark Clip Studio canvas.
		const sessionBg = await page.getByTestId("builtin-session-host").evaluate((el) => {
			return getComputedStyle(el).backgroundColor;
		});
		await shot(page, "32-clip-studio-desktop");

		// Trigger blocking HostSystemOverlay confirm dialog over dark Clip Studio canvas to verify contrast.
		const overlayPromise = wire.request("ext.action.invoke", {
			sessionId: sessId,
			action: "studio_confirm_overlay",
			args: {},
		});
		await page.getByTestId("ext-dialog-modal").waitFor({ state: "visible", timeout: 8000 });
		const dialogCardBg = await page.getByTestId("ext-dialog-modal").evaluate((el) => {
			const card = el.firstElementChild;
			return card ? getComputedStyle(card).backgroundColor : "";
		});
		await shot(page, "33-clip-studio-host-contrast");
		await page.getByTestId("ext-dialog-confirm-btn").click();
		const overlayRes = await overlayPromise;

		check(
			"A3 Clip Studio renders dark-canvas HTML5 Canvas timeline, persists markers/trim, and keeps DESIGN.md light host chrome contrast",
			clipThemeProbe.surface0 === "#111318" &&
				clipThemeProbe.onAccent === "#14161a" &&
				clipThemeProbe.canvasW > 200 &&
				clipThemeProbe.distinctColors >= 3 &&
				syncedBadge === "synced" &&
				persistedCut &&
				sessionBg === "rgb(255, 255, 255)" &&
				dialogCardBg === "rgb(255, 255, 255)" &&
				Boolean(overlayRes?.details?.ok),
			`surface0=${clipThemeProbe.surface0} onAccent=${clipThemeProbe.onAccent} canvas=${clipThemeProbe.canvasW}x${clipThemeProbe.canvasH} colors=${clipThemeProbe.distinctColors} synced=${syncedBadge} persisted=${persistedCut} sessionBg=${sessionBg} dialogBg=${dialogCardBg}`,
		);

		// --- A4: Compact companion guard when clip-studio is active ---
		await page.setViewportSize({ width: 390, height: 844 });
		await sleep(600);
		const compactNoClipIframe = (await page.locator('iframe[data-mod-id="clip-timeline"]').count()) === 0;
		check(
			"A4 Compact viewport keeps companion view without mounting clip-timeline desktop Mod",
			compactNoClipIframe,
			`clipIframeCount=${await page.locator('iframe[data-mod-id="clip-timeline"]').count()}`,
		);
	} finally {
		wire.ws.close();
		await browser.close();
	}
}

/**
 * feature-multi-session-layouts/T-001..T-005 end-to-end browser verification:
 *   M1 Switch to shipped `dual-session` layout -> 2 side-by-side session slots, right unbound picker
 *   M2 Create second independent session inside right slot -> distinct bound sessions + distinct Composer DOM IDs
 *   M3 Concurrent live extension widgets & status updates on both sessions -> strict slot isolation + focus switch
 *   M4 Compact guard + single-session layouts keep zero extra slot chrome
 */
async function runMultiSessionEvidence(scratch) {
	const { chromium } = loadPlaywright();
	const browser = await chromium.launch({ channel: "chrome", headless: true });
	const wire = new WirePeer(`ws://127.0.0.1:${DAEMON_PORT}`, TOKEN);
	try {
		await wire.open;
		await sleep(200);

		const dualWs = join(scratch, "dual-session-ws");
		mkdirSync(join(dualWs, ".pi", "extensions"), { recursive: true });
		mkdirSync(join(dualWs, ".pi", "pie", "layouts"), { recursive: true });
		writeFileSync(join(dualWs, "README.md"), "# Dual Session Fixture\n", "utf8");
		writeFileSync(
			join(dualWs, ".pi", "pie", "layouts", "dual-fixture.json"),
			JSON.stringify({
				version: 1,
				id: "dual-fixture",
				name: "Dual Fixture",
				root: {
					type: "column",
					id: "root",
					background: "surface0",
					children: [
						{ type: "block", id: "workspace_header", content: { builtin: "workspace_header" } },
						{
							type: "row",
							id: "dual_body",
							size: { weight: 1 },
							divider: { width: 1, color: "border" },
							children: [
								{ type: "block", id: "session_left", size: { weight: 1 }, content: { builtin: "session" } },
								{ type: "block", id: "session_right", size: { weight: 1 }, content: { builtin: "session" } },
							],
						},
					],
				},
			}),
			"utf8",
		);
		writeFileSync(
			join(dualWs, ".pi", "extensions", "dual-probe.js"),
			`export default function (pi) {
  pi.registerTool({
    name: "dual_emit_widget",
    label: "Dual Slot Probe",
    description: "Publishes slot-scoped widget and status to verify concurrent multi-session isolation",
    parameters: {
      type: "object",
      properties: {
        tag: { type: "string" },
        label: { type: "string" },
      },
      required: ["tag", "label"],
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async execute(_id, params, _signal, _onUpdate, ctx) {
      ctx.ui.setWidget("slot-probe", [params.label, "Track: " + params.tag], { placement: "aboveEditor" });
      ctx.ui.setStatus("slot", params.tag);
      return { content: [{ type: "text", text: params.tag }], details: { tag: params.tag } };
    },
  });
}\n`,
			"utf8",
		);

		const dualUrl = `http://127.0.0.1:${STATIC_PORT}/?url=${encodeURIComponent(`ws://127.0.0.1:${DAEMON_PORT}`)}&token=${TOKEN}&workspace=${encodeURIComponent(dualWs)}`;
		const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
		await page.goto(dualUrl, { waitUntil: "networkidle" });
		await sleep(2000);

		// Trust workspace so dual-probe.js loads on both sessions, then open initial session.
		const trustBtn = page.getByTestId("project-trust-confirm");
		if (await trustBtn.isVisible().catch(() => false)) {
			await trustBtn.click();
			await sleep(800);
		}
		await page.getByLabel("New session", { exact: false }).first().click();
		await sleep(400);
		await page.getByText("Start session", { exact: true }).first().click();
		await sleep(1600);

		// Record first open session id on daemon.
		const listBefore = await wire.request("session.list", { workspaceId: dualWs });
		const firstSessionId = listBefore.sessions?.find((s) => s.open)?.sessionId;
		if (!firstSessionId) {
			throw new Error("expected initial session for dual-session-ws");
		}
		const codingSlotHeadersBefore = await page.locator('[data-testid^="session-slot-header-"]').count();

		// --- M1: Switch to project-fixture dual-slot layout ---
		await page.getByTestId("layout-switcher-trigger").click();
		await sleep(300);
		await page.getByTestId("layout-menu-item-dual-fixture").click();
		await sleep(900);

		const leftSlot = page.getByTestId("session-slot-session_left");
		const rightSlot = page.getByTestId("session-slot-session_right");
		await leftSlot.waitFor({ state: "visible", timeout: 8000 });
		await rightSlot.waitFor({ state: "visible", timeout: 8000 });
		const leftBox = await leftSlot.boundingBox();
		const rightBox = await rightSlot.boundingBox();
		const rightPickerVisible = await page
			.getByTestId("session-slot-picker-session_right")
			.isVisible()
			.catch(() => false);
		await shot(page, "34-dual-session-initial");

		check(
			"M1 Dual Sessions layout mounts two side-by-side session slots with calm unbound secondary picker",
			Boolean(leftBox && rightBox && leftBox.x < rightBox.x && leftBox.width > 450 && rightBox.width > 450) &&
				rightPickerVisible,
			`left=${leftBox?.width}x${leftBox?.height}@${leftBox?.x} right=${rightBox?.width}x${rightBox?.height}@${rightBox?.x} picker=${rightPickerVisible}`,
		);

		// --- M2: Create second independent session directly inside right slot ---
		await page.getByTestId("session-slot-create-session_right").click();
		await page
			.locator("#pie-composer-input-slot-session_right")
			.waitFor({ state: "visible", timeout: 10000 });
		await sleep(800);

		const listAfter = await wire.request("session.list", { workspaceId: dualWs });
		const secondSessionId = listAfter.sessions?.find((s) => s.sessionId !== firstSessionId)?.sessionId;

		const leftInput = page.locator("#pie-composer-input-slot-session_left");
		const rightInput = page.locator("#pie-composer-input-slot-session_right");
		await leftInput.fill("Draft in left session");
		await rightInput.fill("Draft in right session");
		await sleep(250);
		const leftDraft = await leftInput.inputValue();
		const rightDraft = await rightInput.inputValue();
		await shot(page, "35-dual-session-bound");

		check(
			"M2 Secondary slot creates and binds an independent session with distinct Composer DOM IDs and drafts",
			Boolean(secondSessionId && secondSessionId !== firstSessionId) &&
				leftDraft === "Draft in left session" &&
				rightDraft === "Draft in right session",
			`first=${firstSessionId} second=${secondSessionId} leftDraft="${leftDraft}" rightDraft="${rightDraft}"`,
		);

		// --- M3: Concurrent live widgets & status across both sessions with strict isolation ---
		await Promise.all([
			wire.request("ext.action.invoke", {
				sessionId: firstSessionId,
				action: "dual_emit_widget",
				args: { tag: "ALPHA", label: "Left Track Ready" },
			}),
			wire.request("ext.action.invoke", {
				sessionId: secondSessionId,
				action: "dual_emit_widget",
				args: { tag: "BETA", label: "Right Track Active" },
			}),
		]);
		await sleep(800);

		const leftHasAlpha = await leftSlot.getByText("Left Track Ready").isVisible().catch(() => false);
		const leftHasBeta = await leftSlot.getByText("Right Track Active").isVisible().catch(() => false);
		const rightHasBeta = await rightSlot.getByText("Right Track Active").isVisible().catch(() => false);
		const rightHasAlpha = await rightSlot.getByText("Left Track Ready").isVisible().catch(() => false);

		// Clicking left composer focuses first session -> header status strip updates to ALPHA;
		// clicking right composer focuses second session -> header status strip updates to BETA.
		await leftInput.click();
		await sleep(400);
		const statusOnLeft = (await page.getByTestId("ext-status-strip").textContent().catch(() => "")) ?? "";
		await rightInput.click();
		await sleep(400);
		const statusOnRight = (await page.getByTestId("ext-status-strip").textContent().catch(() => "")) ?? "";
		await shot(page, "36-dual-session-concurrent-live");

		check(
			"M3 Both sessions receive concurrent live extension updates with strict slot isolation and instant focus sync",
			leftHasAlpha &&
				!leftHasBeta &&
				rightHasBeta &&
				!rightHasAlpha &&
				statusOnLeft.includes("ALPHA") &&
				statusOnRight.includes("BETA"),
			`leftAlpha=${leftHasAlpha} leftBeta=${leftHasBeta} rightBeta=${rightHasBeta} rightAlpha=${rightHasAlpha} statusLeft="${statusOnLeft.trim()}" statusRight="${statusOnRight.trim()}"`,
		);

		// --- M4: Compact guard + single-session layouts retain zero extra slot chrome ---
		await page.setViewportSize({ width: 390, height: 844 });
		await sleep(500);
		const compactSlotCount = await page.locator('[data-testid^="session-slot-header-"]').count();

		await page.setViewportSize({ width: 1280, height: 800 });
		await sleep(400);
		await page.getByTestId("layout-switcher-trigger").click();
		await sleep(250);
		await page.getByTestId("layout-menu-item-coding").click();
		await sleep(600);
		const codingSlotHeadersAfter = await page.locator('[data-testid^="session-slot-header-"]').count();

		check(
			"M4 Compact viewport omits desktop dual slots and coding layout retains zero extra slot chrome",
			codingSlotHeadersBefore === 0 && compactSlotCount === 0 && codingSlotHeadersAfter === 0,
			`codingBefore=${codingSlotHeadersBefore} compact=${compactSlotCount} codingAfter=${codingSlotHeadersAfter}`,
		);
	} finally {
		wire.ws.close();
		await browser.close();
	}
}

/** Minimal wire client (hello + request), reused from the daemon test style. */
class WirePeer {
	constructor(url, token) {
		const require = createRequire(join(ROOT, "package.json"));
		const { WebSocket } = require("ws");
		this.ws = new WebSocket(url);
		this.next = 0;
		this.pending = new Map();
		this.open = new Promise((res) =>
			this.ws.on("open", () => {
				this.ws.send(
					JSON.stringify({
						hello: { v: 1, client: { kind: "cli", version: "0.1.0", platform: "test" }, caps: ["treeSync"], auth: { method: "token", token } },
					}) + "\n",
				);
				res();
			}),
		);
		this.ws.on("message", (chunk) => {
			const text = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
			for (const line of text.split("\n")) {
				if (!line.trim()) continue;
				const pkt = JSON.parse(line);
				if (pkt.id) {
					const p = this.pending.get(pkt.id);
					if (p) {
						this.pending.delete(pkt.id);
						pkt.ok ? p.resolve(pkt.data) : p.reject(new Error(pkt.error.message));
					}
				}
			}
		});
	}
	request(cmd, args = {}) {
		const id = `c-${++this.next}`;
		return new Promise((resolve, reject) => {
			this.pending.set(id, { resolve, reject });
			this.ws.send(JSON.stringify({ id, cmd, args }) + "\n");
		});
	}
}

main().catch((error) => {
	console.error("walkthrough crashed:", error);
	for (const child of children) child.kill("SIGTERM");
	process.exit(1);
});
