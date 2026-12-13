/**
 * Declarative desktop layout engine renderer (ADR-0009).
 *
 * Renders `row`, `column`, `stack`, `block`, and `floating` nodes from the
 * active DesktopLayoutDocument, merging separate user interaction state,
 * dispatching layout `keys`, and exposing an unbindable capture-phase escape
 * shortcut back to `coding`.
 *
 * Host system surfaces (error banners, reset recovery button) always use
 * DESIGN.md theme tokens and never inherit custom layout appearance overrides.
 */
import { createContext, Fragment, useContext, useEffect, useState } from "react";
import { Pressable, Text, View, type ViewStyle } from "react-native";
import { X } from "lucide-react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, useUnistyles } from "react-native-unistyles";
import {
	isValidLayoutColor,
	resolveNodeState,
	type DesktopLayoutDocument,
	type DesktopLayoutInteractionState,
	type LayoutAppearanceOverrides,
	type LayoutBlockContent,
	type LayoutFloat,
	type LayoutNode,
	type LayoutStackNode,
} from "@pie/protocol";

import { RailResizeHandle, type ResizeHandleEdge } from "@/components/layout/rail-resize-handle";
import {
	InspectorModeControl,
	isInspectorMode,
	type InspectorMode,
} from "@/components/workspace/inspector-modes";
import { isWeb } from "@/constants/platform";
import { ModFrame } from "@/layout/mod-frame";
import { getBuiltinBlock } from "@/panels/panel-registry";
import {
	isLayoutEscapeKeyEvent,
	shortcutFromKeyEvent,
	useDesktopLayoutStore,
	type DesktopLayoutError,
} from "@/stores/desktop-layout-store";
import { useConnectionStore } from "@/stores/connection-store";

type ThemeColors = ReturnType<typeof useUnistyles>["theme"]["colors"];

/** Exposes active Layout appearance overrides (including fontSize) to nested blocks & Mods. */
const LayoutAppearanceContext = createContext<LayoutAppearanceOverrides | undefined>(undefined);

export function useDesktopLayoutAppearance(): LayoutAppearanceOverrides | undefined {
	return useContext(LayoutAppearanceContext);
}

function resolveLayoutColor(
	colorSpec: string | undefined,
	themeColors: ThemeColors,
	appearance?: LayoutAppearanceOverrides,
): string | undefined {
	if (!colorSpec || !isValidLayoutColor(colorSpec)) return undefined;
	switch (colorSpec) {
		case "surface0":
			return appearance?.surface0 && isValidLayoutColor(appearance.surface0)
				? appearance.surface0
				: themeColors.surface0;
		case "surface1":
			return appearance?.surface1 && isValidLayoutColor(appearance.surface1)
				? appearance.surface1
				: themeColors.surface1;
		case "surface2":
			return appearance?.surface2 && isValidLayoutColor(appearance.surface2)
				? appearance.surface2
				: themeColors.surface2;
		case "surfaceCode":
			return appearance?.surfaceCode && isValidLayoutColor(appearance.surfaceCode)
				? appearance.surfaceCode
				: themeColors.surfaceCode;
		case "border":
			return appearance?.border && isValidLayoutColor(appearance.border)
				? appearance.border
				: themeColors.border;
		case "foreground":
			return appearance?.foreground && isValidLayoutColor(appearance.foreground)
				? appearance.foreground
				: themeColors.foreground;
		case "foregroundMuted":
			return appearance?.foregroundMuted && isValidLayoutColor(appearance.foregroundMuted)
				? appearance.foregroundMuted
				: themeColors.foregroundMuted;
		case "accent":
			return appearance?.accent && isValidLayoutColor(appearance.accent)
				? appearance.accent
				: themeColors.accent;
		default:
			return colorSpec;
	}
}

function paddingStyle(padding: number | [number, number] | undefined): ViewStyle | undefined {
	if (padding === undefined) return undefined;
	if (typeof padding === "number") return { padding };
	return { paddingVertical: padding[0], paddingHorizontal: padding[1] };
}

