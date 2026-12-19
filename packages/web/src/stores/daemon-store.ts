import { create } from "zustand";
import { PieConnection } from "@pie/client";
import { createWsTransportFactory } from "@pie/client/ws";
import type { WorkspaceInfo } from "@pie/protocol";
import {
	normalizeWsUrl,
	saveConnection,
	writeSessionToken,
} from "../lib/connection-params";

export type ConnectionStatus = "idle" | "connecting" | "connected" | "failed" | "disconnected";
export type ConnectionErrorKind = "invalid_url" | "connect" | null;

let connectSeq = 0;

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
	errorKind: ConnectionErrorKind;
	error: string | null;

	connect: (rawUrl: string, token: string, initialWorkspace?: string) => Promise<boolean>;
	disconnect: () => void;
	selectWorkspace: (workspacePath: string) => Promise<void>;
	refreshWorkspaces: () => Promise<void>;
}

function safeClose(conn: PieConnection | null): void {
	if (!conn) return;
	try {
		conn.close();
	} catch {
		// Ignore close errors from stale connections.
	}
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

			// Guard against StrictMode double-mount or superseded connect attempts.
			if (seq !== connectSeq) {
				safeClose(conn);
				return false;
			}

			const ack = await conn.hello;
			if (seq !== connectSeq) {
				safeClose(conn);
				return false;
			}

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

			if (initialWorkspace && initialWorkspace.trim()) {
				await get().selectWorkspace(initialWorkspace.trim());
			}
			await get().refreshWorkspaces();

			if (!get().activeWorkspaceId && get().workspaces.length > 0) {
				await get().selectWorkspace(get().workspaces[0]!.path);
			}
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
			set({
				activeWorkspaceId: opened.path,
				activeWorkspaceName: opened.name,
				workspaces: nextWorkspaces,
				activeBranch: null,
			});
			saveConnection({
				url: get().wsUrl ?? "",
				workspace: opened.path,
			});

			try {
				const git = await conn.request("git.status", { workspaceId: opened.path });
				if (get().conn === conn && get().activeWorkspaceId === opened.path) {
					set({ activeBranch: git.branch ?? null });
				}
			} catch {
				// Non-git directories leave branch empty.
			}
		} catch (err) {
			if (get().conn !== conn) return;
			set({ errorKind: "connect", error: err instanceof Error ? err.message : String(err) });
		}
	},
}));
