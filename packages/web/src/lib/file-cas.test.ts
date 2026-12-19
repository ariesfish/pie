import { describe, expect, it } from "vitest";
import {
	createInitialFileEditorState,
	reduceFileEditorState,
} from "./file-cas";

describe("@pie/web file-cas state machine", () => {
	it("tracks dirty state, saves cleanly with updated revision, and handles CAS conflict", () => {
		let state = createInitialFileEditorState();

		state = reduceFileEditorState(state, {
			type: "loaded",
			content: "hello\n",
			revision: "rev-1",
			modifiedAt: "2026-12-19T00:00:00.000Z",
			binary: false,
			truncated: false,
		});
		expect(state.dirty).toBe(false);
		expect(state.revision).toBe("rev-1");

		state = reduceFileEditorState(state, { type: "edited", content: "hello world\n" });
		expect(state.dirty).toBe(true);

		// External fs change while dirty flags stale banner without wiping user edits.
		state = reduceFileEditorState(state, { type: "externalChanged" });
		expect(state.externallyChanged).toBe(true);
		expect(state.draft).toBe("hello world\n");

		// Save hits CAS conflict from daemon.
		state = reduceFileEditorState(state, { type: "saveStarted" });
		state = reduceFileEditorState(state, {
			type: "saveConflict",
			diskRevision: "rev-2",
			diskDeleted: false,
		});
		expect(state.conflict).toEqual({ diskRevision: "rev-2", diskDeleted: false });
		expect(state.saving).toBe(false);

		// Force overwrite succeeds and clears conflict/dirty flags when draft matches saved snapshot.
		state = reduceFileEditorState(state, { type: "saveStarted" });
		state = reduceFileEditorState(state, {
			type: "saveSucceeded",
			savedContent: "hello world\n",
			revision: "rev-3",
			modifiedAt: "2026-12-19T00:01:00.000Z",
		});
		expect(state.conflict).toBeNull();
		expect(state.externallyChanged).toBe(false);
		expect(state.dirty).toBe(false);
		expect(state.revision).toBe("rev-3");

		// Mid-save edits remain dirty after the earlier snapshot finishes saving.
		state = reduceFileEditorState(state, { type: "edited", content: "v2" });
		state = reduceFileEditorState(state, { type: "saveStarted" });
		state = reduceFileEditorState(state, { type: "edited", content: "v3-while-saving" });
		state = reduceFileEditorState(state, {
			type: "saveSucceeded",
			savedContent: "v2",
			revision: "rev-4",
			modifiedAt: "2026-12-19T00:02:00.000Z",
		});
		expect(state.dirty).toBe(true);
		expect(state.baseContent).toBe("v2");
		expect(state.draft).toBe("v3-while-saving");
	});
});
