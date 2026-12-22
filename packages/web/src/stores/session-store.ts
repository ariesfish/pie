import { create } from "zustand";
import { SessionTreeStore, type PieConnection } from "@pie/client";
import {
	isMessageEntry,
	type AssistantMessage,
	type ContextUsage,
	type EntryId,
	type EventEnvelope,
	type ExtDialogData,
	type ModelRef,
	type PermissionRequestData,
	type SessionEntry,
	type ThinkingLevel,
	type TreeNodeMeta,
} from "@pie/protocol";

export type SessionDotStatus = "idle" | "running" | "pending";
export type LivePhase = "idle" | "submitting" | "thinking" | "tool" | "responding";

export interface LiveToolState {
	toolCallId: string;
	toolName: string;
	args: Record<string, unknown>;
	status: "running" | "ok" | "error";
	startedAt: number;
	durationMs?: number;
	partialOutput: string;
	result?: unknown;
	parentToolCallId?: string;
	nestedCalls?: unknown;
}

export interface SessionStatsSnapshot {
	userMessages: number;
	assistantMessages: number;
	toolCalls: number;
	toolResults: number;
	totalMessages: number;
	tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
	contextUsage?: ContextUsage;
}

export interface AttachSessionTarget {
	sessionId: string;
	workspaceId: string;
	path?: string;
}

let attachSeq = 0;
let attachedConn: PieConnection | null = null;
let inFlightAttach: {
	conn: PieConnection;
	sessionId: string;
	promise: Promise<boolean>;
} | null = null;
let treeStore = new SessionTreeStore();
const pendingPermissionsBySession = new Map<string, Set<string>>();

function makeBlankActiveSession() {
	return {
		loading: false,
		entries: [] as SessionEntry[],
		tree: [] as TreeNodeMeta[],
		leafId: null as EntryId | null,
		hasMoreEntries: false,
		nextCursor: null as EntryId | null,
		isStreaming: false,
		isCompacting: false,
		isRetrying: false,
		livePhase: "idle" as LivePhase,
		streamStartedAt: null as number | null,
		pendingUserMessage: null as string | null,
		liveAssistantFallback: null as AssistantMessage | null,
		model: null as ModelRef | null,
		thinkingLevel: "off" as ThinkingLevel,
		queues: { steering: [] as string[], followUp: [] as string[] },
		contextUsage: null as ContextUsage | null,
		stats: null as SessionStatsSnapshot | null,
		streamingText: "",
		streamingThinking: "",
		activeTools: {} as Record<string, LiveToolState>,
		permissions: [] as PermissionRequestData[],
		extDialog: null as ExtDialogData | null,
		retryInfo: null as { attempt: number; maxAttempts: number; errorMessage: string } | null,
		sessionError: null as string | null,
		statusNotice: null as string | null,
	};
}

function computeDotStatus(sessionId: string, isStreaming: boolean): SessionDotStatus {
	const pending = pendingPermissionsBySession.get(sessionId);
	if (pending && pending.size > 0) return "pending";
	return isStreaming ? "running" : "idle";
}

function isAssistantMessageObj(val: unknown): val is AssistantMessage {
	return Boolean(
		val &&
			typeof val === "object" &&
			(val as { role?: unknown }).role === "assistant" &&
			Array.isArray((val as { content?: unknown }).content),
	);
}

/**
 * Check whether an assistant message from `session.message.ended` / `session.turn.ended`
 * has already been committed into `entries` via `session.entry.appended`, preventing
 * a stale duplicate `liveAssistantFallback` from rendering underneath subsequent turns.
 */
function isAssistantAlreadyCommitted(
	entries: readonly SessionEntry[],
	msg: AssistantMessage,
): boolean {
	for (let i = entries.length - 1; i >= 0; i -= 1) {
		const entry = entries[i]!;
		if (!isMessageEntry(entry) || entry.message.role !== "assistant") continue;
		const committed = entry.message as AssistantMessage;
		if (
			typeof msg.timestamp === "number" &&
			typeof committed.timestamp === "number" &&
			msg.timestamp === committed.timestamp
		) {
			return true;
		}
		if (JSON.stringify(committed.content ?? []) === JSON.stringify(msg.content ?? [])) {
			return true;
		}
		// Only compare against the most recent committed assistant message.
		return false;
	}
	return false;
}

