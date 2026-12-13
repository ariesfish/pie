// Zustand store pattern mirrors paseo/packages/app/src/stores/* (Apache-2.0).
// Data sources are Pie-specific: PieConnection + SessionTreeStore + the pie
// protocol event stream. Supports a ref-counted multi-session concurrent pool
// (feature-multi-session-layouts/T-001) while projecting the focused session
// onto top-level flat fields for full backward compatibility.
import { useMemo } from "react";
import { create } from "zustand";
import { Platform } from "react-native";

import { GapDetectedError, PieConnection, SessionTreeStore } from "@pie/client";
import { createWsTransportFactory } from "@pie/client/ws";
import type {
	ContextUsage,
	ExtDialogData,
	ExtDialogSettledData,
	ModelCatalogItem,
	ModelRef,
	PermissionSettledData,
	SessionEntry,
	ThinkingLevel,
	TreeNodeMeta,
} from "@pie/protocol";

import { useSessionListStore } from "./session-list-store";
import { useWorkspaceStore } from "./workspace-store";
import { useDesktopLayoutStore } from "./desktop-layout-store";

export type ConnectionStatus = "idle" | "connecting" | "connected" | "failed" | "disconnected";
export type SendDisposition = "queued" | "busy-confirmed" | "rejected";

/**
 * Events that describe the sidebar/list rather than an open transcript. They
 * arrive for sessions this client is not attached to and must not be filtered
 * by subscribed session ids.
 */
const LIST_LEVEL_EVENTS = new Set<string>(["session.summary.updated", "session.renamed"]);

/** Per-session authoritative tree stores, keyed by sessionId. */
const sessionTrees = new Map<string, SessionTreeStore>();

/** Deduplicates concurrent `session.attach` calls per sessionId. */
const pendingAttaches = new Map<string, Promise<void>>();

function getOrCreateSessionTree(sessionId: string): SessionTreeStore {
	let instance = sessionTrees.get(sessionId);
	if (!instance) {
		instance = new SessionTreeStore();
		sessionTrees.set(sessionId, instance);
	}
	return instance;
}

/** Test-only helper to clear the in-memory tree/attach pools between runs. */
export function resetSessionPoolForTests(): void {
	sessionTrees.clear();
	pendingAttaches.clear();
}

/** One right-rail activity record; labels live in the UI, not the store. */
export type ActivityKind = "run" | "tool" | "toolDone" | "queue" | "permission";

export interface ActivityItem {
	ts: number;
	kind: ActivityKind;
	/** Tool or permission name, when the event carries one. */
	name?: string;
	/** Queue depth (steering + follow-up). */
	count?: number;
}

/** Cursor window for older entries along the active branch. */
export interface OlderHistoryState {
	hasMore: boolean;
	cursor: string | null;
	loading: boolean;
}

/** Live tool-call record (event-sourced from session.tool.*). */
export interface ToolCallRecord {
	toolCallId: string;
	toolName: string;
	parentToolCallId?: string;
	status: "running" | "ok" | "error";
	args?: Record<string, unknown>;
	result?: unknown;
	durationMs?: number;
}

export type DialogAnswer = {
	value?: string;
	confirmed?: boolean;
	cancelled?: boolean;
};

export interface ExtStatusEntry {
	sessionId: string;
	key: string;
	text: string;
}

export interface ExtNotifyRecord {
	seq: number;
	sessionId: string;
	message: string;
	notifyType: "info" | "warning" | "error";
}

export interface PendingEditorText {
	seq: number;
	text: string;
}

export interface SessionWidgetRecord {
	sessionId: string;
	key: string;
	lines: string[];
	placement?: string;
}

export interface SessionRuntimeData {
	revision: number;
	olderHistory: OlderHistoryState;
	streaming: boolean;
	deltaText: string;
	deltaKind: "text" | "thinking" | "toolArgs" | null;
	queue: { steering: string[]; followUp: string[] };
	usage: ContextUsage | null;
	widgets: Record<string, SessionWidgetRecord>;
	timeline: ActivityItem[];
	toolCalls: Record<string, ToolCallRecord>;
	permissions: PermissionCard[];
	permissionSelection: string[];
	dialogs: ExtDialogData[];
	extStatuses: Record<string, ExtStatusEntry>;
	extTitle: string | null;
	lastNotify: ExtNotifyRecord | null;
	pendingEditorText: PendingEditorText | null;
}

export interface SessionRuntimeSlice extends SessionRuntimeData {
	sessionId: string;
	/** Number of active mounted UI surfaces (layout slots / split panes) holding this session. */
	refCount: number;
	/** True while this client maintains an active daemon attachment for this session. */
	attached: boolean;
	/** Optional disk path retained for reconnect re-attach. */
	sessionPath?: string;
}

const EMPTY_OLDER_HISTORY: OlderHistoryState = Object.freeze({
	hasMore: false,
	cursor: null,
	loading: false,
});

const EMPTY_QUEUE = Object.freeze({
	steering: [] as string[],
	followUp: [] as string[],
});

const EMPTY_SESSION_RUNTIME: SessionRuntimeData = Object.freeze({
	revision: 0,
	olderHistory: EMPTY_OLDER_HISTORY,
	streaming: false,
	deltaText: "",
	deltaKind: null,
	queue: EMPTY_QUEUE,
	usage: null,
	widgets: Object.freeze({}),
	timeline: Object.freeze([]) as unknown as ActivityItem[],
	toolCalls: Object.freeze({}),
	permissions: Object.freeze([]) as unknown as PermissionCard[],
	permissionSelection: Object.freeze([]) as unknown as string[],
	dialogs: Object.freeze([]) as unknown as ExtDialogData[],
	extStatuses: Object.freeze({}),
	extTitle: null,
	lastNotify: null,
	pendingEditorText: null,
});

function createEmptyRuntimeData(revision = 0): SessionRuntimeData {
	return {
		revision,
		olderHistory: { hasMore: false, cursor: null, loading: false },
		streaming: false,
		deltaText: "",
		deltaKind: null,
		queue: { steering: [], followUp: [] },
		usage: null,
		widgets: {},
		timeline: [],
		toolCalls: {},
		permissions: [],
		permissionSelection: [],
		dialogs: [],
		extStatuses: {},
		extTitle: null,
		lastNotify: null,
		pendingEditorText: null,
	};
}

function createEmptySessionSlice(
	sessionId: string,
	opts?: { refCount?: number; attached?: boolean; sessionPath?: string; revision?: number },
): SessionRuntimeSlice {
	return {
		sessionId,
		...createEmptyRuntimeData(opts?.revision ?? 0),
		refCount: opts?.refCount ?? 0,
		attached: opts?.attached ?? false,
		...(opts?.sessionPath ? { sessionPath: opts.sessionPath } : {}),
	};
}

