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

export const ALL_INSPECTOR_MODES: readonly InspectorMode[] = [
	"files",
	"changes",
	"history",
	"resources",
	"usage",
	"activity",
];

export const INSPECTOR_MIN_WIDTH = 340;
export const INSPECTOR_MAX_WIDTH = 560;
export const INSPECTOR_DEFAULT_WIDTH = 360;

const MODES_STORAGE_KEY = "pie-web-inspector-modes";
const REASONING_STORAGE_KEY = "pie-web-expand-reasoning";

function readPersistedExpandReasoning(): boolean {
	try {
		return localStorage.getItem(REASONING_STORAGE_KEY) === "true";
	} catch {
		return false;
	}
}

function writePersistedExpandReasoning(expand: boolean): void {
	try {
		localStorage.setItem(REASONING_STORAGE_KEY, expand ? "true" : "false");
	} catch {
		// Ignore storage quota / private-mode failures.
	}
}

function readPersistedVisibleModes(): InspectorMode[] {
	try {
		const raw = localStorage.getItem(MODES_STORAGE_KEY);
		if (!raw) return [...ALL_INSPECTOR_MODES];
		const parsed = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [...ALL_INSPECTOR_MODES];
		const valid = ALL_INSPECTOR_MODES.filter((m) => parsed.includes(m));
		return valid.length > 0 ? valid : [...ALL_INSPECTOR_MODES];
	} catch {
		return [...ALL_INSPECTOR_MODES];
	}
}

function writePersistedVisibleModes(modes: readonly InspectorMode[]): void {
	try {
		localStorage.setItem(MODES_STORAGE_KEY, JSON.stringify(modes));
	} catch {
		// Ignore storage quota / private-mode failures.
	}
}

interface ShellUiState {
	theme: ThemeId;
	inspectorOpen: boolean;
	inspectorMode: InspectorMode;
	inspectorWidth: number;
	visibleInspectorModes: InspectorMode[];
	expandReasoningByDefault: boolean;

	setTheme: (id: ThemeId, persist?: boolean) => void;
	toggleInspector: () => void;
	setInspectorMode: (mode: InspectorMode) => void;
	setInspectorWidth: (width: number) => void;
	toggleInspectorModeVisibility: (mode: InspectorMode) => void;
	setExpandReasoningByDefault: (expand: boolean) => void;
}

const initialTheme = readPersistedTheme();
applyThemeToDocument(initialTheme);
const initialVisibleModes = readPersistedVisibleModes();
const initialMode: InspectorMode = initialVisibleModes.includes("usage")
	? "usage"
	: (initialVisibleModes[0] ?? "files");
const initialExpandReasoning = readPersistedExpandReasoning();

export const useShellUiStore = create<ShellUiState>((set) => ({
	theme: initialTheme,
	inspectorOpen: true,
	inspectorMode: initialMode,
	inspectorWidth: INSPECTOR_DEFAULT_WIDTH,
	visibleInspectorModes: initialVisibleModes,
	expandReasoningByDefault: initialExpandReasoning,

	setTheme(id, persist = true) {
		if (persist) writePersistedTheme(id);
		applyThemeToDocument(id);
		set({ theme: id });
	},

	toggleInspector() {
		set((s) => ({ inspectorOpen: !s.inspectorOpen }));
	},

	setInspectorMode(mode) {
		set((s) => {
			if (s.visibleInspectorModes.includes(mode)) {
				return { inspectorMode: mode, inspectorOpen: true };
			}
			const nextVisible = ALL_INSPECTOR_MODES.filter(
				(m) => m === mode || s.visibleInspectorModes.includes(m),
			);
			writePersistedVisibleModes(nextVisible);
			return {
				inspectorMode: mode,
				inspectorOpen: true,
				visibleInspectorModes: nextVisible,
			};
		});
	},

	setInspectorWidth(width) {
		const clamped = Math.max(INSPECTOR_MIN_WIDTH, Math.min(INSPECTOR_MAX_WIDTH, Math.round(width)));
		set({ inspectorWidth: clamped });
	},

	toggleInspectorModeVisibility(mode) {
		set((s) => {
			const exists = s.visibleInspectorModes.includes(mode);
			if (exists && s.visibleInspectorModes.length <= 1) {
				// Always keep at least one visible tab.
				return s;
			}
			const nextVisible = exists
				? s.visibleInspectorModes.filter((m) => m !== mode)
				: ALL_INSPECTOR_MODES.filter(
						(m) => m === mode || s.visibleInspectorModes.includes(m),
					);
			writePersistedVisibleModes(nextVisible);
			const nextActive = nextVisible.includes(s.inspectorMode)
				? s.inspectorMode
				: (nextVisible[0] ?? "files");
			return {
				visibleInspectorModes: nextVisible,
				inspectorMode: nextActive,
			};
		});
	},

	setExpandReasoningByDefault(expand) {
		writePersistedExpandReasoning(expand);
		set({ expandReasoningByDefault: expand });
	},
}));
