import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EventEnvelope, SessionSnapshot } from "@pie/protocol";
import { useSessionStore } from "./session-store";

type RequestFn = (cmd: string, args: unknown) => Promise<unknown>;

function makeSnapshot(sessionId: string, workspaceId: string, text: string): SessionSnapshot {
	return {
		sessionId,
		workspaceId,
		snapshotVersion: 1,
		tree: [
			{ id: "e1", parentId: null, type: "message", role: "user", preview: text },
		],
		leafId: "e1",
		entries: [
			{
				id: "e1",
				parentId: null,
				timestamp: "2026-01-01T00:00:00.000Z",
				type: "message",
				message: { role: "user", content: text },
			},
		],
		state: {
			isStreaming: false,
			isCompacting: false,
			isRetrying: false,
			autoCompaction: true,
			steeringMode: "one-at-a-time",
			followUpMode: "one-at-a-time",
			pendingMessages: 0,
			messageCount: 1,
			thinkingLevel: "medium",
		},
		queues: { steering: [], followUp: [] },
	};
}

function createFakeConn(onRequest: RequestFn) {
	return {
		request: vi.fn((cmd: string, args: unknown) => onRequest(cmd, args)),
	};
}

describe("@pie/web session-store strict detach/attach, event isolation, and permission batching", () => {
	beforeEach(() => {
		useSessionStore.getState().reset();
	});

	it("strictly detaches previous session before attaching next and isolates cross-session deltas", async () => {
		const calls: string[] = [];
		const conn = createFakeConn(async (cmd, args) => {
			calls.push(`${cmd}:${(args as { sessionId?: string }).sessionId ?? ""}`);
			if (cmd === "session.attach") {
				const { sessionId } = args as { sessionId: string };
				return { sessionId, presentation: "readwrite", leafId: "e1", runState: "idle" };
			}
			if (cmd === "session.stats") {
				const { sessionId } = args as { sessionId: string };
				return {
					sessionId,
					userMessages: 1,
					assistantMessages: 0,
					toolCalls: 0,
					toolResults: 0,
					totalMessages: 1,
					tokens: { input: 100, output: 20, cacheRead: 10, cacheWrite: 0 },
				};
			}
			return {};
		});

		const store = useSessionStore.getState();
		await store.attachSession(conn as never, { sessionId: "s-1", workspaceId: "/ws/a" });
		store.handleEvent({
			ev: "session.snapshot",
			seq: 1,
			data: { snapshot: makeSnapshot("s-1", "/ws/a", "hello from s1") },
		} as EventEnvelope);

		// Receive streaming delta for s-1 and stale delta for s-2 (must be ignored).
		store.handleEvent({
			ev: "session.partial.delta",
			seq: 2,
			data: { sessionId: "s-1", kind: "text", contentIndex: 0, delta: "chunk-1" },
		} as EventEnvelope);
		store.handleEvent({
			ev: "session.partial.delta",
			seq: 3,
			data: { sessionId: "s-2", kind: "text", contentIndex: 0, delta: "LEAKED-FROM-S2" },
		} as EventEnvelope);

		expect(useSessionStore.getState().streamingText).toBe("chunk-1");

		// Switch to s-2 -> must detach s-1 BEFORE attaching s-2 and wipe streaming buffers.
		await store.attachSession(conn as never, { sessionId: "s-2", workspaceId: "/ws/b" });

		const detachIdx = calls.indexOf("session.detach:s-1");
		const attach2Idx = calls.indexOf("session.attach:s-2");
		expect(detachIdx).toBeGreaterThan(-1);
		expect(attach2Idx).toBeGreaterThan(detachIdx);
		expect(useSessionStore.getState().streamingText).toBe("");
		expect(useSessionStore.getState().activeSessionId).toBe("s-2");

		// Late event from s-1 after switch must not pollute s-2.
		store.handleEvent({
			ev: "session.partial.delta",
			seq: 4,
			data: { sessionId: "s-1", kind: "text", contentIndex: 0, delta: "LATE-S1" },
		} as EventEnvelope);
		expect(useSessionStore.getState().streamingText).toBe("");
	});

	it("handles single and batch permission settlement and tracks background status dots", async () => {
		const calls: Array<{ cmd: string; args: unknown }> = [];
		const conn = createFakeConn(async (cmd, args) => {
			calls.push({ cmd, args });
			if (cmd === "session.attach") {
				return { sessionId: "s-1", presentation: "readwrite", leafId: "e1", runState: "idle" };
			}
			if (cmd === "permission.respondMany") {
				const { requestIds } = args as { requestIds: string[] };
				return { settled: requestIds, unknown: [] };
			}
			return {};
		});

		const store = useSessionStore.getState();
		await store.attachSession(conn as never, { sessionId: "s-1", workspaceId: "/ws/a" });

		// Two pending permissions on active session s-1, plus one on background s-bg.
		store.handleEvent({
			ev: "session.permission.request",
			seq: 10,
			data: {
				sessionId: "s-1",
				requestId: "p-1",
				toolName: "bash",
				argsPreview: { command: "rm -rf build" },
				reason: "Destructive command",
				timeoutMs: 60_000,
			},
		} as EventEnvelope);
		store.handleEvent({
			ev: "session.permission.request",
			seq: 11,
			data: {
				sessionId: "s-1",
				requestId: "p-2",
				toolName: "write",
				argsPreview: { path: "foo.ts" },
				reason: "File write",
				timeoutMs: 60_000,
			},
		} as EventEnvelope);
		store.handleEvent({
			ev: "session.permission.request",
			seq: 12,
			data: {
				sessionId: "s-bg",
				requestId: "p-bg",
				toolName: "bash",
				argsPreview: { command: "npm test" },
				reason: "Background approval",
				timeoutMs: 60_000,
			},
		} as EventEnvelope);

		// Active session sees only its own two permissions; background status dot becomes "pending".
		expect(useSessionStore.getState().permissions.map((p) => p.requestId)).toEqual(["p-1", "p-2"]);
		expect(useSessionStore.getState().sessionStatuses["s-bg"]).toBe("pending");

		// Batch settle all permissions on active session.
		await store.respondAllPermissions(conn as never, "allow");
		expect(calls.some((c) => c.cmd === "permission.respondMany")).toBe(true);
		expect(useSessionStore.getState().permissions).toHaveLength(0);

		// Settling background permission restores idle status.
		store.handleEvent({
			ev: "session.permission.settled",
			seq: 13,
			data: { sessionId: "s-bg", requestId: "p-bg", source: "user" },
		} as EventEnvelope);
		expect(useSessionStore.getState().sessionStatuses["s-bg"]).toBe("idle");
		expect(useSessionStore.getState().sessionStatuses["s-1"]).toBe("idle");
	});

	it("deduplicates concurrent attach calls for the same session and resets model/thinking across switches", async () => {
		let attachCount = 0;
		const conn = createFakeConn(async (cmd, args) => {
			if (cmd === "session.attach") {
				attachCount += 1;
				await new Promise((r) => setTimeout(r, 15));
				return {
					sessionId: (args as { sessionId: string }).sessionId,
					presentation: "readwrite",
					leafId: null,
					runState: "idle",
				};
			}
			return {};
		});

		const store = useSessionStore.getState();
		const [ok1, ok2] = await Promise.all([
			store.attachSession(conn as never, { sessionId: "s-new", workspaceId: "/ws/a" }),
			store.attachSession(conn as never, { sessionId: "s-new", workspaceId: "/ws/a" }),
		]);
		expect(ok1).toBe(true);
		expect(ok2).toBe(true);
		expect(attachCount).toBe(1);

		useSessionStore.setState({
			model: { provider: "anthropic", id: "claude-sonnet-4" },
			thinkingLevel: "high",
		});
		await store.attachSession(conn as never, { sessionId: "s-other", workspaceId: "/ws/b" });
		expect(useSessionStore.getState().model).toBeNull();
		expect(useSessionStore.getState().thinkingLevel).toBe("off");
	});

	it("never resurrects an already-committed turn into liveAssistantFallback during multi-turn tool loops", async () => {
		const conn = createFakeConn(async (cmd) => {
			if (cmd === "session.attach") {
				return { sessionId: "s-loop", presentation: "readwrite", leafId: "e1", runState: "idle" };
			}
			if (cmd === "session.stats") {
				return {
					sessionId: "s-loop",
					userMessages: 1,
					assistantMessages: 1,
					toolCalls: 1,
					toolResults: 1,
					totalMessages: 3,
					tokens: { input: 100, output: 20, cacheRead: 0, cacheWrite: 0 },
				};
			}
			return {};
		});

		const store = useSessionStore.getState();
		await store.attachSession(conn as never, { sessionId: "s-loop", workspaceId: "/ws/a" });
		store.handleEvent({
			ev: "session.snapshot",
			seq: 1,
			data: { snapshot: makeSnapshot("s-loop", "/ws/a", "Run two tool steps") },
		} as EventEnvelope);

		const turn1Msg = {
			role: "assistant",
			timestamp: 1_700_000_000_001,
			content: [
				{ type: "thinking", thinking: "Step 1 reasoning" },
				{ type: "toolCall", id: "tc-1", name: "read", arguments: { path: "a.ts" } },
			],
		};

		// Turn 1: message_end -> entry_appended -> tool exec -> turn_end
		store.handleEvent({
			ev: "session.message.ended",
			seq: 2,
			data: { sessionId: "s-loop", message: turn1Msg },
		} as EventEnvelope);
		expect(useSessionStore.getState().liveAssistantFallback).toBeTruthy();

		store.handleEvent({
			ev: "session.entry.appended",
			seq: 3,
			data: {
				sessionId: "s-loop",
				leafId: "e2",
				entry: {
					id: "e2",
					parentId: "e1",
					timestamp: "2026-01-01T00:00:01.000Z",
					type: "message",
					message: turn1Msg,
				},
			},
		} as EventEnvelope);
		expect(useSessionStore.getState().liveAssistantFallback).toBeNull();

		// Turn 1 ends: turn.ended carries turn1Msg again -> MUST NOT resurrect liveAssistantFallback!
		store.handleEvent({
			ev: "session.turn.ended",
			seq: 4,
			data: { sessionId: "s-loop", message: turn1Msg, toolResults: [] },
		} as EventEnvelope);
		expect(useSessionStore.getState().liveAssistantFallback).toBeNull();

		// Turn 2 starts & streams new reasoning -> liveAssistantFallback stays null.
		store.handleEvent({
			ev: "session.turn.started",
			seq: 5,
			data: { sessionId: "s-loop" },
		} as EventEnvelope);
		store.handleEvent({
			ev: "session.partial.delta",
			seq: 6,
			data: { sessionId: "s-loop", kind: "thinking", contentIndex: 0, delta: "Step 2 reasoning" },
		} as EventEnvelope);
		expect(useSessionStore.getState().liveAssistantFallback).toBeNull();
		expect(useSessionStore.getState().streamingThinking).toBe("Step 2 reasoning");
	});
});