function extractTopLevelRuntime(st: ConnectionState): SessionRuntimeData {
	return {
		revision: st.revision,
		olderHistory: st.olderHistory,
		streaming: st.streaming,
		deltaText: st.deltaText,
		deltaKind: st.deltaKind,
		queue: st.queue,
		usage: st.usage,
		widgets: st.widgets,
		timeline: st.timeline,
		toolCalls: st.toolCalls,
		permissions: st.permissions,
		permissionSelection: st.permissionSelection,
		dialogs: st.dialogs,
		extStatuses: st.extStatuses,
		extTitle: st.extTitle,
		lastNotify: st.lastNotify,
		pendingEditorText: st.pendingEditorText,
	};
}

function readRuntimeSlice(st: ConnectionState, sid: string): SessionRuntimeSlice {
	const existing = Object.hasOwn(st.sessionsById, sid) ? st.sessionsById[sid] : undefined;
	if (sid === st.sessionId) {
		return {
			sessionId: sid,
			...extractTopLevelRuntime(st),
			refCount: existing?.refCount ?? 0,
			attached: existing?.attached ?? true,
			...(existing?.sessionPath ? { sessionPath: existing.sessionPath } : {}),
		};
	}
	return existing ?? createEmptySessionSlice(sid);
}

function writeRuntimeSlice(
	st: ConnectionState,
	sid: string,
	nextSlice: SessionRuntimeSlice,
): Partial<ConnectionState> {
	const nextMap = {
		...st.sessionsById,
		[sid]: nextSlice,
	};
	if (sid === st.sessionId) {
		return {
			sessionsById: nextMap,
			revision: nextSlice.revision,
			olderHistory: nextSlice.olderHistory,
			streaming: nextSlice.streaming,
			deltaText: nextSlice.deltaText,
			deltaKind: nextSlice.deltaKind,
			queue: nextSlice.queue,
			usage: nextSlice.usage,
			widgets: nextSlice.widgets,
			timeline: nextSlice.timeline,
			toolCalls: nextSlice.toolCalls,
			permissions: nextSlice.permissions,
			permissionSelection: nextSlice.permissionSelection,
			dialogs: nextSlice.dialogs,
			extStatuses: nextSlice.extStatuses,
			extTitle: nextSlice.extTitle,
			lastNotify: nextSlice.lastNotify,
			pendingEditorText: nextSlice.pendingEditorText,
		};
	}
	return { sessionsById: nextMap };
}

function isSessionSubscribed(st: ConnectionState, sid: string): boolean {
	if (sid === st.sessionId) return true;
	if (pendingAttaches.has(sid)) return true;
	const slice = Object.hasOwn(st.sessionsById, sid) ? st.sessionsById[sid] : undefined;
	return Boolean(slice && slice.refCount > 0);
}

/**
 * Stable, allocation-free selector helper for reading a specific session's
 * runtime slice (defaults to the focused session). Safe inside React 19 /
 * `useSyncExternalStore` selectors because it returns existing references.
 */
export function getSessionRuntime(
	state: ConnectionState,
	targetSessionId?: string | null,
): SessionRuntimeData {
	const effectiveId = targetSessionId ?? state.sessionId;
	if (!effectiveId) return EMPTY_SESSION_RUNTIME;
	if (effectiveId === state.sessionId) return state;
	return Object.hasOwn(state.sessionsById, effectiveId)
		? state.sessionsById[effectiveId]!
		: EMPTY_SESSION_RUNTIME;
}

/**
 * Returns every currently subscribed/attached session's slice (including the
 * focused session even when created directly via test `setState`).
 */
export function collectActiveSessionSlices(state: ConnectionState): SessionRuntimeSlice[] {
	const out: SessionRuntimeSlice[] = [];
	const seen = new Set<string>();
	if (state.sessionId) {
		out.push(readRuntimeSlice(state, state.sessionId));
		seen.add(state.sessionId);
	}
	for (const [sid, slice] of Object.entries(state.sessionsById)) {
		if (seen.has(sid)) continue;
		if (slice.refCount > 0) {
			out.push(slice);
			seen.add(sid);
		}
	}
	return out;
}

let extEventSeq = 0;

export interface ConnectionState extends SessionRuntimeData {
	status: ConnectionStatus;
	conn: PieConnection | null;
	/** Daemon WebSocket URL (used to derive local HTTP origin; token is never stored here). */
	wsUrl: string | null;
	/** Currently focused session ID (drives right-rail inspector, header, and default actions). */
	sessionId: string | null;
	/** Concurrent multi-session pool keyed by sessionId (ADR-0009). */
	sessionsById: Record<string, SessionRuntimeSlice>;
	error: string | null;
	/** Model catalog (models.list). */
	models: ModelCatalogItem[];
	/** Per-new-session picks applied on session.create. */
	pendingModel: ModelRef | null;
	pendingThinking: ThinkingLevel | null;