function floatPositionStyle(
	edge: LayoutFloat["edge"],
	align: LayoutFloat["align"],
): ViewStyle {
	const inset = 12;
	const base: ViewStyle = { position: "absolute", zIndex: 20 };
	const horizontal = edge === "top" || edge === "bottom";
	const edgeAnchor: ViewStyle = { [edge]: inset };
	if (horizontal) {
		if (align === "start") return { ...base, ...edgeAnchor, left: inset };
		if (align === "end") return { ...base, ...edgeAnchor, right: inset };
		return { ...base, ...edgeAnchor, left: inset, right: inset, alignItems: "center" };
	}
	if (align === "start") return { ...base, ...edgeAnchor, top: inset };
	if (align === "end") return { ...base, ...edgeAnchor, bottom: inset };
	return { ...base, ...edgeAnchor, top: inset, bottom: inset, justifyContent: "center" };
}

function isEditableTarget(target: EventTarget | null): boolean {
	if (!target || typeof target !== "object") return false;
	const el = target as { tagName?: string; isContentEditable?: boolean };
	const tag = el.tagName?.toUpperCase();
	return tag === "INPUT" || tag === "TEXTAREA" || Boolean(el.isContentEditable);
}

function formatLayoutError(
	err: DesktopLayoutError,
	t: ReturnType<typeof useTranslation>["t"],
): string {
	return err.code === "unknown_layout"
		? t("layout.errorUnknownLayout", { id: err.layoutId })
		: t("layout.errorInvalidLayout", { id: err.layoutId });
}

export function DesktopLayoutRenderer() {
	const { t } = useTranslation();
	const layout = useDesktopLayoutStore((s) => s.getActiveLayout());
	const interaction = useDesktopLayoutStore((s) => s.getActiveInteraction());
	const layoutError = useDesktopLayoutStore((s) => s.lastError);
	const diagnostics = useDesktopLayoutStore((s) => s.diagnostics);
	const escapeToCodingLayout = useDesktopLayoutStore((s) => s.escapeToCodingLayout);
	const connectionError = useConnectionStore((s) => s.error);
	const [resetFocused, setResetFocused] = useState(false);

	const bannerMessage = layoutError
		? formatLayoutError(layoutError, t)
		: diagnostics.length > 0
			? t("layout.diagnosticBanner", {
					id: diagnostics[0]!.id,
					count: diagnostics.length,
				})
			: null;

	// Capture-phase escape shortcut (unbindable) + layout `keys` dispatcher.
	useEffect(() => {
		if (!isWeb) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (isLayoutEscapeKeyEvent(event)) {
				event.preventDefault();
				event.stopPropagation();
				useDesktopLayoutStore.getState().escapeToCodingLayout();
				return;
			}
			const keys = useDesktopLayoutStore.getState().getActiveLayout().keys;
			if (!keys) return;
			// Do not steal plain typing inside editors/inputs when no modifier is held.
			if (!event.ctrlKey && !event.metaKey && !event.altKey && isEditableTarget(event.target)) {
				return;
			}
			const shortcut = shortcutFromKeyEvent(event);
			if (!shortcut || !Object.hasOwn(keys, shortcut)) return;
			const commandSpec = keys[shortcut];
			if (!commandSpec) return;
			const result = useDesktopLayoutStore.getState().dispatchKeybindingCommand(commandSpec);
			if (result.ok) {
				event.preventDefault();
			}
		};
		window.addEventListener("keydown", onKeyDown, { capture: true });
		return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
	}, []);

	return (
		<View style={styles.rootFrame} testID={`desktop-layout-${layout.id}`}>
			{bannerMessage ? (
				<View style={styles.systemErrorBar} testID="layout-error-banner">
					<Text style={styles.systemErrorText} numberOfLines={2}>
						{bannerMessage}
					</Text>
					<Pressable
						accessibilityRole="button"
						accessibilityLabel={t("layout.resetCoding")}
						onPress={escapeToCodingLayout}
						onFocus={() => setResetFocused(true)}
						onBlur={() => setResetFocused(false)}
						style={({ pressed }) => [
							styles.resetButton,
							resetFocused && styles.focusedRing,
							pressed && styles.pressed,
						]}
					>
						<Text style={styles.resetButtonText}>{t("layout.resetCoding")}</Text>
					</Pressable>
				</View>
			) : null}
			{connectionError ? (
				<View style={styles.connectionErrorBar}>
					<Text style={styles.connectionErrorText} numberOfLines={1}>
						{connectionError}
					</Text>
				</View>
			) : null}
			<LayoutAppearanceContext.Provider value={layout.appearance}>
				<View style={styles.canvas}>
					<LayoutNodeView
						node={layout.root}
						parentAxis={null}
						parentId={null}
						siblingIndex={0}
						siblingCount={1}
						layout={layout}
						interaction={interaction}
					/>
				</View>
			</LayoutAppearanceContext.Provider>
		</View>
	);
}

