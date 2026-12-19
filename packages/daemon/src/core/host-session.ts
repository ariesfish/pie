/**
 * HostSession: daemon-side wrapper of one Pi `AgentSession`.
 *
 * Owns: subscription/wiring of pi events -> wire events (with delta
 * coalescing), the host ExtensionUIContext, snapshot production, and the
 * P0 command surface (prompt/steer/followUp/abort/queue/stats).
 */

import {
	type AgentSession,
	type AgentSessionEvent,
	DefaultResourceLoader,
	createAgentSession,
	getAgentDir as getDefaultAgentDir,
	SessionManager,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
	newId,
	type ConfigApplySessionResult,
	type ConfigFile,
	type ContextUsage,
	type EventData,
	type EventName,
	type ExtActionInfo,
	type ExtActionInvokeResult,
	type ModelCatalogItem,
	type ModelRef,
	type SessionSnapshot,
	type SessionStateInfo,
	type ThinkingLevel,
	type TreeNodeMeta,
} from "@pie/protocol";
import {
	buildStateInfo,
	mapImages,
	mapModel,
	mapModelCatalog,
	mapSessionEntry,
	mapTree,
} from "../pi/adapter.js";
import type { WireEvent } from "../pi/events.js";
import { PartialCoalescer, mapSessionEvent, partialDeltaFromUpdate } from "../pi/events.js";
import { createHostUiContext, type DialogRegistry } from "../pi/ui-context.js";
import {
	PermissionGate,
	createPermissionExtension,
	type PermissionMode,
	type WirePermissionRequest,
	type WirePermissionSettled,
} from "../pi/permissions.js";

export type EmitFn = (ev: WireEvent) => void;

export interface HostSessionOptions {
	/** Workspace cwd. Required for "new"/"continue"; derived from the session header for "open". */
	cwd?: string;
	agentDir?: string;
	sessionDir?: string;
	/** Open mode: new | continue-recent | open-path | branch-off-parent. */
	mode: "new" | "continue" | "open" | "branch";
	sessionPath?: string;
	/** For mode "branch": the source session file recorded as parent (runtime.fork parity). */
	parentSessionPath?: string;
	model?: ModelRef;
	thinkingLevel?: ThinkingLevel;
	emit: EmitFn;
	/** Permission card policy. Default: "off" (Pi TUI parity). */
	permissionMode?: PermissionMode;
	/** Permission card timeout. Default: PERMISSION_TIMEOUT_MS (10 min). */
	permissionTimeoutMs?: number;
	/** Whether project-level extensions/skills are trusted. Default: true for opened workspaces. */
	projectTrusted?: boolean | ((cwd: string) => boolean);
}

/** One attached client (daemon->client writer + presentation lock). */
export interface ClientHandle {
	connectionId: string;
	/** Sessions this client subscribes to. */
	subscribed: Set<string>;
}

/** Entries in an attach snapshot; older entries load through session.entries. */
export const SNAPSHOT_ENTRY_LIMIT = 120;
/** Hard cap for one session.entries page. */
export const ENTRY_PAGE_MAX = 500;
export const ENTRY_PAGE_DEFAULT = 100;

export interface EntryPage<T> {
	page: T[];
	hasMore: boolean;
	nextCursor: string | null;
}

/**
 * Page a branch backwards. `before` is exclusive; the returned newer page keeps
 * file order (oldest -> newest) and `nextCursor` points at its oldest entry.
 * Returns null when `before` is not on this branch.
 */
export function paginateEntries<T extends { id: string }>(
	entries: readonly T[],
	before: string | null,
	limit: number,
): EntryPage<T> | null {
	const end = before ? entries.findIndex((entry) => entry.id === before) : entries.length;
	if (end < 0) return null;
	const size = Math.min(ENTRY_PAGE_MAX, Math.max(1, Math.floor(limit)));
	const start = Math.max(0, end - size);
	const page = entries.slice(start, end);
	return {
		page,
		hasMore: start > 0,
		nextCursor: start > 0 ? (page[0]?.id ?? null) : null,
	};
}