	connect: (wsUrl: string, token: string) => Promise<void>;
	/** Create a new session on daemon, optionally focusing it without detaching pinned slots. */
	createSession: (
		workspace: string,
		opts?: {
			model?: ModelRef;
			thinkingLevel?: ThinkingLevel;
			projectPath?: string;
			focus?: boolean;
		},
	) => Promise<string | null>;
	startSession: (
		workspace: string,
		opts?: {
			model?: ModelRef;
			thinkingLevel?: ThinkingLevel;
			/** Session cwd: a project sub-repo under the workspace (sessions
			 *  belong to projects; the workspace stays the pane context). */
			projectPath?: string;
		},
	) => Promise<void>;
	refreshModels: () => Promise<void>;
	setPendingModel: (model: ModelRef | null) => void;
	setPendingThinking: (level: ThinkingLevel | null) => void;
	applySessionPreset: (sessionId: string) => Promise<void>;
	disconnect: () => Promise<void>;
	/** Ref-counted attach for a mounted layout slot or split pane (never detaches other sessions). */
	acquireSession: (sessionId: string, sessionPath?: string) => Promise<void>;
	/** Decrements ref-count and detaches from daemon only when unmounted and unfocused. */
	releaseSession: (sessionId: string) => Promise<void>;
	/** Shifts focused session (top-level projection) without detaching other mounted slots. */
	focusSession: (sessionId: string, sessionPath?: string) => Promise<void>;
	/** Switch the chat surface to another session. Passes the session file
	 * path when known so the daemon can open disk sessions (TUI/CLI-created)
	 * the daemon does not already hold in memory. */
	switchSession: (sessionId: string, sessionPath?: string) => Promise<void>;
	sendPrompt: (
		text: string,
		delivery: "auto" | "steer" | "followUp",
		images?: { data: string; mimeType: string }[],
		targetSessionId?: string | null,
	) => Promise<SendDisposition>;
	abortRun: (targetSessionId?: string | null) => Promise<void>;
	/** Answer one pending permission request (single-card path, W4c). */
	respondPermission: (requestId: string, decision: PermissionDecision) => Promise<void>;
	/** Batch-settle many pending requests with one decision (T-014). */
	respondPermissions: (requestIds: string[], decision: PermissionDecision) => Promise<void>;
	/** Selection lifecycle for batch approval. */
	togglePermissionSelection: (requestId: string, targetSessionId?: string | null) => void;
	selectAllPermissions: (targetSessionId?: string | null) => void;
	clearPermissionSelection: (targetSessionId?: string | null) => void;
	/** Answer or cancel one pending Pi extension dialog (`ext.dialog.respond`). */
	respondDialog: (requestId: string, answer: DialogAnswer) => Promise<void>;
	/** Clear pending editor text after Composer applies it. */
	clearPendingEditorText: (targetSessionId?: string | null) => void;
	/** Prefill Composer draft text (reuses pendingEditorText single source of truth). */
	prefillComposer: (text: string, targetSessionId?: string | null) => void;
	clearError: () => void;
	/** Load one older page and prepend it; false when there is nothing to do. */
	loadOlderEntries: (targetSessionId?: string | null) => Promise<boolean>;
	/** Rewind a session to an entry (same file, Pi navigate semantics). */
	navigateToEntry: (entryId: string, targetSessionId?: string | null) => Promise<void>;
	/** Fork at an entry into a new session and make it the active one. */
	forkAtEntry: (entryId: string, targetSessionId?: string | null) => Promise<string | null>;
}

export interface SessionTreeView {
	nodes: TreeNodeMeta[];
	leafId: string | null;
	/** Entry ids on the current root -> leaf path. */
	activePath: Set<string>;
}

export type PermissionDecision = "allow" | "allowSession" | "deny";

/** One pending permission card. */
export interface PermissionCard {
	sessionId: string;
	requestId: string;
	toolName: string;
	argsPreview: Record<string, unknown>;
	annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
	reason: string;
	timeoutMs: number;
}

function findPermissionOwner(
	state: ConnectionState,
	requestId: string,
): { sessionId: string; card: PermissionCard } | null {
	const focusedCard = state.permissions.find((c) => c.requestId === requestId);
	if (focusedCard) {
		return { sessionId: focusedCard.sessionId || state.sessionId || "", card: focusedCard };
	}
	for (const [sid, slice] of Object.entries(state.sessionsById)) {
		const card = slice.permissions.find((c) => c.requestId === requestId);
		if (card) return { sessionId: sid, card };
	}
	return null;
}

function findDialogOwner(
	state: ConnectionState,
	requestId: string,
): { sessionId: string; dialog: ExtDialogData } | null {
	const focusedDialog = state.dialogs.find((d) => d.requestId === requestId);
	if (focusedDialog) {
		return { sessionId: focusedDialog.sessionId || state.sessionId || "", dialog: focusedDialog };
	}
	for (const [sid, slice] of Object.entries(state.sessionsById)) {
		const dialog = slice.dialogs.find((d) => d.requestId === requestId);
		if (dialog) return { sessionId: sid, dialog };
	}
	return null;
}

async function attachSessionOnWire(
	conn: PieConnection,
	sessionId: string,
	sessionPath?: string,
): Promise<void> {
	const inflight = pendingAttaches.get(sessionId);
	if (inflight) return inflight;
	const promise = conn
		.request("session.attach", {
			sessionId,
			as: "readwrite",
			...(sessionPath ? { path: sessionPath } : {}),
		})
		.then(() => undefined)
		.finally(() => {
			if (pendingAttaches.get(sessionId) === promise) {
				pendingAttaches.delete(sessionId);
			}
		});
	pendingAttaches.set(sessionId, promise);
	return promise;
}

