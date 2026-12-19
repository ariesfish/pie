import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { encodePiSessionDirSlug, SessionRegistry } from "../src/core/daemon.js";

describe("SessionRegistry.deleteSession", () => {
	it("deletes both in-memory empty sessions and persisted JSONL session files inside agentDir", async () => {
		const scratch = mkdtempSync(join(tmpdir(), "pie-del-test-"));
		const agentDir = join(scratch, "agent");
		const ws = join(scratch, "ws");
		mkdirSync(join(agentDir, "sessions"), { recursive: true });
		mkdirSync(ws, { recursive: true });

		try {
			const registry = new SessionRegistry({
				agentDir,
				emitToConnections: () => {},
			});

			// 1. Delete an in-memory empty session (no JSONL on disk yet)
			const host = await registry.openSession({ cwd: ws, mode: "new" });
			expect(registry.get(host.sessionId)).toBeDefined();
			const resMem = await registry.deleteSession(host.sessionId);
			expect(resMem.deleted).toBe(true);
			expect(registry.get(host.sessionId)).toBeUndefined();

			// 2. Delete a persisted JSONL session on disk
			const now = new Date().toISOString();
			const diskId = "diskdel01";
			const diskFile = join(agentDir, "sessions", `${now.replace(/[:.]/g, "-")}_${diskId}.jsonl`);
			writeFileSync(
				diskFile,
				[
					JSON.stringify({ type: "session", version: 3, id: diskId, timestamp: now, cwd: ws }),
					JSON.stringify({
						type: "message",
						id: "m1",
						parentId: null,
						timestamp: now,
						message: { role: "user", content: "hi", timestamp: Date.now() },
					}),
				].join("\n") + "\n",
			);
			expect(existsSync(diskFile)).toBe(true);
			const resDisk = await registry.deleteSession(diskId);
			expect(resDisk.deleted).toBe(true);
			expect(existsSync(diskFile)).toBe(false);

			// 3. Lists, renames, and deletes Pi CLI slug-subdirectory sessions (--<cwd>--/)
			const slugId = "slugcli01";
			const slugDir = join(agentDir, "sessions", encodePiSessionDirSlug(ws));
			mkdirSync(slugDir, { recursive: true });
			const slugFile = join(slugDir, `${now.replace(/[:.]/g, "-")}_${slugId}.jsonl`);
			writeFileSync(
				slugFile,
				[
					JSON.stringify({ type: "session", version: 3, id: slugId, timestamp: now, cwd: ws }),
					JSON.stringify({
						type: "message",
						id: "m2",
						parentId: null,
						timestamp: now,
						message: { role: "user", content: "cli history message", timestamp: Date.now() },
					}),
				].join("\n") + "\n",
			);
			const listed = await registry.listSessions(ws);
			expect(listed.some((s) => s.sessionId === slugId)).toBe(true);
			expect(await registry.renameOnDisk(slugId, "Renamed CLI session")).toBe(true);
			const renamedList = await registry.listSessions(ws);
			expect(renamedList.find((s) => s.sessionId === slugId)?.name).toBe("Renamed CLI session");
			const resSlug = await registry.deleteSession(slugId);
			expect(resSlug.deleted).toBe(true);
			expect(existsSync(slugFile)).toBe(false);

			// 4. Unknown session returns deleted: false
			const resMissing = await registry.deleteSession("non-existent-id");
			expect(resMissing.deleted).toBe(false);
		} finally {
			rmSync(scratch, { recursive: true, force: true });
		}
	});
});
