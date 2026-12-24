// New-session tab (the "+" tab): create a session in the active workspace —
// or pick one of the registered workspaces first. The model picker arrives
// with the composer/model-selection surface.
import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { useRouter } from "expo-router";
import { StyleSheet, useUnistyles } from "react-native-unistyles";
import { useTranslation } from "react-i18next";

import { PhoneMark } from "@/components/ui/phone-mark";
import { Check, FolderOpen } from "lucide-react-native";
import { useIsCompactFormFactor } from "@/constants/layout";
import { Button } from "@/components/ui/button";
import { useConnectionStore } from "@/stores/connection-store";
import { useSessionListStore } from "@/stores/session-list-store";
import { useTabsStore } from "@/stores/tabs-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { useWorkspaceRegistryStore } from "@/stores/workspace-registry-store";

export function NewSessionPanel() {
	const { theme } = useUnistyles();
	const compact = useIsCompactFormFactor();
	const short = useWindowDimensions().height < 500;
	const { t } = useTranslation();
	const workspaceId = useWorkspaceStore((s) => s.workspaceId);
	const conn = useConnectionStore((s) => s.conn);
	const error = useConnectionStore((s) => s.error);
	const registry = useWorkspaceRegistryStore((s) => s.workspaces);
	const projects = useSessionListStore((s) => s.projects);
	const refreshProjects = useSessionListStore((s) => s.refreshProjects);
	const [pick, setPick] = useState(workspaceId ?? null);
	const [pickProject, setPickProject] = useState<string | null>(null);
	const [busy, setBusy] = useState(false);
	const router = useRouter();
	const target = pick ?? workspaceId;

	// A workspace container discovers its project sub-repos on entry
	// (workspace.projects); the creator offers them as session cwds.
	useEffect(() => {
		if (target) void refreshProjects();
	}, [target, refreshProjects]);
	const options = useMemo(() => {
		const ids = registry.map((w) => w.id).filter((id) => id !== target);
		return target ? [target, ...ids] : ids;
	}, [registry, target]);

	const create = async () => {
		const ws = target?.trim();
		if (!conn || !ws || busy) return;
		setBusy(true);
		try {
			// startSession = workspace.open + session.create + attach (retry-safe).
			// Sessions belong to projects: the session runs in the picked
			// project's cwd (the workspace stays the pane context).
			await useConnectionStore.getState().startSession(ws, {
				projectPath: pickProject ?? undefined,
			});
			await useSessionListStore.getState().refresh();
			const sessionId = useConnectionStore.getState().sessionId;
			if (sessionId) useTabsStore.getState().openSession(sessionId);
			// A different workspace was picked — navigate there (route owns the id).
			if (ws !== workspaceId) {
				router.replace({ pathname: "/w/[workspaceId]", params: { workspaceId: ws } });
			}
		} catch {
			// startSession already surfaced the error in connection-store.
		} finally {
			setBusy(false);
		}
	};

	const form = (
		<View style={[styles.root, compact && styles.phoneForm]}>
			{compact && !short && <View style={styles.mark}><PhoneMark /></View>}
			<Text style={[styles.title, compact && styles.phoneTitle]}>{t("agentList.newSession")}</Text>
			{compact && !short && options.length > 0 && <Text style={styles.hint}>{t("phone.choose")}</Text>}
			{options.length > 0 ? (
				<>
					<Text style={styles.label}>{t("connect.workspace")}</Text>
					{options.map((id) => {
						const on = id === target;
						return (
							<Pressable
								key={id}
								style={({ pressed }) => [styles.option, on && styles.optionOn, pressed && styles.optionPressed]}
								accessibilityRole="button"
								accessibilityState={{ selected: on }}
								onPress={() => { setPick(id); setPickProject(null); }}
							>
								{compact && <FolderOpen size={21} color={theme.colors.phoneTint} />}
								<View style={styles.optionMain}>
									<Text style={[styles.optionTitle, on && styles.optionTitleOn]} numberOfLines={1}>
										{id.split("/").filter(Boolean).pop() ?? id}
									</Text>
									<Text style={styles.optionPath} numberOfLines={1}>
										{id}
									</Text>
								</View>
								{compact && on && <Check size={20} color={theme.colors.phoneTint} />}
							</Pressable>
						);
					})}
					{projects.length > 0 ? (
						<>
							<Text style={styles.label}>{t("agentList.project")}</Text>
							<Pressable
								style={({ pressed }) => [
									styles.option,
									!pickProject && styles.optionOn,
									pressed && styles.optionPressed,
								]}
								onPress={() => setPickProject(null)}
							>
								<View style={styles.optionMain}>
									<Text style={[styles.optionTitle, !pickProject && styles.optionTitleOn]} numberOfLines={1}>
										{t("agentList.projectRoot", { workspace: target?.split("/").filter(Boolean).pop() ?? "" })}
									</Text>
								</View>
							</Pressable>
							{projects.map((p) => {
								const on = p.path === pickProject;
								return (
									<Pressable
										key={p.path}
										style={({ pressed }) => [styles.option, on && styles.optionOn, pressed && styles.optionPressed]}
										onPress={() => setPickProject(p.path)}
									>
										<View style={styles.optionMain}>
											<Text style={[styles.optionTitle, on && styles.optionTitleOn]} numberOfLines={1}>
												{p.name}
											</Text>
											<Text style={styles.optionPath} numberOfLines={1}>
												{p.path}
											</Text>
										</View>
									</Pressable>
								);
							})}
						</>
					) : null}
					<Button variant="default" style={compact ? styles.phoneButton : undefined} onPress={() => void create()} disabled={busy}>
						{busy ? t("common.connecting") : t("agentList.start")}
					</Button>
					{error ? <Text style={styles.error}>{error}</Text> : null}
				</>
			) : (
				<Text style={styles.empty}>{t("workspaces.empty")}</Text>
			)}
		</View>
	);
	if (!compact) return form;
	return <ScrollView contentContainerStyle={styles.scroll}>{form}</ScrollView>;
}

