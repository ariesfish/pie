// State machine shaped after paseo/packages/app/src/composer (Apache-2.0):
// draft state (input value) is separated from submission flow (delivery
// decision + send), and streaming forces an explicit steer/followUp choice
// instead of guessing. Rendering is Pie-specific and unistyles-themed.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { Brain, ChevronDown, Cpu } from "lucide-react-native";
import type { ModelCatalogItem, ThinkingLevel } from "@pie/protocol";
import { StyleSheet, useUnistyles } from "react-native-unistyles";
import { DEFAULT_CONTENT_MAX_WIDTH } from "@/styles/theme";
import { useTranslation } from "react-i18next";
import { ArrowBigUp, CornerDownLeft, Layers, X, Zap } from "lucide-react-native";
import {
	AttachStrip,
	AttachButton,
	MAX_COMPOSER_IMAGE_MB,
	MAX_COMPOSER_IMAGES,
	readImageFiles,
	type ComposerAttachment,
	type ReadImageFilesResult,
} from "./composer/attach";
import {
	applyFileMention,
	detectFileMention,
	filterWorkspaceFiles,
	type ActiveFileMention,
} from "./composer/file-mention-model";
import { FileMentionPopover } from "./composer/file-mention";

import { useOptionalToast } from "@/contexts/toast-api-context";
import {
	getSessionRuntime,
	useConnectionStore,
	type SendDisposition,
} from "@/stores/connection-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { Button } from "@/components/ui/button";
import { WidgetView } from "@/components/widgets/widget-view";
import { splitWidgetsByPlacement } from "@/components/widgets/widget-model";
import type { TextInputInstance } from "react-native";

type Delivery = "auto" | "steer" | "followUp";

const IGNORED_MENTION_DIRS = new Set([".git", "node_modules", "dist", "build", ".next", ".turbo"]);
const MAX_MENTION_INDEX_FILES = 300;
const MAX_MENTION_INDEX_DEPTH = 4;

async function indexWorkspaceFiles(
	request: NonNullable<ReturnType<typeof useConnectionStore.getState>["conn"]>["request"],
	workspaceId: string,
): Promise<string[]> {
	const files: string[] = [];
	const queue: Array<{ path: string; depth: number }> = [{ path: "", depth: 0 }];
	while (queue.length > 0 && files.length < MAX_MENTION_INDEX_FILES) {
		const next = queue.shift()!;
		let entries: Array<{ name: string; path: string; kind: "file" | "dir" | "symlink" }>;
		try {
			const res = await request("fs.list", {
				workspaceId,
				...(next.path ? { path: next.path } : {}),
			});
			entries = res.entries;
		} catch {
			continue;
		}
		for (const entry of entries) {
			if (entry.kind === "dir") {
				if (next.depth < MAX_MENTION_INDEX_DEPTH && !IGNORED_MENTION_DIRS.has(entry.name)) {
					queue.push({ path: entry.path, depth: next.depth + 1 });
				}
			} else if (entry.kind === "file") {
				files.push(entry.path);
				if (files.length >= MAX_MENTION_INDEX_FILES) break;
			}
		}
	}
	return files.sort();
}

