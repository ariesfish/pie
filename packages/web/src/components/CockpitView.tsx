import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { useTranslation } from "react-i18next";
import {
	ChevronDown,
	ChevronRight,
	FileCode2,
	Search,
	ShieldAlert,
	Sparkles,
	Terminal,
	User,
	Wrench,
	X,
} from "lucide-react";
import {
	isMessageEntry,
	type AssistantMessage,
	type ContentBlock,
	type ExtDialogData,
	type MessageEntry,
	type PermissionRequestData,
	type ToolCallBlock,
	type ToolResultMessage,
	type UserMessage,
} from "@pie/protocol";

import { renderMarkdown } from "../lib/markdown";
import { mergeSlashCommands, type ParsedSlashInput } from "../lib/slash-commands";
import { useDaemonStore } from "../stores/daemon-store";
import { useSessionStore, type LivePhase, type LiveToolState } from "../stores/session-store";
import { useShellUiStore } from "../stores/shell-ui-store";
import { CommandDock } from "./CommandDock";

export interface CockpitViewProps {
	onSlashCommand?: (parsed: ParsedSlashInput) => boolean | Promise<boolean>;
}

function extractUserText(msg: UserMessage): {
	text: string;
	images: Array<{ data: string; mimeType: string }>;
} {
	if (typeof msg.content === "string") return { text: msg.content, images: [] };
	const texts: string[] = [];
	const images: Array<{ data: string; mimeType: string }> = [];
	for (const block of msg.content) {
		if (block.type === "text") texts.push(block.text);
		else if (block.type === "image") images.push({ data: block.data, mimeType: block.mimeType });
	}
	return { text: texts.join("\n"), images };
}

function summarizeArgs(args: Record<string, unknown> | undefined): string {
	if (!args) return "";
	for (const key of ["path", "command", "pattern", "query", "url", "action"]) {
		if (typeof args[key] === "string" && args[key]) return String(args[key]);
	}
	const entries = Object.entries(args);
	if (entries.length === 0) return "";
	const [k, v] = entries[0]!;
	const s = typeof v === "string" ? v : JSON.stringify(v);
	return `${k}: ${s ?? ""}`.slice(0, 90);
}

function formatToolResultText(result: unknown): string {
	if (result === null || result === undefined) return "";
	if (typeof result === "string") return result;
	if (Array.isArray(result)) {
		return result
			.map((b) =>
				b && typeof b === "object" && "text" in b && typeof (b as { text?: unknown }).text === "string"
					? (b as { text: string }).text
					: JSON.stringify(b),
			)
			.join("\n");
	}
	return JSON.stringify(result, null, 2);
}

function MarkdownBlock({ text }: { text: string }) {
	const { t } = useTranslation();
	const copyLabel = t("common.copy");
	const diagramLabel = t("common.diagram");
	const sourceLabel = t("common.source");
	const html = useMemo(
		() => renderMarkdown(text, { copyLabel, diagramLabel, sourceLabel }),
		[text, copyLabel, diagramLabel, sourceLabel],
	);

	const handleClick = (ev: MouseEvent<HTMLDivElement>) => {
		const target = ev.target as HTMLElement | null;
		const toggleBtn = target?.closest<HTMLButtonElement>("button[data-mermaid-toggle]");
		if (toggleBtn) {
			const block = toggleBtn.closest<HTMLElement>(".mermaid-block");
			if (block) {
				const showingSource = block.dataset.view === "source";
				block.dataset.view = showingSource ? "diagram" : "source";
				toggleBtn.textContent = showingSource
					? (toggleBtn.dataset.labelSource ?? sourceLabel)
					: (toggleBtn.dataset.labelDiagram ?? diagramLabel);
			}
			return;
		}
		const btn = target?.closest<HTMLButtonElement>("button[data-copy-code]");
		if (!btn) return;
		const encoded = btn.dataset.copyCode;
		if (!encoded) return;
		try {
			const decoded = decodeURIComponent(encoded);
			void navigator.clipboard?.writeText(decoded);
			btn.textContent = t("common.copied");
			window.setTimeout(() => {
				btn.textContent = t("common.copy");
			}, 1500);
		} catch {
			// Ignore clipboard failures in restricted contexts.
		}
	};

	return (
		<div
			className="assistant-msg"
			onClick={handleClick}
			dangerouslySetInnerHTML={{ __html: html }}
		/>
	);
}

