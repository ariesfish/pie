import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
	applyStoreEvent,
	collectActiveSessionSlices,
	getSessionRuntime,
	resetSessionPoolForTests,
	useConnectionStore,
} from "./connection-store";

function event(ev: string, data: unknown) {
	return { ev, seq: 1, data } as never;
}

function snapshotEvent(sessionId: string, text: string, opts?: { hasMore?: boolean; nextCursor?: string | null }) {
	return event("session.snapshot", {
		snapshot: {
			sessionId,
			workspaceId: "/repo",
			snapshotVersion: 1,
			tree: [{ id: `${sessionId}-e1`, parentId: null, type: "message" }],
			leafId: `${sessionId}-e1`,
			entries: [
				{
					id: `${sessionId}-e1`,
					parentId: null,
					timestamp: "2026-12-13T10:00:00Z",
					type: "message",
					message: { role: "user", content: text },
				},
			],
			entryWindow: {
				hasMore: opts?.hasMore ?? false,
				nextCursor: opts?.nextCursor ?? null,
			},
			state: {
				isStreaming: false,
				isCompacting: false,
				isRetrying: false,
				autoCompaction: true,
				steeringMode: "all",
				followUpMode: "all",
				pendingMessages: 0,
				messageCount: 1,
			},
			queues: { steering: [], followUp: [] },
		},
	});
}

function resetPoolStore(request = vi.fn().mockResolvedValue({})) {
	resetSessionPoolForTests();
	useConnectionStore.setState({
		conn: { request } as never,
		sessionId: null,
		sessionsById: {},
		revision: 0,
		olderHistory: { hasMore: false, cursor: null, loading: false },
		deltaText: "",
		deltaKind: null,
		streaming: false,
		queue: { steering: [], followUp: [] },
		usage: null,
		toolCalls: {},
		widgets: {},
		timeline: [],
		permissions: [],
		permissionSelection: [],
		dialogs: [],
		extStatuses: {},
		extTitle: null,
		lastNotify: null,
		pendingEditorText: null,
		error: null,
	});
	return request;
}