export function Composer({
	sessionId: sessionIdProp,
	slotId,
	onInteract,
}: {
	sessionId?: string | null;
	slotId?: string;
	onInteract?: () => void;
} = {}) {
	const { t } = useTranslation();
	const { theme } = useUnistyles();
	const toast = useOptionalToast();
	const conn = useConnectionStore((s) => s.conn);
	const focusedSessionId = useConnectionStore((s) => s.sessionId);
	const sessionId = sessionIdProp ?? focusedSessionId;
	const streaming = useConnectionStore((s) => getSessionRuntime(s, sessionId).streaming);
	const workspaceId = useWorkspaceStore((s) => s.workspaceId);
	const sendPrompt = useConnectionStore((s) => s.sendPrompt);
	const abortRun = useConnectionStore((s) => s.abortRun);
	const clearError = useConnectionStore((s) => s.clearError);
	const pendingEditorText = useConnectionStore(
		(s) => getSessionRuntime(s, sessionId).pendingEditorText,
	);
	const clearPendingEditorText = useConnectionStore((s) => s.clearPendingEditorText);
	const widgets = useConnectionStore((s) => getSessionRuntime(s, sessionId).widgets);
	const inputDomId = slotId ? `pie-composer-input-${slotId}` : "pie-composer-input";
	const cardDomId = slotId ? `pie-composer-card-${slotId}` : "pie-composer-card";
	const belowWidgets = useMemo(
		() =>
			splitWidgetsByPlacement(
				Object.values(widgets).filter((w) => w.sessionId === sessionId),
			).belowEditor,
		[widgets, sessionId],
	);

	const inputRef = useRef<TextInputInstance | null>(null);
	const submitRef = useRef<((delivery: Delivery) => void) | null>(null);
	const [draft, setDraft] = useState("");
	const [cursorPos, setCursorPos] = useState(0);
	const [images, setImages] = useState<ComposerAttachment[]>([]);
	const [dragOver, setDragOver] = useState(false);
	const [mentionDismissedAt, setMentionDismissedAt] = useState<number | null>(null);
	const [mentionIndex, setMentionIndex] = useState(0);
	const [indexedWorkspace, setIndexedWorkspace] = useState<string | null>(null);
	const [workspaceFiles, setWorkspaceFiles] = useState<string[]>([]);
	const [filesLoading, setFilesLoading] = useState(false);
	const [queuedTip, setQueuedTip] = useState(false);
	const [height] = useState(72);
	const [modelMenu, setModelMenu] = useState(false);
	const [thinkingMenu, setThinkingMenu] = useState(false);
	const models = useConnectionStore((s) => s.models);
	const pendingModel = useConnectionStore((s) => s.pendingModel);
	const pendingThinking = useConnectionStore((s) => s.pendingThinking);
	const setPendingModel = useConnectionStore((s) => s.setPendingModel);
	const setPendingThinking = useConnectionStore((s) => s.setPendingThinking);

	const imagesCountRef = useRef(0);
	imagesCountRef.current = images.length;

	const rawMention = useMemo(() => detectFileMention(draft, cursorPos), [draft, cursorPos]);
	const activeMention: ActiveFileMention | null =
		rawMention && rawMention.start !== mentionDismissedAt ? rawMention : null;
	const mentionSuggestions = useMemo(
		() => (activeMention ? filterWorkspaceFiles(workspaceFiles, activeMention.query, 8) : []),
		[activeMention, workspaceFiles],
	);

	const handleAttachResult = useCallback(
		(result: ReadImageFilesResult) => {
			if (result.attachments.length > 0) {
				setImages((prev) => [...prev, ...result.attachments].slice(0, MAX_COMPOSER_IMAGES));
			}
			if (!toast) return;
			if (result.oversizedCount > 0) {
				toast.show(
					t("chat.attachOversized", {
						count: result.oversizedCount,
						maxMb: MAX_COMPOSER_IMAGE_MB,
					}),
					{
						variant: "warning",
						durationMs: 3200,
						testID: "composer-attach-toast",
					},
				);
			} else if (result.overLimitCount > 0) {
				toast.show(t("chat.attachOverLimit", { max: MAX_COMPOSER_IMAGES }), {
					variant: "warning",
					durationMs: 3200,
					testID: "composer-attach-toast",
				});
			} else if (result.nonImageCount > 0 && result.attachments.length === 0) {
				toast.show(t("chat.attachNonImage"), {
					variant: "info",
					durationMs: 3200,
					testID: "composer-attach-toast",
				});
			}
		},
		[t, toast],
	);

	const handleIncomingFiles = useCallback(
		async (files: readonly File[]) => {
			if (files.length === 0) return;
			const result = await readImageFiles(files, imagesCountRef.current);
			handleAttachResult(result);
		},
		[handleAttachResult],
	);

	const selectFileMention = useCallback(
		(filePath: string) => {
			if (!activeMention) return;
			const { nextText, nextCursor } = applyFileMention(draft, activeMention, filePath);
			setDraft(nextText);
			setCursorPos(nextCursor);
			setMentionDismissedAt(null);
			setMentionIndex(0);
			if (typeof document !== "undefined") {
				const node = document.getElementById(inputDomId) as HTMLTextAreaElement | null;
				if (node) {
					requestAnimationFrame(() => {
						node.focus();
						try {
							node.setSelectionRange(nextCursor, nextCursor);
						} catch {
							// Ignore selection range errors on detached inputs.
						}
					});
				}
			}
		},
		[activeMention, draft, inputDomId],
	);

	// Reset cached file index when switching workspaces.
	useEffect(() => {
		if (workspaceId !== indexedWorkspace) {
			setWorkspaceFiles([]);
			setIndexedWorkspace(null);
		}
	}, [workspaceId, indexedWorkspace]);

	// Lazily index workspace files the first time `@` mention activates.
	useEffect(() => {
		if (!activeMention || !conn || !workspaceId) return;
		if (indexedWorkspace === workspaceId) return;
		let cancelled = false;
		setFilesLoading(true);
		void indexWorkspaceFiles(conn.request.bind(conn), workspaceId)
			.then((files) => {
				if (cancelled) return;
				setWorkspaceFiles(files);
				setIndexedWorkspace(workspaceId);
			})
			.finally(() => {
				if (!cancelled) setFilesLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [activeMention, conn, workspaceId, indexedWorkspace]);

	// Keep highlight index bounded as query narrows.
	useEffect(() => {
		setMentionIndex(0);
	}, [activeMention?.query, activeMention?.start]);

	// Clear dismissed marker once user leaves that `@` token.
	useEffect(() => {
		if (mentionDismissedAt !== null && (!rawMention || rawMention.start !== mentionDismissedAt)) {
			setMentionDismissedAt(null);
		}
	}, [mentionDismissedAt, rawMention]);

	// Composer height: fixed comfortable minimum; the multiline TextInput
	// grows with content (grip-drag resizing moves to W5 as an invisible
	// edge affordance — the handle itself read as noise; paseo.png has no
	// such grip).
	const tipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => () => {
		if (tipTimer.current) clearTimeout(tipTimer.current);
	}, []);

	useEffect(() => {
		if (!pendingEditorText) return;
		setDraft(pendingEditorText.text);
		setCursorPos(pendingEditorText.text.length);
		clearPendingEditorText(sessionId);
	}, [pendingEditorText, clearPendingEditorText, sessionId]);

	const mentionStateRef = useRef<{
		active: ActiveFileMention | null;
		items: string[];
		index: number;
		select: (filePath: string) => void;
	}>({
		active: null,
		items: [],
		index: 0,
		select: () => {},
	});
	mentionStateRef.current = {
		active: activeMention,
		items: mentionSuggestions,
		index: mentionIndex,
		select: selectFileMention,
	};

	const incomingFilesRef = useRef(handleIncomingFiles);
	incomingFilesRef.current = handleIncomingFiles;

	// RN-web's multiline TextInput makes Enter a newline and never fires
	// onSubmitEditing (onKeyPress is equally unreliable there). Listen on the
	// real DOM node for keyboard navigation (`@` mention + Enter send) and
	// clipboard image paste.
	submitRef.current = (delivery: Delivery) => {
		void submit(delivery);
	};
	useEffect(() => {
		if (typeof document === "undefined") return;
		const node =
			document.getElementById(inputDomId) ??
			(slotId ? null : document.querySelector("textarea"));
		if (!node) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.isComposing) return;
			const mention = mentionStateRef.current;
			if (mention.active) {
				if (event.key === "Escape") {
					event.preventDefault();
					setMentionDismissedAt(mention.active.start);
					return;
				}
				if (mention.items.length > 0) {
					if (event.key === "ArrowDown") {
						event.preventDefault();
						setMentionIndex((i) => (i + 1) % mention.items.length);
						return;
					}
					if (event.key === "ArrowUp") {
						event.preventDefault();
						setMentionIndex((i) => (i - 1 + mention.items.length) % mention.items.length);
						return;
					}
					if (event.key === "Enter" || event.key === "Tab") {
						event.preventDefault();
						const chosen = mention.items[mention.index] ?? mention.items[0];
						if (chosen) mention.select(chosen);
						return;
					}
				}
			}
			if (event.key !== "Enter" || event.shiftKey) return;
			event.preventDefault();
			submitRef.current?.(streaming ? "followUp" : "auto");
		};
		const onPaste = (event: ClipboardEvent) => {
			const dt = event.clipboardData;
			if (!dt) return;
			const pastedFiles: File[] = [];
			if (dt.files && dt.files.length > 0) {
				for (const f of Array.from(dt.files)) {
					if (f.type.startsWith("image/")) pastedFiles.push(f);
				}
			} else if (dt.items && dt.items.length > 0) {
				for (const item of Array.from(dt.items)) {
					if (item.kind === "file" && item.type.startsWith("image/")) {
						const f = item.getAsFile();
						if (f) pastedFiles.push(f);
					}
				}
			}
			if (pastedFiles.length > 0) {
				event.preventDefault();
				void incomingFilesRef.current(pastedFiles);
			}
		};
		node.addEventListener("keydown", onKeyDown);
		node.addEventListener("paste", onPaste as EventListener);
		return () => {
			node.removeEventListener("keydown", onKeyDown);
			node.removeEventListener("paste", onPaste as EventListener);
		};
	}, [streaming, sessionId, inputDomId, slotId]);

	// Web drag-and-drop image attach on the Composer card.
	useEffect(() => {
		if (typeof document === "undefined") return;
		const card = document.getElementById(cardDomId);
		if (!card) return;
		let depth = 0;
		const hasFiles = (dt: DataTransfer | null): boolean =>
			Boolean(dt && (dt.files?.length > 0 || Array.from(dt.types ?? []).includes("Files")));
		const onDragEnter = (event: DragEvent) => {
			if (!hasFiles(event.dataTransfer)) return;
			event.preventDefault();
			depth += 1;
			setDragOver(true);
		};
		const onDragOver = (event: DragEvent) => {
			if (!hasFiles(event.dataTransfer)) return;
			event.preventDefault();
			if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
		};
		const onDragLeave = (event: DragEvent) => {
			if (!hasFiles(event.dataTransfer)) return;
			depth = Math.max(0, depth - 1);
			if (depth === 0) setDragOver(false);
		};
		const onDrop = (event: DragEvent) => {
			if (!hasFiles(event.dataTransfer)) return;
			event.preventDefault();
			depth = 0;
			setDragOver(false);
			const files = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : [];
			if (files.length > 0) {
				void incomingFilesRef.current(files);
			}
		};
		card.addEventListener("dragenter", onDragEnter as EventListener);
		card.addEventListener("dragover", onDragOver as EventListener);
		card.addEventListener("dragleave", onDragLeave as EventListener);
		card.addEventListener("drop", onDrop as EventListener);
		return () => {
			card.removeEventListener("dragenter", onDragEnter as EventListener);
			card.removeEventListener("dragover", onDragOver as EventListener);
			card.removeEventListener("dragleave", onDragLeave as EventListener);
			card.removeEventListener("drop", onDrop as EventListener);
		};
	}, [sessionId, cardDomId]);

	const submit = async (delivery: Delivery) => {
		const text = draft.trim();
		if ((!text && images.length === 0) || !sessionId) return;
		// Pi semantics: while streaming the daemon refuses "auto" — the UI must
		// force an explicit steer vs followUp decision (refuse to guess).
		if (streaming && delivery === "auto") return;
		const disposition: SendDisposition = await sendPrompt(
			text,
			delivery,
			images.length > 0 ? images.map(({ data, mimeType }) => ({ data, mimeType })) : undefined,
			sessionId,
		);
		if (disposition === "queued" || disposition === "busy-confirmed") {
			setDraft("");
			setCursorPos(0);
			setMentionDismissedAt(null);
			setImages([]);
			clearError();
			setQueuedTip(true);
			if (tipTimer.current) clearTimeout(tipTimer.current);
			tipTimer.current = setTimeout(() => setQueuedTip(false), 1800);
		}
	};

	if (!sessionId) {
		return (
			<View style={styles.disabledRow}>
				<Text style={styles.disabledText}>{t("chat.noSession")}</Text>
			</View>
		);
	}

	return (
		<View style={styles.root}>
			{queuedTip && <Text style={styles.tip}>{t("chat.queue")} · ok</Text>}
			<View style={styles.cardAnchor}>
				{activeMention ? (
					<FileMentionPopover
						items={mentionSuggestions}
						activeIndex={mentionIndex}
						loading={filesLoading}
						onSelect={selectFileMention}
					/>
				) : null}
				<View
					nativeID={cardDomId}
					testID="composer-card"
					style={[styles.card, dragOver && styles.cardDragOver]}
				>
					{dragOver ? (
						<Text style={styles.dropHint} testID="composer-drop-hint">
							{t("chat.dropImagesHint")}
						</Text>
					) : null}
					{/* paseo.png composer: borderless multiline field on the card,
					    the affordance (attach / model / thinking / send) runs along
					    the bottom edge of the card. */}
					<TextInput
						nativeID={inputDomId}
						placeholder={streaming ? t("chat.placeholderStreaming") : t("chat.placeholder")}
						placeholderTextColor={theme.colors.foregroundExtraMuted}
						multiline
						value={draft}
						onFocus={onInteract}
						onChangeText={(next) => {
							setDraft(next);
							if (typeof document !== "undefined") {
								const el = document.getElementById(inputDomId) as HTMLTextAreaElement | null;
								setCursorPos(el?.selectionEnd ?? next.length);
							} else {
								setCursorPos(next.length);
							}
						}}
						onSelectionChange={(e) => {
							setCursorPos(e.nativeEvent.selection.end);
						}}
						style={[styles.input, { minHeight: height }]}
						ref={inputRef}
						onSubmitEditing={() => {
							void submit("auto");
						}}
					/>
					<AttachStrip
						images={images}
						onRemove={(i) => setImages((prev) => prev.filter((_, j) => j !== i))}
						label={t("chat.removeImage")}
					/>
					{draft.length > 4000 && <Text style={styles.limit}>{draft.length}/∞</Text>}
					<View style={styles.cardBar}>
						<AttachButton
							label={t("chat.attachImage")}
							currentCount={images.length}
							onAttach={handleAttachResult}
						/>
					<AgentControlsRow
						models={models}
						pendingModel={pendingModel}
						pendingThinking={pendingThinking}
						onPickModel={(m) => {
							setPendingModel(m);
							setModelMenu(false);
						}}
						onPickThinking={(l) => {
							setPendingThinking(l);
							setThinkingMenu(false);
						}}
						modelMenu={modelMenu}
						thinkingMenu={thinkingMenu}
						onToggleModelMenu={() => {
							setModelMenu((v) => !v);
							setThinkingMenu(false);
						}}
						onToggleThinkingMenu={() => {
							setThinkingMenu((v) => !v);
							setModelMenu(false);
						}}
					/>
					<View style={styles.cardBarSpacer} />
					{streaming ? (
						<View style={styles.choices}>
							<Pressable
								style={[styles.choice, styles.stop]}
								accessibilityLabel={t("chat.stop")}
								onPress={() => void abortRun(sessionId)}
							>
								<X size={15} color={theme.colors.foreground} strokeWidth={1.75} />
							</Pressable>
							<Pressable
								style={[styles.choice, styles.steer]}
								accessibilityLabel={t("chat.steer")}
								onPress={() => void submit("steer")}
							>
								<Zap size={15} color={theme.colors.onStrong} strokeWidth={1.5} />
							</Pressable>
							<Pressable
								style={styles.choice}
								accessibilityLabel={t("chat.followUp")}
								onPress={() => void submit("followUp")}
							>
								<Layers size={15} color={theme.colors.foregroundMuted} strokeWidth={1.5} />
							</Pressable>
						</View>
					) : (
						<Pressable
							style={({ pressed }) => [styles.sendRound, pressed && { opacity: 0.8 }]}
							accessibilityLabel={t("common.send")}
							onPress={() => void submit("auto")}
						>
							<CornerDownLeft size={16} color={theme.colors.onStrong} strokeWidth={1.75} />
						</Pressable>
					)}
				</View>
				</View>
			</View>
			{belowWidgets.length > 0 ? (
				<View style={styles.belowWidgets} testID="composer-below-widgets">
					{belowWidgets.map((w) => (
						<WidgetView key={`${w.sessionId}:${w.key}`} widget={w} />
					))}
				</View>
			) : null}
		</View>
	);
}

