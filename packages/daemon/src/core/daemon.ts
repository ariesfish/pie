/**
 * Daemon core: session registry, event fan-out, presentation lock basics,
 * and workspaces. The WS layer (server/) owns transport concerns.
 */

import { existsSync, readdirSync, realpathSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve as resolvePath, sep } from "node:path";
import { SessionManager, type SessionInfo } from "@earendil-works/pi-coding-agent";
import type { SessionListItem, WorkspaceInfo } from "@pie/protocol";
import { HostSession, HostSessionError, type HostSessionOptions } from "./host-session.js";
import type { WireEvent } from "../pi/events.js";

/** Match Pi SDK's `getDefaultSessionDirPath` cwd slug encoding. */
export function encodePiSessionDirSlug(cwd: string): string {
	const resolvedCwd = resolvePath(cwd);
	return `--${resolvedCwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
}

/**
 * List Pi session metadata from both standard per-cwd slug subdirectories
 * (`<sessionsDir>/--<slug>--/*.jsonl`, used by `pi` TUI/CLI) and legacy flat
 * files directly under `<sessionsDir>/*.jsonl`.
 */
async function discoverAllSessionInfos(sessionsDir: string): Promise<SessionInfo[]> {
	if (!existsSync(sessionsDir)) return [];
	const dirsToScan: string[] = [sessionsDir];
	try {
		for (const entry of readdirSync(sessionsDir, { withFileTypes: true })) {
			if ((entry.isDirectory() || entry.isSymbolicLink()) && entry.name.startsWith("--")) {
				dirsToScan.push(join(sessionsDir, entry.name));
			}
		}
	} catch {
		// Best-effort directory enumeration.
	}

	const results = await Promise.all(
		dirsToScan.map((dir) => SessionManager.listAll(dir).catch(() => [] as SessionInfo[])),
	);
	const byId = new Map<string, SessionInfo>();
	for (const batch of results) {
		for (const info of batch) {
			if (!byId.has(info.id)) byId.set(info.id, info);
		}
	}
	return [...byId.values()];
}

async function discoverWorkspaceSessionInfos(
	sessionsDir: string,
	workspaceId: string,
	recursive: boolean,
): Promise<SessionInfo[]> {
	if (!existsSync(sessionsDir)) return [];
	const resolvedWs = resolvePath(workspaceId);
	const prefixMatch = (cwd: string): boolean => {
		const resolvedCwd = resolvePath(cwd);
		return resolvedCwd === resolvedWs || (recursive && resolvedCwd.startsWith(`${resolvedWs}${sep}`));
	};

	if (recursive) {
		return (await discoverAllSessionInfos(sessionsDir)).filter((info) => prefixMatch(info.cwd));
	}

	// Fast O(1) lookup for one workspace: check its Pi slug subdir + flat root files.
	const slugDir = join(sessionsDir, encodePiSessionDirSlug(resolvedWs));
	const buckets = await Promise.all([
		existsSync(slugDir)
			? SessionManager.list(resolvedWs, slugDir).catch(() => [] as SessionInfo[])
			: Promise.resolve([] as SessionInfo[]),
		SessionManager.list(resolvedWs, sessionsDir).catch(() => [] as SessionInfo[]),
	]);
	const byId = new Map<string, SessionInfo>();
	for (const batch of buckets) {
		for (const info of batch) {
			if (prefixMatch(info.cwd) && !byId.has(info.id)) {
				byId.set(info.id, info);
			}
		}
	}
	return [...byId.values()];
}

export interface EmitToConnections {
	(event: WireEvent, subscribersFilter: (connectionId: string, subscribed: Set<string>) => boolean): void;
}

export interface DaemonDeps {
	agentDir?: string;
	/** Fan a session-scoped wire event to subscribed connections. */
	emitToConnections: EmitToConnections;
}

function makeNoopEmit(): HostSessionOptions["emit"] {
	// Overwritten in openSession before construction; sessions created before
	// any connection exists simply drop their events (nothing to fan out yet).
	return () => {};
}

export class SessionRegistry {
	private sessions = new Map<string, HostSession>();
	private workspaces = new Set<string>();
	/** Default emit binding handed to freshly-opened sessions. */
	private currentEmit: HostSessionOptions["emit"] = makeNoopEmit();

	constructor(private readonly deps: DaemonDeps) {}

	get open(): HostSession[] {
		return [...this.sessions.values()];
	}

	get size(): number {
		return this.sessions.size;
	}

	get(sessionId: string): HostSession | undefined {
		return this.sessions.get(sessionId);
	}

	hasWriter(sessionId: string): boolean {
		return this.sessions.get(sessionId)?.writerConnection != null;
	}

	rememberWorkspace(path: string): void {
		this.workspaces.add(path);
	}

	/** Create a new (or continue/open/branch) session in a workspace. */
	async openSession(opts: {
		cwd?: string;
		mode: HostSessionOptions["mode"];
		sessionPath?: string;
		parentSessionPath?: string;
		emit?: HostSessionOptions["emit"];
		permissionMode?: HostSessionOptions["permissionMode"];
		permissionTimeoutMs?: number;
		projectTrusted?: HostSessionOptions["projectTrusted"];
	}): Promise<HostSession> {
		if (opts.cwd) this.rememberWorkspace(opts.cwd);
		this.currentEmit = opts.emit ?? this.currentEmit;
		const host = await HostSession.open({
			cwd: opts.cwd,
			agentDir: this.deps.agentDir,
			mode: opts.mode,
			sessionPath: opts.sessionPath,
			parentSessionPath: opts.parentSessionPath,
			emit: (ev) => opts.emit?.(ev),
			permissionMode: opts.permissionMode,
			permissionTimeoutMs: opts.permissionTimeoutMs,
			projectTrusted: opts.projectTrusted,
		});
		this.sessions.set(host.sessionId, host);
		return host;
	}

	/**
	 * Fork a daemon-held session at an entry (runtime.fork semantics, without
	 * replacing the source session: the daemon keeps both open).
	 *
	 * position "at": the new session's leaf is `entryId` (branch starting there);
	 * position "before": `entryId` must be a user message, the branch starts at
	 * its parent and the message text is returned for the composer.
	 */
	async forkSession(
		sessionId: string,
		entryId: string,
		position: "at" | "before",
		opts: {
			permissionMode?: HostSessionOptions["permissionMode"];
			permissionTimeoutMs?: number;
			projectTrusted?: HostSessionOptions["projectTrusted"];
		},
	): Promise<{ sessionId: string; sessionFile?: string; selectedText?: string }> {
		const host = this.sessions.get(sessionId);
		if (!host) throw new HostSessionError(`Session not open: ${sessionId}`, "not_found");
		if (host.session.isStreaming || host.isApplyingConfig) {
			throw new HostSessionError("Wait for the current response before forking", "session_streaming");
		}
		const sourceFile = host.sessionFile;
		if (!sourceFile || !existsSync(sourceFile)) {
			throw new HostSessionError(
				"This session has not been saved yet. Send a message before forking it.",
			"pi_error",
			);
		}

		const sourceManager = SessionManager.open(sourceFile, host.session.sessionManager.getSessionDir());
		const entry = sourceManager.getEntry(entryId);
		if (!entry) throw new HostSessionError(`Entry not found: ${entryId}`, "not_found");

		let targetLeafId: string | null;
		let forkPath: string | undefined;
		let forkMode: "open" | "branch";
		if (position === "at") {
			targetLeafId = entry.id;
			forkPath = sourceManager.createBranchedSession(targetLeafId);
			if (!forkPath) throw new HostSessionError("Failed to create forked session", "pi_error");
			forkMode = "open";
		} else {
			if (entry.type !== "message" || entry.message.role !== "user") {
				throw new HostSessionError("position=before requires a user message entry", "invalid_args");
			}
			targetLeafId = entry.parentId;
			if (targetLeafId) {
				forkPath = sourceManager.createBranchedSession(targetLeafId);
				if (!forkPath) throw new HostSessionError("Failed to create forked session", "pi_error");
				forkMode = "open";
			} else {
				// Fork before the very first entry: a fresh session recording the
				// source as parent (lazy file, runtime.fork parity).
				forkMode = "branch";
			}
		}

		const forkEmit = this.currentEmit;
		const forked = await this.openSession({
			cwd: sourceManager.getCwd(),
			mode: forkMode,
			sessionPath: forkMode === "open" ? forkPath : undefined,
			parentSessionPath: sourceFile,
			emit: (ev) => forkEmit(ev),
			permissionMode: opts.permissionMode,
			permissionTimeoutMs: opts.permissionTimeoutMs,
			projectTrusted: opts.projectTrusted,
		});
		return {
			sessionId: forked.sessionId,
			sessionFile: forked.sessionFile,
		};
	}

	close(sessionId: string): boolean {
		const host = this.sessions.get(sessionId);
		if (!host) return false;
		host.dispose();
		this.sessions.delete(sessionId);
		return true;
	}

	/**
	 * Rename a session this daemon does not hold open: locate the session file
	 * on disk and append a session_info entry directly (no attach, no open-side
	 * effects). Empty/whitespace names pass through as an explicit clear.
	 * Returns false when no session file matches the id.
	 */
	async renameOnDisk(sessionId: string, name: string): Promise<boolean> {
		const sessionsDir = join(this.deps.agentDir ?? homedir(), "sessions");
		const infos = await discoverAllSessionInfos(sessionsDir);
		const info = infos.find((i) => i.id === sessionId);
		if (!info) return false;
		SessionManager.open(info.path, dirname(info.path), info.cwd).appendSessionInfo(name);
		return true;
	}

	/**
	 * Permanently delete a session: dispose any live in-memory instance and
	 * unlink its JSONL file (strictly confined to `<agentDir>/sessions`).
	 */
	async deleteSession(sessionId: string): Promise<{ deleted: boolean; workspaceId?: string }> {
		const sessionsDir = join(this.deps.agentDir ?? homedir(), "sessions");
		const host = this.sessions.get(sessionId);
		let filePath = host?.sessionFile;
		let workspaceId = host?.cwd;
		let deleted = false;

		if (host) {
			try {
				if (host.session.isStreaming) await host.abort();
			} catch {
				// Best-effort abort before dispose.
			}
			host.dispose();
			this.sessions.delete(sessionId);
			deleted = true;
		}

		if (!filePath && existsSync(sessionsDir)) {
			const infos = await discoverAllSessionInfos(sessionsDir);
			const info = infos.find((i) => i.id === sessionId);
			if (info) {
				filePath = info.path;
				workspaceId = workspaceId ?? info.cwd;
			}
		}

		if (filePath && existsSync(filePath) && existsSync(sessionsDir)) {
			const rootReal = realpathSync(sessionsDir);
			const targetReal = realpathSync(filePath);
			const rel = relative(rootReal, targetReal);
			const withinRoot =
				rel !== "" &&
				!rel.startsWith("..") &&
				!rel.startsWith(sep) &&
				!rel.includes(`..${sep}`) &&
				targetReal.endsWith(".jsonl");
			if (withinRoot) {
				unlinkSync(targetReal);
				deleted = true;
			}
		}

		return { deleted, workspaceId };
	}

	/**
	 * Read-only session listing for a workspace. Lists both daemon-held
	 * sessions and Pi JSONL files on disk (same storage as `pi` TUI/CLI).
	 *
	 * Note: Pi flushes a session file lazily — a session created but with no
	 * appended entries yet has no file on disk — so the registry-held sessions
	 * are merged in explicitly.
	 */
	async listSessions(workspaceId: string, recursive = false): Promise<SessionListItem[]> {
		// Recursive mode: a workspace is a container (e.g. ~/Projects/github);
		// projects are the git sub-repos beneath it. pi buckets sessions by the
		// project cwd (session dir slug), so listAll + prefix filter yields
		// every session under the workspace tree, each carrying its own cwd.
		const resolvedWs = resolvePath(workspaceId);
		const prefixMatch = (cwd: string): boolean => {
			const resolvedCwd = resolvePath(cwd);
			return resolvedCwd === resolvedWs || (recursive && resolvedCwd.startsWith(`${resolvedWs}${sep}`));
		};
		// Sessions live under the agent dir (host-session pins new sessions
		// there); hermetic agent dirs must list their own tree, not ~/.pi/agent.
		const sessionsDir = join(this.deps.agentDir ?? homedir(), "sessions");
		const infos = await discoverWorkspaceSessionInfos(sessionsDir, workspaceId, recursive);
		const items: SessionListItem[] = infos.map((info) => {
			const host = this.sessions.get(info.id);
			return {
				sessionId: info.id,
				path: info.path,
				workspaceId: info.cwd,
				name: info.name,
				created: info.created.toISOString(),
				modified: info.modified.toISOString(),
				messageCount: info.messageCount,
				firstMessage: info.firstMessage,
				parentSessionPath: info.parentSessionPath,
				open: Boolean(host),
				pending: Boolean(host?.session.isStreaming),
			};
		});
		for (const host of this.sessions.values()) {
			if (!prefixMatch(host.cwd)) continue;
			if (items.some((item) => item.sessionId === host.sessionId)) continue;
			items.push({
				sessionId: host.sessionId,
				path: host.sessionFile ?? "",
				workspaceId,
				name: host.session.sessionName,
				created: new Date().toISOString(),
				modified: new Date().toISOString(),
				messageCount: host.session.messages.length,
				// Wire carries data only: a not-yet-persisted session has no first
				// message. Display text is the app's job (i18n fallback).
				firstMessage: "",
				parentSessionPath: undefined,
				open: true,
				pending: host.session.isStreaming,
			});
		}
		return items;
	}

	workspacesInfo(): WorkspaceInfo[] {
		return [...this.workspaces].map((path) => ({
			workspaceId: path,
			path,
			name: path.split("/").filter(Boolean).pop() ?? path,
		}));
	}
}
