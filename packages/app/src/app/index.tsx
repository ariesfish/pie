// Ported from getpaseo/paseo (Apache-2.0) app structure — packages/app/src/app/index.tsx
// (Pie subset: splash/connect when offline; redirect into the desktop-injected
// workspace (or the workspaces picker) once the daemon connection is live.)
import { useEffect, useState } from "react";
import { Redirect } from "expo-router";
import { KeyboardAvoidingView, ScrollView, Text, TextInput, View } from "react-native";
import { StyleSheet, useUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";

import { PhoneMark } from "@/components/ui/phone-mark";
import { useIsCompactFormFactor } from "@/constants/layout";
import { isIos } from "@/constants/platform";
import { Button } from "@/components/ui/button";
import { useConnectionStore } from "@/stores/connection-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

export default function Index() {
	const compact = useIsCompactFormFactor();
	const { t } = useTranslation();
	const { theme } = useUnistyles();
	const status = useConnectionStore((s) => s.status);
	const error = useConnectionStore((s) => s.error);
	const connect = useConnectionStore((s) => s.connect);
	const workspaceId = useWorkspaceStore((s) => s.workspaceId);

	const [wsUrl, setWsUrl] = useState("ws://127.0.0.1:8760");
	const [token, setToken] = useState("");
	const [injectedWorkspace, setInjectedWorkspace] = useState<string | null>(null);

	// Desktop injection: the Electron window passes sidecar coordinates via
	// query params (web platform only) — auto-connect on mount.
	useEffect(() => {
		if (typeof window === "undefined" || !window.location?.search) return;
		const q = new URLSearchParams(window.location.search);
		const url = q.get("url");
		const tk = q.get("token");
		const ws = q.get("workspace");
		if (!url || !tk) return;
		setWsUrl(url);
		setToken(tk);
		if (ws) {
			setInjectedWorkspace(ws);
			useWorkspaceStore.getState().setWorkspace(ws);
		}
		void connect(url, tk);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	if (status === "connected") {
		// Desktop injection wins, else the last workspace, else the picker.
		const target = injectedWorkspace ?? workspaceId;
		return target ? (
			<Redirect href={{ pathname: "/w/[workspaceId]", params: { workspaceId: target } }} />
		) : (
			<Redirect href="/workspaces" />
		);
	}

	const form = (
		<View style={[styles.center, compact && styles.phoneForm]}>
			{compact && <PhoneMark />}
			<Text style={styles.brand}>πie</Text>
			<Text style={styles.subtitle}>{compact ? t("phone.connect") : t("connect.subtitle")}</Text>
			<Text style={styles.fieldLabel}>{t("connect.address")}</Text>
			<TextInput
				style={[styles.input, compact && styles.phoneInput]}
				accessibilityLabel={t("connect.address")}
				placeholder={t("connect.addressPlaceholder")}
				placeholderTextColor={theme.colors.foregroundMuted}
				value={wsUrl}
				onChangeText={setWsUrl}
				autoCapitalize="none"
				autoCorrect={false}
			/>
			<Text style={styles.fieldLabel}>{t("connect.token")}</Text>
			<TextInput
				style={[styles.input, compact && styles.phoneInput]}
				accessibilityLabel={t("connect.token")}
				secureTextEntry={compact}
				placeholder="…"
				placeholderTextColor={theme.colors.foregroundMuted}
				value={token}
				onChangeText={setToken}
				autoCapitalize="none"
				autoCorrect={false}
			/>
			{error ? <Text style={styles.errorText}>{error}</Text> : null}
			<Button
				variant="default"
				style={compact ? styles.phoneButton : undefined}
				onPress={() => {
					void connect(wsUrl, token);
				}}
			>
				{status === "connecting" ? t("common.connecting") : t("common.connect")}
			</Button>
		</View>
	);
	if (!compact) return form;
	return (
		<KeyboardAvoidingView style={styles.screen} behavior={isIos ? "padding" : undefined}>
			<ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll}>{form}</ScrollView>
		</KeyboardAvoidingView>
	);
}

const styles = StyleSheet.create((theme) => ({
	screen: { flex: 1, backgroundColor: theme.colors.phonePaper },
	scroll: { flexGrow: 1, justifyContent: "center", paddingVertical: theme.spacing[6] },
	phoneForm: { flex: 0, backgroundColor: theme.colors.phonePaper, maxWidth: 480, width: "100%", alignSelf: "center" },
	phoneInput: {
		minHeight: 48, backgroundColor: theme.colors.surface0, fontSize: theme.fontSize.lg,
		borderColor: theme.colors.border, borderRadius: theme.borderRadius.xl, marginBottom: theme.spacing[2],
	},
	phoneButton: {
		width: "100%", minHeight: 48, marginTop: theme.spacing[2], borderRadius: theme.borderRadius.full,
		backgroundColor: theme.colors.phoneTint, borderColor: theme.colors.phoneTint,
	},
	center: {
		flex: 1,
		backgroundColor: theme.colors.surface0,
		alignItems: "center",
		justifyContent: "center",
		paddingHorizontal: theme.spacing[8],
		gap: theme.spacing[2],
	},
	brand: { color: theme.colors.foreground, fontSize: theme.fontSize["4xl"], fontWeight: theme.fontWeight.semibold },
	subtitle: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.content, marginBottom: theme.spacing[4] },
	fieldLabel: { color: theme.colors.foregroundExtraMuted, fontSize: theme.fontSize.sm, alignSelf: "stretch" },
	input: {
		width: "100%",
		backgroundColor: theme.colors.surface1,
		borderRadius: theme.borderRadius.lg,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.border,
		padding: theme.spacing[3],
		color: theme.colors.foreground,
	},
	errorText: { color: theme.colors.statusDanger, fontSize: theme.fontSize.sm },
}));