export class HostSessionError extends Error {
	constructor(
		message: string,
		readonly code: string,
	) {
		super(message);
		this.name = "HostSessionError";
	}
}

/**
 * Pure reconciliation (dogfood #1): entries present in the session manager
 * but not yet on the wire — pi's live stream reports message_end without a
 * mirrored entry_appended for message-kind appends, so the host diffs after
 * append-ish events and the agent UI tree catches up.
 */
export function diffUnemittedEntries<T extends { id: string }>(
	emittedIds: ReadonlySet<string>,
	entries: readonly T[],
): T[] {
	return entries.filter((entry) => !emittedIds.has(entry.id));
}

export class HostSession {
	readonly dialogs: DialogRegistry;
	readonly permissionGate: PermissionGate;
	private unsubscribePi?: () => void;
	private readonly partialCoalescer: PartialCoalescer;
	private readonly bashCoalescer: PartialCoalescer;
	private lastStateInfo: SessionStateInfo | undefined;
	/**
	 * Entry ids already visible on the wire (snapshot or emitted). Pi's live
	 * event stream reports message_end without a mirrored entry_appended for
	 * message-kind appends (the dogfood first flight caught a UI tree that
	 * never rendered the transcript), so the host reconciles the wire against
	 * the session manager's tree after append-ish events and emits what is
	 * missing — the host is the wire authority either way.
	 */
	private emittedEntryIds = new Set<string>();
	/** Connection holding write presentation; P0: first attach wins. */
	writerConnection: string | null = null;
	/** Serialize config reloads per session so two clients cannot interleave them. */
	private applyTail: Promise<void> = Promise.resolve();
	/** Prompt/setModel must not interleave with a resource reload. */
	private applyingConfig = false;
	private readonly extensionsBound: Promise<void>;
	private projectTrusted: boolean;

	private constructor(
		readonly session: AgentSession,
		private readonly opts: HostSessionOptions & { cwd: string },
		permissionGate: PermissionGate,
		private readonly settingsManager: SettingsManager,
	) {
		this.projectTrusted =
			typeof opts.projectTrusted === "function"
				? opts.projectTrusted(opts.cwd)
				: (opts.projectTrusted ?? true);
		this.partialCoalescer = new PartialCoalescer((d) => this.emitDirect({ ev: "session.partial.delta", data: d }), 16);
		this.bashCoalescer = new PartialCoalescer((d) => this.emitDirect({ ev: "session.tool.bashDelta", data: d as EventData<"session.tool.bashDelta"> }), 100);

		const { ui, dialogs } = createHostUiContext({
			sessionId: this.sessionId,
			emitExt: (ev, data) => this.emitDirect({ ev: ev as EventName, data: data as never }),
			publishDialog: (request) =>
				this.emitDirect({ ev: "session.ext.dialog", data: request as EventData<"session.ext.dialog"> }),
			publishDialogSettled: (settled) =>
				this.emitDirect({ ev: "session.ext.dialog.settled", data: settled }),
		});
		this.dialogs = dialogs;

		this.permissionGate = permissionGate;

		this.unsubscribePi = session.subscribe((piEvent) => this.handlePiEvent(piEvent));

		// Bind our UI context + rpc-style mode so every extension (built-in or
		// user-installed) renders through the Pie protocol.
		this.extensionsBound = session
			.bindExtensions({ uiContext: ui, mode: "rpc" })
			.catch((err) => console.error(`[host-session ${this.sessionId}] bindExtensions failed:`, err));
	}