export const useConnectionStore = create<ConnectionState>((set, get) => ({
	status: "idle",
	conn: null,
	wsUrl: null,
	sessionId: null,
	sessionsById: {},
	...createEmptyRuntimeData(0),
	error: null,
	models: [],
	pendingModel: null,
	pendingThinking: null,

	connect: async (wsUrl, token) => {
		set({ status: "connecting", error: null });
		try {
			const Ctor = globalThis.WebSocket as unknown as new (url: string) => never;
			const conn = await PieConnection.connect({
				client: { kind: "app", version: "0.1.0", platform: Platform.OS as string },
				token,
				transportFactory: createWsTransportFactory(wsUrl, Ctor),
			});
			conn.onEvent(applyStoreEvent);
			set({ status: "connected", conn, wsUrl });
			void get().refreshModels();

			// Re-attach any sessions that were focused or pinned by mounted slots before reconnect.
			const toReattach = collectActiveSessionSlices(get());
			for (const slice of toReattach) {
				if (!slice.sessionId) continue;
				void attachSessionOnWire(conn, slice.sessionId, slice.sessionPath).catch(() => {});
			}
		} catch (err) {
			set({
				status: "failed",
				error: err instanceof Error ? err.message : String(err),
			});
		}
	},

	createSession: async (workspace, opts) => {
		const conn = get().conn;
		if (!conn) return null;
		const shouldFocus = opts?.focus !== false;
		try {
			await conn.request("workspace.open", { path: workspace });
			const preset = opts ?? {};
			const model = preset.model ?? get().pendingModel ?? undefined;
			const thinkingLevel = preset.thinkingLevel ?? get().pendingThinking ?? undefined;
			const sessionCwd = preset.projectPath ?? workspace;
			const created = await conn.request("session.create", {
				workspaceId: sessionCwd,
				...(model ? { model } : {}),
				...(thinkingLevel ? { thinkingLevel } : {}),
			});
			const newId = created.sessionId;
			getOrCreateSessionTree(newId);

			if (shouldFocus) {
				const st = get();
				const previousSessionId = st.sessionId;
				const prevRefCount =
					previousSessionId && Object.hasOwn(st.sessionsById, previousSessionId)
						? st.sessionsById[previousSessionId]!.refCount
						: 0;
				if (previousSessionId && previousSessionId !== newId && prevRefCount === 0) {
					await conn.request("session.detach", { sessionId: previousSessionId }).catch(() => {});
					sessionTrees.delete(previousSessionId);
				}
				set((prev) => {
					const nextMap = { ...prev.sessionsById };
					if (previousSessionId && previousSessionId !== newId) {
						if ((nextMap[previousSessionId]?.refCount ?? 0) > 0) {
							nextMap[previousSessionId] = readRuntimeSlice(prev, previousSessionId);
						} else {
							delete nextMap[previousSessionId];
						}
					}
					const fresh = createEmptySessionSlice(newId, {
						refCount: nextMap[newId]?.refCount ?? 0,
						attached: true,
						revision: prev.revision + 1,
					});
					nextMap[newId] = fresh;
					return {
						sessionId: newId,
						sessionsById: nextMap,
						...createEmptyRuntimeData(fresh.revision),
					};
				});
			} else {
				set((prev) => {
					const existing = prev.sessionsById[newId];
					const fresh = createEmptySessionSlice(newId, {
						refCount: existing?.refCount ?? 0,
						attached: true,
					});
					return {
						sessionsById: {
							...prev.sessionsById,
							[newId]: fresh,
						},
					};
				});
			}

			void get().applySessionPreset(newId);
			await attachSessionOnWire(conn, newId);
			return newId;
		} catch (err) {
			set({ error: err instanceof Error ? err.message : String(err) });
			return null;
		}
	},

	startSession: async (workspace, opts) => {
		await get().createSession(workspace, { ...opts, focus: true });
	},

	disconnect: async () => {
		const { conn } = get();
		try {
			await conn?.close();
		} finally {
			sessionTrees.clear();
			pendingAttaches.clear();
			set({
				status: "disconnected",
				conn: null,
				wsUrl: null,
				sessionId: null,
				sessionsById: {},
				...createEmptyRuntimeData(0),
			});
		}
	},

	acquireSession: async (sessionId, sessionPath) => {
		if (!sessionId) return;
		const st = get();
		const conn = st.conn;
		const existing = Object.hasOwn(st.sessionsById, sessionId)
			? st.sessionsById[sessionId]
			: undefined;
		const wasAttached = Boolean(existing?.attached || sessionId === st.sessionId);

		set((prev) => {
			const base = readRuntimeSlice(prev, sessionId);
			const nextSlice: SessionRuntimeSlice = {
				...base,
				refCount: base.refCount + 1,
				attached: Boolean(conn) || base.attached,
				...(sessionPath ? { sessionPath } : {}),
			};
			return writeRuntimeSlice(prev, sessionId, nextSlice);
		});

		if (!conn || wasAttached) return;

		getOrCreateSessionTree(sessionId);
		try {
			await attachSessionOnWire(conn, sessionId, sessionPath);
		} catch (err) {
			set((prev) => {
				const slice = prev.sessionsById[sessionId];
				if (!slice) return { error: err instanceof Error ? err.message : String(err) };
				return {
					sessionsById: {
						...prev.sessionsById,
						[sessionId]: { ...slice, attached: false },
					},
					error: err instanceof Error ? err.message : String(err),
				};
			});
		}
	},

	releaseSession: async (sessionId) => {
		if (!sessionId) return;
		let shouldDetach = false;
		set((prev) => {
			const slice = prev.sessionsById[sessionId];
			if (!slice) return {};
			const nextRef = Math.max(0, slice.refCount - 1);
			if (nextRef === 0 && sessionId !== prev.sessionId) {
				shouldDetach = slice.attached;
				const nextMap = { ...prev.sessionsById };
				delete nextMap[sessionId];
				return { sessionsById: nextMap };
			}
			return {
				sessionsById: {
					...prev.sessionsById,
					[sessionId]: { ...slice, refCount: nextRef },
				},
			};
		});
		if (shouldDetach) {
			sessionTrees.delete(sessionId);
			pendingAttaches.delete(sessionId);
			const conn = get().conn;
			if (conn) {
				await conn.request("session.detach", { sessionId }).catch(() => {});
			}
		}
	},

	focusSession: async (sessionId, sessionPath) => {
		if (!sessionId) return;
		const st = get();
		const conn = st.conn;
		if (st.sessionId === sessionId) {
			const existing = st.sessionsById[sessionId];
			if (conn && !existing?.attached && !pendingAttaches.has(sessionId)) {
				set((prev) =>
					writeRuntimeSlice(prev, sessionId, {
						...readRuntimeSlice(prev, sessionId),
						attached: true,
						...(sessionPath ? { sessionPath } : {}),
					}),
				);
				await attachSessionOnWire(conn, sessionId, sessionPath);
			}
			return;
		}

		const previousSessionId = st.sessionId;
		const prevRefCount =
			previousSessionId && Object.hasOwn(st.sessionsById, previousSessionId)
				? st.sessionsById[previousSessionId]!.refCount
				: 0;
		const existingTargetEntry = Object.hasOwn(st.sessionsById, sessionId)
			? st.sessionsById[sessionId]
			: undefined;
		const alreadyAttached = Boolean(
			existingTargetEntry?.attached && existingTargetEntry.refCount > 0,
		);

		if (previousSessionId && prevRefCount === 0 && conn) {
			await conn.request("session.detach", { sessionId: previousSessionId }).catch(() => {});
			sessionTrees.delete(previousSessionId);
			pendingAttaches.delete(previousSessionId);
		}

		set((prev) => {
			const nextMap = { ...prev.sessionsById };
			if (previousSessionId) {
				if ((nextMap[previousSessionId]?.refCount ?? 0) > 0) {
					nextMap[previousSessionId] = readRuntimeSlice(prev, previousSessionId);
				} else {
					delete nextMap[previousSessionId];
				}
			}
			const existingTarget =
				nextMap[sessionId] && nextMap[sessionId]!.refCount > 0 ? nextMap[sessionId] : undefined;
			const targetSlice: SessionRuntimeSlice = existingTarget
				? {
						...existingTarget,
						attached: existingTarget.attached || Boolean(conn),
						...(sessionPath ? { sessionPath } : {}),
					}
				: createEmptySessionSlice(sessionId, {
						attached: Boolean(conn),
						sessionPath,
						revision: prev.revision + 1,
					});
			nextMap[sessionId] = targetSlice;
			return {
				sessionId,
				sessionsById: nextMap,
				revision: targetSlice.revision,
				olderHistory: targetSlice.olderHistory,
				streaming: targetSlice.streaming,
				deltaText: targetSlice.deltaText,
				deltaKind: targetSlice.deltaKind,
				queue: targetSlice.queue,
				usage: targetSlice.usage,
				widgets: targetSlice.widgets,
				timeline: targetSlice.timeline,
				toolCalls: targetSlice.toolCalls,
				permissions: targetSlice.permissions,
				permissionSelection: targetSlice.permissionSelection,
				dialogs: targetSlice.dialogs,
				extStatuses: targetSlice.extStatuses,
				extTitle: targetSlice.extTitle,
				lastNotify: targetSlice.lastNotify,
				pendingEditorText: targetSlice.pendingEditorText,
			};
		});

		if (conn && !alreadyAttached) {
			getOrCreateSessionTree(sessionId);
			await attachSessionOnWire(conn, sessionId, sessionPath);
		}
	},

	sendPrompt: async (text, delivery, images, targetSessionId) => {
		const st = get();
		const conn = st.conn;
		const sid = targetSessionId ?? st.sessionId;
		if (!conn || !sid) return "rejected";
		try {
			const res = await conn.request("session.prompt", {
				sessionId: sid,
				message: text,
				images: images && images.length > 0 ? images : undefined,
				delivery,
			});
			return res.disposition === "queued" ? "queued" : "busy-confirmed";
		} catch (err) {
			set({ error: err instanceof Error ? err.message : String(err) });
			return "rejected";
		}
	},

	abortRun: async (targetSessionId) => {
		const st = get();
		const conn = st.conn;
		const sid = targetSessionId ?? st.sessionId;
		if (!conn || !sid) return;
		try {
			await conn.request("session.abort", { sessionId: sid });
		} catch (err) {
			useConnectionStore.setState({
				error: err instanceof Error ? err.message : String(err),
			});
		}
	},

	respondPermission: async (requestId, decision) => {
		const st = get();
		const conn = st.conn;
		const owner = findPermissionOwner(st, requestId);
		if (!conn || !owner) return;
		const { sessionId: ownerSid, card } = owner;
		useConnectionStore.setState((prev) => {
			const slice = readRuntimeSlice(prev, ownerSid);
			return writeRuntimeSlice(prev, ownerSid, {
				...slice,
				permissions: slice.permissions.filter((c) => c.requestId !== requestId),
				permissionSelection: slice.permissionSelection.filter((id) => id !== requestId),
			});
		});
		try {
			await conn.request("permission.respond", { requestId, decision });
		} catch (err) {
			// Restore card on failure; `session.permission.settled` is authoritative.
			useConnectionStore.setState((prev) => {
				const slice = readRuntimeSlice(prev, ownerSid);
				return {
					...writeRuntimeSlice(prev, ownerSid, {
						...slice,
						permissions: slice.permissions.some((c) => c.requestId === requestId)
							? slice.permissions
							: [...slice.permissions, card],
					}),
					error: err instanceof Error ? err.message : String(err),
				};
			});
		}
	},

	respondPermissions: async (requestIds, decision) => {
		const st = get();
		const conn = st.conn;
		if (!conn || requestIds.length === 0) return;

		const removedBySession = new Map<
			string,
			{ cards: PermissionCard[]; selection: string[] }
		>();
		const idSet = new Set(requestIds);
		for (const slice of collectActiveSessionSlices(st)) {
			const cards = slice.permissions.filter((c) => idSet.has(c.requestId));
			const selection = slice.permissionSelection.filter((id) => idSet.has(id));
			if (cards.length > 0 || selection.length > 0) {
				removedBySession.set(slice.sessionId, { cards, selection });
			}
		}

		useConnectionStore.setState((prev) => {
			let patch: Partial<ConnectionState> = {};
			let working: ConnectionState = prev;
			for (const ownerSid of removedBySession.keys()) {
				const slice = readRuntimeSlice(working, ownerSid);
				const next = writeRuntimeSlice(working, ownerSid, {
					...slice,
					permissions: slice.permissions.filter((c) => !idSet.has(c.requestId)),
					permissionSelection: slice.permissionSelection.filter((id) => !idSet.has(id)),
				});
				patch = { ...patch, ...next };
				working = { ...working, ...next };
			}
			return patch;
		});

		try {
			await conn.request("permission.respondMany", { requestIds, decision });
		} catch (err) {
			// Restore on failure; `session.permission.settled` is authoritative.
			useConnectionStore.setState((prev) => {
				let patch: Partial<ConnectionState> = {
					error: err instanceof Error ? err.message : String(err),
				};
				let working: ConnectionState = prev;
				for (const [ownerSid, removed] of removedBySession.entries()) {
					const slice = readRuntimeSlice(working, ownerSid);
					const present = new Set(slice.permissions.map((c) => c.requestId));
					const next = writeRuntimeSlice(working, ownerSid, {
						...slice,
						permissions: [
							...slice.permissions,
							...removed.cards.filter((c) => !present.has(c.requestId)),
						],
						permissionSelection: [
							...slice.permissionSelection,
							...removed.selection.filter((id) => !slice.permissionSelection.includes(id)),
						],
					});
					patch = { ...patch, ...next };
					working = { ...working, ...next };
				}
				return patch;
			});
		}
	},

	togglePermissionSelection: (requestId, targetSessionId) => {
		useConnectionStore.setState((prev) => {
			const ownerSid =
				targetSessionId ?? findPermissionOwner(prev, requestId)?.sessionId ?? prev.sessionId;
			if (!ownerSid) return {};
			const slice = readRuntimeSlice(prev, ownerSid);
			const nextSel = slice.permissionSelection.includes(requestId)
				? slice.permissionSelection.filter((id) => id !== requestId)
				: [...slice.permissionSelection, requestId];
			return writeRuntimeSlice(prev, ownerSid, {
				...slice,
				permissionSelection: nextSel,
			});
		});
	},

	selectAllPermissions: (targetSessionId) => {
		useConnectionStore.setState((prev) => {
			const sid = targetSessionId ?? prev.sessionId;
			if (!sid) return {};
			const slice = readRuntimeSlice(prev, sid);
			return writeRuntimeSlice(prev, sid, {
				...slice,
				permissionSelection: slice.permissions.map((c) => c.requestId),
			});
		});
	},

	clearPermissionSelection: (targetSessionId) => {
		useConnectionStore.setState((prev) => {
			const sid = targetSessionId ?? prev.sessionId;
			if (!sid) return {};
			const slice = readRuntimeSlice(prev, sid);
			return writeRuntimeSlice(prev, sid, {
				...slice,
				permissionSelection: [],
			});
		});
	},

	respondDialog: async (requestId, answer) => {
		const st = get();
		const conn = st.conn;
		const owner = findDialogOwner(st, requestId);
		if (!conn || !owner) return;
		const { sessionId: ownerSid, dialog: target } = owner;
		useConnectionStore.setState((prev) => {
			const slice = readRuntimeSlice(prev, ownerSid);
			return writeRuntimeSlice(prev, ownerSid, {
				...slice,
				dialogs: slice.dialogs.filter((d) => d.requestId !== requestId),
			});
		});
		try {
			await conn.request("ext.dialog.respond", {
				requestId,
				...(answer.value !== undefined ? { value: answer.value } : {}),
				...(answer.confirmed !== undefined ? { confirmed: answer.confirmed } : {}),
				...(answer.cancelled ? { cancelled: true } : {}),
			});
		} catch (err) {
			useConnectionStore.setState((prev) => {
				const slice = readRuntimeSlice(prev, ownerSid);
				return {
					...writeRuntimeSlice(prev, ownerSid, {
						...slice,
						dialogs: slice.dialogs.some((d) => d.requestId === requestId)
							? slice.dialogs
							: [target, ...slice.dialogs],
					}),
					error: err instanceof Error ? err.message : String(err),
				};
			});
		}
	},

	clearPendingEditorText: (targetSessionId) => {
		set((prev) => {
			const sid = targetSessionId ?? prev.sessionId;
			if (!sid) return { pendingEditorText: null };
			const slice = readRuntimeSlice(prev, sid);
			return writeRuntimeSlice(prev, sid, { ...slice, pendingEditorText: null });
		});
	},

	prefillComposer: (text, targetSessionId) => {
		const seq = ++extEventSeq;
		set((prev) => {
			const sid = targetSessionId ?? prev.sessionId;
			if (!sid) return { pendingEditorText: { seq, text } };
			const slice = readRuntimeSlice(prev, sid);
			return writeRuntimeSlice(prev, sid, {
				...slice,
				pendingEditorText: { seq, text },
			});
		});
	},

	clearError: () => set({ error: null }),

	refreshModels: async () => {
		const conn = get().conn;
		if (!conn) return;
		try {
			const res = await conn.request("models.list", {
				workspaceId: useWorkspaceStore.getState().workspaceId ?? "",
			});
			set({ models: res.models });
		} catch {
			/* catalog is optional; composer falls back to session defaults */
		}
	},

	setPendingModel: (model) => set({ pendingModel: model }),

	setPendingThinking: (level) => set({ pendingThinking: level }),

	/** Apply pending picks to a live session (model.set). */
	applySessionPreset: async (sessionId) => {
		const conn = get().conn;
		const { pendingModel, pendingThinking } = get();
		if (!conn || !pendingModel) return;
		try {
			await conn.request("model.set", {
				sessionId,
				model: pendingModel,
				...(pendingThinking ? { thinkingLevel: pendingThinking } : {}),
			});
		} catch {
			/* best effort */
		}
	},

	switchSession: async (sessionId, sessionPath) => {
		const conn = get().conn;
		if (!conn) return;
		const st = get();
		const previousSessionId = st.sessionId;
		const prevRefCount =
			previousSessionId && Object.hasOwn(st.sessionsById, previousSessionId)
				? st.sessionsById[previousSessionId]!.refCount
				: 0;
		const targetEntry = Object.hasOwn(st.sessionsById, sessionId)
			? st.sessionsById[sessionId]
			: undefined;
		const targetAlreadyAttached = Boolean(
			sessionId !== previousSessionId && targetEntry?.attached && targetEntry.refCount > 0,
		);

		if (targetAlreadyAttached) {
			await get().focusSession(sessionId, sessionPath);
			return;
		}

		// Detach the previous session before attaching the next one ONLY when no
		// mounted layout slot or split pane pins it (refCount === 0).
		if (previousSessionId && previousSessionId !== sessionId && prevRefCount === 0) {
			await conn.request("session.detach", { sessionId: previousSessionId }).catch(() => {});
			sessionTrees.delete(previousSessionId);
			pendingAttaches.delete(previousSessionId);
		}

		// Reset target session surfaces; the attach snapshot rebuilds the tree.
		// The model catalog & pending picks are workspace-level and survive.
		getOrCreateSessionTree(sessionId);
		set((prev) => {
			const nextMap = { ...prev.sessionsById };
			if (previousSessionId && previousSessionId !== sessionId) {
				if ((nextMap[previousSessionId]?.refCount ?? 0) > 0) {
					nextMap[previousSessionId] = readRuntimeSlice(prev, previousSessionId);
				} else {
					delete nextMap[previousSessionId];
				}
			}
			const nextRev = prev.revision + 1;
			const fresh = createEmptySessionSlice(sessionId, {
				refCount: nextMap[sessionId]?.refCount ?? 0,
				attached: true,
				sessionPath,
				revision: nextRev,
			});
			nextMap[sessionId] = fresh;
			return {
				sessionId,
				sessionsById: nextMap,
				...createEmptyRuntimeData(nextRev),
			};
		});
		await attachSessionOnWire(conn, sessionId, sessionPath);
	},

	loadOlderEntries: async (targetSessionId) => {
		const st = get();
		const conn = st.conn;
		const sid = targetSessionId ?? st.sessionId;
		if (!conn || !sid) return false;
		const slice = readRuntimeSlice(st, sid);
		const olderHistory = slice.olderHistory;
		if (olderHistory.loading || !olderHistory.hasMore || !olderHistory.cursor) {
			return false;
		}
		const sessionTree = getOrCreateSessionTree(sid);
		const requestedLeaf = sessionTree.currentLeafId;
		const requestedCursor = olderHistory.cursor;

		set((prev) => {
			const cur = readRuntimeSlice(prev, sid);
			return writeRuntimeSlice(prev, sid, {
				...cur,
				olderHistory: { ...cur.olderHistory, loading: true },
			});
		});

		try {
			const page = await conn.request("session.entries", {
				sessionId: sid,
				before: requestedCursor,
				limit: 100,
			});
			// A switch/navigate/detach may land while the page is in flight;
			// a page from an old branch must not leak into the tree.
			const latest = get();
			const latestSlice = readRuntimeSlice(latest, sid);
			if (
				!isSessionSubscribed(latest, sid) ||
				sessionTrees.get(sid) !== sessionTree ||
				sessionTree.currentLeafId !== requestedLeaf ||
				latestSlice.olderHistory.cursor !== requestedCursor
			) {
				return false;
			}
			sessionTree.prependEntries(page.entries, {
				hasMore: page.hasMore,
				nextCursor: page.nextCursor,
			});
			set((prev) => {
				const cur = readRuntimeSlice(prev, sid);
				return writeRuntimeSlice(prev, sid, {
					...cur,
					revision: cur.revision + 1,
					olderHistory: {
						hasMore: page.hasMore,
						cursor: page.nextCursor,
						loading: false,
					},
				});
			});
			return true;
		} catch (err) {
			set((prev) => {
				const cur = readRuntimeSlice(prev, sid);
				return {
					...writeRuntimeSlice(prev, sid, {
						...cur,
						olderHistory: { ...cur.olderHistory, loading: false },
					}),
					error: err instanceof Error ? err.message : String(err),
				};
			});
			return false;
		}
	},

	navigateToEntry: async (entryId, targetSessionId) => {
		const st = get();
		const conn = st.conn;
		const sid = targetSessionId ?? st.sessionId;
		if (!conn || !sid) return;
		try {
			await conn.request("session.navigate", { sessionId: sid, entryId });
		} catch (err) {
			set({ error: err instanceof Error ? err.message : String(err) });
		}
	},

	forkAtEntry: async (entryId, targetSessionId) => {
		const st = get();
		const conn = st.conn;
		const sid = targetSessionId ?? st.sessionId;
		if (!conn || !sid) return null;
		try {
			const forked = await conn.request("session.forkAt", {
				sessionId: sid,
				entryId,
				position: "at",
			});
			await get().switchSession(forked.sessionId, forked.sessionFile);
			return forked.sessionId;
		} catch (err) {
			set({ error: err instanceof Error ? err.message : String(err) });
			return null;
		}
	},
}));

