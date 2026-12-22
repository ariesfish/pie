import {
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	type ChangeEvent,
	type ClipboardEvent,
	type KeyboardEvent,
	type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
	ArrowUp,
	Check,
	ChevronDown,
	Clock,
	Cpu,
	Paperclip,
	Search,
	Square,
	Trash2,
	X,
	Zap,
} from "lucide-react";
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

const THINKING_BAR_COUNT: Record<ThinkingLevel, number> = {
	off: 0,
	minimal: 1,
	low: 2,
	medium: 3,
	high: 4,
	xhigh: 5,
	max: 5,
};

function EffortBars({ level }: { level: ThinkingLevel }) {
	const active = THINKING_BAR_COUNT[level] ?? 0;
	return (
		<span className="effort-bars" aria-hidden="true">
			{[1, 2, 3, 4, 5].map((n) => (
				<span
					key={n}
					className={`effort-bar${n <= active ? " on" : ""}`}
					style={{ height: 4 + n * 2 }}
				/>
			))}
		</span>
	);
}

function fmtCtxShort(n?: number): string | null {
	if (!n || !Number.isFinite(n)) return null;
	return n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
}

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

	// Custom accessible popover state (replaces raw OS <select> controls)
	const [modelMenuOpen, setModelMenuOpen] = useState(false);
	const [modelMenuPos, setModelMenuPos] = useState<{ bottom: number; left: number } | null>(null);
	const [modelFilter, setModelFilter] = useState("");
	const [thinkingMenuOpen, setThinkingMenuOpen] = useState(false);
	const [thinkingMenuPos, setThinkingMenuPos] = useState<{ bottom: number; left: number } | null>(
		null,
	);

	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const textareaRef = useRef<HTMLTextAreaElement | null>(null);
	const modelAnchorRef = useRef<HTMLDivElement | null>(null);
	const modelTriggerRef = useRef<HTMLButtonElement | null>(null);
	const modelMenuRef = useRef<HTMLDivElement | null>(null);
	const modelSearchRef = useRef<HTMLInputElement | null>(null);
	const modelOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);
	const thinkingAnchorRef = useRef<HTMLDivElement | null>(null);
	const thinkingTriggerRef = useRef<HTMLButtonElement | null>(null);
	const thinkingMenuRef = useRef<HTMLDivElement | null>(null);
	const thinkingOptionRefs = useRef<Array<HTMLButtonElement | null>>([]);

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

	const filteredModelsByProvider = useMemo(() => {
		const needle = modelFilter.trim().toLowerCase();
		const groups = new Map<string, ModelCatalogItem[]>();
		for (const m of models) {
			if (
				needle &&
				!m.id.toLowerCase().includes(needle) &&
				!(m.name ?? "").toLowerCase().includes(needle) &&
				!m.provider.toLowerCase().includes(needle)
			) {
				continue;
			}
			const list = groups.get(m.provider) ?? [];
			list.push(m);
			groups.set(m.provider, list);
		}
		return [...groups.entries()];
	}, [models, modelFilter]);

	useLayoutEffect(() => {
		if (!modelMenuOpen) {
			setModelMenuPos(null);
			return;
		}
		const syncPos = () => {
			const rect = modelTriggerRef.current?.getBoundingClientRect();
			if (!rect) return;
			const maxLeft = Math.max(8, window.innerWidth - 308);
			setModelMenuPos({
				bottom: Math.max(8, window.innerHeight - rect.top + 8),
				left: Math.min(Math.max(8, rect.left), maxLeft),
			});
		};
		syncPos();
		window.addEventListener("resize", syncPos);
		return () => window.removeEventListener("resize", syncPos);
	}, [modelMenuOpen]);

	useLayoutEffect(() => {
		if (!thinkingMenuOpen) {
			setThinkingMenuPos(null);
			return;
		}
		const syncPos = () => {
			const rect = thinkingTriggerRef.current?.getBoundingClientRect();
			if (!rect) return;
			const maxLeft = Math.max(8, window.innerWidth - 228);
			setThinkingMenuPos({
				bottom: Math.max(8, window.innerHeight - rect.top + 8),
				left: Math.min(Math.max(8, rect.left), maxLeft),
			});
		};
		syncPos();
		window.addEventListener("resize", syncPos);
		return () => window.removeEventListener("resize", syncPos);
	}, [thinkingMenuOpen]);

	// Close custom pickers on outside click, iframe focus blur, or Escape
	useEffect(() => {
		if (!modelMenuOpen && !thinkingMenuOpen) return;
		const onDown = (ev: MouseEvent) => {
			const target = ev.target as Node;
			if (
				modelMenuOpen &&
				!modelAnchorRef.current?.contains(target) &&
				!modelMenuRef.current?.contains(target)
			) {
				setModelMenuOpen(false);
			}
			if (
				thinkingMenuOpen &&
				!thinkingAnchorRef.current?.contains(target) &&
				!thinkingMenuRef.current?.contains(target)
			) {
				setThinkingMenuOpen(false);
			}
		};
		const onKey = (ev: globalThis.KeyboardEvent) => {
			if (ev.key === "Escape") {
				if (modelMenuOpen) {
					setModelMenuOpen(false);
					modelTriggerRef.current?.focus();
				}
				if (thinkingMenuOpen) {
					setThinkingMenuOpen(false);
					thinkingTriggerRef.current?.focus();
				}
			}
		};
		const onBlur = () => {
			setModelMenuOpen(false);
			setThinkingMenuOpen(false);
		};
		window.addEventListener("mousedown", onDown);
		window.addEventListener("keydown", onKey);
		window.addEventListener("blur", onBlur);
		return () => {
			window.removeEventListener("mousedown", onDown);
			window.removeEventListener("keydown", onKey);
			window.removeEventListener("blur", onBlur);
		};
	}, [modelMenuOpen, thinkingMenuOpen]);

	useEffect(() => {
		if (modelMenuOpen) {
			setModelFilter("");
			window.setTimeout(() => {
				if (models.length > 6) modelSearchRef.current?.focus();
				else modelOptionRefs.current.find((el) => el !== null)?.focus();
			}, 0);
		}
	}, [modelMenuOpen, models.length]);

	useEffect(() => {
		if (thinkingMenuOpen) {
			const activeIdx = Math.max(0, THINKING_LEVELS.indexOf(thinkingLevel));
			window.setTimeout(() => {
				thinkingOptionRefs.current[activeIdx]?.focus();
			}, 0);
		}
	}, [thinkingMenuOpen, thinkingLevel]);

	const handleMenuNav = (
		ev: ReactKeyboardEvent<HTMLDivElement>,
		refs: Array<HTMLButtonElement | null>,
	) => {
		const items = refs.filter((el): el is HTMLButtonElement => el !== null);
		if (items.length === 0) return;
		const idx = items.findIndex((el) => el === document.activeElement);
		if (ev.key === "ArrowDown") {
			ev.preventDefault();
			items[(idx + 1 + items.length) % items.length]?.focus();
		} else if (ev.key === "ArrowUp") {
			ev.preventDefault();
			items[(idx - 1 + items.length) % items.length]?.focus();
		} else if (ev.key === "Home") {
			ev.preventDefault();
			items[0]?.focus();
		} else if (ev.key === "End") {
			ev.preventDefault();
			items[items.length - 1]?.focus();
		}
	};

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
	const modelDisplayLabel =
		matchedCatalogModel?.name ||
		matchedCatalogModel?.id ||
		currentModel?.name ||
		currentModel?.id ||
		t("dock.defaultModel");
	const modelPickerDisabled = disabled || !onSelectModel || models.length === 0;
	const thinkingPickerDisabled = disabled || !onSelectThinking;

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
	const ringRadius = 8.5;
	const ringCircumference = 2 * Math.PI * ringRadius;
	const ringDashOffset = ringCircumference * (1 - ctxPct / 100);
	const ringToneClass = ctxPct >= 90 ? "bad" : ctxPct >= 75 ? "warn" : "normal";

	let flatModelOptionIdx = 0;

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
										<Trash2 size={12} aria-hidden="true" />
										<span>{t("dock.clearQueue")}</span>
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
									<img src={att.previewUrl} alt={att.name} width={22} height={22} />
									<span className="mono">{att.name}</span>
									<button
										type="button"
										className="tab-close"
										aria-label={t("dock.removeAttachment")}
										onClick={() =>
											setAttachments((prev) => prev.filter((item) => item.id !== att.id))
										}
									>
										<X size={12} />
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
								className="icon-btn dock-icon-btn"
								aria-label={t("dock.attachImage")}
								title={t("dock.attachImage")}
								disabled={disabled}
								onClick={() => fileInputRef.current?.click()}
							>
								<Paperclip size={14} strokeWidth={1.7} />
							</button>

							<span className="dock-divider" aria-hidden="true" />

							{/* Custom Accessible Model Popover Picker */}
							<div className="picker-anchor" ref={modelAnchorRef}>
								<button
									ref={modelTriggerRef}
									type="button"
									className={`dock-picker-btn dock-model-btn${modelMenuOpen ? " open" : ""}`}
									aria-label={`${t("dock.modelLabel")}: ${modelDisplayLabel}`}
									aria-haspopup="listbox"
									aria-expanded={modelMenuOpen}
									title={modelDisplayLabel}
									data-testid="dock-model-select"
									disabled={modelPickerDisabled}
									onClick={() => {
										setThinkingMenuOpen(false);
										setModelMenuOpen((v) => !v);
									}}
								>
									<Cpu size={13} strokeWidth={1.7} className="picker-lead-icon" aria-hidden="true" />
									<span className="dock-picker-label">{modelDisplayLabel}</span>
									<ChevronDown size={13} strokeWidth={1.7} className="picker-caret" aria-hidden="true" />
								</button>

								{modelMenuOpen && !modelPickerDisabled && typeof document !== "undefined"
									? createPortal(
											<div
												ref={modelMenuRef}
												className="picker-popover picker-popover-portal picker-popover-wide"
												style={
													modelMenuPos
														? { bottom: modelMenuPos.bottom, left: modelMenuPos.left }
														: { bottom: 64, left: 16 }
												}
												role="listbox"
												aria-label={t("dock.modelLabel")}
												data-testid="dock-model-menu"
												onKeyDown={(e) => handleMenuNav(e, modelOptionRefs.current)}
											>
												{models.length > 6 ? (
													<div className="picker-search-row">
														<Search size={13} strokeWidth={1.7} aria-hidden="true" />
														<input
															ref={modelSearchRef}
															type="text"
															value={modelFilter}
															onChange={(e) => setModelFilter(e.target.value)}
															placeholder={t("dock.filterModels")}
															aria-label={t("dock.filterModels")}
														/>
													</div>
												) : null}
												<div className="picker-scroll">
													{filteredModelsByProvider.length === 0 ? (
														<div className="side-empty">{t("dock.noModels")}</div>
													) : (
														filteredModelsByProvider.map(([provider, items]) => (
															<div key={provider} className="picker-group">
																<div className="picker-group-head mono">{provider}</div>
																{items.map((m) => {
																	const idx = flatModelOptionIdx++;
																	const selected =
																		currentModel?.provider === m.provider &&
																		currentModel?.id === m.id;
																	const ctx = fmtCtxShort(m.contextWindow);
																	return (
																		<button
																			key={`${m.provider}::${m.id}`}
																			ref={(el) => {
																				modelOptionRefs.current[idx] = el;
																			}}
																			type="button"
																			role="option"
																			aria-selected={selected}
																			data-testid={`dock-model-option-${m.provider}-${m.id}`}
																			className={`picker-option${selected ? " active" : ""}`}
																			onClick={() => {
																				onSelectModel?.(m);
																				setModelMenuOpen(false);
																				modelTriggerRef.current?.focus();
																			}}
																		>
																			<span className="picker-option-main">
																				<span className="picker-option-title">
																					{m.name || m.id}
																				</span>
																			</span>
																			<span className="picker-option-meta">
																				{ctx ? <span className="kbd-hint mono">{ctx}</span> : null}
																				{selected ? <Check size={13} strokeWidth={2.1} /> : null}
																			</span>
																		</button>
																	);
																})}
															</div>
														))
													)}
												</div>
											</div>,
											document.body,
										)
									: null}
							</div>

							{/* Custom Accessible Thinking Effort Popover Picker */}
							<div className="picker-anchor" ref={thinkingAnchorRef}>
								<button
									ref={thinkingTriggerRef}
									type="button"
									className={`dock-picker-btn dock-thinking-btn${thinkingMenuOpen ? " open" : ""}`}
									aria-label={`${t("dock.thinkingLabel")}: ${thinkingLevel}`}
									aria-haspopup="listbox"
									aria-expanded={thinkingMenuOpen}
									title={`${t("dock.thinkingLabel")}: ${t(`dock.thinkingLevels.${thinkingLevel}`)}`}
									data-testid="dock-thinking-select"
									disabled={thinkingPickerDisabled}
									onClick={() => {
										setModelMenuOpen(false);
										setThinkingMenuOpen((v) => !v);
									}}
								>
									<EffortBars level={thinkingLevel} />
									<span className="dock-picker-label mono">
										{t(`dock.thinkingLevels.${thinkingLevel}`)}
									</span>
									<ChevronDown size={13} strokeWidth={1.7} className="picker-caret" aria-hidden="true" />
								</button>

								{thinkingMenuOpen && !thinkingPickerDisabled && typeof document !== "undefined"
									? createPortal(
											<div
												ref={thinkingMenuRef}
												className="picker-popover picker-popover-portal"
												style={
													thinkingMenuPos
														? { bottom: thinkingMenuPos.bottom, left: thinkingMenuPos.left }
														: { bottom: 64, left: 16 }
												}
												role="listbox"
												aria-label={t("dock.thinkingLabel")}
												data-testid="dock-thinking-menu"
												onKeyDown={(e) => handleMenuNav(e, thinkingOptionRefs.current)}
											>
												{THINKING_LEVELS.map((lvl, idx) => {
													const selected = lvl === thinkingLevel;
													return (
														<button
															key={lvl}
															ref={(el) => {
																thinkingOptionRefs.current[idx] = el;
															}}
															type="button"
															role="option"
															aria-selected={selected}
															data-testid={`dock-thinking-option-${lvl}`}
															className={`picker-option${selected ? " active" : ""}`}
															onClick={() => {
																onSelectThinking?.(lvl);
																setThinkingMenuOpen(false);
																thinkingTriggerRef.current?.focus();
															}}
														>
															<span className="menu-item-left">
																<EffortBars level={lvl} />
																<span className="picker-option-title">
																	{t(`dock.thinkingLevels.${lvl}`)}
																</span>
															</span>
															<span className="picker-option-meta">
																<span className="metric-label mono">{lvl}</span>
																{selected ? <Check size={13} strokeWidth={2.1} /> : null}
															</span>
														</button>
													);
												})}
											</div>,
											document.body,
										)
									: null}
							</div>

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
										width="20"
										height="20"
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
											<Square size={11} fill="currentColor" aria-hidden="true" />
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
										<Zap size={12} aria-hidden="true" />
										<span>{t("dock.steer")}</span>
									</button>
									<button
										type="button"
										className="queue-action-btn"
										data-testid="dock-followup-btn"
										disabled={!canSubmit || !onFollowUp}
										onClick={triggerFollowUp}
									>
										<Clock size={12} aria-hidden="true" />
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
									<span>{t("dock.send")}</span>
									<ArrowUp size={13} strokeWidth={2.2} aria-hidden="true" />
								</button>
							)}
						</div>
					</div>
				</div>
			</div>
		</div>
	);
}
