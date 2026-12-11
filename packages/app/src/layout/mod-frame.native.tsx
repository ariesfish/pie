/**
 * Native placeholder for ModFrame — per ADR-0009, sandboxed external Mods run
 * on desktop (Electron / wide web), while mobile keeps the companion view.
 */
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native-unistyles";
import type { LayoutAppearanceOverrides } from "@pie/protocol";

export interface ModFrameProps {
	modId: string;
	nodeId: string;
	props?: Record<string, unknown>;
	appearance?: LayoutAppearanceOverrides;
}

export function ModFrame({ modId }: ModFrameProps) {
	const { t } = useTranslation();
	return (
		<View style={styles.box}>
			<Text style={styles.text}>{t("layout.modDesktopOnly", { mod: modId })}</Text>
		</View>
	);
}

const styles = StyleSheet.create((theme) => ({
	box: {
		flex: 1,
		alignItems: "center",
		justifyContent: "center",
		padding: theme.spacing[4],
		backgroundColor: theme.colors.surface1,
	},
	text: {
		color: theme.colors.foregroundMuted,
		fontSize: theme.fontSize.ui,
	},
}));
