/**
 * Smoke the packaged app: locate the built .app binary, run:
 *   1. PIE_SMOKE=1    — sidecar + daemon demo page check
 *   2. PIE_SMOKE_UI=1 — real Electron BrowserWindow on pie-app://app/ switching
 *      to `assistant`, proving cross-origin http://127.0.0.1 Mod iframe mount,
 *      pie Bridge init + CSS variables, and HTTP Range 206 media streaming.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function makeMinimalWavBuffer() {
	const sampleRate = 8000;
	const numSamples = 800;
	const dataSize = numSamples * 2;
	const buf = Buffer.alloc(44 + dataSize);
	buf.write("RIFF", 0);
	buf.writeUInt32LE(36 + dataSize, 4);
	buf.write("WAVE", 8);
	buf.write("fmt ", 12);
	buf.writeUInt32LE(16, 16);
	buf.writeUInt16LE(1, 20);
	buf.writeUInt16LE(1, 22);
	buf.writeUInt32LE(sampleRate, 24);
	buf.writeUInt32LE(sampleRate * 2, 28);
	buf.writeUInt16LE(2, 32);
	buf.writeUInt16LE(16, 34);
	buf.write("data", 36);
	buf.writeUInt32LE(dataSize, 40);
	return buf;
}

const outDir = join(import.meta.dirname, "..", "dist-out");
let binary = null;

for (const sub of ["", "mac-arm64", "mac", "mac-universal"]) {
	const dir = join(outDir, sub);
	if (!existsSync(dir)) continue;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (!entry.isDirectory() || !entry.name.endsWith(".app")) continue;
		const cand = join(dir, entry.name, "Contents", "MacOS", "Pie");
		if (existsSync(cand)) binary = cand;
	}
}
if (!binary && process.platform === "linux") {
	const candidate = join(outDir, "linux-unpacked", "pie");
	if (existsSync(candidate)) binary = candidate;
}
if (!binary) {
	console.error("[pack:smoke] no packaged app found under dist-out — run `npm run pack` first");
	process.exit(1);
}

const scratch = mkdtempSync(join(tmpdir(), "pie-pack-smoke-"));
const agentDir = join(scratch, "agent");
const workspace = join(scratch, "workspace");
mkdirSync(agentDir, { recursive: true });
mkdirSync(workspace, { recursive: true });
writeFileSync(join(workspace, "voice-note.wav"), makeMinimalWavBuffer());

const extraArgs = process.platform === "linux" ? ["--no-sandbox"] : [];
try {
	console.log(`[pack:smoke] 1/2 booting ${binary} (PIE_SMOKE=1)`);
	const res1 = spawnSync(binary, extraArgs, {
		env: {
			...process.env,
			PIE_SMOKE: "1",
			PIE_AGENT_DIR: agentDir,
			ELECTRON_ENABLE_LOGGING: "1",
		},
		stdio: "inherit",
		timeout: 120_000,
	});
	if (res1.status !== 0) {
		console.error(`[pack:smoke] PIE_SMOKE FAILED exit=${res1.status}`);
		process.exit(1);
	}

	console.log(`[pack:smoke] 2/2 booting ${binary} (PIE_SMOKE_UI=1)`);
	const res2 = spawnSync(binary, extraArgs, {
		env: {
			...process.env,
			PIE_SMOKE_UI: "1",
			PIE_AGENT_DIR: agentDir,
			PIE_WORKSPACE: workspace,
			ELECTRON_ENABLE_LOGGING: "1",
		},
		stdio: "inherit",
		timeout: 120_000,
	});
	if (res2.status !== 0) {
		console.error(`[pack:smoke] PIE_SMOKE_UI FAILED exit=${res2.status}`);
		process.exit(1);
	}

	console.log("[pack:smoke] OK (sidecar + packaged pie-app:// cross-origin Mod UI)");
	process.exit(0);
} finally {
	rmSync(scratch, { recursive: true, force: true });
}
