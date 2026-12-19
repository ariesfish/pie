import { create } from "zustand";
import { PieConnection } from "@pie/client";
import { createWsTransportFactory } from "@pie/client/ws";
import type {
	EventEnvelope,
	ModelCatalogItem,
	ModelRef,
	SessionListItem,
	ThinkingLevel,
	WorkspaceInfo,
} from "@pie/protocol";
import {
	normalizeWsUrl,
	saveConnection,
	writeSessionToken,
} from "../lib/connection-params";
import { useLayoutStore } from "./layout-store";
import { useSessionStore } from "./session-store";
import { useTabsStore } from "./tabs-store";

export type ConnectionStatus = "idle" | "connecting" | "connected" | "failed" | "disconnected";
export type ConnectionErrorKind = "invalid_url" | "connect" | null;
export type DaemonEventListener = (event: EventEnvelope) => void;

export interface RemoteSlashCommand {
	name: string;
	description?: string;
	source: "extension" | "prompt" | "skill";
}

export interface DefaultModelConfig {
	provider?: string;
	model?: string;
	thinkingLevel?: ThinkingLevel;
}

export interface ActivityEventRow {
	id: string;
	seq: number;
	ev: string;
	timestamp: number;
	summary: string;
}

const eventListeners = new Set<DaemonEventListener>();

export function subscribeDaemonEvents(listener: DaemonEventListener): () => void {
	eventListeners.add(listener);
	return () => {
		eventListeners.delete(listener);
	};
}

let connectSeq = 0;
const MAX_ACTIVITY_ROWS = 150;

function summarizeEvent(ev: EventEnvelope): string {
	const data = ev.data as Record<string, unknown> | undefined;
	if (ev.ev === "session.tool.started" || ev.ev === "session.tool.ended") {
		return `${String(data?.toolName ?? "tool")}`;
	}
	if (ev.ev === "session.permission.request") {
		return `Permission: ${String(data?.toolName ?? "tool")}`;
	}
	if (ev.ev === "workspace.fs.changed") {
		const paths = Array.isArray(data?.paths) ? data.paths.length : 0;
		return `${paths} file(s) changed`;
	}
	if (ev.ev === "ui.changed") {
		const kinds = Array.isArray(data?.kinds) ? data.kinds.join(", ") : "";
		return `UI updated (${kinds})`;
	}
	return typeof data?.sessionId === "string" ? data.sessionId.slice(0, 8) : "";
}

function safeClose(conn: PieConnection | null): void {
	if (!conn) return;
	try {
		conn.close();
	} catch {
		// Ignore close errors from stale connections.
	}
}

const VALID_THINKING = new Set<string>(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);

interface DaemonState {
	status: ConnectionStatus;
	conn: PieConnection | null;
	wsUrl: string | null;
	token: string;
	serverId: string | null;
	daemonVersion: string | null;
	piVersion: string | null;
	piAgentDir: string | null;
	workspaces: WorkspaceInfo[];
	activeWorkspaceId: string | null;
	activeWorkspaceName: string | null;
	activeBranch: string | null;
	branchesByWorkspace: Record<string, string | null>;
	sessionsByWorkspace: Record<string, SessionListItem[]>;
	modelsByWorkspace: Record<string, ModelCatalogItem[]>;
	globalModels: ModelCatalogItem[];
	defaultModelConfig: DefaultModelConfig | null;
	globalCommands: RemoteSlashCommand[];
	commandsBySession: Record<string, RemoteSlashCommand[]>;
	skillsCountByWorkspace: Record<string, number>;
	activityLog: ActivityEventRow[];
	errorKind: ConnectionErrorKind;
	error: string | null;

	connect: (rawUrl: string, token: string, initialWorkspace?: string) => Promise<boolean>;
	disconnect: () => void;
	selectWorkspace: (workspacePath: string) => Promise<void>;
	refreshWorkspaces: () => Promise<void>;
	refreshSessions: (workspacePath: string) => Promise<SessionListItem[]>;
	refreshModels: (workspacePath?: string, sessionId?: string) => Promise<void>;
	refreshConfigDefaults: () => Promise<void>;
	refreshCommands: (sessionId: string) => Promise<void>;
	createSession: (
		workspacePath: string,
		opts?: { name?: string; model?: ModelRef; thinkingLevel?: ThinkingLevel },
	) => Promise<{ sessionId: string; sessionFile?: string } | null>;
	renameSession: (sessionId: string, name: string) => Promise<void>;
	deleteSession: (sessionId: string) => Promise<boolean>;
	clearActivityLog: () => void;
}

