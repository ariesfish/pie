import {
	useEffect,
	useMemo,
	useRef,
	useState,
	type ChangeEvent,
	type ClipboardEvent,
	type KeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { Clock, Paperclip, Send, Square, Trash2, X, Zap } from "lucide-react";
import type { ContextUsage, ModelCatalogItem, ModelRef, ThinkingLevel } from "@pie/protocol";

import {
	extractSlashQuery,
	filterSlashCommands,
	parseSlashInput,
	type ParsedSlashInput,
	type SlashCommandItem,
} from "../lib/slash-commands";

export interface ImageAttachment {
	id: string;
	name: string;
	mimeType: string;
	data: string;
	previewUrl: string;
}

export interface CommandDockProps {
	isStreaming: boolean;
	disabled?: boolean;
	models: ModelCatalogItem[];
	currentModel: ModelRef | null;
	thinkingLevel: ThinkingLevel;
	contextUsage: ContextUsage | null;
	/** Show circular context-window ring gauge (defaults to true in Cockpit sessions). */
	showContextRing?: boolean;
	queues?: { steering: string[]; followUp: string[] };
	slashCommands?: readonly SlashCommandItem[];
	onSend: (message: string, images: Array<{ data: string; mimeType: string }>) => void | Promise<void>;
	/** Return true if handled locally by the host (prevents sending as an LLM prompt). */
	onSlashCommand?: (parsed: ParsedSlashInput) => boolean | Promise<boolean>;
	onSteer?: (message: string, images: Array<{ data: string; mimeType: string }>) => void | Promise<void>;
	onFollowUp?: (message: string, images: Array<{ data: string; mimeType: string }>) => void | Promise<void>;
	onAbort?: () => void | Promise<void>;
	onClearQueues?: () => void | Promise<void>;
	onSelectModel?: (model: ModelRef) => void;
	onSelectThinking?: (level: ThinkingLevel) => void;
}

const THINKING_LEVELS: readonly ThinkingLevel[] = [
	"off",
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
];

function fileToAttachment(file: File): Promise<ImageAttachment | null> {
	return new Promise((resolve) => {
		if (!file.type.startsWith("image/")) {
			resolve(null);
			return;
		}
		const reader = new FileReader();
		reader.onload = () => {
			const result = typeof reader.result === "string" ? reader.result : "";
			const comma = result.indexOf(",");
			if (comma < 0) {
				resolve(null);
				return;
			}
			resolve({
				id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
				name: file.name || "pasted-image",
				mimeType: file.type,
				data: result.slice(comma + 1),
				previewUrl: result,
			});
		};
		reader.onerror = () => resolve(null);
		reader.readAsDataURL(file);
	});
}

export function CommandDock({
	isStreaming,
	disabled,
	models,
	currentModel,
	thinkingLevel,
	contextUsage,
	showContextRing = true,
	queues,
	slashCommands = [],
	onSend,
	onSlashCommand,
	onSteer,
	onFollowUp,
	onAbort,
	onClearQueues,
	onSelectModel,
	onSelectThinking,
}: CommandDockProps) {
	const { t } = useTranslation();
	const [draft, setDraft] = useState("");
	const [attachments, setAttachments] = useState<ImageAttachment[]>([]);
	const [slashDismissed, setSlashDismissed] = useState(false);
	const [slashIdx, setSlashIdx] = useState(0);
	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const textareaRef = useRef<HTMLTextAreaElement | null>(null);

	const canSubmit = !disabled && (draft.trim().length > 0 || attachments.length > 0);
	const queuedTotal = (queues?.steering.length ?? 0) + (queues?.followUp.length ?? 0);

	const slashQuery = extractSlashQuery(draft);
	const slashMatches = useMemo(() => {
		if (slashQuery === null || slashDismissed || slashCommands.length === 0) return [];
		return filterSlashCommands(slashCommands, slashQuery);
	}, [slashQuery, slashDismissed, slashCommands]);
	const slashOpen = slashQuery !== null && !slashDismissed && slashCommands.length > 0;

	useEffect(() => {
		setSlashIdx(0);
	}, [slashQuery]);

	const modelsByProvider = useMemo(() => {
		const groups = new Map<string, ModelCatalogItem[]>();
		for (const m of models) {
			const list = groups.get(m.provider) ?? [];
			list.push(m);
			groups.set(m.provider, list);
		}
		return [...groups.entries()];
	}, [models]);

	const consumePayload = () => {
		const message = draft.trim();
		const images = attachments.map((a) => ({ data: a.data, mimeType: a.mimeType }));
		setDraft("");
		setAttachments([]);
		setSlashDismissed(false);
		return { message, images };
	};

	const dispatchText = async (
		message: string,
		images: Array<{ data: string; mimeType: string }>,
	) => {
		if (onSlashCommand && images.length === 0) {
			const parsed = parseSlashInput(message);
			if (parsed) {
				const handled = await onSlashCommand(parsed);
				if (handled) return;
			}
		}
		if (isStreaming) {
			if (onSteer) await onSteer(message, images);
		} else {
			await onSend(message, images);
		}
	};

	const triggerPrimary = () => {
		if (!canSubmit) return;
		const { message, images } = consumePayload();
		void dispatchText(message, images);
	};

	const triggerFollowUp = () => {
		if (!canSubmit || !onFollowUp) return;
		const { message, images } = consumePayload();
		void onFollowUp(message, images);
	};

	const acceptSlashItem = (item: SlashCommandItem, executeIfNoArg: boolean) => {
		if (executeIfNoArg && !item.argHint) {
			setDraft("");
			setSlashDismissed(false);
			void dispatchText(`/${item.name}`, []);
			return;
		}
		const suffix = item.argHint ? " " : "";
		setDraft(`/${item.name}${suffix}`);
		setSlashDismissed(true);
		textareaRef.current?.focus();
	};

	const handleKeyDown = (ev: KeyboardEvent<HTMLTextAreaElement>) => {
		if (slashOpen && slashMatches.length > 0) {
			if (ev.key === "ArrowDown") {
				ev.preventDefault();
				setSlashIdx((i) => (i + 1) % slashMatches.length);
				return;
			}
			if (ev.key === "ArrowUp") {
				ev.preventDefault();
				setSlashIdx((i) => (i - 1 + slashMatches.length) % slashMatches.length);
				return;
			}
			if (ev.key === "Tab") {
				ev.preventDefault();
				const item = slashMatches[slashIdx];
				if (item) acceptSlashItem(item, false);
				return;
			}
			if (ev.key === "Escape") {
				ev.preventDefault();
				setSlashDismissed(true);
				return;
			}
			if (ev.key === "Enter" && !ev.shiftKey && !ev.nativeEvent.isComposing) {
				ev.preventDefault();
				const item = slashMatches[slashIdx];
				if (item) acceptSlashItem(item, true);
				return;
			}
		}

		if (ev.key === "Enter" && !ev.shiftKey && !ev.nativeEvent.isComposing) {
			ev.preventDefault();
			if (!isStreaming) {
				triggerPrimary();
			} else if (ev.metaKey || ev.ctrlKey) {
				triggerPrimary();
			}
		}
	};

	const handleFiles = async (files: FileList | File[]) => {
		const items = Array.from(files);
		const loaded = await Promise.all(items.map(fileToAttachment));
		const valid = loaded.filter((x): x is ImageAttachment => x !== null);
		if (valid.length > 0) {
			setAttachments((prev) => [...prev, ...valid]);
		}
	};

	const handleFileInput = (ev: ChangeEvent<HTMLInputElement>) => {
		if (ev.target.files) {
			void handleFiles(ev.target.files);
		}
		ev.target.value = "";
	};

	const handlePaste = (ev: ClipboardEvent<HTMLTextAreaElement>) => {
		const files = ev.clipboardData?.files;
		if (files && files.length > 0) {
			const imgs = Array.from(files).filter((f) => f.type.startsWith("image/"));
			if (imgs.length > 0) {
				ev.preventDefault();
				void handleFiles(imgs);
			}
		}
	};

	const matchedCatalogModel = useMemo(
		() =>
			currentModel
				? models.find(
						(m) => m.provider === currentModel.provider && m.id === currentModel.id,
					) ?? null
				: null,
		[currentModel, models],
	);
	const modelKey = currentModel ? `${currentModel.provider}::${currentModel.id}` : "";
	const hasCtxPercent =
		contextUsage?.percent !== null && contextUsage?.percent !== undefined;
	const ctxPct = hasCtxPercent
		? Math.max(0, Math.min(100, Math.round(contextUsage!.percent!)))
		: 0;
	const fmtTok = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
	const ctxWindowTotal = contextUsage?.contextWindow ?? matchedCatalogModel?.contextWindow ?? null;
	const ctxTooltip =
		contextUsage && contextUsage.tokens !== null && contextUsage.contextWindow
			? `${t("dock.contextMeterLabel")}: ${ctxPct}% (${fmtTok(contextUsage.tokens)} / ${fmtTok(contextUsage.contextWindow)} tokens)`
			: ctxWindowTotal
				? `${t("dock.contextMeterLabel")}: 0% (0 / ${fmtTok(ctxWindowTotal)} tokens)`
				: `${t("dock.contextMeterLabel")}: ${ctxPct}%`;
	const ringRadius = 9.5;
	const ringCircumference = 2 * Math.PI * ringRadius;
	const ringDashOffset = ringCircumference * (1 - ctxPct / 100);
	const ringToneClass = ctxPct >= 90 ? "bad" : ctxPct >= 75 ? "warn" : "normal";

	return (
		<div className="dock-wrap">
			<div className="dock-anchor">
				{slashOpen ? (
					<div
						className="slash-popover"
						role="listbox"
						aria-label={t("dock.slashMenuLabel")}
						data-testid="slash-command-menu"
					>
						{slashMatches.length === 0 ? (
							<div className="side-empty">{t("dock.slashEmpty")}</div>
						) : (
							slashMatches.map((item, idx) => (
								<button
									key={`${item.source}:${item.name}`}
									type="button"
									role="option"
									aria-selected={idx === slashIdx}
									data-testid={`slash-item-${item.name}`}
									className={`slash-row${idx === slashIdx ? " selected" : ""}`}
									onMouseEnter={() => setSlashIdx(idx)}
									onMouseDown={(e) => {
										e.preventDefault();
										acceptSlashItem(item, true);
									}}
								>
									<span className="slash-row-left">
										<span className="slash-cmd-name mono">/{item.name}</span>
										{item.argHint ? (
											<span className="slash-cmd-arg mono">{item.argHint}</span>
										) : null}
										{item.description ? (
											<span className="slash-cmd-desc">{item.description}</span>
										) : null}
									</span>
									<span className="kbd-hint mono">{item.source}</span>
								</button>
							))
						)}
					</div>
				) : null}

				<div className="dock-card" data-testid="command-dock">
					{queuedTotal > 0 ? (
						<div className="dock-queue" data-testid="dock-queue">
							<div className="dock-queue-head">
								<span>{t("dock.queuedHeader", { count: queuedTotal })}</span>
								{onClearQueues ? (
									<button
										type="button"
										className="code-copy"
										onClick={() => void onClearQueues()}
									>
										<Trash2 size={11} style={{ verticalAlign: -1, marginRight: 4 }} />
										{t("dock.clearQueue")}
									</button>
								) : null}
							</div>
							{queues?.steering.map((msg, i) => (
								<div key={`st-${i}`} className="dock-queue-item">
									<span className="chip run mono">{t("dock.steeringTag")}</span>
									<span className="sess-title">{msg}</span>
								</div>
							))}
							{queues?.followUp.map((msg, i) => (
								<div key={`fu-${i}`} className="dock-queue-item">
									<span className="chip neutral mono">{t("dock.followUpTag")}</span>
									<span className="sess-title">{msg}</span>
								</div>
							))}
						</div>
					) : null}

					{attachments.length > 0 ? (
						<div className="dock-attachments">
							{attachments.map((att) => (
								<span key={att.id} className="att-chip">
									<img src={att.previewUrl} alt={att.name} />
									<span className="mono">{att.name}</span>
									<button
										type="button"
										className="tab-close"
										aria-label={t("dock.removeAttachment")}
										onClick={() =>
											setAttachments((prev) => prev.filter((item) => item.id !== att.id))
										}
									>
										<X size={11} />
									</button>
								</span>
							))}
						</div>
					) : null}

					<textarea
						ref={textareaRef}
						className="dock-textarea"
						data-testid="dock-input"
						aria-label={t("dock.inputLabel")}
						rows={2}
						value={draft}
						disabled={disabled}
						onChange={(e) => {
							setDraft(e.target.value);
							setSlashDismissed(false);
						}}
						onKeyDown={handleKeyDown}
						onPaste={handlePaste}
						placeholder={
							isStreaming ? t("dock.streamingPlaceholder") : t("dock.placeholder")
						}
					/>

					<div className="dock-footer">
						<div className="dock-controls">
							<input
								ref={fileInputRef}
								type="file"
								accept="image/*"
								multiple
								hidden
								onChange={handleFileInput}
							/>
							<button
								type="button"
								className="icon-btn"
								aria-label={t("dock.attachImage")}
								title={t("dock.attachImage")}
								disabled={disabled}
								onClick={() => fileInputRef.current?.click()}
							>
								<Paperclip size={14} strokeWidth={1.6} />
							</button>

							<select
								className="dock-select dock-model-select"
								aria-label={t("dock.modelLabel")}
								title={matchedCatalogModel?.name || currentModel?.name || currentModel?.id || t("dock.modelLabel")}
								data-testid="dock-model-select"
								value={modelKey}
								disabled={disabled || !onSelectModel || models.length === 0}
								onChange={(e) => {
									const [provider, id] = e.target.value.split("::");
									if (provider && id && onSelectModel) {
										const found = models.find((m) => m.provider === provider && m.id === id);
										onSelectModel(found ?? { provider, id });
									}
								}}
							>
								{!modelKey ? (
									<option value="">{t("dock.defaultModel")}</option>
								) : null}
								{currentModel && !matchedCatalogModel ? (
									<option value={modelKey}>
										{currentModel.name || currentModel.id}
									</option>
								) : null}
								{modelsByProvider.map(([provider, items]) => (
									<optgroup key={provider} label={provider}>
										{items.map((m) => {
											const k = `${m.provider}::${m.id}`;
											return (
												<option key={k} value={k}>
													{m.name || m.id}
												</option>
											);
										})}
									</optgroup>
								))}
							</select>

							<select
								className="dock-select dock-thinking-select mono"
								aria-label={t("dock.thinkingLabel")}
								title={t("dock.thinkingLabel")}
								data-testid="dock-thinking-select"
								value={thinkingLevel}
								disabled={disabled || !onSelectThinking}
								onChange={(e) => onSelectThinking?.(e.target.value as ThinkingLevel)}
							>
								{THINKING_LEVELS.map((lvl) => (
									<option key={lvl} value={lvl}>
										{lvl}
									</option>
								))}
							</select>

							{showContextRing ? (
								<span
									className={`ctx-ring-badge ${ringToneClass}`}
									role="progressbar"
									aria-label={ctxTooltip}
									aria-valuemin={0}
									aria-valuemax={100}
									aria-valuenow={ctxPct}
									title={ctxTooltip}
									data-testid="dock-ctx-meter"
								>
									<svg
										className="ctx-ring-svg"
										width="22"
										height="22"
										viewBox="0 0 24 24"
										aria-hidden="true"
									>
										<circle
											className="ctx-ring-track"
											cx="12"
											cy="12"
											r={ringRadius}
										/>
										<circle
											className="ctx-ring-fill"
											cx="12"
											cy="12"
											r={ringRadius}
											strokeDasharray={ringCircumference}
											strokeDashoffset={ringDashOffset}
										/>
									</svg>
									<span className="ctx-ring-pct mono">{ctxPct}%</span>
								</span>
							) : null}
						</div>

						<div className="dock-actions">
							{isStreaming ? (
								<>
									{onAbort ? (
										<button
											type="button"
											className="stop-btn"
											data-testid="dock-stop-btn"
											onClick={() => void onAbort()}
										>
											<Square size={11} fill="currentColor" />
											<span>{t("dock.stop")}</span>
										</button>
									) : null}
									<button
										type="button"
										className="queue-action-btn"
										data-testid="dock-steer-btn"
										disabled={!canSubmit || !onSteer}
										onClick={triggerPrimary}
									>
										<Zap size={12} />
										<span>{t("dock.steer")}</span>
									</button>
									<button
										type="button"
										className="queue-action-btn"
										data-testid="dock-followup-btn"
										disabled={!canSubmit || !onFollowUp}
										onClick={triggerFollowUp}
									>
										<Clock size={12} />
										<span>{t("dock.followUp")}</span>
									</button>
								</>
							) : (
								<button
									type="button"
									className="send-btn"
									data-testid="dock-send-btn"
									disabled={!canSubmit}
									onClick={triggerPrimary}
								>
									<Send size={12} strokeWidth={2} />
									<span>{t("dock.send")}</span>
								</button>
							)}
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}