	static async open(opts: HostSessionOptions): Promise<HostSession> {
		let cwd = opts.cwd;
		let sessionManager: SessionManager;
		// Sessions persist under the agent dir in Pi's canonical per-cwd slug directory
		// so sessions created in Pie and `pi` TUI/CLI are bidirectionally shared.
		const agentDir = opts.agentDir ?? getDefaultAgentDir();
		const targetCwd = cwd ?? process.cwd();
		const safeSlug = `--${targetCwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`;
		const agentSessionsDir = opts.sessionDir ?? join(agentDir, "sessions", safeSlug);
		if (opts.mode === "open" && opts.sessionPath) {
			sessionManager = SessionManager.open(
				opts.sessionPath,
				opts.sessionDir ?? dirname(opts.sessionPath),
				opts.cwd,
			);
			cwd = opts.cwd ?? sessionManager.getCwd() ?? process.cwd();
		} else if (opts.mode === "continue") {
			cwd = cwd ?? process.cwd();
			sessionManager = SessionManager.continueRecent(cwd, agentSessionsDir);
		} else if (opts.mode === "branch" && opts.parentSessionPath) {
			// runtime.fork parity for "fork before the first entry": a fresh empty
			// session whose header records the source as parentSession.
			cwd = cwd ?? process.cwd();
			sessionManager = SessionManager.create(cwd, agentSessionsDir);
			sessionManager.newSession({ parentSession: opts.parentSessionPath });
		} else {
			cwd = cwd ?? process.cwd();
			sessionManager = SessionManager.create(cwd, agentSessionsDir);
		}

		const settingsManager = SettingsManager.create(cwd, agentDir);
		const trusted =
			typeof opts.projectTrusted === "function"
				? opts.projectTrusted(cwd)
				: (opts.projectTrusted ?? true);
		// A workspace the user explicitly opened through the daemon is trusted
		// unless explicitly overridden or gated by ProjectTrustService.
		settingsManager.setProjectTrusted(trusted);
		// Late-bound holder: the gate publishes through the host once it exists.
		const holder: { host?: HostSession } = {};
		const gate = new PermissionGate({
			mode: opts.permissionMode ?? "off",
			timeoutMs: opts.permissionTimeoutMs,
			sessionId: () => holder.host?.sessionId ?? "(pending)",
			publish: (request: WirePermissionRequest) => holder.host?.emitPermissionRequest(request),
			publishSettled: (settled: WirePermissionSettled) => holder.host?.emitPermissionSettled(settled),
		});

		const resourceLoader = new DefaultResourceLoader({
			cwd,
			agentDir,
			settingsManager,
			// Always install the hidden inline permission interceptor so live
			// `daemon.security.set` transitions take effect immediately on
			// already-open sessions (fast-path no-op when gate.mode === "off").
			extensionFactories: [createPermissionExtension(gate)],
		});
		await resourceLoader.reload();

		const created = await createAgentSession({
			cwd,
			agentDir,
			settingsManager,
			resourceLoader,
			sessionManager,
		});
		const host = new HostSession(created.session, { ...opts, cwd }, gate, settingsManager);
		holder.host = host;
		return host;
	}

	/** Update project trust on an open session and reload extensions if idle. */
	async setProjectTrusted(trusted: boolean): Promise<Omit<ConfigApplySessionResult, "sessionId">> {
		this.projectTrusted = trusted;
		this.settingsManager.setProjectTrusted(trusted);
		return this.applyConfig(["settings"]);
	}

	get sessionId(): string {
		return this.session.sessionId;
	}
	get sessionFile(): string | undefined {
		return this.session.sessionFile;
	}
	get cwd(): string {
		return this.opts.cwd ?? process.cwd();
	}

	dispose(): void {
		this.partialCoalescer.dispose();
		this.bashCoalescer.dispose();
		this.dialogs.cancelAll();
		this.permissionGate.denyAll();
		this.unsubscribePi?.();
		this.session.dispose();
	}

	// ---------------------------------------------------------------------------
	// Wire event plumbing
	// ---------------------------------------------------------------------------

	private emitDirect(ev: WireEvent): void {
		this.opts.emit(ev);
	}