// Full protocol vocabulary (user feedback: the first flight shipped only a
// four-level subset). Order mirrors ThinkingLevel's ramp.
const THINKING_LEVELS: ThinkingLevel[] = [
	"off",
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
];

/** Paseo agent-controls row (subset): model picker + thinking level picker. */
function AgentControlsRow({
	models,
	pendingModel,
	pendingThinking,
	onPickModel,
	onPickThinking,
	modelMenu,
	thinkingMenu,
	onToggleModelMenu,
	onToggleThinkingMenu,
}: {
	models: ModelCatalogItem[];
	pendingModel: ModelCatalogItem | null;
	pendingThinking: ThinkingLevel | null;
	onPickModel: (m: ModelCatalogItem) => void;
	onPickThinking: (l: ThinkingLevel) => void;
	modelMenu: boolean;
	thinkingMenu: boolean;
	onToggleModelMenu: () => void;
	onToggleThinkingMenu: () => void;
}) {
	const { t } = useTranslation();
	const { theme } = useUnistyles();
	const modelLabel = pendingModel ? `${pendingModel.provider}/${pendingModel.id}` : t("controls.modelDefault");
	const thinkingLabel = pendingThinking ?? t("controls.thinkingDefault");
	return (
		<View style={styles.controlsRow}>
			<Pressable style={styles.chip} onPress={onToggleModelMenu}>
				<Cpu size={12} color={theme.colors.foregroundMuted} strokeWidth={1.5} />
				<Text style={styles.chipText} numberOfLines={1}>
					{modelLabel}
				</Text>
				<ChevronDown size={12} color={theme.colors.foregroundExtraMuted} strokeWidth={1.5} />
			</Pressable>
			{modelMenu ? (
				<View style={styles.menu}>
					{models.length === 0 ? (
						<Text style={styles.menuEmpty}>{t("controls.modelEmpty")}</Text>
					) : (
						models.map((m) => (
							<Pressable key={`${m.provider}/${m.id}`} style={styles.menuItem} onPress={() => onPickModel(m)}>
								<Text style={styles.menuItemText} numberOfLines={1}>
									{m.provider}/{m.id}
								</Text>
							</Pressable>
						))
					)}
				</View>
			) : null}
			<Pressable style={styles.chip} onPress={onToggleThinkingMenu}>
				<Brain size={12} color={theme.colors.foregroundMuted} strokeWidth={1.5} />
				<Text style={styles.chipText}>{thinkingLabel}</Text>
				<ChevronDown size={12} color={theme.colors.foregroundExtraMuted} strokeWidth={1.5} />
			</Pressable>
			{thinkingMenu ? (
				<View style={[styles.menu, { left: 140 }]}>
					{THINKING_LEVELS.map((l) => (
						<Pressable key={l} style={styles.menuItem} onPress={() => onPickThinking(l)}>
							<Text
								style={[
									styles.menuItemText,
									pendingThinking === l && styles.menuItemTextOn,
								]}
							>
								{l}
							</Text>
						</Pressable>
					))}
				</View>
			) : null}
		</View>
	);
}