function LayoutNodeView({
	node,
	parentAxis,
	parentId,
	siblingIndex,
	siblingCount,
	layout,
	interaction,
}: {
	node: LayoutNode;
	parentAxis: "row" | "column" | null;
	parentId: string | null;
	siblingIndex: number;
	siblingCount: number;
	layout: DesktopLayoutDocument;
	interaction: DesktopLayoutInteractionState;
}) {
	const { theme } = useUnistyles();
	const { t } = useTranslation();
	const runCommand = useDesktopLayoutStore((s) => s.runCommand);
	const resolved = resolveNodeState(node, interaction);

	if (resolved.hidden) return null;

	const sizeStyle: ViewStyle =
		parentAxis === null
			? { flex: 1 }
			: resolved.px !== null
				? parentAxis === "row"
					? { width: resolved.px, flexShrink: 0 }
					: { height: resolved.px, flexShrink: 0 }
				: resolved.weight !== null
					? { flex: resolved.weight, minWidth: 0, minHeight: 0 }
					: {};

	const bg = resolveLayoutColor(node.background, theme.colors, layout.appearance);
	const surfaceStyle: ViewStyle = {
		...(paddingStyle(node.padding) ?? {}),
		...(bg ? { backgroundColor: bg } : {}),
		...(node.border
			? {
					borderWidth: node.border.width ?? 1,
					borderColor:
						resolveLayoutColor(node.border.color, theme.colors, layout.appearance) ??
						theme.colors.border,
				}
			: {}),
		...(node.radius !== undefined ? { borderRadius: node.radius } : {}),
	};

	const canResize =
		parentAxis !== null &&
		node.resizable === true &&
		resolved.px !== null &&
		siblingCount > 1;
	const resizeEdge: ResizeHandleEdge =
		parentAxis === "row"
			? siblingIndex === 0
				? "right"
				: "left"
			: siblingIndex === 0
				? "bottom"
				: "top";
	const resizeLabel = node.resizeLabelKey
		? t(node.resizeLabelKey as never)
		: t("layout.resizePane", { id: node.id });

	const handleResize = (nextPx: number) => {
		runCommand("layout.resize", { id: node.id, px: nextPx });
	};

	const innerContent = (
		<LayoutNodeBody
			node={node}
			parentId={parentId}
			layout={layout}
			interaction={interaction}
			activeChildId={resolved.activeChildId}
		/>
	);

	const floats = node.floating?.length ? (
		<FloatingLayer floats={node.floating} interaction={interaction} layout={layout} />
	) : null;

	if (canResize && resolved.px !== null) {
		const isLeadingEdge = resizeEdge === "left" || resizeEdge === "top";
		const hostStyle =
			parentAxis === "row" ? styles.resizableRowHost : styles.resizableColumnHost;
		const handle = (
			<RailResizeHandle
				width={resolved.px}
				min={node.min}
				max={node.max}
				edge={resizeEdge}
				accessibilityLabel={resizeLabel}
				onResize={handleResize}
			/>
		);
		return (
			<View style={[hostStyle, sizeStyle, surfaceStyle]}>
				{isLeadingEdge ? handle : null}
				<View style={styles.fill}>
					{innerContent}
					{floats}
				</View>
				{!isLeadingEdge ? handle : null}
			</View>
		);
	}

	return (
		<View style={[styles.nodeHost, sizeStyle, surfaceStyle]}>
			{innerContent}
			{floats}
		</View>
	);
}