	/** PermissionGate publish target (wire routing lives here, not in the gate). */
	emitPermissionRequest(request: WirePermissionRequest): void {
		this.emitDirect({ ev: "session.permission.request", data: request as EventData<"session.permission.request"> });
	}

	/** PermissionGate settled broadcast target (same routing rule as requests). */
	emitPermissionSettled(settled: WirePermissionSettled): void {
		this.emitDirect({ ev: "session.permission.settled", data: settled as EventData<"session.permission.settled"> });
	}

	/** Emit an event derived from a Pi event, flushing pending deltas first. */
	private emitOrdered(evs: WireEvent[]): void {
		if (evs.length > 0) this.partialCoalescer.flush();
		// Preserve original order; coalesced deltas were flushed before.
		for (const ev of evs) this.emitDirect(ev);
		// Follow with a coarse state summary change when the flags moved.
		const info = buildStateInfo(this.session);
		if (
			!this.lastStateInfo ||
			this.lastStateInfo.isStreaming !== info.isStreaming ||
			this.lastStateInfo.isCompacting !== info.isCompacting ||
			this.lastStateInfo.isRetrying !== info.isRetrying ||
			this.lastStateInfo.pendingMessages !== info.pendingMessages
		) {
			this.lastStateInfo = info;
			this.emitDirect({
				ev: "session.state.changed",
				data: {
					sessionId: this.sessionId,
					isStreaming: info.isStreaming,
					isCompacting: info.isCompacting,
					isRetrying: info.isRetrying,
					pendingMessages: info.pendingMessages,
				},
			});
		}
	}

	private handlePiEvent(piEvent: AgentSessionEvent): void {
		if (piEvent.type === "message_update") {
			const delta = partialDeltaFromUpdate(piEvent, this.sessionId);
			if (delta) {
				this.partialCoalescer.push(delta, this.sessionId);
				return;
			}
			this.partialCoalescer.flush();
			return;
		}
		if (piEvent.type === "bash_execution_update") {
			const requestId = (piEvent as { id?: string }).id;
			this.bashCoalescer.push(
				{
					sessionId: this.sessionId,
					kind: "toolArgs",
					contentIndex: 0,
					delta: piEvent.delta,
					messageId: requestId,
				},
				this.sessionId,
			);
			return;
		}
		const mapped = mapSessionEvent(piEvent, this.sessionId);
		// entry_appended needs the authoritative leafId after append.
		for (const ev of mapped) {
			if (ev.ev === "session.entry.appended") {
				const data = ev.data as { leafId: string | null };
				data.leafId = this.session.sessionManager.getLeafId();
			}
		}
		if (mapped.length > 0) this.emitOrdered(mapped);
		// Reconcile message-kind appends that pi does not mirror as
		// entry_appended on the live stream.
		if (piEvent.type === "message_end" || piEvent.type === "turn_end") {
			this.syncTreeEntries();
		}
		// Context usage moves with usage entries; refresh the gauge (§5.6-D).
		if (piEvent.type === "entry_appended" && piEvent.entry.type === "usage") {
			const usage = this.session.getContextUsage();
			if (usage) {
				this.emitDirect({ ev: "session.contextUsage.changed", data: { sessionId: this.sessionId, usage } });
			}
		}
	}

	private syncTreeEntries(): void {
		const mgr = this.session.sessionManager;
		for (const entry of diffUnemittedEntries(this.emittedEntryIds, mgr.getEntries())) {
			this.emittedEntryIds.add(entry.id);
			this.emitDirect({
				ev: "session.entry.appended",
				data: {
					sessionId: this.sessionId,
					entry: mapSessionEntry(entry),
					leafId: mgr.getLeafId(),
				},
			});
		}
	}

	// ---------------------------------------------------------------------------
	// Entry paging
	// ---------------------------------------------------------------------------