const styles = StyleSheet.create((theme) => ({
	// Element sits on the canvas column; the card is the elevated layer, so
	// the root itself carries no shadow and no hard seam.
	root: {
		gap: theme.spacing[1],
		paddingHorizontal: theme.spacing[3],
		paddingTop: theme.spacing[2],
		paddingBottom: theme.spacing[2],
		borderTopWidth: theme.borderWidth[1],
		borderTopColor: theme.colors.border,
		backgroundColor: theme.colors.background,
		maxWidth: DEFAULT_CONTENT_MAX_WIDTH + theme.spacing[6],
		alignSelf: "center",
		width: "100%",
	},
	// The composer card is one of the two elevated surfaces in the
	// conversation (DESIGN.md §Elevation): canvas + hairline + radius-2xl + one
	// shadow. The multiline field sits on it with no inner chrome.
	card: {
		backgroundColor: theme.colors.background,
		borderRadius: theme.borderRadius["2xl"],
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.borderAccent,
		paddingBottom: theme.spacing[1],
		...theme.shadow.md,
	},
	input: {
		paddingHorizontal: theme.spacing[3],
		paddingTop: theme.spacing[2],
		paddingBottom: theme.spacing[1],
		color: theme.colors.foreground,
		fontSize: theme.fontSize.content,
		lineHeight: Math.round(theme.fontSize.content * 1.62),
		textAlignVertical: "top",
	},
	cardBar: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.spacing[2],
		paddingHorizontal: theme.spacing[2],
		paddingBottom: theme.spacing[1],
	},
	cardBarSpacer: { flex: 1 },
	// Send: ink circle with a strong-surface icon — it does not spend the
	// accent budget (DESIGN.md §Components/Buttons).
	sendRound: {
		// 44 on compact, 30 on desktop: a thumb needs the larger target.
		width: { xs: 44, md: 30 },
		height: { xs: 44, md: 30 },
		borderRadius: theme.borderRadius.full,
		backgroundColor: theme.colors.foreground,
		alignItems: "center",
		justifyContent: "center",
	},
	// Streaming trio (stop/steer/followUp) sits inline where Send lives.
	choices: { flexDirection: "row", gap: theme.spacing[1] },
	stop: {
		borderColor: theme.colors.borderAccent,
	},
	choice: {
		backgroundColor: theme.colors.surface1,
		borderRadius: theme.borderRadius.md,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.border,
		width: 28,
		height: 28,
		alignItems: "center",
		justifyContent: "center",
	},
	// Running state is one of the few events allowed the accent.
	steer: { backgroundColor: theme.colors.accent, borderColor: theme.colors.accent },
	disabledRow: {
		backgroundColor: theme.colors.surface1,
		borderRadius: theme.borderRadius.lg,
		padding: theme.spacing[3],
		alignItems: "center",
	},
	disabledText: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
	tip: { color: theme.colors.foregroundExtraMuted, fontSize: theme.fontSize.sm, alignSelf: "flex-end" },
	limit: { color: theme.colors.statusWarning, fontSize: theme.fontSize.sm, alignSelf: "flex-end" },
	controlsRow: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.spacing[1.5],
	},
	// Model / thinking chips: surface1 + radius-md, no accent fill.
	chip: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.spacing[1],
		height: 24,
		paddingHorizontal: theme.spacing[2],
		borderRadius: theme.borderRadius.md,
		backgroundColor: theme.colors.surface1,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.border,
		maxWidth: 240,
	},
	chipText: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
	menu: {
		position: "absolute",
		bottom: 30,
		left: 0,
		minWidth: 200,
		maxHeight: 260,
		backgroundColor: theme.colors.surface0,
		borderRadius: theme.borderRadius.lg,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.borderAccent,
		padding: theme.spacing[1],
		zIndex: 40,
		...theme.shadow.md,
	},
	menuItem: {
		paddingHorizontal: theme.spacing[2],
		paddingVertical: theme.spacing[1.5],
		borderRadius: theme.borderRadius.md,
	},
	menuItemText: { color: theme.colors.foreground, fontSize: theme.fontSize.sm },
	// Selected menu row uses the neutral raise + ink, not accent text.
	menuItemTextOn: { color: theme.colors.foreground, fontWeight: theme.fontWeight.medium },
	menuEmpty: {
		color: theme.colors.foregroundExtraMuted,
		fontSize: theme.fontSize.sm,
		padding: theme.spacing[2],
	},
	belowWidgets: {
		gap: theme.spacing[2],
	},
	cardAnchor: {
		position: "relative",
	},
	cardDragOver: {
		borderColor: theme.colors.accent,
		backgroundColor: theme.colors.surface1,
	},
	dropHint: {
		color: theme.colors.foregroundMuted,
		fontSize: theme.fontSize.sm,
		fontWeight: theme.fontWeight.medium,
		paddingHorizontal: theme.spacing[3],
		paddingTop: theme.spacing[2],
	},
}));