const styles = StyleSheet.create((theme) => ({
	scroll: { flexGrow: 1, justifyContent: "center" },
	phoneForm: { flex: 0 },
	mark: { alignItems: "center", marginBottom: theme.spacing[2] },
	phoneTitle: { textAlign: "center", color: theme.colors.phoneInk, fontSize: theme.fontSize["3xl"], marginBottom: 0 },
	hint: { textAlign: "center", fontSize: theme.fontSize.base, color: theme.colors.foregroundMuted, marginBottom: theme.spacing[6] },
	phoneButton: {
		backgroundColor: theme.colors.phoneTint, borderColor: theme.colors.phoneTint, minHeight: 48,
		borderRadius: theme.borderRadius.full, marginTop: theme.spacing[4],
	},
	// User feedback first flight: the form stacked hard against the top edge
	// with dead space below — center it in the pane.
	root: {
		flex: 1,
		justifyContent: "center",
		padding: theme.spacing[6],
		gap: theme.spacing[2],
		maxWidth: 480,
		alignSelf: "center",
		width: "100%",
	},
	title: {
		color: theme.colors.foreground,
		fontSize: theme.fontSize.xl,
		fontWeight: theme.fontWeight.semibold,
		marginBottom: theme.spacing[2],
	},
	label: { color: theme.colors.foregroundExtraMuted, fontSize: theme.fontSize.sm },
	option: {
		flexDirection: "row",
		alignItems: "center",
		borderRadius: theme.borderRadius.lg,
		borderWidth: theme.borderWidth[1],
		borderColor: theme.colors.border,
		paddingHorizontal: theme.spacing[3],
		paddingVertical: theme.spacing[2],
		minHeight: { xs: 48, md: 0 },
		gap: { xs: theme.spacing[3], md: 2 },
	},
	optionOn: {
		borderColor: { xs: theme.colors.phoneMist, md: theme.colors.accent },
		backgroundColor: { xs: theme.colors.phoneMist, md: theme.colors.surface2 },
	},
	optionPressed: { opacity: 0.7 },
	optionMain: { flex: 1, gap: { xs: theme.spacing[1], md: 0 } },
	optionTitle: { color: theme.colors.foreground, fontSize: { xs: theme.fontSize.lg, md: theme.fontSize.sm } },
	optionTitleOn: { color: theme.colors.foreground, fontWeight: theme.fontWeight.semibold },
	optionPath: { color: theme.colors.foregroundExtraMuted, fontSize: theme.fontSize.sm },
	error: { color: theme.colors.statusDanger, fontSize: theme.fontSize.sm },
	empty: { color: theme.colors.foregroundMuted, fontSize: theme.fontSize.base, textAlign: "center", padding: theme.spacing[4] },
}));