interface SessionState {
	activeSessionId: string | null;
	activeWorkspaceId: string | null;
	loading: boolean;
	entries: SessionEntry[];
	tree: TreeNodeMeta[];
	leafId: EntryId | null;
	hasMoreEntries: boolean;
	nextCursor: EntryId | null;
	isStreaming: boolean;
	isCompacting: boolean;
	isRetrying: boolean;
	livePhase: LivePhase;
	streamStartedAt: number | null;
	pendingUserMessage: string | null;
	liveAssistantFallback: AssistantMessage | null;
	retryInfo: { attempt: number; maxAttempts: number; errorMessage: string } | null;
	model: ModelRef | null;
	thinkingLevel: ThinkingLevel;
	queues: { steering: string[]; followUp: string[] };
	contextUsage: ContextUsage | null;
	stats: SessionStatsSnapshot | null;

	streamingText: string;
	streamingThinking: string;
	activeTools: Record<string, LiveToolState>;
	permissions: PermissionRequestData[];
	extDialog: ExtDialogData | null;
	sessionError: string | null;
	statusNotice: string | null;

	sessionStatuses: Record<string, SessionDotStatus>;

	attachSession: (conn: PieConnection, target: AttachSessionTarget) => Promise<boolean>;
	detachCurrent: (conn: PieConnection | null) => Promise<void>;
	handleEvent: (ev: EventEnvelope, conn?: PieConnection) => void;
	resyncActiveSession: (conn: PieConnection, sessionId: string) => Promise<void>;
	sendPrompt: (
		conn: PieConnection,
		message: string,
		images?: Array<{ data: string; mimeType: string }>,
	) => Promise<void>;
	sendSteer: (
		conn: PieConnection,
		message: string,
		images?: Array<{ data: string; mimeType: string }>,
	) => Promise<void>;
	sendFollowUp: (
		conn: PieConnection,
		message: string,
		images?: Array<{ data: string; mimeType: string }>,
	) => Promise<void>;
	abortRun: (conn: PieConnection) => Promise<void>;
	clearQueues: (conn: PieConnection) => Promise<void>;
	setModel: (conn: PieConnection, model: ModelRef) => Promise<void>;
	setThinkingLevel: (conn: PieConnection, level: ThinkingLevel) => Promise<void>;
	respondPermission: (
		conn: PieConnection,
		requestId: string,
		decision: "allow" | "allowSession" | "deny",
	) => Promise<void>;
	respondAllPermissions: (
		conn: PieConnection,
		decision: "allow" | "allowSession" | "deny",
	) => Promise<void>;
	respondExtDialog: (
		conn: PieConnection,
		payload: { requestId: string; value?: string; confirmed?: boolean; cancelled?: boolean },
	) => Promise<void>;
	refreshStats: (conn: PieConnection) => Promise<void>;
	loadOlderEntries: (conn: PieConnection) => Promise<void>;
	setStatusNotice: (msg: string | null) => void;
	reset: () => void;
}

