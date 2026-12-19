import { ErrorCodes } from "@pie/protocol";

export interface ConfigDocState {
	loading: boolean;
	saving: boolean;
	baseContent: string;
	draft: string;
	revision: string | null;
	dirty: boolean;
	conflict: boolean;
	error: string | null;
	savedNotice: string | null;
}

export type ConfigDocAction =
	| { type: "loadStarted" }
	| { type: "loaded"; content: string; revision: string }
	| { type: "loadFailed"; error: string }
	| { type: "edited"; content: string }
	| { type: "saveStarted" }
	| { type: "saveSucceeded"; savedContent: string; revision: string; notice?: string }
	| { type: "saveConflict" }
	| { type: "saveFailed"; error: string };

export function createInitialConfigDocState(): ConfigDocState {
	return {
		loading: true,
		saving: false,
		baseContent: "",
		draft: "",
		revision: null,
		dirty: false,
		conflict: false,
		error: null,
		savedNotice: null,
	};
}

export function isConfigConflictError(err: unknown): boolean {
	if (!err || typeof err !== "object") return false;
	const code = (err as { code?: unknown }).code;
	if (code === ErrorCodes.configConflict || code === "conflict") return true;
	const msg = err instanceof Error ? err.message : String(err);
	return /config_conflict|revision mismatch/i.test(msg);
}

export function reduceConfigDocState(
	state: ConfigDocState,
	action: ConfigDocAction,
): ConfigDocState {
	switch (action.type) {
		case "loadStarted":
			return { ...state, loading: true, error: null };
		case "loaded":
			return {
				loading: false,
				saving: false,
				baseContent: action.content,
				draft: action.content,
				revision: action.revision,
				dirty: false,
				conflict: false,
				error: null,
				savedNotice: null,
			};
		case "loadFailed":
			return { ...state, loading: false, error: action.error };
		case "edited":
			return {
				...state,
				draft: action.content,
				dirty: action.content !== state.baseContent,
				error: null,
				savedNotice: null,
			};
		case "saveStarted":
			return { ...state, saving: true, error: null, savedNotice: null };
		case "saveSucceeded":
			return {
				...state,
				saving: false,
				baseContent: action.savedContent,
				revision: action.revision,
				dirty: state.draft !== action.savedContent,
				conflict: false,
				error: null,
				savedNotice: action.notice ?? null,
			};
		case "saveConflict":
			return { ...state, saving: false, conflict: true, error: null };
		case "saveFailed":
			return { ...state, saving: false, error: action.error };
	}
}
