export interface FileConflictInfo {
	diskRevision: string | null;
	diskDeleted: boolean;
}

export interface FileEditorState {
	loading: boolean;
	saving: boolean;
	baseContent: string;
	draft: string;
	revision: string | null;
	modifiedAt: string | null;
	binary: boolean;
	truncated: boolean;
	dirty: boolean;
	externallyChanged: boolean;
	conflict: FileConflictInfo | null;
	error: string | null;
}

export type FileEditorAction =
	| { type: "loadStarted" }
	| {
			type: "loaded";
			content: string;
			revision: string;
			modifiedAt: string;
			binary: boolean;
			truncated: boolean;
	  }
	| { type: "loadFailed"; error: string }
	| { type: "edited"; content: string }
	| { type: "externalChanged" }
	| { type: "saveStarted" }
	| { type: "saveSucceeded"; savedContent: string; revision: string; modifiedAt: string }
	| { type: "saveConflict"; diskRevision: string | null; diskDeleted: boolean }
	| { type: "saveFailed"; error: string };

export function createInitialFileEditorState(): FileEditorState {
	return {
		loading: true,
		saving: false,
		baseContent: "",
		draft: "",
		revision: null,
		modifiedAt: null,
		binary: false,
		truncated: false,
		dirty: false,
		externallyChanged: false,
		conflict: null,
		error: null,
	};
}

export function reduceFileEditorState(
	state: FileEditorState,
	action: FileEditorAction,
): FileEditorState {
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
				modifiedAt: action.modifiedAt,
				binary: action.binary,
				truncated: action.truncated,
				dirty: false,
				externallyChanged: false,
				conflict: null,
				error: null,
			};

		case "loadFailed":
			return { ...state, loading: false, error: action.error };

		case "edited":
			return {
				...state,
				draft: action.content,
				dirty: action.content !== state.baseContent,
				error: null,
			};

		case "externalChanged":
			return { ...state, externallyChanged: true };

		case "saveStarted":
			return { ...state, saving: true, error: null };

		case "saveSucceeded": {
			const stillDirty = state.draft !== action.savedContent;
			return {
				...state,
				saving: false,
				baseContent: action.savedContent,
				revision: action.revision,
				modifiedAt: action.modifiedAt,
				dirty: stillDirty,
				externallyChanged: false,
				conflict: null,
				error: null,
			};
		}

		case "saveConflict":
			return {
				...state,
				saving: false,
				conflict: {
					diskRevision: action.diskRevision,
					diskDeleted: action.diskDeleted,
				},
			};

		case "saveFailed":
			return { ...state, saving: false, error: action.error };
	}
}