export const useSessionStore = create<SessionState>((set, get) => ({
	activeSessionId: null,
	activeWorkspaceId: null,
	...makeBlankActiveSession(),
	sessionStatuses: {},

	async attachSession(conn, target) {
		if (
			inFlightAttach &&
			inFlightAttach.conn === conn &&
			inFlightAttach.sessionId === target.sessionId
		) {
			return inFlightAttach.promise;
		}

		const prevSessionId = get().activeSessionId;
		if (prevSessionId === target.sessionId && attachedConn === conn && !get().loading) {
			return true;
		}

		const seq = ++attachSeq;

		const run = async (): Promise<boolean> => {
			if (prevSessionId && prevSessionId !== target.sessionId) {
				try {
					await conn.request("session.detach", { sessionId: prevSessionId });
				} catch {
					// Best-effort detach if previous session already closed.
				}
			}

			if (seq !== attachSeq) return false;

			treeStore = new SessionTreeStore();
			attachedConn = conn;
			set({
				activeSessionId: target.sessionId,
				activeWorkspaceId: target.workspaceId,
				...makeBlankActiveSession(),
				loading: true,
			});

			try {
				const res = await conn.request("session.attach", {
					sessionId: target.sessionId,
					path: target.path,
					as: "readwrite",
				});
				if (seq !== attachSeq) {
					void conn.request("session.detach", { sessionId: target.sessionId }).catch(() => {});
					return false;
				}
				const streaming = res.runState === "streaming";
				set((s) => ({
					loading: false,
					isStreaming: streaming,
					isCompacting: res.runState === "compacting",
					isRetrying: res.runState === "retrying",
					livePhase: streaming ? "thinking" : "idle",
					streamStartedAt: streaming ? (s.streamStartedAt ?? Date.now()) : null,
					sessionStatuses: {
						...s.sessionStatuses,
						[target.sessionId]: computeDotStatus(target.sessionId, streaming),
					},
				}));
				void get().refreshStats(conn);
				return true;
			} catch (err) {
				if (seq !== attachSeq) return false;
				attachedConn = null;
				set({
					loading: false,
					sessionError: err instanceof Error ? err.message : String(err),
				});
				return false;
			} finally {
				if (inFlightAttach?.promise === promise) {
					inFlightAttach = null;
				}
			}
		};

		const promise = run();
		inFlightAttach = { conn, sessionId: target.sessionId, promise };
		return promise;
	},

	async detachCurrent(conn) {
		attachSeq += 1;
		inFlightAttach = null;
		attachedConn = null;
		treeStore = new SessionTreeStore();
		const prev = get().activeSessionId;
		set({
			activeSessionId: null,
			activeWorkspaceId: null,
			...makeBlankActiveSession(),
		});
		if (conn && prev) {
			try {
				await conn.request("session.detach", { sessionId: prev });
			} catch {
				// Best-effort detach.
			}
		}
	},

	async resyncActiveSession(conn, sessionId) {
		if (get().activeSessionId !== sessionId) return;
		try {
			const [treeRes, entriesRes] = await Promise.all([
				conn.request("session.tree", { sessionId }),
				conn.request("session.entries", { sessionId, limit: 200 }),
			]);
			if (get().activeSessionId !== sessionId) return;
			const cur = get();
			treeStore.applySnapshot({
				sessionId,
				workspaceId: cur.activeWorkspaceId ?? "",
				snapshotVersion: 1,
				tree: treeRes.tree,
				leafId: entriesRes.leafId || treeRes.leafId,
				entries: entriesRes.entries,
				entryWindow: { hasMore: entriesRes.hasMore, nextCursor: entriesRes.nextCursor },
				state: {
					model: cur.model ?? undefined,
					thinkingLevel: cur.thinkingLevel,
					isStreaming: cur.isStreaming,
					isCompacting: cur.isCompacting,
					isRetrying: cur.isRetrying,
					autoCompaction: true,
					steeringMode: "one-at-a-time",
					followUpMode: "one-at-a-time",
					pendingMessages: 0,
					messageCount: entriesRes.entries.length,
				},
				queues: cur.queues,
				contextUsage: cur.contextUsage ?? undefined,
			});
			set({
				entries: treeStore.timeline(),
				tree: treeStore.treeNodes(),
				leafId: treeStore.currentLeafId,
				hasMoreEntries: treeStore.hasOlderEntries,
				nextCursor: treeStore.olderCursor,
				pendingUserMessage: null,
				liveAssistantFallback: null,
			});
		} catch {
			// Best-effort resync.
		}
	},

	handleEvent(ev, conn) {
		const activeId = get().activeSessionId;
		const effectiveConn = conn ?? attachedConn;

		if (ev.ev === "session.state.changed") {
			const { sessionId, isStreaming, isCompacting, isRetrying } = ev.data;
			const nextDot = computeDotStatus(sessionId, isStreaming);
			set((s) => ({
				sessionStatuses: { ...s.sessionStatuses, [sessionId]: nextDot },
				...(sessionId === activeId
					? {
							isStreaming,
							isCompacting,
							isRetrying,
							livePhase: isStreaming
								? s.livePhase === "idle"
									? "thinking"
									: s.livePhase
								: "idle",
							streamStartedAt: isStreaming ? (s.streamStartedAt ?? Date.now()) : null,
						}
					: {}),
			}));
			return;
		}

		if (ev.ev === "session.permission.request") {
			const req = ev.data;
			let bucket = pendingPermissionsBySession.get(req.sessionId);
			if (!bucket) {
				bucket = new Set();
				pendingPermissionsBySession.set(req.sessionId, bucket);
			}
			bucket.add(req.requestId);
			set((s) => ({
				sessionStatuses: { ...s.sessionStatuses, [req.sessionId]: "pending" },
				...(req.sessionId === activeId
					? {
							permissions: s.permissions.some((p) => p.requestId === req.requestId)
								? s.permissions
								: [...s.permissions, req],
						}
					: {}),
			}));
			return;
		}

		if (ev.ev === "session.permission.settled") {
			const { sessionId, requestId } = ev.data;
			const bucket = pendingPermissionsBySession.get(sessionId);
			bucket?.delete(requestId);
			set((s) => {
				const running =
					sessionId === activeId ? s.isStreaming : s.sessionStatuses[sessionId] === "running";
				return {
					sessionStatuses: {
						...s.sessionStatuses,
						[sessionId]: computeDotStatus(sessionId, running),
					},
					...(sessionId === activeId
						? { permissions: s.permissions.filter((p) => p.requestId !== requestId) }
						: {}),
				};
			});
			return;
		}

		if (ev.ev === "session.snapshot") {
			const snap = ev.data.snapshot;
			if (snap.sessionId !== activeId) return;
			treeStore.applySnapshot(snap);
			set((s) => ({
				loading: false,
				entries: treeStore.timeline(),
				tree: treeStore.treeNodes(),
				leafId: treeStore.currentLeafId,
				hasMoreEntries: treeStore.hasOlderEntries,
				nextCursor: treeStore.olderCursor,
				isStreaming: snap.state.isStreaming,
				isCompacting: snap.state.isCompacting,
				isRetrying: snap.state.isRetrying,
				livePhase: snap.state.isStreaming ? "thinking" : "idle",
				streamStartedAt: snap.state.isStreaming ? (s.streamStartedAt ?? Date.now()) : null,
				pendingUserMessage: null,
				liveAssistantFallback: null,
				model: snap.state.model ?? s.model,
				thinkingLevel: snap.state.thinkingLevel ?? "off",
				queues: {
					steering: [...snap.queues.steering],
					followUp: [...snap.queues.followUp],
				},
				contextUsage: snap.contextUsage ?? s.contextUsage,
				sessionStatuses: {
					...s.sessionStatuses,
					[snap.sessionId]: computeDotStatus(snap.sessionId, snap.state.isStreaming),
				},
			}));
			return;
		}

		const eventSessionId = (ev.data as { sessionId?: string } | undefined)?.sessionId;
		if (!activeId || !eventSessionId || eventSessionId !== activeId) return;

		switch (ev.ev) {
			case "session.run.started":
			case "session.turn.started":
				set((s) => ({
					isStreaming: true,
					livePhase: s.livePhase === "tool" || s.livePhase === "responding" ? s.livePhase : "thinking",
					streamStartedAt: s.streamStartedAt ?? Date.now(),
					liveAssistantFallback: null,
					sessionError: null,
					sessionStatuses: { ...s.sessionStatuses, [activeId]: computeDotStatus(activeId, true) },
				}));
				break;

			case "session.message.started": {
				const msg = ev.data.message as { role?: string } | undefined;
				if (msg?.role === "assistant") {
					set((s) => ({
						isStreaming: true,
						livePhase: "thinking",
						streamStartedAt: s.streamStartedAt ?? Date.now(),
						liveAssistantFallback: null,
						streamingText: "",
						streamingThinking: "",
					}));
				}
				break;
			}

			case "session.message.ended": {
				const msg = ev.data.message;
				if (isAssistantMessageObj(msg)) {
					set((s) => ({
						liveAssistantFallback: isAssistantAlreadyCommitted(s.entries, msg) ? null : msg,
						streamingText: "",
						streamingThinking: "",
					}));
				}
				break;
			}

			case "session.turn.ended": {
				const msg = ev.data.message;
				if (isAssistantMessageObj(msg)) {
					set((s) => ({
						liveAssistantFallback: isAssistantAlreadyCommitted(s.entries, msg)
							? null
							: msg,
					}));
				}
				if (effectiveConn) {
					void get().refreshStats(effectiveConn);
				}
				break;
			}

			case "session.run.ended":
			case "session.settled": {
				const needsResync = Boolean(get().liveAssistantFallback || get().pendingUserMessage);
				set((s) => ({
					isStreaming: false,
					livePhase: "idle",
					streamStartedAt: null,
					streamingText: "",
					streamingThinking: "",
					retryInfo: null,
					sessionStatuses: { ...s.sessionStatuses, [activeId]: computeDotStatus(activeId, false) },
				}));
				if (effectiveConn) {
					void get().refreshStats(effectiveConn);
					if (needsResync) {
						void get().resyncActiveSession(effectiveConn, activeId);
					}
				}
				break;
			}

			case "session.partial.delta": {
				const { kind, delta } = ev.data;
				if (kind === "text") {
					set((s) => ({
						isStreaming: true,
						livePhase: "responding",
						streamStartedAt: s.streamStartedAt ?? Date.now(),
						liveAssistantFallback: null,
						streamingText: s.streamingText + delta,
					}));
				} else if (kind === "thinking") {
					set((s) => ({
						isStreaming: true,
						livePhase: "thinking",
						streamStartedAt: s.streamStartedAt ?? Date.now(),
						liveAssistantFallback: null,
						streamingThinking: s.streamingThinking + delta,
					}));
				}
				break;
			}

			case "session.entry.appended": {
				const { entry, leafId } = ev.data;
				const isUserMsg = isMessageEntry(entry) && entry.message.role === "user";
				const isAsstMsg = isMessageEntry(entry) && entry.message.role === "assistant";
				try {
					treeStore.applyEvent(ev);
					set({
						entries: treeStore.timeline(),
						tree: treeStore.treeNodes(),
						leafId: treeStore.currentLeafId,
						...(isUserMsg ? { pendingUserMessage: null } : {}),
						...(isAsstMsg
							? { streamingText: "", streamingThinking: "", liveAssistantFallback: null }
							: {}),
					});
				} catch {
					// GapDetectedError: merge immediately so UI never drops messages,
					// and trigger background tree/entries resync so SessionTreeStore heals.
					set((s) => ({
						entries: s.entries.some((e) => e.id === entry.id) ? s.entries : [...s.entries, entry],
						leafId: leafId ?? s.leafId,
						...(isUserMsg ? { pendingUserMessage: null } : {}),
						...(isAsstMsg
							? { streamingText: "", streamingThinking: "", liveAssistantFallback: null }
							: {}),
					}));
					if (effectiveConn) {
						void get().resyncActiveSession(effectiveConn, activeId);
					}
				}
				break;
			}

			case "session.leaf.changed": {
				try {
					treeStore.applyEvent(ev);
					set({
						entries: treeStore.timeline(),
						tree: treeStore.treeNodes(),
						leafId: treeStore.currentLeafId,
					});
				} catch {
					set({ leafId: ev.data.leafId });
					if (effectiveConn) {
						void get().resyncActiveSession(effectiveConn, activeId);
					}
				}
				break;
			}

			case "session.tool.started": {
				const d = ev.data;
				set((s) => ({
					livePhase: "tool",
					activeTools: {
						...s.activeTools,
						[d.toolCallId]: {
							toolCallId: d.toolCallId,
							toolName: d.toolName,
							args: d.args,
							status: "running",
							startedAt: Date.now(),
							partialOutput: "",
							parentToolCallId: d.parentToolCallId,
						},
					},
				}));
				break;
			}

			case "session.tool.updated": {
				const d = ev.data;
				const text = typeof d.partial === "string" ? d.partial : JSON.stringify(d.partial);
				set((s) => {
					const existing = s.activeTools[d.toolCallId];
					if (!existing) return s;
					return {
						activeTools: {
							...s.activeTools,
							[d.toolCallId]: { ...existing, partialOutput: text },
						},
					};
				});
				break;
			}

			case "session.tool.bashDelta": {
				const d = ev.data;
				if (!d.toolCallId) return;
				set((s) => {
					const existing = s.activeTools[d.toolCallId!];
					if (!existing) return s;
					return {
						activeTools: {
							...s.activeTools,
							[d.toolCallId!]: {
								...existing,
								partialOutput: existing.partialOutput + d.delta,
							},
						},
					};
				});
				break;
			}

			case "session.tool.ended": {
				const d = ev.data;
				set((s) => {
					const existing = s.activeTools[d.toolCallId];
					return {
						livePhase: s.isStreaming ? "thinking" : "idle",
						activeTools: {
							...s.activeTools,
							[d.toolCallId]: {
								toolCallId: d.toolCallId,
								toolName: d.toolName,
								args: existing?.args ?? {},
								status: d.isError ? "error" : "ok",
								startedAt: existing?.startedAt ?? Date.now(),
								durationMs:
									d.durationMs ?? (existing ? Date.now() - existing.startedAt : undefined),
								partialOutput: existing?.partialOutput ?? "",
								result: d.result,
								parentToolCallId: d.parentToolCallId ?? existing?.parentToolCallId,
								nestedCalls: d.nestedCalls,
							},
						},
					};
				});
				break;
			}

			case "session.queue.changed":
				set({
					queues: {
						steering: [...ev.data.steering],
						followUp: [...ev.data.followUp],
					},
				});
				break;

			case "session.model.changed":
				set({ model: ev.data.model });
				break;

			case "session.thinking.changed":
				set({ thinkingLevel: ev.data.level });
				break;

			case "session.contextUsage.changed":
				set({ contextUsage: ev.data.usage });
				break;

			case "session.compaction.started":
				set({ isCompacting: true });
				break;

			case "session.compaction.ended":
				set({ isCompacting: false });
				break;

			case "session.retry.started":
				set({
					isRetrying: true,
					retryInfo: {
						attempt: ev.data.attempt,
						maxAttempts: ev.data.maxAttempts,
						errorMessage: ev.data.errorMessage,
					},
				});
				break;

			case "session.retry.ended":
				set({ isRetrying: false, retryInfo: null });
				break;

			case "session.ext.dialog":
				set({ extDialog: ev.data });
				break;

			case "session.ext.dialog.settled":
				set((s) => (s.extDialog?.requestId === ev.data.requestId ? { extDialog: null } : s));
				break;

			default:
				break;
		}
	},

	async sendPrompt(conn, message, images) {
		const sessionId = get().activeSessionId;
		if (!sessionId) return;
		set({
			sessionError: null,
			statusNotice: null,
			pendingUserMessage: message,
			isStreaming: true,
			livePhase: "submitting",
			streamStartedAt: Date.now(),
		});
		try {
			const res = await conn.request("session.prompt", {
				sessionId,
				message,
				images: images && images.length > 0 ? images : undefined,
				delivery: "auto",
			});
			if (res.disposition === "handled") {
				// Extension slash command handled synchronously without an LLM run.
				set({
					pendingUserMessage: null,
					isStreaming: false,
					livePhase: "idle",
					streamStartedAt: null,
				});
			}
		} catch (err) {
			set({
				pendingUserMessage: null,
				isStreaming: false,
				livePhase: "idle",
				streamStartedAt: null,
				sessionError: err instanceof Error ? err.message : String(err),
			});
		}
	},

	async sendSteer(conn, message, images) {
		const sessionId = get().activeSessionId;
		if (!sessionId) return;
		set({ sessionError: null });
		try {
			await conn.request("session.steer", {
				sessionId,
				message,
				images: images && images.length > 0 ? images : undefined,
			});
		} catch (err) {
			set({ sessionError: err instanceof Error ? err.message : String(err) });
		}
	},

	async sendFollowUp(conn, message, images) {
		const sessionId = get().activeSessionId;
		if (!sessionId) return;
		set({ sessionError: null });
		try {
			await conn.request("session.followUp", {
				sessionId,
				message,
				images: images && images.length > 0 ? images : undefined,
			});
		} catch (err) {
			set({ sessionError: err instanceof Error ? err.message : String(err) });
		}
	},

	async abortRun(conn) {
		const sessionId = get().activeSessionId;
		if (!sessionId) return;
		try {
			await conn.request("session.abort", { sessionId });
		} catch (err) {
			set({ sessionError: err instanceof Error ? err.message : String(err) });
		}
	},

	async clearQueues(conn) {
		const sessionId = get().activeSessionId;
		if (!sessionId) return;
		try {
			await conn.request("session.queue.clear", { sessionId });
			set({ queues: { steering: [], followUp: [] } });
		} catch (err) {
			set({ sessionError: err instanceof Error ? err.message : String(err) });
		}
	},

	async setModel(conn, model) {
		const sessionId = get().activeSessionId;
		if (!sessionId) return;
		try {
			const res = await conn.request("model.set", { sessionId, model, persist: true });
			set({ model: res.model, thinkingLevel: res.thinkingLevel ?? get().thinkingLevel });
		} catch (err) {
			set({ sessionError: err instanceof Error ? err.message : String(err) });
		}
	},

	async setThinkingLevel(conn, level) {
		const sessionId = get().activeSessionId;
		if (!sessionId) return;
		try {
			await conn.request("thinking.set", { sessionId, level, persist: true });
			set({ thinkingLevel: level });
		} catch (err) {
			set({ sessionError: err instanceof Error ? err.message : String(err) });
		}
	},

	async respondPermission(conn, requestId, decision) {
		try {
			await conn.request("permission.respond", { requestId, decision });
			const activeId = get().activeSessionId;
			if (activeId) {
				pendingPermissionsBySession.get(activeId)?.delete(requestId);
			}
			set((s) => ({
				permissions: s.permissions.filter((p) => p.requestId !== requestId),
				...(activeId
					? {
							sessionStatuses: {
								...s.sessionStatuses,
								[activeId]: computeDotStatus(activeId, s.isStreaming),
							},
						}
					: {}),
			}));
		} catch (err) {
			set({ sessionError: err instanceof Error ? err.message : String(err) });
		}
	},

	async respondAllPermissions(conn, decision) {
		const ids = get().permissions.map((p) => p.requestId);
		if (ids.length === 0) return;
		try {
			await conn.request("permission.respondMany", { requestIds: ids, decision });
			const activeId = get().activeSessionId;
			if (activeId) {
				const bucket = pendingPermissionsBySession.get(activeId);
				for (const id of ids) bucket?.delete(id);
			}
			set((s) => ({
				permissions: [],
				...(activeId
					? {
							sessionStatuses: {
								...s.sessionStatuses,
								[activeId]: computeDotStatus(activeId, s.isStreaming),
							},
						}
					: {}),
			}));
		} catch (err) {
			set({ sessionError: err instanceof Error ? err.message : String(err) });
		}
	},

	async respondExtDialog(conn, payload) {
		try {
			await conn.request("ext.dialog.respond", payload);
			set((s) => (s.extDialog?.requestId === payload.requestId ? { extDialog: null } : s));
		} catch (err) {
			set({ sessionError: err instanceof Error ? err.message : String(err) });
		}
	},

	async refreshStats(conn) {
		const sessionId = get().activeSessionId;
		if (!sessionId) return;
		try {
			const res = await conn.request("session.stats", { sessionId });
			if (get().activeSessionId !== sessionId) return;
			set({
				stats: {
					userMessages: res.userMessages,
					assistantMessages: res.assistantMessages,
					toolCalls: res.toolCalls,
					toolResults: res.toolResults,
					totalMessages: res.totalMessages,
					tokens: res.tokens,
					contextUsage: res.contextUsage,
				},
				contextUsage: res.contextUsage ?? get().contextUsage,
			});
		} catch {
			// Best-effort stats refresh.
		}
	},

	async loadOlderEntries(conn) {
		const { activeSessionId, hasMoreEntries, nextCursor } = get();
		if (!activeSessionId || !hasMoreEntries || !nextCursor) return;
		try {
			const page = await conn.request("session.entries", {
				sessionId: activeSessionId,
				before: nextCursor,
				limit: 50,
			});
			if (get().activeSessionId !== activeSessionId) return;
			treeStore.prependEntries(page.entries, {
				hasMore: page.hasMore,
				nextCursor: page.nextCursor,
			});
			set({
				entries: treeStore.timeline(),
				tree: treeStore.treeNodes(),
				hasMoreEntries: treeStore.hasOlderEntries,
				nextCursor: treeStore.olderCursor,
			});
		} catch {
			// Best-effort pagination.
		}
	},

	setStatusNotice(msg) {
		set({ statusNotice: msg });
	},

	reset() {
		attachSeq += 1;
		inFlightAttach = null;
		attachedConn = null;
		treeStore = new SessionTreeStore();
		pendingPermissionsBySession.clear();
		set({
			activeSessionId: null,
			activeWorkspaceId: null,
			...makeBlankActiveSession(),
			sessionStatuses: {},
		});
	},
}));
