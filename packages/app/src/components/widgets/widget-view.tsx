/**
 * Extension Widget surface (architecture.md §6.5, feature-pi-native-governance/T-003).
 *
 * Renders Pi `ExtensionUIContext.setWidget` line sets using `decomposeWidgetLines`
 * heuristics (bounded progress bars, checklists, consecutive `Key: Value` metric
 * chips, and compact markdown) with per-widget collapse/expand and strict
 * `DESIGN.md` v1.8 token compliance.
 */
import { useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Check, ChevronDown, ChevronRight, Layers } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, useUnistyles } from "react-native-unistyles";

import { MarkdownRenderer } from "@/components/markdown/renderer";
import {
	decomposeWidgetLines,
	type WidgetSurface,
} from "@/components/widgets/widget-model";
import { getSessionRuntime, useConnectionStore } from "@/stores/connection-store";

export type { WidgetSurface } from "@/components/widgets/widget-model";

export function WidgetView({
	widget,
	defaultCollapsed = false,
}: {
	widget: WidgetSurface;
	defaultCollapsed?: boolean;
}) {
	const { t } = useTranslation();
	const { theme } = useUnistyles();
	const [collapsed, setCollapsed] = useState(defaultCollapsed);

	const { chunks, progress, summaryText } = useMemo(
		() => decomposeWidgetLines(widget.lines),
		[widget.lines],
	);

	return (
		<View style={styles.card} testID={`ext-widget-${widget.key}`}>
			<Pressable
				accessibilityRole="button"
				accessibilityLabel={
					collapsed
						? t("widgets.expand", { key: widget.key })
						: t("widgets.collapse", { key: widget.key })
				}
				testID={`ext-widget-toggle-${widget.key}`}
				onPress={() => setCollapsed((prev) => !prev)}
				style={({ pressed }) => [styles.header, pressed && styles.headerPressed]}
			>
				{collapsed ? (
					<ChevronRight size={13} color={theme.colors.foregroundMuted} strokeWidth={1.75} />
				) : (
					<ChevronDown size={13} color={theme.colors.foregroundMuted} strokeWidth={1.75} />
				)}
				<Text style={styles.key} numberOfLines={1}>
					{widget.key}
				</Text>
				{collapsed && summaryText ? (
					<Text style={styles.summary} numberOfLines={1}>
						{summaryText}
					</Text>
				) : null}
			</Pressable>

			{!collapsed ? (
				<View style={styles.body} testID={`ext-widget-body-${widget.key}`}>
					{progress ? (
						<View style={styles.progressBlock} testID={`ext-widget-progress-${widget.key}`}>
							{progress.label ? (
								<Text style={styles.progressTitle} numberOfLines={1}>
									{progress.label}
								</Text>
							) : null}
							<View style={styles.barRow}>
								<View style={styles.barTrack}>
									<View
										style={[
											styles.barFill,
											{ width: `${Math.max(0, Math.min(100, progress.percent))}%` },
										]}
									/>
								</View>
								<Text style={styles.barLabel}>{progress.percent}%</Text>
							</View>
						</View>
					) : null}

					{chunks.map((chunk, i) => {
						if (chunk.kind === "metrics") {
							return (
								<View key={i} style={styles.metricsWrap} testID={`ext-widget-metrics-${widget.key}`}>
									{chunk.items.map((pair, j) => (
										<View key={`${pair.label}:${j}`} style={styles.metricChip}>
											<Text style={styles.metricLabel} numberOfLines={1}>
												{pair.label}
											</Text>
											<Text style={styles.metricValue} numberOfLines={1}>
												{pair.value}
											</Text>
										</View>
									))}
								</View>
							);
						}

						if (chunk.kind === "plan") {
							return (
								<View key={i} style={styles.planWrap} testID={`ext-widget-plan-${widget.key}`}>
									{chunk.rows.map((row, j) => (
										<View key={j} style={styles.planRow}>
											<View style={[styles.planCheck, row.done && styles.planCheckDone]}>
												{row.done ? (
													<Check size={10} color={theme.colors.accentForeground} strokeWidth={2.25} />
												) : null}
											</View>
											<Text style={[styles.planText, row.done && styles.planTextDone]}>
												{row.text}
											</Text>
										</View>
									))}
								</View>
							);
						}

						return <MarkdownRenderer key={i} compact text={chunk.text} />;
					})}
				</View>
			) : null}
		</View>
	);
}

