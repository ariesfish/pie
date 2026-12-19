import { create } from "zustand";
import {
	applyThemeToDocument,
	readPersistedTheme,
	writePersistedTheme,
	type ThemeId,
} from "../styles/themes";

export type InspectorMode =
	| "files"
	| "changes"
	| "history"
	| "resources"
	| "usage"
	| "activity";

interface ShellUiState {
	theme: ThemeId;
	inspectorOpen: boolean;
	inspectorMode: InspectorMode;

	setTheme: (id: ThemeId, persist?: boolean) => void;
	toggleInspector: () => void;
	setInspectorMode: (mode: InspectorMode) => void;
}

const initialTheme = readPersistedTheme();
applyThemeToDocument(initialTheme);

export const useShellUiStore = create<ShellUiState>((set) => ({
	theme: initialTheme,
	inspectorOpen: true,
	inspectorMode: "usage",

	setTheme(id, persist = true) {
		if (persist) writePersistedTheme(id);
		applyThemeToDocument(id);
		set({ theme: id });
	},

	toggleInspector() {
		set((s) => ({ inspectorOpen: !s.inspectorOpen }));
	},

	setInspectorMode(mode) {
		set({ inspectorMode: mode, inspectorOpen: true });
	},
}));
