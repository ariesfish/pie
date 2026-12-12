/**
 * Lightweight anchored popover for desktop header menus (layout switcher &
 * sidebar-less workspace navigation). Portals into `getOverlayRoot()` on web
 * so the menu floats cleanly above sandboxed Mod iframes with a full-viewport
 * click-away backdrop, and closes on bare Escape without interfering with
 * `Ctrl+Alt+Shift+Escape`.
 */
import { useEffect, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Pressable, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";

import { isWeb } from "@/constants/platform";
import { getOverlayRoot, OVERLAY_Z } from "@/lib/overlay-root";

export interface HeaderPopoverProps {
	open: boolean;
	align: "left" | "right";
	topOffset?: number;
	testID?: string;
	onClose: () => void;
	children: ReactNode;
}

export function HeaderPopover({
	open,
	align,
	topOffset = 40,
	testID,
	onClose,
	children,
}: HeaderPopoverProps) {
	const { t } = useTranslation();
	useEffect(() => {
		if (!open || !isWeb || typeof window === "undefined") return;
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
				onClose();
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [open, onClose]);

	if (!open) return null;

	const content = (
		<View style={styles.layer} pointerEvents="box-none">
			<Pressable
				style={styles.backdrop}
				accessibilityRole="button"
				accessibilityLabel={t("common.close")}
				onPress={onClose}
			/>
			<View
				testID={testID}
				style={[
					styles.card,
					{ top: topOffset },
					align === "left" ? styles.alignLeft : styles.alignRight,
				]}
			>
				{children}
			</View>
		</View>
	);

	if (isWeb && typeof document !== "undefined") {
		return createPortal(content, getOverlayRoot());
	}

	return content;
}

const styles = StyleSheet.create((theme) => ({
	layer: {
		position: "absolute",
		top: 0,
		right: 0,
		bottom: 0,
		left: 0,
		zIndex: OVERLAY_Z.floating,
	},
	backdrop: {
		position: "absolute",
		top: 0,
		right: 0,
		bottom: 0,
		left: 0,
		backgroundColor: "transparent",
	},
	card: {
		position: "absolute",
		minWidth: 232,
		maxWidth: 320,
		maxHeight: 420,
		backgroundColor: theme.colors.surface0,
		borderRadius: theme.borderRadius.lg,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.borderAccent,
		paddingVertical: theme.spacing[1],
		...theme.shadow.md,
	},
	alignLeft: {
		left: theme.spacing[2],
	},
	alignRight: {
		right: theme.spacing[2],
	},
}));