function LayoutNodeBody({
	node,
	parentId,
	layout,
	interaction,
	activeChildId,
}: {
	node: LayoutNode;
	parentId: string | null;
	layout: DesktopLayoutDocument;
	interaction: DesktopLayoutInteractionState;
	activeChildId: string | null;
}) {
	const { theme } = useUnistyles();

	if (node.type === "block") {
		return <BlockContentView nodeId={node.id} content={node.content} />;
	}

	if (node.type === "stack") {
		return (
			<StackNodeView
				node={node}
				parentId={parentId}
				activeChildId={activeChildId ?? node.active}
				layout={layout}
				interaction={interaction}
			/>
		);
	}

	const isRow = node.type === "row";
	const visibleChildren = node.children.filter(
		(child) => !resolveNodeState(child, interaction).hidden,
	);
	const dividerColor = node.divider
		? resolveLayoutColor(node.divider.color, theme.colors, layout.appearance) ??
			theme.colors.border
		: undefined;
	const dividerWidth = node.divider?.width ?? 1;

	return (
		<View
			style={[
				isRow ? styles.row : styles.column,
				node.gap ? { gap: node.gap } : null,
			]}
		>
			{visibleChildren.map((child, idx) => (
				<Fragment key={child.id}>
					{idx > 0 && dividerColor ? (
						<View
							style={
								isRow
									? { width: dividerWidth, backgroundColor: dividerColor }
									: { height: dividerWidth, backgroundColor: dividerColor }
							}
						/>
					) : null}
					<LayoutNodeView
						node={child}
						parentAxis={isRow ? "row" : "column"}
						parentId={node.id}
						siblingIndex={idx}
						siblingCount={visibleChildren.length}
						layout={layout}
						interaction={interaction}
					/>
				</Fragment>
			))}
		</View>
	);
}

function StackNodeView({
	node,
	parentId,
	activeChildId,
	layout,
	interaction,
}: {
	node: LayoutStackNode;
	parentId: string | null;
	activeChildId: string;
	layout: DesktopLayoutDocument;
	interaction: DesktopLayoutInteractionState;
}) {
	const { theme } = useUnistyles();
	const { t } = useTranslation();
	const runCommand = useDesktopLayoutStore((s) => s.runCommand);
	const [closeFocused, setCloseFocused] = useState(false);
	const activeChild =
		node.children.find((child) => child.id === activeChildId) ?? node.children[0];

	const handleSelectChild = (childId: string) => {
		runCommand("layout.select", { stack: node.id, child: childId });
	};

	const handleCloseInspector = () => {
		runCommand("layout.toggle", { id: parentId ?? node.id, hidden: true });
	};

	return (
		<View style={styles.fill}>
			{node.header === "inspector" ? (
				<>
					<View style={styles.railHeader}>
						<Text style={styles.railTitle}>{t("workspace.rail.title")}</Text>
						<Pressable
							accessibilityRole="button"
							hitSlop={6}
							accessibilityLabel={t("workspace.rail.close")}
							onPress={handleCloseInspector}
							onFocus={() => setCloseFocused(true)}
							onBlur={() => setCloseFocused(false)}
							style={({ pressed }) => [
								styles.railClose,
								closeFocused && styles.focusedRing,
								pressed && styles.pressed,
							]}
						>
							<X size={14} color={theme.colors.foregroundMuted} strokeWidth={1.5} />
						</Pressable>
					</View>
					<InspectorModeControl
						mode={(isInspectorMode(activeChildId) ? activeChildId : "files") as InspectorMode}
						onChange={handleSelectChild}
					/>
				</>
			) : null}
			{activeChild ? (
				<LayoutNodeView
					node={activeChild}
					parentAxis={null}
					parentId={node.id}
					siblingIndex={0}
					siblingCount={1}
					layout={layout}
					interaction={interaction}
				/>
			) : null}
		</View>
	);
}

function FloatingLayer({
	floats,
	interaction,
	layout,
}: {
	floats: LayoutFloat[];
	interaction: DesktopLayoutInteractionState;
	layout: DesktopLayoutDocument;
}) {
	const { theme } = useUnistyles();
	const floatBg = resolveLayoutColor("surface0", theme.colors, layout.appearance);

	return (
		<>
			{floats.map((item) => {
				const hidden = Object.hasOwn(interaction.hidden, item.id)
					? Boolean(interaction.hidden[item.id])
					: Boolean(item.hidden);
				if (hidden) return null;
				const pos = Object.hasOwn(interaction.floatingPositions, item.id)
					? interaction.floatingPositions[item.id]!
					: { edge: item.edge, align: item.align };
				return (
					<View
						key={item.id}
						testID={`floating-${item.id}`}
						pointerEvents="box-none"
						style={floatPositionStyle(pos.edge, pos.align)}
					>
						<View
							style={[
								styles.floatingCard,
								item.width !== undefined ? { width: item.width } : null,
								item.height !== undefined ? { height: item.height } : null,
								floatBg ? { backgroundColor: floatBg } : null,
							]}
						>
							<BlockContentView nodeId={item.id} content={item.content} />
						</View>
					</View>
				);
			})}
		</>
	);
}