function ReasoningBlock({
	text,
	streaming,
	meta,
	encrypted,
	defaultOpen,
}: {
	text: string;
	streaming?: boolean;
	meta?: string;
	encrypted?: boolean;
	defaultOpen: boolean;
}) {
	const { t } = useTranslation();
	const [manualOpen, setManualOpen] = useState<boolean | null>(null);
	const open = manualOpen ?? defaultOpen;

	return (
		<div className={`thought-block${open ? " open" : ""}`} data-testid="reasoning-block">
			<button
				type="button"
				className="thought-head"
				aria-expanded={open}
				onClick={() => setManualOpen(!open)}
			>
				<Sparkles
					size={12.5}
					strokeWidth={1.8}
					className={streaming ? "thought-icon live-pulse" : "thought-icon"}
					aria-hidden="true"
				/>
				<span>{streaming ? t("cockpit.reasoningStreaming") : t("cockpit.reasoning")}</span>
				{meta ? <span className="thought-meta mono">{meta}</span> : null}
				<span className="thought-chevron" aria-hidden="true">
					{open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
				</span>
			</button>
			{open ? (
				<div className="thought-body" data-testid="reasoning-body">
					{text || (encrypted ? t("cockpit.reasoningEncrypted") : "")}
				</div>
			) : null}
		</div>
	);
}

function LiveActivityIndicator({
	phase,
	startedAt,
}: {
	phase: LivePhase;
	startedAt: number | null;
}) {
	const { t } = useTranslation();
	const [now, setNow] = useState(() => Date.now());

	useEffect(() => {
		if (!startedAt) return;
		const timer = window.setInterval(() => setNow(Date.now()), 200);
		return () => window.clearInterval(timer);
	}, [startedAt]);

	const elapsedSec = startedAt ? Math.max(0, (now - startedAt) / 1000).toFixed(1) : "0.0";
	const label =
		phase === "submitting"
			? t("cockpit.phaseSubmitting")
			: phase === "tool"
				? t("cockpit.phaseTool")
				: phase === "responding"
					? t("cockpit.phaseResponding")
					: t("cockpit.phaseThinking");

	return (
		<div className="live-activity-card" role="status" data-testid="live-activity-indicator">
			<span className="live-activity-left">
				<span className="pulse-dot live-pulse" aria-hidden="true" />
				<span>{label}</span>
			</span>
			<span className="mono" style={{ color: "var(--fg3)" }}>
				{elapsedSec}s
			</span>
		</div>
	);
}

function ToolCard({
	toolName,
	args,
	status,
	durationMs,
	output,
	nestedCalls,
	liveChildren,
}: {
	toolName: string;
	args: Record<string, unknown>;
	status: "running" | "ok" | "error";
	durationMs?: number;
	output: string;
	nestedCalls?: unknown;
	liveChildren?: LiveToolState[];
}) {
	const { t } = useTranslation();
	const [expanded, setExpanded] = useState(status === "running" || status === "error");
	const nestedList = Array.isArray(nestedCalls) ? nestedCalls : [];
	const childCount = (liveChildren?.length ?? 0) + nestedList.length;

	const chipClass = status === "running" ? "run" : status === "error" ? "bad" : "ok";
	const chipText =
		status === "running"
			? t("cockpit.toolRunning")
			: status === "error"
				? t("cockpit.toolError")
				: t("cockpit.toolOk");

	const lowerName = toolName.toLowerCase();
	const ToolGlyph =
		lowerName.includes("bash") || lowerName.includes("exec") || lowerName.includes("shell")
			? Terminal
			: lowerName.includes("read") ||
				  lowerName.includes("edit") ||
				  lowerName.includes("write") ||
				  lowerName.includes("file")
				? FileCode2
				: lowerName.includes("grep") ||
					  lowerName.includes("find") ||
					  lowerName.includes("search") ||
					  lowerName === "ls"
					? Search
					: Wrench;

	return (
		<div className={`tool-card status-${status}${expanded ? " expanded" : ""}`} data-testid={`tool-card-${toolName}`}>
			<button
				type="button"
				className="tool-head"
				aria-expanded={expanded}
				onClick={() => setExpanded((v) => !v)}
			>
				<span className={`tool-icon-badge ${chipClass}`} aria-hidden="true">
					<ToolGlyph size={13} strokeWidth={1.8} className={status === "running" ? "live-pulse" : undefined} />
				</span>
				<span className="tool-name mono">{toolName}</span>
				<span className="tool-arg mono">{summarizeArgs(args)}</span>
				{typeof durationMs === "number" ? (
					<span className="tool-duration mono">{durationMs}ms</span>
				) : null}
				<span className={`chip ${chipClass} mono`}>{chipText}</span>
				<span className="tool-chevron" aria-hidden="true">
					{expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
				</span>
			</button>

			{expanded ? (
				<div className="tool-body">
					{Object.keys(args).length > 0 ? (
						<div className="tool-section">
							<div className="tool-section-label">{t("cockpit.toolArgs")}</div>
							<pre className="tool-pre mono">{JSON.stringify(args, null, 2)}</pre>
						</div>
					) : null}
					{output ? (
						<div className="tool-section">
							<div className="tool-section-label">{t("cockpit.toolResult")}</div>
							<pre className="tool-pre mono">{output}</pre>
						</div>
					) : null}
					{childCount > 0 ? (
						<div className="tool-section">
							<div className="tool-section-label">
								{t("cockpit.toolNested", { count: childCount })}
							</div>
							<div className="tool-nested-list">
								{liveChildren?.map((child) => (
									<div key={child.toolCallId} className="tool-nested-item">
										<div className="tool-nested-head">
											<span className="tool-name mono">{child.toolName}</span>
											<span className="tool-arg mono">{summarizeArgs(child.args)}</span>
											<span
												className={`chip ${child.status === "running" ? "run" : child.status === "error" ? "bad" : "ok"} mono`}
											>
												{child.status === "running"
													? t("cockpit.toolRunning")
													: child.status === "error"
														? t("cockpit.toolError")
														: t("cockpit.toolOk")}
											</span>
										</div>
										{child.partialOutput ? (
											<pre className="tool-pre mono">{child.partialOutput}</pre>
										) : null}
									</div>
								))}
								{nestedList.map((raw, i) => {
									const item = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
									const name =
										typeof item.toolName === "string"
											? item.toolName
											: typeof item.name === "string"
												? item.name
												: `call #${i + 1}`;
									const subArgs = (
										item.args && typeof item.args === "object" ? item.args : undefined
									) as Record<string, unknown> | undefined;
									return (
										<div key={`nested-${i}`} className="tool-nested-item">
											<div className="tool-nested-head">
												<span className="tool-name mono">{name}</span>
												<span className="tool-arg mono">{summarizeArgs(subArgs)}</span>
												{typeof item.durationMs === "number" ? (
													<span className="tool-duration mono">{item.durationMs}ms</span>
												) : null}
											</div>
										</div>
									);
								})}
							</div>
						</div>
					) : null}
				</div>
			) : null}
		</div>
	);
}

function PermissionCard({
	req,
	onRespond,
}: {
	req: PermissionRequestData;
	onRespond: (requestId: string, decision: "allow" | "allowSession" | "deny") => void;
}) {
	const { t } = useTranslation();
	const argEntries = Object.entries(req.argsPreview ?? {});

	return (
		<div className="perm-gate" data-testid={`perm-card-${req.requestId}`}>
			<div className="perm-top">
				<div className="perm-title">
					<ShieldAlert size={15} strokeWidth={1.8} style={{ color: "var(--warn)" }} />
					<span>{t("cockpit.securityTitle")}</span>
					<span className="chip warn mono">{req.toolName}</span>
				</div>
				{req.annotations?.destructiveHint ? (
					<span className="chip bad mono">{t("cockpit.destructiveBadge")}</span>
				) : null}
			</div>

			{req.reason ? <p className="perm-reason">{req.reason}</p> : null}

			{argEntries.length > 0 ? (
				<div className="perm-args mono">
					{argEntries.map(([k, v]) => (
						<div key={k} className="perm-arg-row">
							<span className="perm-k">{k}</span>
							<span className="perm-v">
								{typeof v === "string" ? v : JSON.stringify(v)}
							</span>
						</div>
					))}
				</div>
			) : null}

			<div className="perm-actions">
				<button
					type="button"
					className="btn btn-sec"
					data-testid={`perm-deny-${req.requestId}`}
					onClick={() => onRespond(req.requestId, "deny")}
				>
					{t("cockpit.deny")}
				</button>
				<span className="spacer" />
				<button
					type="button"
					className="btn btn-sec"
					data-testid={`perm-allow-session-${req.requestId}`}
					onClick={() => onRespond(req.requestId, "allowSession")}
				>
					{t("cockpit.allowSession")}
				</button>
				<button
					type="button"
					className="btn btn-accent"
					data-testid={`perm-allow-${req.requestId}`}
					onClick={() => onRespond(req.requestId, "allow")}
				>
					{t("cockpit.allowOnce")}
				</button>
			</div>
		</div>
	);
}

function ExtDialogCard({
	dialog,
	onRespond,
}: {
	dialog: ExtDialogData;
	onRespond: (payload: {
		requestId: string;
		value?: string;
		confirmed?: boolean;
		cancelled?: boolean;
	}) => void;
}) {
	const { t } = useTranslation();
	const [inputVal, setInputVal] = useState(dialog.editor?.prefill ?? "");

	const title =
		dialog.confirm?.title ??
		dialog.select?.title ??
		dialog.input?.title ??
		dialog.editor?.title ??
		t("cockpit.extDialogTitle");

	return (
		<div className="perm-gate" data-testid={`ext-dialog-${dialog.requestId}`}>
			<div className="perm-top">
				<div className="perm-title">
					<span>{title}</span>
				</div>
			</div>

			{dialog.confirm?.message ? <p className="perm-reason">{dialog.confirm.message}</p> : null}

			{dialog.kind === "select" && dialog.select ? (
				<div className="perm-actions">
					{dialog.select.options.map((opt) => (
						<button
							key={opt}
							type="button"
							className="btn btn-sec"
							onClick={() => onRespond({ requestId: dialog.requestId, value: opt })}
						>
							{opt}
						</button>
					))}
				</div>
			) : null}

			{dialog.kind === "input" || dialog.kind === "editor" ? (
				<textarea
					className="dock-textarea"
					aria-label={t("cockpit.extDialogInputLabel")}
					style={{
						border: "1px solid var(--border-strong)",
						borderRadius: 6,
						background: "var(--s0)",
					}}
					rows={dialog.kind === "editor" ? 4 : 2}
					value={inputVal}
					placeholder={dialog.input?.placeholder}
					onChange={(e) => setInputVal(e.target.value)}
				/>
			) : null}

			<div className="perm-actions">
				<button
					type="button"
					className="btn btn-sec"
					onClick={() => onRespond({ requestId: dialog.requestId, cancelled: true })}
				>
					{t("common.cancel")}
				</button>
				<span className="spacer" />
				{dialog.kind === "confirm" ? (
					<button
						type="button"
						className="btn btn-accent"
						onClick={() => onRespond({ requestId: dialog.requestId, confirmed: true })}
					>
						{t("cockpit.confirm")}
					</button>
				) : dialog.kind === "input" || dialog.kind === "editor" ? (
					<button
						type="button"
						className="btn btn-accent"
						onClick={() => onRespond({ requestId: dialog.requestId, value: inputVal })}
					>
						{t("cockpit.submit")}
					</button>
				) : null}
			</div>
		</div>
	);
}

export function CockpitView({ onSlashCommand }: CockpitViewProps = {}) {
	const { t } = useTranslation();
	const conn = useDaemonStore((s) => s.conn);
	const modelsByWorkspace = useDaemonStore((s) => s.modelsByWorkspace);
	const globalModels = useDaemonStore((s) => s.globalModels);
	const commandsBySession = useDaemonStore((s) => s.commandsBySession);
	const globalCommands = useDaemonStore((s) => s.globalCommands);

	const activeSessionId = useSessionStore((s) => s.activeSessionId);
	const activeWorkspaceId = useSessionStore((s) => s.activeWorkspaceId);
	const expandReasoningByDefault = useShellUiStore((s) => s.expandReasoningByDefault);
	const loading = useSessionStore((s) => s.loading);
	const entries = useSessionStore((s) => s.entries);
	const hasMoreEntries = useSessionStore((s) => s.hasMoreEntries);
	const isStreaming = useSessionStore((s) => s.isStreaming);
	const isCompacting = useSessionStore((s) => s.isCompacting);
	const livePhase = useSessionStore((s) => s.livePhase);
	const streamStartedAt = useSessionStore((s) => s.streamStartedAt);
	const pendingUserMessage = useSessionStore((s) => s.pendingUserMessage);
	const liveAssistantFallback = useSessionStore((s) => s.liveAssistantFallback);
	const retryInfo = useSessionStore((s) => s.retryInfo);
	const model = useSessionStore((s) => s.model);
	const thinkingLevel = useSessionStore((s) => s.thinkingLevel);
	const queues = useSessionStore((s) => s.queues);
	const contextUsage = useSessionStore((s) => s.contextUsage);
	const streamingText = useSessionStore((s) => s.streamingText);
	const streamingThinking = useSessionStore((s) => s.streamingThinking);
	const activeTools = useSessionStore((s) => s.activeTools);
	const permissions = useSessionStore((s) => s.permissions);
	const extDialog = useSessionStore((s) => s.extDialog);
	const sessionError = useSessionStore((s) => s.sessionError);
	const statusNotice = useSessionStore((s) => s.statusNotice);

	const sendPrompt = useSessionStore((s) => s.sendPrompt);
	const sendSteer = useSessionStore((s) => s.sendSteer);
	const sendFollowUp = useSessionStore((s) => s.sendFollowUp);
	const abortRun = useSessionStore((s) => s.abortRun);
	const clearQueues = useSessionStore((s) => s.clearQueues);
	const setModel = useSessionStore((s) => s.setModel);
	const setThinkingLevel = useSessionStore((s) => s.setThinkingLevel);
	const respondPermission = useSessionStore((s) => s.respondPermission);
	const respondAllPermissions = useSessionStore((s) => s.respondAllPermissions);
	const respondExtDialog = useSessionStore((s) => s.respondExtDialog);
	const loadOlderEntries = useSessionStore((s) => s.loadOlderEntries);
	const setStatusNotice = useSessionStore((s) => s.setStatusNotice);

	const scrollRef = useRef<HTMLDivElement | null>(null);
	const streamColRef = useRef<HTMLDivElement | null>(null);
	const isNearBottomRef = useRef(true);
	const userNodeRefs = useRef<Map<string, HTMLDivElement>>(new Map());
	const [activeAnchorId, setActiveAnchorId] = useState<string | null>(null);
	const [flashAnchorId, setFlashAnchorId] = useState<string | null>(null);
	const [hoveredAnchor, setHoveredAnchor] = useState<{ preview: string; top: number } | null>(null);
	const stageRef = useRef<HTMLDivElement | null>(null);
	const flashTimerRef = useRef<number | null>(null);

	const wsModels = activeWorkspaceId ? modelsByWorkspace[activeWorkspaceId] : undefined;
	const models = wsModels && wsModels.length > 0 ? wsModels : globalModels;

	const remoteCommands =
		(activeSessionId ? commandsBySession[activeSessionId] : undefined) ?? globalCommands;
	const slashCommands = useMemo(() => mergeSlashCommands(remoteCommands), [remoteCommands]);

	const toolResultsByCallId = useMemo(() => {
		const map = new Map<string, ToolResultMessage>();
		for (const entry of entries) {
			if (isMessageEntry(entry) && entry.message.role === "toolResult") {
				const tr = entry.message as ToolResultMessage;
				map.set(tr.toolCallId, tr);
			}
		}
		return map;
	}, [entries]);

	const committedToolCallIds = useMemo(() => {
		const ids = new Set<string>();
		for (const entry of entries) {
			if (isMessageEntry(entry) && entry.message.role === "assistant") {
				const blocks = (entry.message as AssistantMessage).content ?? [];
				for (const b of blocks) {
					if (b.type === "toolCall") ids.add((b as ToolCallBlock).id);
				}
			}
		}
		return ids;
	}, [entries]);

	const { liveTopLevelTools, liveChildrenByParent } = useMemo(() => {
		const children = new Map<string, LiveToolState[]>();
		const topLevel: LiveToolState[] = [];
		for (const tool of Object.values(activeTools)) {
			if (tool.parentToolCallId && activeTools[tool.parentToolCallId]) {
				const list = children.get(tool.parentToolCallId) ?? [];
				list.push(tool);
				children.set(tool.parentToolCallId, list);
			} else if (!committedToolCallIds.has(tool.toolCallId)) {
				topLevel.push(tool);
			}
		}
		return { liveTopLevelTools: topLevel, liveChildrenByParent: children };
	}, [activeTools, committedToolCallIds]);

	// Always re-pin to bottom when switching sessions or sending a new prompt.
	useEffect(() => {
		isNearBottomRef.current = true;
	}, [activeSessionId, pendingUserMessage]);

	// Keep the latest streaming reasoning, tool outputs, and messages pinned at the
	// bottom whenever content grows — without fighting manual scroll-up.
	useEffect(() => {
		const scrollEl = scrollRef.current;
		const colEl = streamColRef.current;
		if (!scrollEl || !colEl || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(() => {
			if (isNearBottomRef.current) {
				scrollEl.scrollTop = scrollEl.scrollHeight;
			}
		});
		observer.observe(colEl);
		return () => observer.disconnect();
	}, []);

	useEffect(() => {
		const el = scrollRef.current;
		if (!el || !isNearBottomRef.current) return;
		el.scrollTop = el.scrollHeight;
	}, [
		entries.length,
		pendingUserMessage,
		liveAssistantFallback,
		streamingText.length,
		streamingThinking.length,
		permissions.length,
		liveTopLevelTools.length,
		activeTools,
		livePhase,
		isStreaming,
	]);

	const renderAssistantBlocks = (
		entryId: string,
		blocks: ContentBlock[],
		msgMeta?: { durationMs?: number; reasoningTokens?: number },
	) =>
		blocks.map((block, idx) => {
			const key = `${entryId}-${idx}`;
			if (block.type === "thinking") {
				const text = typeof block.thinking === "string" ? block.thinking : "";
				const hasSignature =
					typeof (block as { thinkingSignature?: unknown }).thinkingSignature === "string" &&
					Boolean((block as { thinkingSignature?: string }).thinkingSignature);
				const redacted = Boolean((block as { redacted?: boolean }).redacted);
				if (!text && !hasSignature && !redacted) return null;
				const metaParts: string[] = [];
				if (typeof msgMeta?.durationMs === "number" && msgMeta.durationMs > 0) {
					metaParts.push(`${(msgMeta.durationMs / 1000).toFixed(1)}s`);
				}
				if (typeof msgMeta?.reasoningTokens === "number" && msgMeta.reasoningTokens > 0) {
					metaParts.push(`${msgMeta.reasoningTokens} tok`);
				}
				return (
					<ReasoningBlock
						key={key}
						text={text}
						encrypted={!text && (hasSignature || redacted)}
						meta={metaParts.length > 0 ? metaParts.join(" · ") : undefined}
						defaultOpen={expandReasoningByDefault}
					/>
				);
			}
			if (block.type === "text" && typeof block.text === "string" && block.text) {
				return <MarkdownBlock key={key} text={block.text} />;
			}
			if (block.type === "toolCall") {
				const tc = block as ToolCallBlock;
				const tr = toolResultsByCallId.get(tc.id);
				const live = activeTools[tc.id];
				const status: "running" | "ok" | "error" = tr
					? tr.isError
						? "error"
						: "ok"
					: live?.status ?? "ok";
				const output = tr
					? formatToolResultText(tr.content)
					: live
						? live.partialOutput || formatToolResultText(live.result)
						: "";
				return (
					<ToolCard
						key={key}
						toolName={tc.name}
						args={tc.arguments}
						status={status}
						durationMs={tr?.durationMs ?? live?.durationMs}
						output={output}
						nestedCalls={tr?.nestedCalls ?? live?.nestedCalls}
						liveChildren={liveChildrenByParent.get(tc.id)}
					/>
				);
			}
			return null;
		});

	const visibleMessageEntries = useMemo(
		() =>
			entries.filter(
				(e): e is MessageEntry =>
					isMessageEntry(e) &&
					(e.message.role === "user" || e.message.role === "assistant"),
			),
		[entries],
	);

	const userTurns = useMemo(() => {
		const list: Array<{ id: string; preview: string }> = [];
		for (const entry of visibleMessageEntries) {
			if (entry.message.role === "user") {
				const { text } = extractUserText(entry.message as UserMessage);
				const singleLine = text.replace(/\s+/g, " ").trim();
				list.push({
					id: entry.id,
					preview: singleLine.slice(0, 72) || "…",
				});
			}
		}
		return list;
	}, [visibleMessageEntries]);

	const syncActiveAnchor = useCallback(() => {
		const container = scrollRef.current;
		if (!container || userTurns.length === 0) return;
		const topEdge = container.getBoundingClientRect().top + 80;
		let current = userTurns[0]!.id;
		for (const u of userTurns) {
			const el = userNodeRefs.current.get(u.id);
			if (!el) continue;
			if (el.getBoundingClientRect().top <= topEdge) {
				current = u.id;
			} else {
				break;
			}
		}
		setActiveAnchorId(current);
	}, [userTurns]);

	useEffect(() => {
		syncActiveAnchor();
	}, [syncActiveAnchor]);

	useEffect(() => {
		return () => {
			if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
		};
	}, []);

	const jumpToUserTurn = (entryId: string) => {
		const el = userNodeRefs.current.get(entryId);
		if (!el) return;
		el.scrollIntoView({ behavior: "smooth", block: "start" });
		setActiveAnchorId(entryId);
		setFlashAnchorId(entryId);
		if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
		flashTimerRef.current = window.setTimeout(() => setFlashAnchorId(null), 1200);
	};

	const handleStreamScroll = useCallback(() => {
		const el = scrollRef.current;
		if (el) {
			isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight <= 96;
		}
		syncActiveAnchor();
	}, [syncActiveAnchor]);

	const showAnchorTip = (btn: HTMLButtonElement, preview: string) => {
		const stage = stageRef.current;
		if (!stage) return;
		const sRect = stage.getBoundingClientRect();
		const bRect = btn.getBoundingClientRect();
		setHoveredAnchor({
			preview,
			top: bRect.top - sRect.top + bRect.height / 2,
		});
	};

	return (
		<div className="cockpit-wrap" data-testid="cockpit-view">
			<div className="stream-stage" ref={stageRef}>
				{userTurns.length >= 2 ? (
					<nav
						className="prompt-anchor-rail"
						aria-label={t("cockpit.anchorRailLabel")}
						data-testid="prompt-anchor-rail"
						onMouseLeave={() => setHoveredAnchor(null)}
					>
						{userTurns.map((turn, idx) => {
							const isActive = activeAnchorId === turn.id;
							return (
								<button
									key={turn.id}
									type="button"
									className={`prompt-anchor-btn${isActive ? " active" : ""}`}
									aria-label={t("cockpit.jumpToTurn", { preview: turn.preview })}
									aria-current={isActive ? "true" : undefined}
									data-testid={`prompt-anchor-${idx + 1}`}
									onMouseEnter={(e) => showAnchorTip(e.currentTarget, turn.preview)}
									onFocus={(e) => showAnchorTip(e.currentTarget, turn.preview)}
									onBlur={() => setHoveredAnchor(null)}
									onClick={() => jumpToUserTurn(turn.id)}
								>
									<span className="prompt-anchor-bar" aria-hidden="true" />
								</button>
							);
						})}
					</nav>
				) : null}

				{hoveredAnchor ? (
					<div
						className="prompt-anchor-tip-float"
						role="tooltip"
						style={{ top: hoveredAnchor.top }}
						data-testid="prompt-anchor-tooltip"
					>
						{hoveredAnchor.preview}
					</div>
				) : null}

				<div className="stream-scroll" ref={scrollRef} onScroll={handleStreamScroll}>
					<div className="stream-col" ref={streamColRef}>
						{hasMoreEntries && conn ? (
							<button
								type="button"
								className="btn btn-sec"
								style={{ alignSelf: "center" }}
								onClick={() => void loadOlderEntries(conn)}
							>
								{t("cockpit.loadOlder")}
							</button>
						) : null}

						{loading && visibleMessageEntries.length === 0 ? (
							<div className="stream-empty">{t("cockpit.loadingSession")}</div>
						) : null}

						{!loading &&
						visibleMessageEntries.length === 0 &&
						!pendingUserMessage &&
						!liveAssistantFallback &&
						!streamingText &&
						!streamingThinking &&
						!isStreaming &&
						liveTopLevelTools.length === 0 &&
						permissions.length === 0 ? (
							<div className="stream-empty">{t("cockpit.emptySession")}</div>
						) : null}

						{visibleMessageEntries.map((entry) => {
							if (entry.message.role === "user") {
								const { text, images } = extractUserText(entry.message as UserMessage);
								return (
									<div
										key={entry.id}
										ref={(el) => {
											if (el) userNodeRefs.current.set(entry.id, el);
											else userNodeRefs.current.delete(entry.id);
										}}
										className={`user-msg${flashAnchorId === entry.id ? " jump-flash" : ""}`}
										data-testid="user-message"
									>
										<div className="user-msg-head">
											<span className="user-msg-badge">
												<span className="user-msg-avatar" aria-hidden="true">
													<User size={11} strokeWidth={2.1} />
												</span>
												<span>{t("cockpit.youLabel")}</span>
											</span>
										</div>
										<div className="user-msg-body">{text}</div>
										{images.length > 0 ? (
											<div className="user-images">
												{images.map((img, i) => (
													<img
														key={i}
														className="user-img-thumb"
														src={`data:${img.mimeType};base64,${img.data}`}
														alt=""
													/>
												))}
											</div>
										) : null}
									</div>
								);
							}

							if (entry.message.role === "assistant") {
								const msg = entry.message as AssistantMessage & {
									durationMs?: number;
									usage?: { reasoning?: number };
								};
								return (
									<div key={entry.id} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
										{renderAssistantBlocks(entry.id, msg.content ?? [], {
											durationMs: msg.durationMs,
											reasoningTokens: msg.usage?.reasoning,
										})}
									</div>
								);
							}

							return null;
						})}

						{pendingUserMessage ? (
							<div className="user-msg" data-testid="user-message-pending">
								<div className="user-msg-head">
									<span className="user-msg-badge">
										<span className="user-msg-avatar" aria-hidden="true">
											<User size={11} strokeWidth={2.1} />
										</span>
										<span>{t("cockpit.youLabel")}</span>
									</span>
								</div>
								<div className="user-msg-body">{pendingUserMessage}</div>
							</div>
						) : null}

						{liveAssistantFallback &&
						!streamingText &&
						!streamingThinking &&
						liveTopLevelTools.length === 0 ? (
							<div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
								{renderAssistantBlocks(
									"live-fallback",
									liveAssistantFallback.content ?? [],
								)}
							</div>
						) : null}

					{streamingThinking ? (
						<ReasoningBlock
							text={streamingThinking}
							streaming
							defaultOpen={expandReasoningByDefault}
						/>
					) : null}

					{streamingText ? (
						<div data-testid="streaming-assistant">
							<MarkdownBlock text={streamingText} />
							<span className="stream-caret" aria-hidden="true" />
						</div>
					) : null}

					{liveTopLevelTools.map((tool) => (
						<ToolCard
							key={tool.toolCallId}
							toolName={tool.toolName}
							args={tool.args}
							status={tool.status}
							durationMs={tool.durationMs}
							output={tool.partialOutput || formatToolResultText(tool.result)}
							nestedCalls={tool.nestedCalls}
							liveChildren={liveChildrenByParent.get(tool.toolCallId)}
						/>
					))}

					{isStreaming ? (
						<LiveActivityIndicator phase={livePhase} startedAt={streamStartedAt} />
					) : null}

					{isCompacting ? (
						<div className="meta-pill mono">{t("cockpit.compacting")}</div>
					) : null}

					{retryInfo ? (
						<div className="error-inline">
							{t("cockpit.retrying", {
								attempt: retryInfo.attempt,
								max: retryInfo.maxAttempts,
								reason: retryInfo.errorMessage,
							})}
						</div>
					) : null}

					{permissions.length >= 2 && conn ? (
						<div className="perm-batch-bar" data-testid="perm-batch-bar">
							<span>{t("cockpit.securityPendingCount", { count: permissions.length })}</span>
							<div className="banner-actions">
								<button
									type="button"
									className="btn btn-sec"
									data-testid="perm-deny-all"
									onClick={() => void respondAllPermissions(conn, "deny")}
								>
									{t("cockpit.denyAll")}
								</button>
								<button
									type="button"
									className="btn btn-accent"
									data-testid="perm-allow-all"
									onClick={() => void respondAllPermissions(conn, "allow")}
								>
									{t("cockpit.allowAll")}
								</button>
							</div>
						</div>
					) : null}

					{conn
						? permissions.map((req) => (
								<PermissionCard
									key={req.requestId}
									req={req}
									onRespond={(id, decision) => void respondPermission(conn, id, decision)}
								/>
							))
						: null}

					{extDialog && conn ? (
						<ExtDialogCard
							key={extDialog.requestId}
							dialog={extDialog}
							onRespond={(payload) => void respondExtDialog(conn, payload)}
						/>
					) : null}

					{statusNotice ? (
						<div className="status-notice" role="status" data-testid="status-notice">
							<span>{statusNotice}</span>
							<button
								type="button"
								className="tab-close"
								aria-label={t("common.dismiss")}
								onClick={() => setStatusNotice(null)}
							>
								<X size={13} />
							</button>
						</div>
					) : null}

					{sessionError ? (
						<div className="error-inline" role="alert">
							{sessionError}
						</div>
					) : null}
					</div>
				</div>
			</div>

			<CommandDock
				isStreaming={isStreaming}
				disabled={!conn}
				models={models}
				currentModel={model}
				thinkingLevel={thinkingLevel}
				contextUsage={contextUsage}
				queues={queues}
				slashCommands={slashCommands}
				onSlashCommand={onSlashCommand}
				onSend={async (msg, imgs) => {
					if (conn) await sendPrompt(conn, msg, imgs);
				}}
				onSteer={async (msg, imgs) => {
					if (conn) await sendSteer(conn, msg, imgs);
				}}
				onFollowUp={async (msg, imgs) => {
					if (conn) await sendFollowUp(conn, msg, imgs);
				}}
				onAbort={async () => {
					if (conn) await abortRun(conn);
				}}
				onClearQueues={async () => {
					if (conn) await clearQueues(conn);
				}}
				onSelectModel={(m) => {
					if (conn) void setModel(conn, m);
				}}
				onSelectThinking={(lvl) => {
					if (conn) void setThinkingLevel(conn, lvl);
				}}
			/>
		</div>
	);
}
