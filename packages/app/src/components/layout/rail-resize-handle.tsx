// Panel resize handle: drags a fixed-size layout panel's inner edge along the
// horizontal (left/right) or vertical (top/bottom) axis.
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { StyleSheet, useUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";
import { isWeb } from "@/constants/platform";
import { MAX_RAIL_WIDTH, MIN_RAIL_WIDTH } from "@/constants/layout";
import { useDesktopLayoutStore } from "@/stores/desktop-layout-store";
import type { ViewInstance } from "react-native";

export type ResizeHandleEdge = "left" | "right" | "top" | "bottom";

export function RailResizeHandle({
	width,
	onResize,
	min = MIN_RAIL_WIDTH,
	max = MAX_RAIL_WIDTH,
	edge = "left",
	accessibilityLabel,
}: {
	/** Current panel extent (width for left/right, height for top/bottom) in px. */
	width: number;
	onResize: (px: number) => void;
	min?: number;
	max?: number;
	/** Which edge of the panel the handle sits on. */
	edge?: ResizeHandleEdge;
	accessibilityLabel?: string;
}) {
	const { theme } = useUnistyles();
	const { t } = useTranslation();
	const [dragging, setDragging] = useState(false);
	const startSizeRef = useRef(width);
	const viewRef = useRef<ViewInstance>(null);
	const vertical = edge === "top" || edge === "bottom";

	// Web-only: refuse native HTML dragstart so an active text selection does
	// not hijack the pointer stream before RNGH's pan starts.
	useEffect(() => {
		if (!isWeb) return;
		const node = viewRef.current as unknown as HTMLElement | null;
		if (!node) return;
		const refuseNativeDrag = (event: Event) => event.preventDefault();
		node.addEventListener("dragstart", refuseNativeDrag);
		return () => node.removeEventListener("dragstart", refuseNativeDrag);
	}, []);

	// Web-only: suppress accidental text selection across neighboring panes
	// while dragging.
	useEffect(() => {
		if (!isWeb || !dragging) return;
		const previous = document.body.style.userSelect;
		document.body.style.userSelect = "none";
		window.getSelection()?.removeAllRanges();
		return () => {
			document.body.style.userSelect = previous;
		};
	}, [dragging]);

	const pan = Gesture.Pan()
		.minDistance(2)
		.onBegin(() => {
			startSizeRef.current = width;
			setDragging(true);
			useDesktopLayoutStore.getState().setDraggingSplit(true);
		})
		.onUpdate((event) => {
			const rawDelta = vertical ? event.translationY : event.translationX;
			const signedDelta = edge === "left" || edge === "top" ? -rawDelta : rawDelta;
			const next = Math.max(min, Math.min(max, Math.round(startSizeRef.current + signedDelta)));
			onResize(next);
		})
		.onEnd(() => {
			setDragging(false);
			useDesktopLayoutStore.getState().setDraggingSplit(false);
		})
		.onFinalize(() => {
			setDragging(false);
			useDesktopLayoutStore.getState().setDraggingSplit(false);
		});

	const edgeStyle =
		edge === "right"
			? styles.handleRight
			: edge === "top"
				? styles.handleTop
				: edge === "bottom"
					? styles.handleBottom
					: styles.handleLeft;

	return (
		<GestureDetector gesture={pan}>
			<View
				ref={viewRef}
				accessibilityRole="adjustable"
				accessibilityLabel={accessibilityLabel ?? t("panels.resizeExplorer")}
				style={[
					vertical ? styles.handleVertical : styles.handleHorizontal,
					edgeStyle,
					isWeb && ((vertical ? styles.cursorRow : styles.cursorCol) as never),
					dragging && { backgroundColor: theme.colors.accent },
				]}
			/>
		</GestureDetector>
	);
}

const styles = StyleSheet.create((theme) => ({
	handleHorizontal: {
		width: 7,
		alignSelf: "stretch",
		zIndex: 3,
		backgroundColor: "transparent",
	},
	handleVertical: {
		height: 7,
		alignSelf: "stretch",
		zIndex: 3,
		backgroundColor: "transparent",
	},
	handleLeft: { marginLeft: -3 },
	handleRight: { marginRight: -3 },
	handleTop: { marginTop: -3 },
	handleBottom: { marginBottom: -3 },
	cursorCol: { cursor: "col-resize" } as never,
	cursorRow: { cursor: "row-resize" } as never,
}));
