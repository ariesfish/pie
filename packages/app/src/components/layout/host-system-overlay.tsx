/**
 * Host system overlay (ADR-0009, feature-workbench-hardening/T-001).
 *
 * Mounted outside `LayoutAppearanceContext` so host system surfaces always
 * preserve `DESIGN.md` v1.8 contrast regardless of custom layout appearance
 * overrides:
 *   1. Fallback permission dock when the active desktop layout hides or omits
 *      every chat surface (`session` / `split_workspace`). Never duplicates
 *      `ChatList`'s inline permission cards (CONSTRAINTS C8).
 *   2. Blocking Pi Extension UI dialog modal (`select` / `confirm` / `input` /
 *      `editor`) answering via `ext.dialog.respond`.
 *   3. Bridges for `session.ext.notify` -> Toast and `session.ext.title` ->
 *      web `document.title`.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { Layers, ShieldAlert, X } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, useUnistyles } from "react-native-unistyles";
import {
	isSessionRenderedOnChatSurface,
	isSessionRenderedOnWidgetSurface,
	type ExtDialogData,
} from "@pie/protocol";

import { PermissionBatchBar } from "@/components/chat/permission-batch-bar";
import { PermissionCard } from "@/components/chat/permission-card";
import { WidgetView } from "@/components/widgets/widget-view";
import { useIsCompactFormFactor } from "@/constants/layout";
import { isWeb } from "@/constants/platform";
import { useToast } from "@/contexts/toast-context";
import { getOverlayRoot, OVERLAY_Z } from "@/lib/overlay-root";
import {
	collectActiveSessionSlices,
	useConnectionStore,
	type PermissionCard as PermissionCardData,
	type SessionWidgetRecord,
} from "@/stores/connection-store";
import { useDesktopLayoutStore } from "@/stores/desktop-layout-store";
import { sessionTitle, useSessionListStore } from "@/stores/session-list-store";
import { useTabsStore } from "@/stores/tabs-store";
import type { SplitNode } from "@/stores/workspace-layout-actions";
import { useWorkspaceStore } from "@/stores/workspace-store";

function collectVisibleSplitSessionIds(
	root: SplitNode,
	tabs: ReturnType<typeof useTabsStore.getState>["tabs"],
): Set<string> {
	const ids = new Set<string>();
	const walk = (node: SplitNode) => {
		if (node.kind === "pane") {
			const activeId = node.pane.focusedTabId ?? node.pane.tabIds[0];
			const tab = activeId ? tabs.find((entry) => entry.tabId === activeId) : undefined;
			if (tab?.target.kind === "session") {
				ids.add(tab.target.sessionId);
			}
			return;
		}
		for (const child of node.group.children) {
			walk(child);
		}
	};
	walk(root);
	return ids;
}

export function HostSystemOverlay() {
	const { t } = useTranslation();
	const { theme } = useUnistyles();
	const isCompact = useIsCompactFormFactor();
	const toast = useToast();

	const sessionId = useConnectionStore((s) => s.sessionId);
	const sessionsById = useConnectionStore((s) => s.sessionsById);
	const permissions = useConnectionStore((s) => s.permissions);
	const widgets = useConnectionStore((s) => s.widgets);
	const dialogs = useConnectionStore((s) => s.dialogs);
	const lastNotify = useConnectionStore((s) => s.lastNotify);
	const extTitle = useConnectionStore((s) => s.extTitle);
	const respondDialog = useConnectionStore((s) => s.respondDialog);

	const activeLayout = useDesktopLayoutStore((s) => s.getActiveLayout());
	const activeInteraction = useDesktopLayoutStore((s) => s.getActiveInteraction());
	const splitLayout = useTabsStore((s) => s.layout);
	const splitTabs = useTabsStore((s) => s.tabs);
	const sessionList = useSessionListStore((s) => s.sessions);
	const trusted = useWorkspaceStore((s) => s.trusted);
	const pendingTrustReasons = useWorkspaceStore((s) => s.pendingTrustReasons);
	const trustDismissed = useWorkspaceStore((s) => s.trustDismissed);
	const trustBusy = useWorkspaceStore((s) => s.trustBusy);
	const trustWorkspace = useWorkspaceStore((s) => s.trustWorkspace);
	const dismissTrustBanner = useWorkspaceStore((s) => s.dismissTrustBanner);

	// Bridge `session.ext.notify` into ToastProvider (deduped by monotonic seq).
	const seenNotifySeq = useRef(0);
	useEffect(() => {
		if (!lastNotify || lastNotify.seq <= seenNotifySeq.current) return;
		seenNotifySeq.current = lastNotify.seq;
		toast.show(lastNotify.message, {
			variant: lastNotify.notifyType,
			durationMs: lastNotify.notifyType === "error" ? 4200 : 2800,
			testID: "ext-notify-toast",
		});
	}, [lastNotify, toast]);

	// Bridge `session.ext.title` into web document.title.
	useEffect(() => {
		if (!isWeb || typeof document === "undefined") return;
		document.title = extTitle ? `${extTitle} — Pie` : "Pie";
	}, [extTitle]);

	const visibleSplitSessionIds = useMemo(
		() => collectVisibleSplitSessionIds(splitLayout.root, splitTabs),
		[splitLayout.root, splitTabs],
	);

	// Collect per-session fallback permissions, widgets, and blocking dialogs
	// across ALL attached sessions so a hidden/background session never stalls,
	// while never duplicating inline cards already visible on a chat surface.
	const { fallbackPermissions, fallbackWidgets, allDialogs, activeSessionCount } = useMemo(() => {
		const slices = collectActiveSessionSlices(useConnectionStore.getState());
		const nextPermissions: PermissionCardData[] = [];
		const nextWidgets: SessionWidgetRecord[] = [];
		const nextDialogs: ExtDialogData[] = [];
		const seenPerms = new Set<string>();
		const seenWidgets = new Set<string>();
		const seenDialogs = new Set<string>();

		for (const slice of slices) {
			const sid = slice.sessionId;
			const chatVisible = isSessionRenderedOnChatSurface(
				activeLayout,
				activeInteraction,
				sid,
				sessionId,
				visibleSplitSessionIds,
			);
			if (!chatVisible) {
				for (const card of slice.permissions) {
					if (seenPerms.has(card.requestId)) continue;
					seenPerms.add(card.requestId);
					nextPermissions.push(card);
				}
			}

			const widgetVisible = isSessionRenderedOnWidgetSurface(
				activeLayout,
				activeInteraction,
				sid,
				sessionId,
				visibleSplitSessionIds,
			);
			if (!widgetVisible) {
				for (const w of Object.values(slice.widgets)) {
					if (w.sessionId !== sid) continue;
					const wid = `${w.sessionId}:${w.key}`;
					if (seenWidgets.has(wid)) continue;
					seenWidgets.add(wid);
					nextWidgets.push(w);
				}
			}

			for (const dlg of slice.dialogs) {
				if (seenDialogs.has(dlg.requestId)) continue;
				seenDialogs.add(dlg.requestId);
				nextDialogs.push(dlg);
			}
		}

		return {
			fallbackPermissions: nextPermissions,
			fallbackWidgets: nextWidgets,
			allDialogs: nextDialogs,
			activeSessionCount: slices.length,
		};
	}, [
		sessionId,
		sessionsById,
		permissions,
		widgets,
		dialogs,
		activeLayout,
		activeInteraction,
		visibleSplitSessionIds,
	]);

	// Render permission cards in the host dock ONLY on desktop when at least one
	// attached session with pending approvals has no visible inline chat surface.
	const showFallbackPermissionDock = !isCompact && fallbackPermissions.length > 0;
	const showFallbackWidgetDock = !isCompact && fallbackWidgets.length > 0;

	const activeDialog = allDialogs[0] ?? null;
	const activeDialogSessionLabel = useMemo(() => {
		if (!activeDialog || activeSessionCount <= 1) return null;
		const meta = sessionList.find((s) => s.sessionId === activeDialog.sessionId);
		return meta ? sessionTitle(meta) || activeDialog.sessionId.slice(0, 8) : activeDialog.sessionId.slice(0, 8);
	}, [activeDialog, activeSessionCount, sessionList]);
	const showTrustBanner =
		!trusted && pendingTrustReasons.length > 0 && !trustDismissed && !activeDialog;

	const content = (
		<>
			{showTrustBanner ? (
				<View
					style={styles.trustBannerAnchor}
					pointerEvents="box-none"
					testID="project-trust-banner"
				>
					<View style={styles.trustBannerCard} pointerEvents="auto">
						<View style={styles.trustBannerHead}>
							<ShieldAlert size={15} color={theme.colors.statusWarning} strokeWidth={1.75} />
							<Text style={styles.trustBannerTitle}>{t("trust.bannerTitle")}</Text>
						</View>
						<Text style={styles.trustBannerBody}>
							{t("trust.bannerBody", {
								reasons: pendingTrustReasons
									.map((reason) => t(`trust.reason.${reason}` as never))
									.join(" · "),
							})}
						</Text>
						<View style={styles.trustBannerActions}>
							<Pressable
								accessibilityRole="button"
								accessibilityLabel={t("trust.staySafe")}
								testID="project-trust-dismiss"
								disabled={trustBusy}
								onPress={dismissTrustBanner}
								style={({ pressed }) => [styles.ghostBtn, pressed && styles.pressed]}
							>
								<Text style={styles.ghostBtnText}>{t("trust.staySafe")}</Text>
							</Pressable>
							<Pressable
								accessibilityRole="button"
								accessibilityLabel={t("trust.trustWorkspace")}
								testID="project-trust-confirm"
								disabled={trustBusy}
								onPress={() => void trustWorkspace(true)}
								style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
							>
								<Text style={styles.primaryBtnText}>
									{trustBusy ? t("trust.trusting") : t("trust.trustWorkspace")}
								</Text>
							</Pressable>
						</View>
					</View>
				</View>
			) : null}

			{showFallbackWidgetDock ? (
				<View
					style={styles.widgetDockAnchor}
					pointerEvents="box-none"
					testID="host-widget-dock"
				>
					<View style={styles.permissionDockCard} pointerEvents="auto">
						<View style={styles.dockHeader}>
							<Layers size={14} color={theme.colors.foregroundMuted} strokeWidth={1.75} />
							<Text style={styles.dockTitle}>{t("widgets.dockTitle")}</Text>
						</View>
						<ScrollView
							style={styles.dockScroll}
							contentContainerStyle={styles.dockContent}
						>
							{fallbackWidgets.map((w) => (
								<WidgetView key={`${w.sessionId}:${w.key}`} widget={w} />
							))}
						</ScrollView>
					</View>
				</View>
			) : null}

			{showFallbackPermissionDock ? (
				<View
					style={styles.permissionDockAnchor}
					pointerEvents="box-none"
					testID="host-permission-dock"
				>
					<View style={styles.permissionDockCard} pointerEvents="auto">
						<View style={styles.dockHeader}>
							<ShieldAlert size={14} color={theme.colors.statusWarning} strokeWidth={1.75} />
							<Text style={styles.dockTitle}>{t("permission.dockTitle")}</Text>
						</View>
						<ScrollView
							style={styles.dockScroll}
							contentContainerStyle={styles.dockContent}
						>
							<PermissionBatchBar />
							{fallbackPermissions.map((card) => (
								<PermissionCard key={card.requestId} card={card} />
							))}
						</ScrollView>
					</View>
				</View>
			) : null}

			{activeDialog ? (
				<ExtDialogModal
					key={activeDialog.requestId}
					dialog={activeDialog}
					sessionLabel={activeDialogSessionLabel}
					totalQueued={allDialogs.length}
					onRespond={(answer) => void respondDialog(activeDialog.requestId, answer)}
				/>
			) : null}
		</>
	);

	if (isWeb && typeof document !== "undefined") {
		return createPortal(content, getOverlayRoot());
	}

	return content;
}

function ExtDialogModal({
	dialog,
	sessionLabel,
	totalQueued,
	onRespond,
}: {
	dialog: ExtDialogData;
	sessionLabel?: string | null;
	totalQueued: number;
	onRespond: (answer: { value?: string; confirmed?: boolean; cancelled?: boolean }) => void;
}) {
	const { t } = useTranslation();
	const { theme } = useUnistyles();

	const initialText =
		dialog.kind === "editor" ? (dialog.editor?.prefill ?? "") : "";
	const [textValue, setTextValue] = useState(initialText);
	const [focusedBtn, setFocusedBtn] = useState<string | null>(null);

	// Bare Escape (no modifiers) cancels the blocking dialog without interfering
	// with the unbindable Ctrl+Alt+Shift+Escape layout recovery shortcut.
	useEffect(() => {
		if (!isWeb || typeof window === "undefined") return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (
				event.key === "Escape" &&
				!event.ctrlKey &&
				!event.altKey &&
				!event.shiftKey &&
				!event.metaKey
			) {
				event.preventDefault();
				event.stopPropagation();
				onRespond({ cancelled: true });
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [onRespond]);

	const title =
		(dialog.kind === "select" && dialog.select?.title) ||
		(dialog.kind === "confirm" && dialog.confirm?.title) ||
		(dialog.kind === "input" && dialog.input?.title) ||
		(dialog.kind === "editor" && dialog.editor?.title) ||
		t("extDialog.titleFallback");

	const handleCancel = () => onRespond({ cancelled: true });

	const handleSubmitText = () => {
		onRespond({ value: textValue });
	};

	return (
		<View style={styles.modalBackdrop} pointerEvents="auto" testID="ext-dialog-modal">
			<View
				style={styles.modalCard}
				accessibilityRole="none"
			>
				<View style={styles.modalHeader}>
					<Text style={styles.modalTitle} numberOfLines={2}>
						{title}
					</Text>
					{sessionLabel ? (
						<View style={styles.queueChip} testID="ext-dialog-session-badge">
							<Text style={styles.queueChipText} numberOfLines={1}>
								{sessionLabel}
							</Text>
						</View>
					) : null}
					{totalQueued > 1 ? (
						<View style={styles.queueChip}>
							<Text style={styles.queueChipText}>
								{t("extDialog.queueBadge", { current: 1, total: totalQueued })}
							</Text>
						</View>
					) : null}
					<Pressable
						accessibilityRole="button"
						accessibilityLabel={t("extDialog.cancel")}
						hitSlop={6}
						onPress={handleCancel}
						onFocus={() => setFocusedBtn("close")}
						onBlur={() => setFocusedBtn(null)}
						style={({ pressed }) => [
							styles.closeBtn,
							focusedBtn === "close" && styles.focusedRing,
							pressed && styles.pressed,
						]}
					>
						<X size={14} color={theme.colors.foregroundMuted} strokeWidth={1.5} />
					</Pressable>
				</View>

				{dialog.kind === "select" ? (
					<View style={styles.modalBody}>
						<Text style={styles.hintText}>{t("extDialog.selectHint")}</Text>
						<ScrollView
							style={styles.optionsScroll}
							contentContainerStyle={styles.optionsList}
						>
							{(dialog.select?.options ?? []).map((opt, idx) => (
								<Pressable
									key={`${idx}-${opt}`}
									accessibilityRole="button"
									accessibilityLabel={opt}
									testID={`ext-dialog-option-${idx}`}
									onPress={() => onRespond({ value: opt })}
									onFocus={() => setFocusedBtn(`opt-${idx}`)}
									onBlur={() => setFocusedBtn(null)}
									style={({ pressed }) => [
										styles.optionRow,
										focusedBtn === `opt-${idx}` && styles.focusedRing,
										pressed && styles.optionPressed,
									]}
								>
									<Text style={styles.optionText}>{opt}</Text>
								</Pressable>
							))}
						</ScrollView>
						<View style={styles.modalFooter}>
							<Pressable
								accessibilityRole="button"
								accessibilityLabel={t("extDialog.cancel")}
								onPress={handleCancel}
								onFocus={() => setFocusedBtn("cancel")}
								onBlur={() => setFocusedBtn(null)}
								style={({ pressed }) => [
									styles.ghostBtn,
									focusedBtn === "cancel" && styles.focusedRing,
									pressed && styles.pressed,
								]}
							>
								<Text style={styles.ghostBtnText}>{t("extDialog.cancel")}</Text>
							</Pressable>
						</View>
					</View>
				) : null}

				{dialog.kind === "confirm" ? (
					<View style={styles.modalBody}>
						{dialog.confirm?.message ? (
							<Text style={styles.confirmMessage}>{dialog.confirm.message}</Text>
						) : null}
						<View style={styles.modalFooter}>
							<Pressable
								accessibilityRole="button"
								accessibilityLabel={t("extDialog.cancel")}
								onPress={() => onRespond({ confirmed: false })}
								onFocus={() => setFocusedBtn("cancel")}
								onBlur={() => setFocusedBtn(null)}
								style={({ pressed }) => [
									styles.ghostBtn,
									focusedBtn === "cancel" && styles.focusedRing,
									pressed && styles.pressed,
								]}
							>
								<Text style={styles.ghostBtnText}>{t("extDialog.cancel")}</Text>
							</Pressable>
							<Pressable
								accessibilityRole="button"
								accessibilityLabel={t("extDialog.confirm")}
								testID="ext-dialog-confirm-btn"
								onPress={() => onRespond({ confirmed: true })}
								onFocus={() => setFocusedBtn("confirm")}
								onBlur={() => setFocusedBtn(null)}
								style={({ pressed }) => [
									styles.primaryBtn,
									focusedBtn === "confirm" && styles.focusedRing,
									pressed && styles.pressed,
								]}
							>
								<Text style={styles.primaryBtnText}>{t("extDialog.confirm")}</Text>
							</Pressable>
						</View>
					</View>
				) : null}

				{dialog.kind === "input" ? (
					<View style={styles.modalBody}>
						<TextInput
							value={textValue}
							onChangeText={setTextValue}
							placeholder={dialog.input?.placeholder || t("extDialog.inputPlaceholder")}
							placeholderTextColor={theme.colors.foregroundExtraMuted}
							accessibilityLabel={title}
							testID="ext-dialog-input"
							autoFocus
							onSubmitEditing={handleSubmitText}
							style={styles.singleInput}
						/>
						<View style={styles.modalFooter}>
							<Pressable
								accessibilityRole="button"
								accessibilityLabel={t("extDialog.cancel")}
								onPress={handleCancel}
								onFocus={() => setFocusedBtn("cancel")}
								onBlur={() => setFocusedBtn(null)}
								style={({ pressed }) => [
									styles.ghostBtn,
									focusedBtn === "cancel" && styles.focusedRing,
									pressed && styles.pressed,
								]}
							>
								<Text style={styles.ghostBtnText}>{t("extDialog.cancel")}</Text>
							</Pressable>
							<Pressable
								accessibilityRole="button"
								accessibilityLabel={t("extDialog.submit")}
								testID="ext-dialog-submit-btn"
								onPress={handleSubmitText}
								onFocus={() => setFocusedBtn("submit")}
								onBlur={() => setFocusedBtn(null)}
								style={({ pressed }) => [
									styles.primaryBtn,
									focusedBtn === "submit" && styles.focusedRing,
									pressed && styles.pressed,
								]}
							>
								<Text style={styles.primaryBtnText}>{t("extDialog.submit")}</Text>
							</Pressable>
						</View>
					</View>
				) : null}

				{dialog.kind === "editor" ? (
					<View style={styles.modalBody}>
						<TextInput
							value={textValue}
							onChangeText={setTextValue}
							placeholder={t("extDialog.editorPlaceholder")}
							placeholderTextColor={theme.colors.foregroundExtraMuted}
							accessibilityLabel={title}
							testID="ext-dialog-editor"
							multiline
							autoFocus
							style={styles.editorInput}
						/>
						<View style={styles.modalFooter}>
							<Pressable
								accessibilityRole="button"
								accessibilityLabel={t("extDialog.cancel")}
								onPress={handleCancel}
								onFocus={() => setFocusedBtn("cancel")}
								onBlur={() => setFocusedBtn(null)}
								style={({ pressed }) => [
									styles.ghostBtn,
									focusedBtn === "cancel" && styles.focusedRing,
									pressed && styles.pressed,
								]}
							>
								<Text style={styles.ghostBtnText}>{t("extDialog.cancel")}</Text>
							</Pressable>
							<Pressable
								accessibilityRole="button"
								accessibilityLabel={t("extDialog.submit")}
								testID="ext-dialog-submit-btn"
								onPress={handleSubmitText}
								onFocus={() => setFocusedBtn("submit")}
								onBlur={() => setFocusedBtn(null)}
								style={({ pressed }) => [
									styles.primaryBtn,
									focusedBtn === "submit" && styles.focusedRing,
									pressed && styles.pressed,
								]}
							>
								<Text style={styles.primaryBtnText}>{t("extDialog.submit")}</Text>
							</Pressable>
						</View>
					</View>
				) : null}
			</View>
		</View>
	);
}

const styles = StyleSheet.create((theme) => ({
	trustBannerAnchor: {
		position: "absolute",
		top: 44,
		left: theme.spacing[4],
		right: theme.spacing[4],
		zIndex: OVERLAY_Z.floating,
		alignItems: "center",
	},
	trustBannerCard: {
		width: "100%",
		maxWidth: 560,
		backgroundColor: theme.colors.surface0,
		borderRadius: theme.borderRadius.lg,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.borderAccent,
		padding: theme.spacing[3],
		gap: theme.spacing[2],
		...theme.shadow.md,
	},
	trustBannerHead: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.spacing[2],
	},
	trustBannerTitle: {
		flex: 1,
		color: theme.colors.foreground,
		fontSize: theme.fontSize.base,
		fontWeight: theme.fontWeight.semibold,
	},
	trustBannerBody: {
		color: theme.colors.foregroundMuted,
		fontSize: theme.fontSize.ui,
		lineHeight: Math.round(theme.fontSize.ui * 1.5),
	},
	trustBannerActions: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "flex-end",
		gap: theme.spacing[2],
	},
	widgetDockAnchor: {
		position: "absolute",
		left: theme.spacing[4],
		bottom: theme.spacing[4],
		zIndex: OVERLAY_Z.floating,
		maxWidth: 400,
		width: "90%",
		maxHeight: "55%",
	},
	permissionDockAnchor: {
		position: "absolute",
		right: theme.spacing[4],
		bottom: theme.spacing[4],
		zIndex: OVERLAY_Z.floating,
		maxWidth: 440,
		width: "90%",
		maxHeight: "65%",
	},
	permissionDockCard: {
		backgroundColor: theme.colors.surface0,
		borderRadius: theme.borderRadius.lg,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.borderAccent,
		overflow: "hidden",
		...theme.shadow.md,
	},
	dockHeader: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.spacing[2],
		paddingHorizontal: theme.spacing[3],
		paddingVertical: theme.spacing[2],
		backgroundColor: theme.colors.surface1,
		borderBottomWidth: theme.borderWidth[1],
		borderBottomColor: theme.colors.border,
	},
	dockTitle: {
		color: theme.colors.foreground,
		fontSize: theme.fontSize.ui,
		fontWeight: theme.fontWeight.semibold,
	},
	dockScroll: {
		maxHeight: 420,
	},
	dockContent: {
		padding: theme.spacing[3],
		gap: theme.spacing[2],
	},
	modalBackdrop: {
		position: "absolute",
		top: 0,
		right: 0,
		bottom: 0,
		left: 0,
		zIndex: OVERLAY_Z.modal,
		backgroundColor: theme.colors.scrim,
		alignItems: "center",
		justifyContent: "center",
		padding: theme.spacing[4],
	},
	modalCard: {
		width: "100%",
		maxWidth: 480,
		backgroundColor: theme.colors.surface0,
		borderRadius: theme.borderRadius.xl,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.borderAccent,
		padding: theme.spacing[4],
		gap: theme.spacing[3],
		...theme.shadow.md,
	},
	modalHeader: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.spacing[2],
	},
	modalTitle: {
		flex: 1,
		color: theme.colors.foreground,
		fontSize: theme.fontSize.lg,
		fontWeight: theme.fontWeight.semibold,
	},
	queueChip: {
		backgroundColor: theme.colors.surface2,
		borderRadius: theme.borderRadius.full,
		paddingHorizontal: theme.spacing[2],
		paddingVertical: theme.spacing[0.5],
	},
	queueChipText: {
		color: theme.colors.foregroundMuted,
		fontSize: theme.fontSize.sm,
		fontWeight: theme.fontWeight.medium,
	},
	closeBtn: {
		minWidth: { xs: 44, md: 28 },
		minHeight: { xs: 44, md: 28 },
		alignItems: "center",
		justifyContent: "center",
		borderRadius: theme.borderRadius.md,
	},
	modalBody: {
		gap: theme.spacing[3],
	},
	hintText: {
		color: theme.colors.foregroundMuted,
		fontSize: theme.fontSize.ui,
	},
	optionsScroll: {
		maxHeight: 280,
	},
	optionsList: {
		gap: theme.spacing[1.5],
	},
	optionRow: {
		minHeight: { xs: 44, md: 34 },
		justifyContent: "center",
		paddingHorizontal: theme.spacing[3],
		paddingVertical: theme.spacing[2],
		borderRadius: theme.borderRadius.md,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.border,
		backgroundColor: theme.colors.surface0,
	},
	optionPressed: {
		backgroundColor: theme.colors.surface2,
	},
	optionText: {
		color: theme.colors.foreground,
		fontSize: theme.fontSize.base,
		fontWeight: theme.fontWeight.medium,
	},
	confirmMessage: {
		color: theme.colors.foregroundMuted,
		fontSize: theme.fontSize.content,
		lineHeight: Math.round(theme.fontSize.content * 1.5),
	},
	singleInput: {
		minHeight: { xs: 44, md: 34 },
		paddingHorizontal: theme.spacing[3],
		paddingVertical: theme.spacing[1.5],
		borderRadius: theme.borderRadius.md,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.borderAccent,
		backgroundColor: theme.colors.surface0,
		color: theme.colors.foreground,
		fontSize: theme.fontSize.base,
	},
	editorInput: {
		minHeight: 140,
		maxHeight: 280,
		paddingHorizontal: theme.spacing[3],
		paddingVertical: theme.spacing[2],
		borderRadius: theme.borderRadius.md,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.borderAccent,
		backgroundColor: theme.colors.surfaceCode,
		color: theme.colors.foreground,
		fontFamily: theme.fontFamily.mono,
		fontSize: theme.fontSize.code,
		textAlignVertical: "top",
	},
	modalFooter: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "flex-end",
		gap: theme.spacing[2],
	},
	ghostBtn: {
		minHeight: { xs: 44, md: 32 },
		paddingHorizontal: theme.spacing[3],
		borderRadius: theme.borderRadius.md,
		alignItems: "center",
		justifyContent: "center",
	},
	ghostBtnText: {
		color: theme.colors.foregroundMuted,
		fontSize: theme.fontSize.ui,
		fontWeight: theme.fontWeight.medium,
	},
	primaryBtn: {
		minHeight: { xs: 44, md: 32 },
		paddingHorizontal: theme.spacing[4],
		borderRadius: theme.borderRadius.md,
		backgroundColor: theme.colors.accent,
		alignItems: "center",
		justifyContent: "center",
	},
	primaryBtnText: {
		color: theme.colors.accentForeground,
		fontSize: theme.fontSize.ui,
		fontWeight: theme.fontWeight.medium,
	},
	focusedRing: {
		borderWidth: theme.borderWidth[2],
		borderColor: theme.colors.accent,
	},
	pressed: {
		opacity: 0.85,
	},
}));