	/**
	 * One page of the root -> leaf branch. `leafId` selects a branch without
	 * changing the active leaf (tree preview); `before` walks older pages.
	 */
	entriesPage(input: {
		leafId?: string;
		before?: string;
		limit?: number;
	}): {
		entries: SessionSnapshot["entries"];
		leafId: string;
		hasMore: boolean;
		nextCursor: string | null;
	} {
		const mgr = this.session.sessionManager;
		const leafId = input.leafId ?? mgr.getLeafId();
		if (!leafId) {
			return { entries: [], leafId: "", hasMore: false, nextCursor: null };
		}
		if (!mgr.getEntry(leafId)) {
			throw new HostSessionError(`Entry not found: ${leafId}`, "not_found");
		}
		const branch = mgr.getBranch(leafId);
		const paged = paginateEntries(branch, input.before ?? null, input.limit ?? ENTRY_PAGE_DEFAULT);
		if (!paged) {
			throw new HostSessionError(`Entry not on this branch: ${String(input.before)}`, "not_found");
		}
		return {
			entries: paged.page.map(mapSessionEntry),
			leafId,
			hasMore: paged.hasMore,
			nextCursor: paged.nextCursor,
		};
	}

	// ---------------------------------------------------------------------------
	// Snapshot
	// ---------------------------------------------------------------------------

	snapshot(): SessionSnapshot {
		const mgr = this.session.sessionManager;
		// A fresh snapshot implies its entries reached the wire with it; late
		// reconciliation must not replay them.
		for (const entry of mgr.getEntries()) this.emittedEntryIds.add(entry.id);
		const tree: TreeNodeMeta[] = mapTree(mgr.getTree());
		const leafId = mgr.getLeafId();
		const page = this.entriesPage({ limit: SNAPSHOT_ENTRY_LIMIT });
		const state = buildStateInfo(this.session);
		this.lastStateInfo = state;
		return {
			sessionId: this.sessionId,
			sessionFile: this.sessionFile,
			name: this.session.sessionName,
			workspaceId: this.opts.cwd,
			snapshotVersion: 1,
			tree,
			leafId,
			entries: page.entries,
			entryWindow: { hasMore: page.hasMore, nextCursor: page.nextCursor },
			state,
			queues: {
				steering: [...this.session.getSteeringMessages()],
				followUp: [...this.session.getFollowUpMessages()],
			},
			contextUsage: this.session.getContextUsage(),
		};
	}

	// ---------------------------------------------------------------------------
	// P0 command surface
	// ---------------------------------------------------------------------------

	/** Prompt with daemon-side refuse-to-guess enforcement (ADR-0001 / §5.5). */
	prompt(
		message: string,
		images: Array<{ data: string; mimeType: string }> | undefined,
		delivery: "auto" | "steer" | "followUp",
		onAccepted: (disposition: "started" | "queued" | "handled" | "error", error?: string) => void,
	): void {
		if (this.applyingConfig) {
			onAccepted("error", "session_streaming: wait for config to finish applying");
			return;
		}
		if (this.session.isStreaming && delivery === "auto") {
			onAccepted("error", "steer_or_follow_required: session is streaming; choose steer or followUp");
			return;
		}
		if (this.session.isCompacting) {
			onAccepted("error", "session_compacting: wait for compaction to finish");
			return;
		}
		const streamingBehavior =
			this.session.isStreaming && (delivery === "steer" || delivery === "followUp") ? delivery : undefined;
		let accepted = false;
		void this.session
			.prompt(message, {
				images: mapImages(images),
				streamingBehavior,
				source: "rpc",
				preflightResult: (disposition) => {
					accepted = true;
					onAccepted(disposition === "queued" ? "queued" : disposition === "handled" ? "handled" : "started");
				},
			})
			.catch((err: unknown) => {
				if (!accepted) onAccepted("error", String((err as Error)?.message ?? err));
			});
	}