export const useDaemonStore = create<DaemonState>((set, get) => ({
	status: "idle",
	conn: null,
	wsUrl: null,
	token: "",
	serverId: null,
	daemonVersion: null,
	piVersion: null,
	piAgentDir: null,
	workspaces: [],
	activeWorkspaceId: null,
	activeWorkspaceName: null,
	activeBranch: null,
	branchesByWorkspace: {},
	sessionsByWorkspace: {},
	modelsByWorkspace: {},
	globalModels: [],
	defaultModelConfig: null,
	globalCommands: [],
	commandsBySession: {},
	skillsCountByWorkspace: {},
	activityLog: [],
	errorKind: null,
	error: null,

	async connect(rawUrl, token, initialWorkspace) {
		const wsUrl = normalizeWsUrl(rawUrl);
		if (!wsUrl) {
			set({ status: "failed", errorKind: "invalid_url", error: null });
			return false;
		}

		const seq = ++connectSeq;
		const prev = get().conn;
		if (prev) safeClose(prev);

		set({ status: "connecting", errorKind: null, error: null, wsUrl, token });
		try {
			const conn = await PieConnection.connect({
				client: { kind: "app", version: "0.1.0", platform: "web" },
				token,
				transportFactory: createWsTransportFactory(wsUrl, WebSocket as never),
			});

			if (seq !== connectSeq) {
				safeClose(conn);
				return false;
			}

			const ack = await conn.hello;
			if (seq !== connectSeq) {
				safeClose(conn);
				return false;
			}

			conn.onEvent((ev) => {
				if (get().conn !== conn) return;

				if (ev.ev !== "session.partial.delta" && ev.ev !== "session.tool.bashDelta") {
					set((s) => {
						const row: ActivityEventRow = {
							id: `${ev.seq}-${ev.ev}`,
							seq: ev.seq,
							ev: ev.ev,
							timestamp: Date.now(),
							summary: summarizeEvent(ev),
						};
						const next = [row, ...s.activityLog];
						return { activityLog: next.slice(0, MAX_ACTIVITY_ROWS) };
					});
				}

				if (ev.ev === "session.summary.updated") {
					const item = ev.data.item;
					set((s) => {
						const list = s.sessionsByWorkspace[item.workspaceId] ?? [];
						const exists = list.some((x) => x.sessionId === item.sessionId);
						const nextList = exists
							? list.map((x) => (x.sessionId === item.sessionId ? item : x))
							: [item, ...list];
						return {
							sessionsByWorkspace: { ...s.sessionsByWorkspace, [item.workspaceId]: nextList },
						};
					});
					const nextTitle = item.name || item.firstMessage || item.sessionId.slice(0, 8);
					useTabsStore.getState().updateSessionTitle(item.sessionId, nextTitle);
				} else if (ev.ev === "session.renamed") {
					const { sessionId, name } = ev.data;
					set((s) => {
						const nextMap: Record<string, SessionListItem[]> = {};
						for (const [ws, list] of Object.entries(s.sessionsByWorkspace)) {
							nextMap[ws] = list.map((item) =>
								item.sessionId === sessionId ? { ...item, name: name || undefined } : item,
							);
						}
						return { sessionsByWorkspace: nextMap };
					});
					const all = Object.values(get().sessionsByWorkspace).flat();
					const match = all.find((x) => x.sessionId === sessionId);
					const fallback = match?.firstMessage || sessionId.slice(0, 8);
					useTabsStore.getState().updateSessionTitle(sessionId, name?.trim() || fallback);
				} else if (ev.ev === "daemon.sessions.changed") {
					const ws = ev.data.workspaceId;
					if (ws) {
						void get().refreshSessions(ws);
					} else {
						for (const w of get().workspaces) {
							void get().refreshSessions(w.path);
						}
					}
				}

				useSessionStore.getState().handleEvent(ev, conn);
				for (const listener of eventListeners) {
					listener(ev);
				}
			});

			conn.onClose((err) => {
				if (get().conn === conn) {
					set({
						status: "disconnected",
						conn: null,
						errorKind: err ? "connect" : null,
						error: err?.message ?? null,
					});
				}
			});

			saveConnection({
				url: wsUrl,
				workspace: initialWorkspace ?? get().activeWorkspaceId ?? "",
			});
			writeSessionToken(token);

			set({
				status: "connected",
				conn,
				wsUrl,
				token,
				serverId: ack.serverId,
				daemonVersion: ack.daemon.version,
				piVersion: ack.pi.version,
				piAgentDir: ack.pi.agentDir,
				errorKind: null,
				error: null,
			});

			// Sync configured default model/thinking and full model catalog immediately on connect.
			void get().refreshConfigDefaults();
			void get().refreshModels();

			if (initialWorkspace && initialWorkspace.trim()) {
				await get().selectWorkspace(initialWorkspace.trim());
			}
			await get().refreshWorkspaces();

			if (!get().activeWorkspaceId && get().workspaces.length > 0) {
				await get().selectWorkspace(get().workspaces[0]!.path);
			}

			await Promise.all(get().workspaces.map((w) => get().refreshSessions(w.path)));
			return true;
		} catch (err) {
			if (seq !== connectSeq) return false;
			set({
				status: "failed",
				conn: null,
				errorKind: "connect",
				error: err instanceof Error ? err.message : String(err),
			});
			return false;
		}
	},

	disconnect() {
		connectSeq += 1;
		const conn = get().conn;
		writeSessionToken("");
		useSessionStore.getState().reset();
		useTabsStore.getState().reset();
		useLayoutStore.getState().reset();
		set({
			status: "idle",
			conn: null,
			token: "",
			serverId: null,
			daemonVersion: null,
			piVersion: null,
			piAgentDir: null,
			workspaces: [],
			activeWorkspaceId: null,
			activeWorkspaceName: null,
			activeBranch: null,
			branchesByWorkspace: {},
			sessionsByWorkspace: {},
			modelsByWorkspace: {},
			globalModels: [],
			defaultModelConfig: null,
			globalCommands: [],
			commandsBySession: {},
			skillsCountByWorkspace: {},
			activityLog: [],
			errorKind: null,
			error: null,
		});
		safeClose(conn);
	},

	async refreshWorkspaces() {
		const conn = get().conn;
		if (!conn) return;
		try {
			const res = await conn.request("workspace.list", {});
			if (get().conn !== conn) return;
			const existing = get().workspaces;
			const merged = new Map<string, WorkspaceInfo>();
			for (const w of res.workspaces) merged.set(w.path, w);
			for (const w of existing) {
				if (!merged.has(w.path)) merged.set(w.path, w);
			}
			set({ workspaces: [...merged.values()] });
		} catch {
			// Best-effort refresh.
		}
	},

	async refreshConfigDefaults() {
		const conn = get().conn;
		if (!conn) return;
		try {
			const ov = await conn.request("config.overview", {});
			if (get().conn !== conn) return;
			const lvl = ov.settings.defaultThinkingLevel;
			// Merge configured models.json entries as immediate fallback so names/models
			// are available even before models.list finishes initializing.
			const configuredModels: ModelCatalogItem[] = [];
			for (const prov of ov.models.details) {
				for (const m of prov.models) {
					configuredModels.push({
						provider: prov.id,
						id: m.id,
						name: m.name ?? m.id,
						api: prov.api,
						contextWindow: m.contextWindow,
						maxTokens: m.maxTokens,
					});
				}
			}
			set((s) => {
				const merged = new Map<string, ModelCatalogItem>();
				for (const m of configuredModels) merged.set(`${m.provider}::${m.id}`, m);
				for (const m of s.globalModels) merged.set(`${m.provider}::${m.id}`, m);
				return {
					globalModels: [...merged.values()],
					defaultModelConfig: {
						provider: ov.settings.defaultProvider,
						model: ov.settings.defaultModel,
						thinkingLevel: lvl && VALID_THINKING.has(lvl) ? (lvl as ThinkingLevel) : undefined,
					},
				};
			});
		} catch {
			// Best-effort defaults fetch.
		}
	},

	async selectWorkspace(workspacePath) {
		const conn = get().conn;
		if (!conn) return;
		try {
			const opened = await conn.request("workspace.open", { path: workspacePath });
			if (get().conn !== conn) return;
			const existing = get().workspaces;
			const exists = existing.some((w) => w.path === opened.path);
			const nextWorkspaces = exists
				? existing
				: [{ workspaceId: opened.workspaceId, path: opened.path, name: opened.name }, ...existing];
			set((s) => ({
				activeWorkspaceId: opened.path,
				activeWorkspaceName: opened.name,
				workspaces: nextWorkspaces,
				activeBranch: s.branchesByWorkspace[opened.path] ?? null,
			}));
			saveConnection({
				url: get().wsUrl ?? "",
				workspace: opened.path,
			});

			void get().refreshSessions(opened.path);
			void get().refreshModels(opened.path);
			void conn.request("fs.watch", { workspaceId: opened.path }).catch(() => {});
			void conn
				.request("resources.overview", { workspaceId: opened.path })
				.then((res) => {
					if (get().conn !== conn) return;
					set((s) => ({
						skillsCountByWorkspace: {
							...s.skillsCountByWorkspace,
							[opened.path]: res.skills.length,
						},
						globalCommands: res.commands.length > 0 ? res.commands : s.globalCommands,
					}));
				})
				.catch(() => {});

			try {
				const git = await conn.request("git.status", { workspaceId: opened.path });
				if (get().conn === conn) {
					const branch = git.branch ?? null;
					set((s) => ({
						branchesByWorkspace: { ...s.branchesByWorkspace, [opened.path]: branch },
						...(s.activeWorkspaceId === opened.path ? { activeBranch: branch } : {}),
					}));
				}
			} catch {
				// Non-git directories leave branch empty.
			}
		} catch (err) {
			if (get().conn !== conn) return;
			set({ errorKind: "connect", error: err instanceof Error ? err.message : String(err) });
		}
	},

	async refreshSessions(workspacePath) {
		const conn = get().conn;
		if (!conn) return [];
		try {
			const res = await conn.request("session.list", { workspaceId: workspacePath });
			if (get().conn !== conn) return [];
			const sorted = [...res.sessions].sort(
				(a, b) => Date.parse(b.modified) - Date.parse(a.modified),
			);
			set((s) => ({
				sessionsByWorkspace: { ...s.sessionsByWorkspace, [workspacePath]: sorted },
			}));
			return sorted;
		} catch {
			return [];
		}
	},

	async refreshModels(workspacePath, sessionId) {
		const conn = get().conn;
		if (!conn) return;
		try {
			const args = sessionId
				? ({ workspaceId: workspacePath ?? "", sessionId } as unknown as { workspaceId: string })
				: { workspaceId: workspacePath ?? "" };
			const res = await conn.request("models.list", args);
			if (get().conn !== conn) return;
			set((s) => {
				const nextGlobal = res.models.length > 0 ? res.models : s.globalModels;
				return {
					globalModels: nextGlobal,
					...(workspacePath && res.models.length > 0
						? { modelsByWorkspace: { ...s.modelsByWorkspace, [workspacePath]: res.models } }
						: {}),
				};
			});
		} catch {
			// Best-effort catalog fetch.
		}
	},

	async refreshCommands(sessionId) {
		const conn = get().conn;
		if (!conn || !sessionId) return;
		try {
			const res = await conn.request(
				"commands.list",
				{ sessionId } as unknown as { workspaceId: string },
			);
			if (get().conn !== conn) return;
			set((s) => ({
				commandsBySession: { ...s.commandsBySession, [sessionId]: res.commands },
				globalCommands: res.commands.length > 0 ? res.commands : s.globalCommands,
			}));
		} catch {
			// Session may not be open yet; keep fallback globalCommands.
		}
	},

	async createSession(workspacePath, opts) {
		const conn = get().conn;
		if (!conn) return null;
		const created = await conn.request("session.create", {
			workspaceId: workspacePath,
			name: opts?.name,
			model: opts?.model,
			thinkingLevel: opts?.thinkingLevel,
		});
		void get().refreshSessions(workspacePath);
		return created;
	},

	async renameSession(sessionId, name) {
		const conn = get().conn;
		if (!conn) return;
		try {
			await conn.request("session.rename", { sessionId, name });
			for (const [ws, list] of Object.entries(get().sessionsByWorkspace)) {
				if (list.some((item) => item.sessionId === sessionId)) {
					void get().refreshSessions(ws);
					const item = list.find((x) => x.sessionId === sessionId);
					const nextTitle = name.trim() || item?.firstMessage || sessionId.slice(0, 8);
					useTabsStore.getState().updateSessionTitle(sessionId, nextTitle);
				}
			}
		} catch (err) {
			set({ errorKind: "connect", error: err instanceof Error ? err.message : String(err) });
		}
	},

	async deleteSession(sessionId) {
		const conn = get().conn;
		if (!conn) return false;
		try {
			const res = await conn.request("session.delete", { sessionId });
			// Close matching tab & detach if active.
			useTabsStore.getState().closeTab(`session:${sessionId}`);
			if (useSessionStore.getState().activeSessionId === sessionId) {
				await useSessionStore.getState().detachCurrent(null);
			}
			set((s) => {
				const nextMap: Record<string, SessionListItem[]> = {};
				for (const [ws, list] of Object.entries(s.sessionsByWorkspace)) {
					nextMap[ws] = list.filter((item) => item.sessionId !== sessionId);
				}
				return { sessionsByWorkspace: nextMap };
			});
			if (res.workspaceId) {
				void get().refreshSessions(res.workspaceId);
			}
			return res.deleted;
		} catch (err) {
			set({ errorKind: "connect", error: err instanceof Error ? err.message : String(err) });
			return false;
		}
	},

	clearActivityLog() {
		set({ activityLog: [] });
	},
}));