/** Built-in desktop layout block `"widgets"` showing live widgets for a session (defaults to focused). */
export function WidgetsPanel({ sessionId: sessionIdProp }: { sessionId?: string | null } = {}) {
	const { t } = useTranslation();
	const { theme } = useUnistyles();
	const focusedSessionId = useConnectionStore((s) => s.sessionId);
	const sessionId = sessionIdProp ?? focusedSessionId;
	const widgets = useConnectionStore((s) => getSessionRuntime(s, sessionId).widgets);

	const activeWidgets = useMemo(
		() => Object.values(widgets).filter((w) => w.sessionId === sessionId),
		[widgets, sessionId],
	);

	return (
		<View style={styles.panelRoot} testID="builtin-widgets-panel">
			<View style={styles.panelHeader}>
				<Layers size={14} color={theme.colors.foregroundMuted} strokeWidth={1.5} />
				<Text style={styles.panelTitle}>{t("widgets.title")}</Text>
			</View>
			{activeWidgets.length === 0 ? (
				<View style={styles.emptyWrap}>
					<Text style={styles.emptyText}>{t("widgets.empty")}</Text>
				</View>
			) : (
				<ScrollView contentContainerStyle={styles.panelList}>
					{activeWidgets.map((w) => (
						<WidgetView key={`${w.sessionId}:${w.key}`} widget={w} />
					))}
				</ScrollView>
			)}
		</View>
	);
}

const styles = StyleSheet.create((theme) => ({
	card: {
		backgroundColor: theme.colors.surface1,
		borderRadius: theme.borderRadius.lg,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.border,
		overflow: "hidden",
	},
	header: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.spacing[1.5],
		minHeight: { xs: 44, md: 32 },
		paddingHorizontal: theme.spacing[3],
		paddingVertical: theme.spacing[1.5],
	},
	headerPressed: {
		backgroundColor: theme.colors.surface2,
	},
	key: {
		color: theme.colors.foreground,
		fontSize: theme.fontSize.sm,
		fontFamily: theme.fontFamily.mono,
		fontWeight: theme.fontWeight.medium,
	},
	summary: {
		flex: 1,
		color: theme.colors.foregroundMuted,
		fontSize: theme.fontSize.sm,
		textAlign: "right",
	},
	body: {
		paddingHorizontal: theme.spacing[3],
		paddingBottom: theme.spacing[3],
		gap: theme.spacing[2],
	},
	progressBlock: {
		gap: theme.spacing[1],
	},
	progressTitle: {
		color: theme.colors.foregroundMuted,
		fontSize: theme.fontSize.sm,
	},
	barRow: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.spacing[2],
	},
	barTrack: {
		flex: 1,
		height: 6,
		borderRadius: theme.borderRadius.full,
		backgroundColor: theme.colors.surface2,
		overflow: "hidden",
	},
	barFill: {
		height: "100%",
		borderRadius: theme.borderRadius.full,
		backgroundColor: theme.colors.accent,
	},
	barLabel: {
		color: theme.colors.foregroundMuted,
		fontSize: theme.fontSize.sm,
		fontVariant: ["tabular-nums"],
		minWidth: 34,
		textAlign: "right",
	},
	metricsWrap: {
		flexDirection: "row",
		flexWrap: "wrap",
		gap: theme.spacing[1.5],
	},
	metricChip: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.spacing[1.5],
		paddingHorizontal: theme.spacing[2],
		paddingVertical: theme.spacing[1],
		borderRadius: theme.borderRadius.md,
		backgroundColor: theme.colors.surface0,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.border,
	},
	metricLabel: {
		color: theme.colors.foregroundMuted,
		fontSize: theme.fontSize.sm,
	},
	metricValue: {
		color: theme.colors.foreground,
		fontSize: theme.fontSize.sm,
		fontWeight: theme.fontWeight.medium,
		fontVariant: ["tabular-nums"],
	},
	planWrap: {
		gap: theme.spacing[1.5],
		alignSelf: "stretch",
	},
	planRow: {
		flexDirection: "row",
		gap: theme.spacing[2],
		alignItems: "center",
	},
	planCheck: {
		width: 15,
		height: 15,
		borderRadius: theme.borderRadius.sm,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.borderAccent,
		backgroundColor: theme.colors.surface0,
		alignItems: "center",
		justifyContent: "center",
	},
	planCheckDone: {
		backgroundColor: theme.colors.statusSuccess,
		borderColor: theme.colors.statusSuccess,
	},
	planText: {
		color: theme.colors.foreground,
		fontSize: theme.fontSize.ui,
		flex: 1,
	},
	planTextDone: {
		color: theme.colors.foregroundMuted,
		textDecorationLine: "line-through",
	},
	panelRoot: {
		flex: 1,
		minWidth: 0,
		minHeight: 0,
		backgroundColor: theme.colors.surface0,
	},
	panelHeader: {
		flexDirection: "row",
		alignItems: "center",
		gap: theme.spacing[2],
		paddingHorizontal: theme.spacing[3],
		paddingVertical: theme.spacing[2],
		borderBottomWidth: theme.borderWidth[1],
		borderBottomColor: theme.colors.border,
	},
	panelTitle: {
		color: theme.colors.foreground,
		fontSize: theme.fontSize.ui,
		fontWeight: theme.fontWeight.semibold,
	},
	panelList: {
		padding: theme.spacing[3],
		gap: theme.spacing[2],
	},
	emptyWrap: {
		flex: 1,
		alignItems: "center",
		justifyContent: "center",
		padding: theme.spacing[4],
	},
	emptyText: {
		color: theme.colors.foregroundMuted,
		fontSize: theme.fontSize.ui,
	},
}));