/** Route one protocol event into the multi-session store (registered in connect()). */
export function applyStoreEvent(
	event: Parameters<NonNullable<Parameters<PieConnection["onEvent"]>[0]>>[0],
): void {
	// Session-scoped events carry their sessionId (protocol/events.ts). Drop
	// events from sessions this client is neither focusing nor subscribing to
	// in the concurrent slot pool; list-level updates still apply globally.
	const eventSessionId =
		event.ev === "session.snapshot"
			? event.data.snapshot.sessionId
			: (event.data as { sessionId?: string }).sessionId;

	if (eventSessionId && !LIST_LEVEL_EVENTS.has(event.ev)) {
		const currentState = useConnectionStore.getState();
		if (!isSessionSubscribed(currentState, eventSessionId)) {
			return;
		}
	}

	const updateSlice = (
		sid: string,
		updater: (slice: SessionRuntimeSlice) => SessionRuntimeSlice,
	) => {
		useConnectionStore.setState((st) => {
			const current = readRuntimeSlice(st, sid);
			return writeRuntimeSlice(st, sid, updater(current));
		});
	};

	const pushActivity = (sid: string, item: Omit<ActivityItem, "ts">) => {
		updateSlice(sid, (slice) => ({
			...slice,
			timeline: [...slice.timeline, { ts: Date.now(), ...item }].slice(-250),
		}));
	};

	switch (event.ev) {
		case "session.summary.updated":
			// Unprompted list-row update (session file landed / row advanced):
			// upsert in place so sidebar + tab titles shed the placeholder.
			useSessionListStore.getState().upsert(event.data.item);
			break;
		case "session.renamed":
			// Rename broadcast (open sessions): sync the row name in place.
			useSessionListStore.getState().applyRenamed(event.data.sessionId, event.data.name);
			break;
		case "session.snapshot": {
			const snapshot = event.data.snapshot;
			const sid = snapshot.sessionId;
			getOrCreateSessionTree(sid).applySnapshot(snapshot);
			updateSlice(sid, (slice) => ({
				...slice,
				attached: true,
				revision: slice.revision + 1,
				streaming: snapshot.state.isStreaming,
				queue: snapshot.queues,
				usage: snapshot.contextUsage ?? null,
				olderHistory: {
					hasMore: snapshot.entryWindow?.hasMore ?? false,
					cursor: snapshot.entryWindow?.nextCursor ?? null,
					loading: false,
				},
			}));
			break;
		}
		case "session.entry.appended": {
			const sid = event.data.sessionId;
			const sessionTree = getOrCreateSessionTree(sid);
			try {
				sessionTree.applyEvent(event);
				updateSlice(sid, (slice) => ({ ...slice, revision: slice.revision + 1 }));
			} catch (err) {
				if (err instanceof GapDetectedError) {
					const conn = useConnectionStore.getState().conn;
					const path = useConnectionStore.getState().sessionsById[sid]?.sessionPath;
					if (conn) {
						void attachSessionOnWire(conn, sid, path).catch(() => {});
					}
				} else {
					throw err;
				}
			}
			break;
		}
		case "session.leaf.changed": {
			const sid = event.data.sessionId;
			const sessionTree = getOrCreateSessionTree(sid);
			try {
				sessionTree.applyEvent(event);
				updateSlice(sid, (slice) => ({ ...slice, revision: slice.revision + 1 }));
			} catch (err) {
				if (err instanceof GapDetectedError) {
					const conn = useConnectionStore.getState().conn;
					const path = useConnectionStore.getState().sessionsById[sid]?.sessionPath;
					if (conn) {
						void attachSessionOnWire(conn, sid, path).catch(() => {});
					}
				} else {
					throw err;
				}
			}
			break;
		}
		case "session.run.started": {
			const sid = event.data.sessionId;
			pushActivity(sid, { kind: "run" });
			updateSlice(sid, (slice) => ({
				...slice,
				streaming: true,
				deltaText: "",
				deltaKind: null,
			}));
			break;
		}
		case "session.partial.delta": {
			const sid = event.data.sessionId;
			updateSlice(sid, (slice) => ({
				...slice,
				deltaText: slice.deltaText + event.data.delta,
				deltaKind: event.data.kind,
			}));
			break;
		}
		case "session.settled": {
			const sid = event.data.sessionId;
			updateSlice(sid, (slice) => ({
				...slice,
				streaming: false,
				deltaText: "",
				deltaKind: null,
			}));
			break;
		}
		case "session.queue.changed": {
			const sid = event.data.sessionId;
			pushActivity(sid, {
				kind: "queue",
				count: event.data.steering.length + event.data.followUp.length,
			});
			updateSlice(sid, (slice) => ({
				...slice,
				queue: { steering: event.data.steering, followUp: event.data.followUp },
			}));
			break;
		}
		case "session.contextUsage.changed": {
			const sid = event.data.sessionId;
			updateSlice(sid, (slice) => ({
				...slice,
				usage: event.data.usage,
			}));
			break;
		}
		case "workspace.fs.changed":
			workspaceApplyFsChanged(event.data);
			break;
		case "session.permission.request": {
			const { sessionId, requestId, toolName, argsPreview, annotations, reason, timeoutMs } =
				event.data;
			pushActivity(sessionId, { kind: "permission", name: toolName });
			updateSlice(sessionId, (slice) => ({
				...slice,
				permissions: [
					...slice.permissions,
					{ sessionId, requestId, toolName, argsPreview, annotations, reason, timeoutMs },
				],
			}));
			break;
		}
		case "session.permission.settled": {
			// Authoritative removal (user / timeout / dispose): prune card + selection.
			const { sessionId, requestId } = event.data as PermissionSettledData;
			updateSlice(sessionId, (slice) => ({
				...slice,
				permissions: slice.permissions.filter((c) => c.requestId !== requestId),
				permissionSelection: slice.permissionSelection.filter((id) => id !== requestId),
			}));
			break;
		}
		case "session.tool.started": {
			const sid = event.data.sessionId;
			pushActivity(sid, { kind: "tool", name: event.data.toolName ?? "…" });
			const { toolCallId, toolName, parentToolCallId, args } = event.data;
			if (typeof toolCallId !== "string") break;
			updateSlice(sid, (slice) => ({
				...slice,
				toolCalls: {
					...slice.toolCalls,
					[toolCallId]: {
						toolCallId,
						toolName: typeof toolName === "string" ? toolName : "(tool)",
						parentToolCallId: typeof parentToolCallId === "string" ? parentToolCallId : undefined,
						status: "running",
						args: (args ?? undefined) as Record<string, unknown> | undefined,
					},
				},
			}));
			break;
		}
		case "session.tool.updated":
			break;
		case "session.tool.ended": {
			const sid = event.data.sessionId;
			pushActivity(sid, { kind: "toolDone", name: event.data.toolName ?? "…" });
			const { toolCallId, result, isError, durationMs } = event.data;
			if (typeof toolCallId !== "string") break;
			updateSlice(sid, (slice) => {
				const prev = slice.toolCalls[toolCallId];
				return {
					...slice,
					toolCalls: {
						...slice.toolCalls,
						[toolCallId]: {
							...prev,
							toolCallId,
							toolName: prev?.toolName ?? "(tool)",
							status: isError ? "error" : "ok",
							result,
							durationMs: typeof durationMs === "number" ? durationMs : prev?.durationMs,
						} satisfies ToolCallRecord,
					},
				};
			});
			break;
		}
		case "session.ext.dialog": {
			const req = event.data;
			updateSlice(req.sessionId, (slice) => ({
				...slice,
				dialogs: slice.dialogs.some((d) => d.requestId === req.requestId)
					? slice.dialogs
					: [...slice.dialogs, req],
			}));
			break;
		}
		case "session.ext.dialog.settled": {
			const { sessionId, requestId } = event.data as ExtDialogSettledData;
			updateSlice(sessionId, (slice) => ({
				...slice,
				dialogs: slice.dialogs.filter((d) => d.requestId !== requestId),
			}));
			break;
		}
		case "session.ext.notify": {
			const { sessionId, message, notifyType } = event.data;
			if (!message) break;
			const seq = ++extEventSeq;
			const record: ExtNotifyRecord = {
				seq,
				sessionId,
				message,
				notifyType: notifyType ?? "info",
			};
			useConnectionStore.setState((st) => {
				const slice = readRuntimeSlice(st, sessionId);
				return {
					...writeRuntimeSlice(st, sessionId, { ...slice, lastNotify: record }),
					// Surface notifications from any subscribed session so background slot
					// notices still toast via HostSystemOverlay without dropping.
					lastNotify: record,
				};
			});
			break;
		}
		case "session.ext.status": {
			const { sessionId, key, text } = event.data;
			const sidKey = `${sessionId}:${key}`;
			updateSlice(sessionId, (slice) => {
				const extStatuses = { ...slice.extStatuses };
				if (!text) delete extStatuses[sidKey];
				else extStatuses[sidKey] = { sessionId, key, text };
				return { ...slice, extStatuses };
			});
			break;
		}
		case "session.ext.title": {
			const sid = event.data.sessionId;
			const title = event.data.title?.trim() ?? "";
			updateSlice(sid, (slice) => ({ ...slice, extTitle: title || null }));
			break;
		}
		case "session.ext.editorText": {
			const sid = event.data.sessionId;
			const seq = ++extEventSeq;
			updateSlice(sid, (slice) => ({
				...slice,
				pendingEditorText: { seq, text: event.data.text ?? "" },
			}));
			break;
		}
		case "session.ext.widget": {
			const { sessionId, key, lines, clear, placement } = event.data;
			const wid = `${sessionId}:${key}`;
			updateSlice(sessionId, (slice) => {
				const widgets = { ...slice.widgets };
				if (clear) delete widgets[wid];
				else widgets[wid] = { sessionId, key, lines: [...(lines ?? [])], placement };
				return { ...slice, widgets };
			});
			break;
		}
		case "ui.changed": {
			const conn = useConnectionStore.getState().conn;
			if (conn) {
				void useDesktopLayoutStore.getState().handleUiChanged(conn, event.data);
			}
			break;
		}
		case "workspace.trust.changed": {
			useWorkspaceStore.getState().applyTrustChanged(event.data);
			break;
		}
		default:
			break;
	}
}