describe("multi-session concurrent pool (feature-multi-session-layouts/T-001)", () => {
	beforeEach(() => {
		resetPoolStore();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("acquires two sessions concurrently without detaching and deduplicates ref-counted attaches", async () => {
		const request = resetPoolStore();

		await useConnectionStore.getState().focusSession("s1");
		await useConnectionStore.getState().acquireSession("s1");
		await useConnectionStore.getState().acquireSession("s2", "/tmp/s2.jsonl");
		await useConnectionStore.getState().acquireSession("s2", "/tmp/s2.jsonl");

		const attachCalls = request.mock.calls.filter(([cmd]) => cmd === "session.attach");
		const detachCalls = request.mock.calls.filter(([cmd]) => cmd === "session.detach");
		expect(attachCalls).toEqual([
			["session.attach", { sessionId: "s1", as: "readwrite" }],
			["session.attach", { sessionId: "s2", as: "readwrite", path: "/tmp/s2.jsonl" }],
		]);
		expect(detachCalls).toEqual([]);
		expect(useConnectionStore.getState().sessionsById["s1"]?.refCount).toBe(1);
		expect(useConnectionStore.getState().sessionsById["s2"]?.refCount).toBe(2);
	});

	it("isolates snapshots, deltas, tools, widgets, permissions, and dialogs per session while dropping unsubscribed sessions", async () => {
		resetPoolStore();
		await useConnectionStore.getState().focusSession("s1");
		await useConnectionStore.getState().acquireSession("s1");
		await useConnectionStore.getState().acquireSession("s2");

		applyStoreEvent(snapshotEvent("s1", "hello from s1"));
		applyStoreEvent(snapshotEvent("s2", "hello from s2"));
		applyStoreEvent(event("session.run.started", { sessionId: "s1" }));
		applyStoreEvent(event("session.partial.delta", { sessionId: "s1", delta: "alpha", kind: "text" }));
		applyStoreEvent(event("session.run.started", { sessionId: "s2" }));
		applyStoreEvent(event("session.partial.delta", { sessionId: "s2", delta: "beta", kind: "text" }));
		applyStoreEvent(
			event("session.tool.started", { sessionId: "s2", toolCallId: "tc-2", toolName: "bash" }),
		);
		applyStoreEvent(
			event("session.ext.widget", { sessionId: "s2", key: "plan", lines: ["Step 1"] }),
		);
		applyStoreEvent(
			event("session.permission.request", {
				sessionId: "s2",
				requestId: "perm-s2",
				toolName: "bash",
				argsPreview: { cmd: "ls" },
				reason: "Inspect",
				timeoutMs: 10_000,
			}),
		);
		applyStoreEvent(
			event("session.ext.dialog", {
				sessionId: "s2",
				requestId: "dlg-s2",
				kind: "confirm",
				confirm: { title: "Continue?", message: "Slot 2" },
			}),
		);

		// Unsubscribed s3 must still be ignored.
		applyStoreEvent(event("session.partial.delta", { sessionId: "s3", delta: "nope", kind: "text" }));
		applyStoreEvent(
			event("session.permission.request", {
				sessionId: "s3",
				requestId: "perm-s3",
				toolName: "bash",
				argsPreview: {},
				reason: "Ignored",
				timeoutMs: 10_000,
			}),
		);

		const st = useConnectionStore.getState();
		// Top-level mirrors focused s1 only.
		expect(st.sessionId).toBe("s1");
		expect(st.deltaText).toBe("alpha");
		expect(st.permissions).toEqual([]);
		expect(st.toolCalls).toEqual({});
		expect(st.widgets).toEqual({});
		expect(st.dialogs).toEqual([]);

		// s2 slice holds its own isolated state.
		const s2 = getSessionRuntime(st, "s2");
		expect(s2.streaming).toBe(true);
		expect(s2.deltaText).toBe("beta");
		expect(s2.toolCalls["tc-2"]?.toolName).toBe("bash");
		expect(s2.widgets["s2:plan"]?.lines).toEqual(["Step 1"]);
		expect(s2.permissions.map((p) => p.requestId)).toEqual(["perm-s2"]);
		expect(s2.dialogs.map((d) => d.requestId)).toEqual(["dlg-s2"]);

		// Unsubscribed s3 was never added to the pool.
		expect(st.sessionsById["s3"]).toBeUndefined();
		expect(collectActiveSessionSlices(st).map((s) => s.sessionId)).toEqual(["s1", "s2"]);
	});

	it("switches focus between mounted slots instantaneously without detaching or re-attaching", async () => {
		const request = resetPoolStore();
		await useConnectionStore.getState().focusSession("s1");
		await useConnectionStore.getState().acquireSession("s1");
		await useConnectionStore.getState().acquireSession("s2");

		applyStoreEvent(event("session.partial.delta", { sessionId: "s1", delta: "one", kind: "text" }));
		applyStoreEvent(event("session.partial.delta", { sessionId: "s2", delta: "two", kind: "text" }));

		request.mockClear();
		await useConnectionStore.getState().focusSession("s2");

		expect(request).not.toHaveBeenCalled();
		expect(useConnectionStore.getState().sessionId).toBe("s2");
		expect(useConnectionStore.getState().deltaText).toBe("two");

		// Background s1 continues accumulating deltas while unfocused.
		applyStoreEvent(event("session.partial.delta", { sessionId: "s1", delta: "!", kind: "text" }));
		expect(useConnectionStore.getState().deltaText).toBe("two");
		expect(getSessionRuntime(useConnectionStore.getState(), "s1").deltaText).toBe("one!");

		// Focusing back to s1 immediately projects the accumulated delta.
		await useConnectionStore.getState().focusSession("s1");
		expect(useConnectionStore.getState().deltaText).toBe("one!");
	});

	it("routes prompts, aborts, permissions, dialogs, and older history to explicit targetSessionId", async () => {
		const request = resetPoolStore(
			vi.fn().mockImplementation(async (cmd: string) => {
				if (cmd === "session.prompt") return { disposition: "queued" };
				if (cmd === "session.entries") {
					return {
						entries: [
							{
								id: "s2-e0",
								parentId: null,
								timestamp: "2026-12-13T09:59:00Z",
								type: "message",
								message: { role: "user", content: "older" },
							},
						],
						leafId: "s2-e1",
						hasMore: false,
						nextCursor: null,
					};
				}
				return {};
			}),
		);

		await useConnectionStore.getState().focusSession("s1");
		await useConnectionStore.getState().acquireSession("s1");
		await useConnectionStore.getState().acquireSession("s2");
		applyStoreEvent(snapshotEvent("s2", "recent", { hasMore: true, nextCursor: "s2-e1" }));
		applyStoreEvent(
			event("session.permission.request", {
				sessionId: "s2",
				requestId: "perm-bg",
				toolName: "write",
				argsPreview: {},
				reason: "Write file",
				timeoutMs: 10_000,
			}),
		);
		applyStoreEvent(
			event("session.ext.dialog", {
				sessionId: "s2",
				requestId: "dlg-bg",
				kind: "confirm",
				confirm: { title: "Proceed?" },
			}),
		);

		const disp = await useConnectionStore.getState().sendPrompt("hi slot 2", "auto", undefined, "s2");
		expect(disp).toBe("queued");
		expect(request).toHaveBeenCalledWith("session.prompt", {
			sessionId: "s2",
			message: "hi slot 2",
			images: undefined,
			delivery: "auto",
		});

		await useConnectionStore.getState().abortRun("s2");
		expect(request).toHaveBeenCalledWith("session.abort", { sessionId: "s2" });

		const loaded = await useConnectionStore.getState().loadOlderEntries("s2");
		expect(loaded).toBe(true);
		expect(request).toHaveBeenCalledWith("session.entries", {
			sessionId: "s2",
			before: "s2-e1",
			limit: 100,
		});
		expect(getSessionRuntime(useConnectionStore.getState(), "s2").olderHistory.hasMore).toBe(false);

		// Respond to unfocused s2's permission and dialog cleanly.
		await useConnectionStore.getState().respondPermission("perm-bg", "allow");
		expect(request).toHaveBeenCalledWith("permission.respond", {
			requestId: "perm-bg",
			decision: "allow",
		});
		expect(getSessionRuntime(useConnectionStore.getState(), "s2").permissions).toEqual([]);

		await useConnectionStore.getState().respondDialog("dlg-bg", { confirmed: true });
		expect(request).toHaveBeenCalledWith("ext.dialog.respond", {
			requestId: "dlg-bg",
			confirmed: true,
		});
		expect(getSessionRuntime(useConnectionStore.getState(), "s2").dialogs).toEqual([]);
	});

	it("releases and detaches only when refCount hits 0 and the session is unfocused", async () => {
		const request = resetPoolStore();
		await useConnectionStore.getState().focusSession("s1");
		await useConnectionStore.getState().acquireSession("s1");
		await useConnectionStore.getState().acquireSession("s2");
		await useConnectionStore.getState().acquireSession("s2");
		request.mockClear();

		// First release drops refCount 2 -> 1: still attached.
		await useConnectionStore.getState().releaseSession("s2");
		expect(request).not.toHaveBeenCalled();
		expect(useConnectionStore.getState().sessionsById["s2"]?.refCount).toBe(1);

		// Second release drops refCount 1 -> 0 while unfocused: detaches s2!
		await useConnectionStore.getState().releaseSession("s2");
		expect(request).toHaveBeenCalledWith("session.detach", { sessionId: "s2" });
		expect(useConnectionStore.getState().sessionsById["s2"]).toBeUndefined();

		// Releasing focused s1 drops refCount 1 -> 0 but keeps it attached because it's focused.
		request.mockClear();
		await useConnectionStore.getState().releaseSession("s1");
		expect(request).not.toHaveBeenCalled();
		expect(useConnectionStore.getState().sessionId).toBe("s1");
	});

	it("creates an independent background session via createSession({ focus: false }) without detaching active slots", async () => {
		const request = resetPoolStore(
			vi.fn().mockImplementation(async (cmd: string) => {
				if (cmd === "session.create") return { sessionId: "s-new" };
				return {};
			}),
		);
		await useConnectionStore.getState().focusSession("s1");
		await useConnectionStore.getState().acquireSession("s1");
		request.mockClear();

		const createdId = await useConnectionStore.getState().createSession("/repo", { focus: false });
		expect(createdId).toBe("s-new");
		expect(useConnectionStore.getState().sessionId).toBe("s1");
		expect(useConnectionStore.getState().sessionsById["s-new"]?.attached).toBe(true);
		expect(request.mock.calls.map(([cmd]) => cmd)).toEqual([
			"workspace.open",
			"session.create",
			"session.attach",
		]);
	});
});