	async steer(message: string, images?: Array<{ data: string; mimeType: string }>): Promise<"queued" | "handled"> {
		this.assertNotApplying();
		return (await this.session.steer(message, mapImages(images), { source: "rpc" })) as "queued" | "handled";
	}

	async followUp(message: string, images?: Array<{ data: string; mimeType: string }>): Promise<"queued" | "handled"> {
		this.assertNotApplying();
		return (await this.session.followUp(message, mapImages(images), { source: "rpc" })) as
			| "queued"
			| "handled";
	}

	async abort(): Promise<void> {
		await this.session.abort();
	}

	clearQueue(): { steering: string[]; followUp: string[] } {
		return this.session.clearQueue();
	}

	async navigate(entryId: string, summarize: boolean, label?: string): Promise<{ cancelled: boolean }> {
		this.assertNotApplying();
		if (this.session.isStreaming) {
			throw new HostSessionError("Wait for the current response before navigating", "session_streaming");
		}
		const result = await this.session.navigateTree(entryId, { summarize, label });
		return { cancelled: result.cancelled };
	}

	stats() {
		const stats = this.session.getSessionStats();
		return {
			sessionId: this.sessionId,
			userMessages: stats.userMessages,
			assistantMessages: stats.assistantMessages,
			toolCalls: stats.toolCalls,
			toolResults: stats.toolResults,
			totalMessages: stats.totalMessages,
			tokens: {
				input: stats.tokens.input,
				output: stats.tokens.output,
				cacheRead: stats.tokens.cacheRead,
				cacheWrite: stats.tokens.cacheWrite,
			},
			contextUsage: this.session.getContextUsage(),
		};
	}

	rename(name: string): void {
		this.session.setSessionName(name);
	}

	get isApplyingConfig(): boolean {
		return this.applyingConfig;
	}

	private assertNotApplying(): void {
		if (this.applyingConfig) {
			throw new HostSessionError("Wait for config to finish applying", "session_streaming");
		}
	}

	/**
	 * Apply config files to this session. Models refresh the runtime catalog;
	 * settings/MCP reload resources. Only idle sessions are touched.
	 */
	applyConfig(files: readonly ConfigFile[]): Promise<Omit<ConfigApplySessionResult, "sessionId">> {
		const run = this.applyTail.then(() => this.applyConfigNow(files));
		this.applyTail = run.then(
			() => undefined,
			() => undefined,
		);
		return run;
	}

	private async applyConfigNow(
		files: readonly ConfigFile[],
	): Promise<Omit<ConfigApplySessionResult, "sessionId">> {
		if (!this.session.isIdle) return { status: "busy" };
		this.applyingConfig = true;
		const current = this.session.model;
		const warnings: string[] = [];
		try {
			// Refresh first so extension session_start hooks observe the new catalog.
			if (files.includes("models")) {
				const refreshed = await this.session.modelRuntime.refresh({ allowNetwork: false });
				for (const providerId of refreshed.errors.keys()) warnings.push(providerId);
				if (this.session.modelRuntime.getError()) warnings.push("models.json");
			}
			if (files.some((file) => file !== "models")) {
				await this.session.reload();
			}
			if (files.includes("models") && current) {
				const next = this.session.modelRuntime.getModel(current.provider, current.id);
				// Rebind the refreshed model object without appending a transcript
				// model_change or resetting the session's thinking override.
				if (next) this.session.agent.state.model = next;
				else warnings.push(`${current.provider}/${current.id}`);
			}
			return warnings.length > 0 ? { status: "applied", warnings } : { status: "applied" };
		} catch {
			return { status: "error" };
		} finally {
			this.applyingConfig = false;
		}
	}

	/** Set an active model by provider/id (resolves through the runtime catalog). */
	setModel(provider: string, modelId: string, thinkingLevel?: ThinkingLevel): ModelRef {
		this.assertNotApplying();
		const runtime = this.session.modelRuntime;
		const model = runtime.getModel(provider, modelId);
		if (!model) {
			throw new HostSessionError(`Model not found: ${provider}/${modelId}`, "not_found");
		}
		void this.session.setModel(model as never, {});
		if (thinkingLevel) this.session.setThinkingLevel(thinkingLevel, {});
		return mapModel(model as never);
	}

