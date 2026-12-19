import { useEffect, useMemo } from "react";
import { ConnectScreen } from "./components/ConnectScreen";
import { WorkbenchShell } from "./components/WorkbenchShell";
import {
	parseInitialConnectionParams,
	stripTokenFromLocation,
} from "./lib/connection-params";
import { useDaemonStore } from "./stores/daemon-store";
import { useShellUiStore } from "./stores/shell-ui-store";
import { resolveThemeFromShortcutKey } from "./styles/themes";

function isEditableElement(target: EventTarget | null): boolean {
	if (!target || typeof target !== "object") return false;
	const el = target as { tagName?: string; isContentEditable?: boolean };
	const tag = el.tagName?.toUpperCase();
	return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(el.isContentEditable);
}

export function App() {
	const initial = useMemo(() => parseInitialConnectionParams(window.location.search), []);
	const status = useDaemonStore((s) => s.status);
	const hasConnectedOnce = useDaemonStore((s) => s.serverId !== null);

	// Apply transient query-string theme override, strip bearer token from URL bar,
	// and trigger auto-connect when query supplies daemon credentials.
	useEffect(() => {
		if (initial.theme) {
			useShellUiStore.getState().setTheme(initial.theme, false);
		}
		if (initial.hasQueryToken) {
			stripTokenFromLocation();
		}
		if (initial.autoConnect) {
			void useDaemonStore
				.getState()
				.connect(initial.url, initial.token, initial.workspace || undefined);
		}
	}, [initial]);

	// Keys 1..5 switch among the 5 DESIGN.md v2.0 themes when not typing in an input.
	useEffect(() => {
		const onKeyDown = (ev: KeyboardEvent) => {
			if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
			if (isEditableElement(ev.target)) return;
			const nextTheme = resolveThemeFromShortcutKey(ev.key);
			if (nextTheme) {
				useShellUiStore.getState().setTheme(nextTheme);
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, []);

	if (status === "connected" || hasConnectedOnce) {
		return <WorkbenchShell />;
	}

	return (
		<ConnectScreen
			initialUrl={initial.url}
			initialToken={initial.token}
			initialWorkspace={initial.workspace}
		/>
	);
}