function BlockContentView({
	nodeId,
	content,
}: {
	nodeId: string;
	content: LayoutBlockContent;
}) {
	const { t } = useTranslation();
	const appearance = useDesktopLayoutAppearance();

	if ("builtin" in content) {
		const registration = getBuiltinBlock(content.builtin);
		if (!registration) {
			return (
				<View style={styles.placeholder}>
					<Text
						style={[
							styles.placeholderText,
							appearance?.fontSize ? { fontSize: appearance.fontSize } : null,
						]}
					>
						{t("layout.unknownBlock", { kind: content.builtin })}
					</Text>
				</View>
			);
		}
		const Component = registration.component;
		const declaredSessionId =
			content.builtin === "session" ? content.sessionId : undefined;
		return (
			<Component
				nodeId={nodeId}
				sessionId={declaredSessionId}
				props={content.props}
			/>
		);
	}

	return (
		<ModFrame
			modId={content.mod}
			nodeId={nodeId}
			props={content.props}
			appearance={appearance}
		/>
	);
}

const styles = StyleSheet.create((theme) => ({
	rootFrame: {
		flex: 1,
		minWidth: 0,
		minHeight: 0,
		backgroundColor: theme.colors.surface0,
	},
	canvas: {
		flex: 1,
		minWidth: 0,
		minHeight: 0,
	},
	nodeHost: {
		position: "relative",
		minWidth: 0,
		minHeight: 0,
	},
	resizableRowHost: {
		position: "relative",
		flexDirection: "row",
		minWidth: 0,
		minHeight: 0,
	},
	resizableColumnHost: {
		position: "relative",
		flexDirection: "column",
		minWidth: 0,
		minHeight: 0,
	},
	fill: {
		flex: 1,
		minWidth: 0,
		minHeight: 0,
	},
	row: {
		flex: 1,
		flexDirection: "row",
		minWidth: 0,
		minHeight: 0,
	},
	column: {
		flex: 1,
		flexDirection: "column",
		minWidth: 0,
		minHeight: 0,
	},
	railHeader: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		paddingHorizontal: theme.spacing[3],
		paddingTop: theme.spacing[2],
		paddingBottom: theme.spacing[1],
	},
	railTitle: {
		color: theme.colors.foreground,
		fontSize: theme.fontSize.sm,
		fontWeight: theme.fontWeight.semibold,
	},
	railClose: {
		width: 22,
		height: 22,
		alignItems: "center",
		justifyContent: "center",
		borderRadius: theme.borderRadius.sm,
	},
	floatingCard: {
		backgroundColor: theme.colors.surface0,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.borderAccent,
		borderRadius: theme.borderRadius.lg,
		overflow: "hidden",
		...theme.shadow.md,
	},
	placeholder: {
		flex: 1,
		alignItems: "center",
		justifyContent: "center",
		padding: theme.spacing[4],
		backgroundColor: theme.colors.surface1,
	},
	placeholderText: {
		color: theme.colors.foregroundMuted,
		fontSize: theme.fontSize.ui,
	},
	systemErrorBar: {
		flexDirection: "row",
		alignItems: "center",
		justifyContent: "space-between",
		gap: theme.spacing[2],
		paddingHorizontal: theme.spacing[3],
		paddingVertical: theme.spacing[1],
		backgroundColor: theme.colors.statusDangerSoft,
		borderBottomWidth: theme.borderWidth[1],
		borderBottomColor: theme.colors.destructive,
	},
	systemErrorText: {
		flex: 1,
		color: theme.colors.destructive,
		fontSize: theme.fontSize.sm,
	},
	resetButton: {
		paddingHorizontal: theme.spacing[2],
		paddingVertical: theme.spacing[1],
		borderRadius: theme.borderRadius.md,
		backgroundColor: theme.colors.accent,
	},
	resetButtonText: {
		color: theme.colors.accentForeground,
		fontSize: theme.fontSize.sm,
		fontWeight: theme.fontWeight.medium,
	},
	connectionErrorBar: {
		paddingHorizontal: theme.spacing[3],
		paddingVertical: theme.spacing[1],
		backgroundColor: theme.colors.surface1,
	},
	connectionErrorText: {
		color: theme.colors.statusDanger,
		fontSize: theme.fontSize.sm,
	},
	focusedRing: {
		borderWidth: theme.borderWidth[2],
		borderColor: theme.colors.accent,
	},
	pressed: {
		opacity: 0.7,
	},
}));