/**
 * The session timeline derived from that session's tree store. The tree mutates
 * in place, so `revision` is the cache key: it changes on every snapshot/append.
 */
export function useSessionTimeline(targetSessionId?: string | null): SessionEntry[] {
	const focusedId = useConnectionStore((s) => s.sessionId);
	const effectiveId = targetSessionId ?? focusedId;
	const revision = useConnectionStore((s) => getSessionRuntime(s, effectiveId).revision);
	return useMemo(() => {
		if (!effectiveId) return [];
		const instance = sessionTrees.get(effectiveId);
		return instance ? instance.timeline() : [];
	}, [effectiveId, revision]);
}

/** Session-tree metadata for the history panel; recomputed on tree revision. */
export function useSessionTreeView(targetSessionId?: string | null): SessionTreeView {
	const focusedId = useConnectionStore((s) => s.sessionId);
	const effectiveId = targetSessionId ?? focusedId;
	const revision = useConnectionStore((s) => getSessionRuntime(s, effectiveId).revision);
	return useMemo(() => {
		const instance = effectiveId ? sessionTrees.get(effectiveId) : undefined;
		if (!instance) {
			return { nodes: [], leafId: null, activePath: new Set<string>() };
		}
		const nodes = instance.treeNodes();
		const activePath = new Set<string>();
		let cursor = instance.currentLeafId;
		while (cursor) {
			activePath.add(cursor);
			const node = nodes.find((n) => n.id === cursor);
			cursor = node?.parentId ?? null;
		}
		return { nodes, leafId: instance.currentLeafId, activePath };
	}, [effectiveId, revision]);
}

export const workspaceApplyFsChanged = useWorkspaceStore.getState().applyFsChanged;