	setThinking(level: ThinkingLevel): void {
		this.session.setThinkingLevel(level, {});
	}

	/** Model catalog snapshot (available models). */
	models(): ModelCatalogItem[] {
		const available = this.session.modelRuntime.getAvailableSnapshot();
		return available.map((m) =>
			mapModelCatalog(m as unknown as Parameters<typeof mapModelCatalog>[0]),
		);
	}

	/** Map current usage into protocol shape. */
	contextUsage(): ContextUsage | undefined {
		return this.session.getContextUsage();
	}

	// --- P1 surface ----------------------------------------------------------

	/** User messages available as fork points (getForkMessages parity). */
	forkPreview(): Array<{ entryId: string; text: string }> {
		return this.session.getUserMessagesForForking();
	}

	async compact(customInstructions?: string): Promise<Record<string, unknown>> {
		this.assertNotApplying();
		return (await this.session.compact(customInstructions)) as unknown as Record<string, unknown>;
	}

	setAutoCompaction(enabled: boolean): void {
		this.session.setAutoCompactionEnabled(enabled);
	}

	exportHtml(outputPath?: string): Promise<string> {
		return this.session.exportToHtml(outputPath);
	}

	abortRetry(): void {
		this.session.abortRetry();
	}

	abortBashCommand(): void {
		this.session.abortBash();
	}

	/** Scoped model cycle list (Ctrl+P parity). */
	setScope(scoped: Array<{ provider: string; id: string; thinkingLevel?: ThinkingLevel }>): void {
		const models = scoped
			.map((entry) => {
				const model = this.session.modelRuntime.getModel(entry.provider, entry.id);
				if (!model) return undefined;
				return { model: model as never, thinkingLevel: entry.thinkingLevel };
			})
			.filter((m): m is NonNullable<typeof m> => m !== undefined);
		this.session.setScopedModels(models);
	}

	/** Merged slash-command catalog (extensions + prompt templates + skills). */
	commandsOverview(): Array<{ name: string; description?: string; source: "extension" | "prompt" | "skill" }> {
		const out: Array<{ name: string; description?: string; source: "extension" | "prompt" | "skill" }> = [];
		for (const command of this.session.extensionRunner.getRegisteredCommands()) {
			out.push({ name: command.name, description: command.description, source: "extension" });
		}
		for (const template of this.session.promptTemplates) {
			out.push({ name: template.name, description: template.description, source: "prompt" });
		}
		for (const skill of this.session.resourceLoader.getSkills().skills) {
			out.push({ name: `skill:${skill.name}`, description: skill.description, source: "skill" });
		}
		return out;
	}

	/** Extension inventory for resources.overview. */
	extensionsOverview(): Array<{ name: string; builtin: boolean; path: string }> {
		const out: Array<{ name: string; builtin: boolean; path: string }> = [];
		for (const ext of this.session.resourceLoader.getExtensions().extensions) {
			if (
				(ext as { hidden?: boolean }).hidden ||
				ext.path === "<inline:pie-permission-gate>"
			) {
				continue;
			}
			out.push({
				name: ext.sourceInfo.path,
				builtin: ext.sourceInfo.path.startsWith("builtin:"),
				path: ext.path,
			});
		}
		return out;
	}

	skillsOverview(): Array<{ name: string; description?: string }> {
		return this.session.resourceLoader
			.getSkills()
			.skills.map((skill) => ({ name: skill.name, description: skill.description }));
	}

