/**
 * Multi-session aware desktop `session` block host (ADR-0009,
 * feature-multi-session-layouts/T-003).
 *
 * - Single-session layouts without explicit `sessionId` binding render zero
 *   extra chrome (just `ChatList` + `Composer` grounded on `surface0`).
 * - Multi-session layouts (>= 2 `session` blocks) or explicitly bound slots
 *   render a restrained 36px slot header (status dot, inline session picker,
 *   pending permission count, quick "+ New session") and manage ref-counted
 *   `acquireSession` / `releaseSession` lifecycle so sibling slots stream
 *   concurrently without detaching each other.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import {
	Check,
	ChevronDown,
	MessageSquare,
	Plus,
	ShieldAlert,
	Unlink,
} from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, useUnistyles } from "react-native-unistyles";
import {
	collectSessionBlockIds,
	resolveSessionSlotId,
} from "@pie/protocol";

import { ChatList } from "@/components/chat/chat-list";
import { Composer } from "@/components/chat/composer";
import { StatusBadge } from "@/components/ui/status-badge";
import { isWeb } from "@/constants/platform";
import {
	getSessionRuntime,
	useConnectionStore,
} from "@/stores/connection-store";
import { useDesktopLayoutStore } from "@/stores/desktop-layout-store";
import { sessionTitle, useSessionListStore } from "@/stores/session-list-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

export interface SessionSlotViewProps {
	nodeId: string;
	declaredSessionId?: string;
	props?: Record<string, unknown>;
}

function sessionUnderWorkspace(sessionCwd: string, workspaceId: string): boolean {
	return sessionCwd === workspaceId || sessionCwd.startsWith(`${workspaceId}/`);
}

export function SessionSlotView({
	nodeId,
	declaredSessionId,
	props,
}: SessionSlotViewProps) {
	const { t } = useTranslation();
	const { theme } = useUnistyles();
	const [menuOpen, setMenuOpen] = useState(false);
	const [creating, setCreating] = useState(false);

	const conn = useConnectionStore((s) => s.conn);
	const focusedSessionId = useConnectionStore((s) => s.sessionId);
	const workspaceId = useWorkspaceStore((s) => s.workspaceId);
	const sessions = useSessionListStore((s) => s.sessions);
	const safeSessions = Array.isArray(sessions) ? sessions : [];

	const activeLayout = useDesktopLayoutStore((s) => s.getActiveLayout());
	const activeInteraction = useDesktopLayoutStore((s) => s.getActiveInteraction());
	const runLayoutCommand = useDesktopLayoutStore((s) => s.runCommand);

	const sessionBlockIds = useMemo(
		() => collectSessionBlockIds(activeLayout),
		[activeLayout],
	);
	const isMultiSessionLayout = sessionBlockIds.length > 1;
	const primarySlotId = sessionBlockIds[0] ?? null;
	const isPrimarySlot = primarySlotId === nodeId;
	const interactiveSlots = activeInteraction.sessionSlots ?? {};
	const hasInteractiveBinding = Object.hasOwn(interactiveSlots, nodeId);

	const showSlotHeader =
		isMultiSessionLayout ||
		Boolean(declaredSessionId) ||
		hasInteractiveBinding ||
		props?.showSlotHeader === true;

	const boundSessionId = resolveSessionSlotId({
		nodeId,
		declaredSessionId,
		interaction: activeInteraction,
		focusedSessionId,
		isPrimary: isPrimarySlot,
	});

	const streaming = useConnectionStore(
		(s) => getSessionRuntime(s, boundSessionId).streaming,
	);
	const pendingPermissions = useConnectionStore(
		(s) => getSessionRuntime(s, boundSessionId).permissions.length,
	);

	// Track which sessions are already bound to sibling slots so the picker can
	// label them cleanly without preventing intentional side-by-side inspection.
	const otherSlotSessionIds = useMemo(() => {
		const set = new Set<string>();
		for (const id of sessionBlockIds) {
			if (id === nodeId) continue;
			const resolved = resolveSessionSlotId({
				nodeId: id,
				interaction: activeInteraction,
				focusedSessionId,
				isPrimary: id === primarySlotId,
			});
			if (resolved) set.add(resolved);
		}
		return set;
	}, [sessionBlockIds, nodeId, activeInteraction, focusedSessionId, primarySlotId]);

	const workspaceSessions = useMemo(() => {
		const filtered = workspaceId
			? safeSessions.filter((s) => sessionUnderWorkspace(s.workspaceId, workspaceId))
			: safeSessions;
		return filtered.slice().sort((a, b) => (a.modified < b.modified ? 1 : -1));
	}, [safeSessions, workspaceId]);

	// Ref-counted concurrent pool lifecycle when running in multi-session or
	// explicitly pinned slot mode.
	useEffect(() => {
		if (!showSlotHeader || !boundSessionId || !conn) return;
		const path = useSessionListStore
			.getState()
			.sessions.find((s) => s.sessionId === boundSessionId)?.path;
		void useConnectionStore
			.getState()
			.acquireSession(boundSessionId, path || undefined);
		return () => {
			void useConnectionStore.getState().releaseSession(boundSessionId);
		};
	}, [showSlotHeader, boundSessionId, conn]);

	// Close inline slot popover on bare Escape without interfering with the
	// unbindable Ctrl+Alt+Shift+Escape recovery shortcut.
	useEffect(() => {
		if (!menuOpen || !isWeb || typeof window === "undefined") return;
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
				setMenuOpen(false);
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [menuOpen]);

	const pinPrimaryIfNeeded = useCallback(() => {
		if (!isMultiSessionLayout || isPrimarySlot || !primarySlotId) return;
		const currentSlots = useDesktopLayoutStore.getState().getActiveInteraction().sessionSlots ?? {};
		const currentFocus = useConnectionStore.getState().sessionId;
		if (!Object.hasOwn(currentSlots, primarySlotId) && currentFocus) {
			runLayoutCommand("layout.bindSession", {
				id: primarySlotId,
				sessionId: currentFocus,
			});
		}
	}, [isMultiSessionLayout, isPrimarySlot, primarySlotId, runLayoutCommand]);

	const handleFocusSlot = useCallback(() => {
		if (!boundSessionId) return;
		pinPrimaryIfNeeded();
		const path = useSessionListStore
			.getState()
			.sessions.find((s) => s.sessionId === boundSessionId)?.path;
		void useConnectionStore
			.getState()
			.focusSession(boundSessionId, path || undefined);
	}, [boundSessionId, pinPrimaryIfNeeded]);

	const handleBindSession = useCallback(
		(targetSid: string, sessionPath?: string) => {
			setMenuOpen(false);
			pinPrimaryIfNeeded();
			runLayoutCommand("layout.bindSession", { id: nodeId, sessionId: targetSid });
			void useConnectionStore
				.getState()
				.focusSession(targetSid, sessionPath || undefined);
		},
		[nodeId, pinPrimaryIfNeeded, runLayoutCommand],
	);

	const handleCreateNewInSlot = useCallback(async () => {
		if (!workspaceId || creating) return;
		setMenuOpen(false);
		setCreating(true);
		try {
			pinPrimaryIfNeeded();
			const createdId = await useConnectionStore
				.getState()
				.createSession(workspaceId, { focus: false });
			if (createdId) {
				runLayoutCommand("layout.bindSession", { id: nodeId, sessionId: createdId });
				await useConnectionStore.getState().focusSession(createdId);
				void useSessionListStore.getState().refresh();
			}
		} finally {
			setCreating(false);
		}
	}, [workspaceId, creating, pinPrimaryIfNeeded, runLayoutCommand, nodeId]);

	const handleUnbindSlot = useCallback(() => {
		setMenuOpen(false);
		runLayoutCommand("layout.bindSession", { id: nodeId, sessionId: null });
	}, [nodeId, runLayoutCommand]);

	// Single-session layout without explicit slot binding: zero extra chrome.
	if (!showSlotHeader) {
		return (
			<View style={styles.sessionHost} testID="builtin-session-host">
				<ChatList sessionId={boundSessionId} />
				<Composer sessionId={boundSessionId} />
			</View>
		);
	}

	const isFocusedSlot = Boolean(boundSessionId && boundSessionId === focusedSessionId);
	const activeMeta = boundSessionId
		? safeSessions.find((s) => s.sessionId === boundSessionId)
		: undefined;
	const slotTitle = !boundSessionId
		? t("layout.slotUnassigned")
		: activeMeta
			? sessionTitle(activeMeta) || t("agentList.untitled")
			: t("agentList.newSession");
	const slotDomKey = `slot-${nodeId}`;

	return (
		<View
			style={styles.sessionHost}
			testID={`session-slot-${nodeId}`}
			accessibilityState={{ selected: isFocusedSlot }}
		>
			<View
				style={[styles.slotHeader, isFocusedSlot && styles.slotHeaderFocused]}
				testID={`session-slot-header-${nodeId}`}
			>
				<Pressable
					style={({ pressed }) => [styles.switcherBtn, pressed && styles.pressed]}
					accessibilityRole="button"
					accessibilityLabel={t("layout.slotPickSession")}
					testID={`session-slot-switcher-${nodeId}`}
					onPress={() => {
						handleFocusSlot();
						setMenuOpen((prev) => !prev);
					}}
				>
					<View
						style={[
							styles.statusDot,
							streaming ? styles.statusDotStreaming : styles.statusDotIdle,
						]}
					/>
					<Text
						style={[styles.slotTitle, isFocusedSlot && styles.slotTitleFocused]}
						numberOfLines={1}
					>
						{slotTitle}
					</Text>
					<ChevronDown
						size={12}
						color={theme.colors.foregroundMuted}
						strokeWidth={1.75}
					/>
				</Pressable>

				<View style={styles.headerRight}>
					{streaming ? (
						<Text style={styles.streamingLabel} testID={`session-slot-streaming-${nodeId}`}>
							{t("layout.slotStreaming")}
						</Text>
					) : null}
					{pendingPermissions > 0 ? (
						<View style={styles.permChip} testID={`session-slot-perm-${nodeId}`}>
							<ShieldAlert size={12} color={theme.colors.statusWarning} strokeWidth={1.75} />
							<StatusBadge
								label={t("layout.slotPermissionCount", { count: pendingPermissions })}
								variant="warning"
								size="xs"
							/>
						</View>
					) : null}
					<Pressable
						style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
						accessibilityRole="button"
						accessibilityLabel={t("layout.slotNewSession")}
						testID={`session-slot-new-${nodeId}`}
						disabled={creating || !workspaceId}
						onPress={() => void handleCreateNewInSlot()}
					>
						<Plus size={14} color={theme.colors.foregroundMuted} strokeWidth={1.75} />
					</Pressable>
				</View>
			</View>

			{menuOpen ? (
				<>
					<Pressable
						style={styles.menuBackdrop}
						accessibilityRole="button"
						accessibilityLabel={t("common.close")}
						onPress={() => setMenuOpen(false)}
					/>
					<View style={styles.menuCard} testID={`session-slot-menu-${nodeId}`}>
						<ScrollView style={styles.menuScroll} contentContainerStyle={styles.menuList}>
							{workspaceSessions.map((item) => {
								const isCurrent = item.sessionId === boundSessionId;
								const inSibling = otherSlotSessionIds.has(item.sessionId);
								const label = sessionTitle(item) || t("agentList.untitled");
								return (
									<Pressable
										key={item.sessionId}
										accessibilityRole="button"
										accessibilityLabel={label}
										testID={`session-slot-option-${nodeId}-${item.sessionId}`}
										style={({ pressed }) => [
											styles.menuRow,
											isCurrent && styles.menuRowActive,
											pressed && styles.menuRowPressed,
										]}
										onPress={() => handleBindSession(item.sessionId, item.path || undefined)}
									>
										<MessageSquare
											size={13}
											color={
												isCurrent
													? theme.colors.foreground
													: theme.colors.foregroundMuted
											}
											strokeWidth={1.75}
										/>
										<View style={styles.menuRowCopy}>
											<Text
												style={[
													styles.menuRowTitle,
													isCurrent && styles.menuRowTitleActive,
												]}
												numberOfLines={1}
											>
												{label}
											</Text>
											{inSibling ? (
												<Text style={styles.menuRowMeta} numberOfLines={1}>
													{t("layout.slotInOtherSlot")}
												</Text>
											) : null}
										</View>
										{isCurrent ? (
											<Check
												size={13}
												color={theme.colors.foreground}
												strokeWidth={2}
											/>
										) : null}
									</Pressable>
								);
							})}
						</ScrollView>
						<View style={styles.menuDivider} />
						<Pressable
							accessibilityRole="button"
							accessibilityLabel={t("layout.slotNewSession")}
							testID={`session-slot-popover-new-${nodeId}`}
							style={({ pressed }) => [styles.menuRow, pressed && styles.menuRowPressed]}
							disabled={creating || !workspaceId}
							onPress={() => void handleCreateNewInSlot()}
						>
							<Plus size={13} color={theme.colors.foreground} strokeWidth={1.75} />
							<Text style={styles.menuRowTitle}>{t("layout.slotNewSession")}</Text>
						</Pressable>
						{hasInteractiveBinding ? (
							<Pressable
								accessibilityRole="button"
								accessibilityLabel={t("layout.slotUnpin")}
								testID={`session-slot-unpin-${nodeId}`}
								style={({ pressed }) => [styles.menuRow, pressed && styles.menuRowPressed]}
								onPress={handleUnbindSlot}
							>
								<Unlink size={13} color={theme.colors.foregroundMuted} strokeWidth={1.75} />
								<Text style={styles.menuRowMuted}>{t("layout.slotUnpin")}</Text>
							</Pressable>
						) : null}
					</View>
				</>
			) : null}

			{boundSessionId ? (
				<Pressable
					style={styles.slotBody}
					onPress={handleFocusSlot}
					accessible={false}
				>
					<ChatList sessionId={boundSessionId} />
					<Composer
						sessionId={boundSessionId}
						slotId={slotDomKey}
						onInteract={handleFocusSlot}
					/>
				</Pressable>
			) : (
				<View style={styles.emptySlotCenter} testID={`session-slot-picker-${nodeId}`}>
					<View style={styles.emptyCard}>
						<Text style={styles.emptyTitle}>{t("layout.slotEmptyTitle")}</Text>
						<Text style={styles.emptyHint}>{t("layout.slotEmptyHint")}</Text>
						<Pressable
							accessibilityRole="button"
							accessibilityLabel={t("layout.slotNewSession")}
							testID={`session-slot-create-${nodeId}`}
							disabled={creating || !workspaceId}
							style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
							onPress={() => void handleCreateNewInSlot()}
						>
							<Plus size={14} color={theme.colors.onStrong} strokeWidth={1.75} />
							<Text style={styles.primaryBtnText}>{t("layout.slotNewSession")}</Text>
						</Pressable>

						{workspaceSessions.length > 0 ? (
							<View style={styles.existingSection}>
								<Text style={styles.existingLabel}>{t("layout.slotExistingHeader")}</Text>
								<ScrollView
									style={styles.existingScroll}
									contentContainerStyle={styles.existingList}
								>
									{workspaceSessions.slice(0, 6).map((item) => {
										const label = sessionTitle(item) || t("agentList.untitled");
										const inSibling = otherSlotSessionIds.has(item.sessionId);
										return (
											<Pressable
												key={item.sessionId}
												accessibilityRole="button"
												accessibilityLabel={label}
												testID={`session-slot-pick-${nodeId}-${item.sessionId}`}
												style={({ pressed }) => [
													styles.existingRow,
													pressed && styles.menuRowPressed,
												]}
												onPress={() => handleBindSession(item.sessionId, item.path || undefined)}
											>
												<MessageSquare
													size={13}
													color={theme.colors.foregroundMuted}
													strokeWidth={1.75}
												/>
												<Text style={styles.existingRowTitle} numberOfLines={1}>
													{label}
												</Text>
												{inSibling ? (
													<Text style={styles.menuRowMeta}>
														{t("layout.slotInOtherSlot")}
													</Text>
												) : null}
											</Pressable>
										);
									})}
								</ScrollView>
							</View>
						) : null}
					</View>
				</View>
			)}
		</View>
	);
}

const styles = StyleSheet.create((theme) => ({
	sessionHost: {
		flex: 1,
		minWidth: 0,
		minHeight: 0,
		position: "relative",
		backgroundColor: theme.colors.surface0,
	},
	slotHeader: {
		height: 36,
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: theme.spacing[2],
		paddingHorizontal: theme.spacing[2],
		backgroundColor: theme.colors.surface1,
		borderBottomWidth: theme.borderWidth[1],
		borderBottomColor: theme.colors.border,
	},
	slotHeaderFocused: {
		backgroundColor: theme.colors.surface2,
		borderBottomColor: theme.colors.borderAccent,
	},
	switcherBtn: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.spacing[1.5],
		minHeight: 26,
		maxWidth: "70%",
		paddingHorizontal: theme.spacing[2],
		borderRadius: theme.borderRadius.md,
	},
	statusDot: {
		width: 7,
		height: 7,
		borderRadius: theme.borderRadius.full,
		flexShrink: 0,
	},
	statusDotIdle: {
		backgroundColor: theme.colors.foregroundExtraMuted,
	},
	statusDotStreaming: {
		backgroundColor: theme.colors.accent,
	},
	slotTitle: {
		color: theme.colors.foregroundMuted,
		fontSize: theme.fontSize.sm,
		fontWeight: theme.fontWeight.medium,
		flexShrink: 1,
	},
	slotTitleFocused: {
		color: theme.colors.foreground,
		fontWeight: theme.fontWeight.semibold,
	},
	headerRight: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.spacing[1.5],
	},
	streamingLabel: {
		color: theme.colors.foregroundMuted,
		fontSize: theme.fontSize.sm,
	},
	permChip: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.spacing[1],
	},
	iconBtn: {
		width: 26,
		height: 26,
		borderRadius: theme.borderRadius.md,
		alignItems: "center",
		justifyContent: "center",
	},
	slotBody: {
		flex: 1,
		minWidth: 0,
		minHeight: 0,
	},
	menuBackdrop: {
		position: "absolute",
		top: 36,
		left: 0,
		right: 0,
		bottom: 0,
		zIndex: 30,
	},
	menuCard: {
		position: "absolute",
		top: 38,
		left: theme.spacing[2],
		width: 268,
		maxWidth: "92%",
		zIndex: 40,
		backgroundColor: theme.colors.surface0,
		borderRadius: theme.borderRadius.lg,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.borderAccent,
		padding: theme.spacing[1.5],
		...theme.shadow.md,
	},
	menuScroll: {
		maxHeight: 220,
	},
	menuList: {
		gap: theme.spacing[0.5],
	},
	menuRow: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.spacing[2],
		minHeight: 32,
		paddingHorizontal: theme.spacing[2],
		paddingVertical: theme.spacing[1.5],
		borderRadius: theme.borderRadius.md,
	},
	menuRowActive: {
		backgroundColor: theme.colors.surface2,
	},
	menuRowPressed: {
		backgroundColor: theme.colors.surface1,
	},
	menuRowCopy: {
		flex: 1,
		minWidth: 0,
	},
	menuRowTitle: {
		color: theme.colors.foreground,
		fontSize: theme.fontSize.ui,
	},
	menuRowTitleActive: {
		fontWeight: theme.fontWeight.semibold,
	},
	menuRowMuted: {
		color: theme.colors.foregroundMuted,
		fontSize: theme.fontSize.ui,
	},
	menuRowMeta: {
		color: theme.colors.foregroundExtraMuted,
		fontSize: theme.fontSize.sm,
	},
	menuDivider: {
		height: theme.borderWidth[1],
		backgroundColor: theme.colors.border,
		marginVertical: theme.spacing[1],
	},
	emptySlotCenter: {
		flex: 1,
		alignItems: "center",
		justifyContent: "center",
		padding: theme.spacing[4],
		backgroundColor: theme.colors.surface0,
	},
	emptyCard: {
		width: "100%",
		maxWidth: 360,
		backgroundColor: theme.colors.surface1,
		borderRadius: theme.borderRadius.lg,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.border,
		padding: theme.spacing[4],
		gap: theme.spacing[3],
	},
	emptyTitle: {
		color: theme.colors.foreground,
		fontSize: theme.fontSize.base,
		fontWeight: theme.fontWeight.semibold,
	},
	emptyHint: {
		color: theme.colors.foregroundMuted,
		fontSize: theme.fontSize.ui,
		lineHeight: Math.round(theme.fontSize.ui * 1.5),
	},
	primaryBtn: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "center",
		gap: theme.spacing[1.5],
		minHeight: 34,
		paddingHorizontal: theme.spacing[3],
		borderRadius: theme.borderRadius.md,
		backgroundColor: theme.colors.foreground,
	},
	primaryBtnText: {
		color: theme.colors.onStrong,
		fontSize: theme.fontSize.ui,
		fontWeight: theme.fontWeight.medium,
	},
	existingSection: {
		gap: theme.spacing[1.5],
		paddingTop: theme.spacing[1],
		borderTopWidth: theme.borderWidth[1],
		borderTopColor: theme.colors.border,
	},
	existingLabel: {
		color: theme.colors.foregroundMuted,
		fontSize: theme.fontSize.sm,
		fontWeight: theme.fontWeight.medium,
	},
	existingScroll: {
		maxHeight: 190,
	},
	existingList: {
		gap: theme.spacing[1],
	},
	existingRow: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.spacing[2],
		minHeight: 32,
		paddingHorizontal: theme.spacing[2],
		paddingVertical: theme.spacing[1.5],
		borderRadius: theme.borderRadius.md,
		backgroundColor: theme.colors.surface0,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.border,
	},
	existingRowTitle: {
		flex: 1,
		color: theme.colors.foreground,
		fontSize: theme.fontSize.ui,
	},
	pressed: {
		opacity: 0.8,
	},
}));
