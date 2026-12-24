// Chat list (W4b): rewritten on the ported agent-stream foundation —
// the SessionEntry timeline + live delta project onto StreamItems
// (adapter), buildAgentStreamRenderModel splits history/mounted/live-head
// segments, and the platform strategy renders the inverted FlatList with
// the bottom-anchor transport (maintainVisibleContentPosition).
// Paseo's view.tsx (fork/outline/tool-details) is a later W4 batch; the
// weave here is the same skeleton at pie's vocabulary.
import { useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { StyleSheet, useUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";

import {
	getSessionRuntime,
	useConnectionStore,
	useSessionTimeline,
} from "@/stores/connection-store";
import { StreamItemRow } from "@/components/chat/stream-row";
import { PermissionCard } from "@/components/chat/permission-card";
import { PermissionBatchBar } from "@/components/chat/permission-batch-bar";
import { WidgetView } from "@/components/widgets/widget-view";
import { splitWidgetsByPlacement } from "@/components/widgets/widget-model";
import { buildStreamItems } from "@/agent-stream/adapter";
import { buildAgentStreamRenderModel } from "@/agent-stream/model";
import { isWeb } from "@/constants/platform";
import { resolveStreamRenderStrategy } from "@/agent-stream/strategy-resolver";
import type { StreamViewportHandle } from "@/agent-stream/strategy";
import { PhoneMark } from "@/components/ui/phone-mark";
import { useIsCompactFormFactor } from "@/constants/layout";
import { FolderOpen, GitCompare } from "lucide-react-native";
import { DEFAULT_CONTENT_MAX_WIDTH } from "@/styles/theme";

export function ChatList({ sessionId: sessionIdProp, onPrompt }: {
	sessionId?: string | null;
	onPrompt?: (text: string) => void;
} = {}) {
	const compact = useIsCompactFormFactor();
	const { t } = useTranslation();
	const focusedSessionId = useConnectionStore((s) => s.sessionId);
	const sessionIdNow = sessionIdProp ?? focusedSessionId;
	const timeline = useSessionTimeline(sessionIdNow);
	const olderHistory = useConnectionStore((s) => getSessionRuntime(s, sessionIdNow).olderHistory);
	const loadOlderEntries = useConnectionStore((s) => s.loadOlderEntries);
	const streaming = useConnectionStore((s) => getSessionRuntime(s, sessionIdNow).streaming);
	const deltaText = useConnectionStore((s) => getSessionRuntime(s, sessionIdNow).deltaText);
	const deltaKind = useConnectionStore((s) => getSessionRuntime(s, sessionIdNow).deltaKind);
	const queue = useConnectionStore((s) => getSessionRuntime(s, sessionIdNow).queue);
	const widgets = useConnectionStore((s) => getSessionRuntime(s, sessionIdNow).widgets);
	const toolCalls = useConnectionStore((s) => getSessionRuntime(s, sessionIdNow).toolCalls);
	const permissions = useConnectionStore((s) => getSessionRuntime(s, sessionIdNow).permissions);
	const hasPermission = permissions.length > 0;
	const viewportRef = useRef<StreamViewportHandle | null>(null);

	const { aboveEditor: liveWidgets } = useMemo(() => {
		const sessionWidgets = Object.values(widgets).filter(
			(w) => w.sessionId === sessionIdNow,
		);
		return splitWidgetsByPlacement(sessionWidgets);
	}, [widgets, sessionIdNow]);

	const stream = useMemo(
		() =>
			buildStreamItems({
				entries: timeline,
				deltaText,
				deltaKind,
				toolCalls,
			}),
		[timeline, deltaText, deltaKind, toolCalls],
	);

	const model = useMemo(
		() =>
			buildAgentStreamRenderModel({
				isTurnActive: streaming,
				activeTurnStartedAt: null,
				tail: stream.history,
				head: stream.liveHead,
				platform: isWeb ? "web" : "native",
				isMobileBreakpoint: false,
			}),
		[stream, streaming],
	);

	// Both platforms use their real viewport strategy: web renders the
	// forward DOM viewport, native the inverted FlatList.
	const strategy = useMemo(
		() =>
			resolveStreamRenderStrategy({
				platform: isWeb ? "web" : "native",
				isMobileBreakpoint: false,
			}),
		[],
	);

	const renderItem = (item: Parameters<typeof StreamItemRow>[0]["item"]) => (
		<StreamItemRow item={item} />
	);

	const queued = queue.steering.length + queue.followUp.length;

	const renderRows = (item: Parameters<typeof StreamItemRow>[0]["item"]) =>
		renderItem(item);

	// Empty stream (no history, no live head, not streaming): a centered
	// empty state reads better than a sticky header line at the top edge.
	const streamEmpty =
		stream.history.length === 0 &&
		stream.liveHead.length === 0 &&
		liveWidgets.length === 0 &&
		!hasPermission;

	if (streamEmpty) {
		if (compact && onPrompt && !streaming && queued === 0) {
			return <PhoneWelcome onPrompt={onPrompt} />;
		}
		return (
			<View style={styles.emptyCenter} testID="chat-empty-state">
				<Text style={styles.emptyText}>{t("chat.empty")}</Text>
			</View>
		);
	}

	return (
		<View style={styles.root}>
			{strategy.render({
				agentId: sessionIdNow ?? "session",
				segments: model.segments,
				boundary: model.boundary,
				renderers: {
					renderHistoryVirtualizedRow: renderRows,
					renderHistoryMountedRow: renderRows,
					renderLiveHeadRow: renderRows,
					renderLiveAuxiliary: () =>
						liveWidgets.length === 0 &&
						!(queued > 0 && !streaming) &&
						!hasPermission ? null : (
							<View style={styles.aux}>
								<PermissionBatchBar sessionId={sessionIdNow} />
								{permissions.map((card) => (
									<PermissionCard key={card.requestId} card={card} />
								))}
								{queued > 0 && !streaming ? (
									<View style={styles.queueBadge}>
										<Text style={styles.queueText}>
											{t("chat.queue")}: {queued}
										</Text>
									</View>
								) : null}
								{liveWidgets.map((w) => (
									<WidgetView key={`${w.sessionId}:${w.key}`} widget={w} />
								))}
							</View>
						),
				},
				listEmptyComponent: (
					<View style={styles.empty}>
						<Text style={styles.emptyText}>{t("chat.empty")}</Text>
					</View>
				),
				viewportRef,
				routeBottomAnchorRequest: null,
				isAuthoritativeHistoryReady: true,
				onNearBottomChange: () => {},
				onNearHistoryStart: () => loadOlderEntries(sessionIdNow),
				isLoadingOlderHistory: olderHistory.loading,
				hasOlderHistory: olderHistory.hasMore,
				olderHistoryProgressKey: olderHistory.cursor,
				scrollEnabled: true,
				listStyle: styles.list,
				baseListContentContainerStyle: styles.content,
				forwardListContentContainerStyle: styles.content,
				contentMaxWidth: DEFAULT_CONTENT_MAX_WIDTH,
			})}
		</View>
	);
}

function PhoneWelcome({ onPrompt }: { onPrompt: (text: string) => void }) {
	const { t } = useTranslation();
	const { theme } = useUnistyles();
	const [height, setHeight] = useState<number | null>(null);
	const short = height != null && height < 300;
	const prompts = [
		{ icon: FolderOpen, label: t("phone.explore"), prompt: t("phone.explorePrompt") },
		{ icon: GitCompare, label: t("phone.review"), prompt: t("phone.reviewPrompt") },
	];
	return (
		<ScrollView
			style={styles.root}
			onLayout={(event) => setHeight(event.nativeEvent.layout.height)}
			contentContainerStyle={[styles.welcome, short && styles.shortWelcome]}
			keyboardShouldPersistTaps="handled"
			testID="chat-empty-state"
		>
			{!short && <PhoneMark />}
			{!short && <Text style={styles.greeting}>{t("phone.welcome")}</Text>}
			{prompts.map(({ icon: Icon, label, prompt }) => (
				<Pressable
					key={label}
					accessibilityRole="button"
					onPress={() => onPrompt(prompt)}
					style={({ pressed }) => [styles.prompt, pressed && styles.pressed]}
				>
					<Icon size={18} color={theme.colors.phoneTint} strokeWidth={1.6} />
					<Text style={styles.promptLabel}>{label}</Text>
				</Pressable>
			))}
		</ScrollView>
	);
}

const styles = StyleSheet.create((theme) => ({
	welcome: {
		flexGrow: 1,
		alignItems: "center",
		justifyContent: "center",
		gap: theme.spacing[3],
		padding: theme.spacing[6],
	},
	shortWelcome: { padding: theme.spacing[2], gap: theme.spacing[2] },
	greeting: {
		fontSize: theme.fontSize["3xl"],
		fontWeight: theme.fontWeight.semibold,
		color: theme.colors.phoneInk,
		marginBottom: theme.spacing[3],
		textAlign: "center",
	},
	prompt: {
		flexDirection: "row",
		gap: theme.spacing[2],
		alignItems: "center",
		minHeight: 44,
		paddingHorizontal: theme.spacing[4],
		paddingVertical: theme.spacing[2],
		backgroundColor: theme.colors.phoneWash,
		borderRadius: theme.borderRadius.full,
	},
	promptLabel: { flexShrink: 1, fontSize: theme.fontSize.content, color: theme.colors.phoneInk },
	pressed: { backgroundColor: theme.colors.phoneMist },
	root: { flex: 1 },
	list: { flex: 1 },
	content: { gap: theme.spacing[2], paddingHorizontal: { xs: theme.spacing[4], md: theme.spacing[3] }, paddingBottom: theme.spacing[3] },
	// Pending-permission cards are the one floating layer in the transcript
	// (DESIGN.md §Elevation), so the auxiliary block keeps its own rhythm and a
	// small breathing gap above the first card.
	aux: { gap: theme.spacing[2], paddingTop: theme.spacing[3] },
	queueBadge: {
		alignSelf: "center",
		backgroundColor: theme.colors.surface2,
		borderRadius: theme.borderRadius.full,
		paddingVertical: theme.spacing[1],
		paddingHorizontal: theme.spacing[3],
	},
	queueText: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.sm },
	empty: { padding: theme.spacing[6], alignItems: "center" },
	emptyCenter: {
		flex: 1,
		alignItems: "center",
		justifyContent: "center",
	},
	emptyText: { color: theme.colors.foregroundExtraMuted, fontSize: theme.fontSize.content },
}));