	/** Skills with origin metadata (P2c skills.list). */
	skillsList(): Array<{
		name: string;
		description?: string;
		filePath: string;
		origin: string;
		disableModelInvocation: boolean;
	}> {
		return this.session.resourceLoader
			.getSkills()
			.skills.map((skill) => ({
				name: skill.name,
				description: skill.description,
				filePath: skill.filePath,
				origin: [
					skill.sourceInfo.origin,
					skill.sourceInfo.scope,
					skill.sourceInfo.source ?? "",
				]
					.filter(Boolean)
					.join(":"),
				disableModelInvocation: skill.disableModelInvocation,
			}));
	}

	/** Read one skill's body; the path must be one of the loaded skills. */
	readSkill(filePath: string): string {
		const skill = this.session.resourceLoader
			.getSkills()
			.skills.find((s) => s.filePath === filePath);
		if (!skill) {
			throw new HostSessionError(
				"Not a loaded skill of this session; call skills.list first",
				"not_found",
			);
		}
		return readFileSync(filePath, "utf8");
	}

	promptTemplatesOverview(): Array<{ name: string; description?: string }> {
		return this.session.promptTemplates.map((t) => ({ name: t.name, description: t.description }));
	}

	/**
	 * List deterministic Extension Actions exposed by loaded Pi extensions
	 * (ADR-0009, T-005). Uses `extensionRunner.getAllRegisteredTools()` so
	 * built-in core shell tools (bash/edit/write) are never exposed here.
	 */
	listExtensionActions(): ExtActionInfo[] {
		return this.session.extensionRunner.getAllRegisteredTools().map((entry) => {
			const def = entry.definition;
			const annotations = def.annotations
				? {
						readOnlyHint: def.annotations.readOnlyHint,
						destructiveHint: def.annotations.destructiveHint,
						idempotentHint: def.annotations.idempotentHint,
						openWorldHint: def.annotations.openWorldHint,
					}
				: undefined;
			return {
				name: def.name,
				label: def.label ?? def.name,
				description: def.description ?? "",
				extensionPath: entry.sourceInfo.path,
				...(annotations ? { annotations } : {}),
			};
		});
	}

	/**
	 * Deterministically invoke a loaded Pi extension tool without starting an
	 * LLM turn. Flows through `extensionRunner.emitToolCall` so ADR-0002
	 * PermissionGate (and any other tool_call guard extensions) apply identically
	 * to agent-initiated tool calls.
	 */
	async invokeExtensionAction(
		action: string,
		args: Record<string, unknown> = {},
	): Promise<ExtActionInvokeResult> {
		await this.extensionsBound;
		const runner = this.session.extensionRunner;
		const registered = runner.getAllRegisteredTools().find((t) => t.definition.name === action);
		if (!registered) {
			throw new HostSessionError(`Extension action not found: ${action}`, "not_found");
		}
		if (!this.projectTrusted) {
			const projectExtRoot = resolve(this.cwd, ".pi");
			const extPath = registered.sourceInfo.path ? resolve(registered.sourceInfo.path) : "";
			if (extPath.startsWith(`${projectExtRoot}/`) || extPath === projectExtRoot) {
				throw new HostSessionError(
					`Workspace "${this.cwd}" is not trusted to run project extension action "${action}"`,
					"permission_denied",
				);
			}
		}
		const def = registered.definition;
		const toolCallId = newId("act");
		const startedAt = Date.now();

		const gateResult = await runner.emitToolCall({
			type: "tool_call",
			toolCallId,
			toolName: action,
			input: args,
		} as never);
		if (gateResult && "block" in gateResult && gateResult.block) {
			throw new HostSessionError(
				gateResult.reason ?? `${action} blocked by permission policy`,
				"permission_denied",
			);
		}

		const ctx = runner.createToolContext(toolCallId, undefined);
		const result = await def.execute(toolCallId, args as never, undefined, undefined, ctx);
		return {
			action,
			toolCallId,
			content: result.content,
			...(result.details !== undefined ? { details: result.details } : {}),
			durationMs: Date.now() - startedAt,
		};
	}
}
