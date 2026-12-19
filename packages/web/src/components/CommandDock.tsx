import { useRef, useState, type ChangeEvent, type ClipboardEvent, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import { Clock, Paperclip, Send, Square, Trash2, X, Zap } from "lucide-react";
import type { ContextUsage, ModelCatalogItem, ModelRef, ThinkingLevel } from "@pie/protocol";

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
	queues?: { steering: string[]; followUp: string[] };
	onSend: (message: string, images: Array<{ data: string; mimeType: string }>) => void | Promise<void>;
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
	queues,
	onSend,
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
	const fileInputRef = useRef<HTMLInputElement | null>(null);

	const canSubmit = !disabled && (draft.trim().length > 0 || attachments.length > 0);
	const queuedTotal = (queues?.steering.length ?? 0) + (queues?.followUp.length ?? 0);

	const consumePayload = () => {
		const message = draft.trim();
		const images = attachments.map((a) => ({ data: a.data, mimeType: a.mimeType }));
		setDraft("");
		setAttachments([]);
		return { message, images };
	};

	const triggerPrimary = () => {
		if (!canSubmit) return;
		const { message, images } = consumePayload();
		if (isStreaming) {
			if (onSteer) void onSteer(message, images);
		} else {
			void onSend(message, images);
		}
	};

	const triggerFollowUp = () => {
		if (!canSubmit || !onFollowUp) return;
		const { message, images } = consumePayload();
		void onFollowUp(message, images);
	};

	const handleKeyDown = (ev: KeyboardEvent<HTMLTextAreaElement>) => {
		if (ev.key === "Enter" && !ev.shiftKey && !ev.nativeEvent.isComposing) {
			ev.preventDefault();
			// While streaming, do not guess delivery on plain Enter — require explicit button click
			// (mirrors Pi's refuse-to-guess rule). Cmd/Ctrl+Enter triggers Steer.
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

	const modelKey = currentModel ? `${currentModel.provider}::${currentModel.id}` : "";
	const ctxPct =
		contextUsage?.percent !== null && contextUsage?.percent !== undefined
			? Math.max(0, Math.min(100, Math.round(contextUsage.percent)))
			: null;

	return (
		<div className="dock-wrap">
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
					className="dock-textarea"
					data-testid="dock-input"
					aria-label={t("dock.inputLabel")}
					rows={2}
					value={draft}
					disabled={disabled}
					onChange={(e) => setDraft(e.target.value)}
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
							className="dock-select mono"
							aria-label={t("dock.modelLabel")}
							data-testid="dock-model-select"
							value={modelKey}
							disabled={disabled || !onSelectModel || models.length === 0}
							onChange={(e) => {
								const [provider, id] = e.target.value.split("::");
								if (provider && id && onSelectModel) {
									const found = models.find((m) => m.provider === provider && m.id === id);
									onSelectModel(
										found ?? { provider, id },
									);
								}
							}}
						>
							{!modelKey ? (
								<option value="">{t("dock.defaultModel")}</option>
							) : null}
							{currentModel &&
							!models.some(
								(m) => m.provider === currentModel.provider && m.id === currentModel.id,
							) ? (
								<option value={modelKey}>
									{currentModel.provider}/{currentModel.id}
								</option>
							) : null}
							{models.map((m) => {
								const k = `${m.provider}::${m.id}`;
								return (
									<option key={k} value={k}>
										{m.provider}/{m.id}
									</option>
								);
							})}
						</select>

						<select
							className="dock-select mono"
							aria-label={t("dock.thinkingLabel")}
							data-testid="dock-thinking-select"
							value={thinkingLevel}
							disabled={disabled || !onSelectThinking}
							onChange={(e) => onSelectThinking?.(e.target.value as ThinkingLevel)}
						>
							{THINKING_LEVELS.map((lvl) => (
								<option key={lvl} value={lvl}>
									{t("dock.thinkingOption", { level: lvl })}
								</option>
							))}
						</select>

						{ctxPct !== null ? (
							<span
								className="ctx-meter mono"
								role="progressbar"
								aria-label={t("dock.contextMeterLabel")}
								aria-valuemin={0}
								aria-valuemax={100}
								aria-valuenow={ctxPct}
								data-testid="dock-ctx-meter"
							>
								<span>{ctxPct}%</span>
								<span className="ctx-track">
									<span className="ctx-fill" style={{ width: `${ctxPct}%` }} />
								</span>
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
	);
}
