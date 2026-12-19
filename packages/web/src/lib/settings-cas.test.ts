import { describe, expect, it } from "vitest";
import { ErrorCodes } from "@pie/protocol";
import {
	createInitialConfigDocState,
	isConfigConflictError,
	reduceConfigDocState,
} from "./settings-cas";

describe("@pie/web settings-cas conflict state machine", () => {
	it("handles edit -> CAS conflict -> force overwrite -> mid-save edit preservation", () => {
		let st = createInitialConfigDocState();
		st = reduceConfigDocState(st, { type: "loaded", content: "{}\n", revision: "rev-1" });
		expect(st.dirty).toBe(false);
		expect(st.revision).toBe("rev-1");

		st = reduceConfigDocState(st, { type: "edited", content: '{"theme":"dark"}\n' });
		expect(st.dirty).toBe(true);

		st = reduceConfigDocState(st, { type: "saveStarted" });
		st = reduceConfigDocState(st, { type: "saveConflict" });
		expect(st.conflict).toBe(true);
		expect(st.saving).toBe(false);

		// Force save succeeds and clears conflict.
		st = reduceConfigDocState(st, { type: "saveStarted" });
		st = reduceConfigDocState(st, {
			type: "saveSucceeded",
			savedContent: '{"theme":"dark"}\n',
			revision: "rev-2",
			notice: "Applied",
		});
		expect(st.conflict).toBe(false);
		expect(st.dirty).toBe(false);
		expect(st.revision).toBe("rev-2");

		// Mid-save edits remain dirty when the earlier save resolves.
		st = reduceConfigDocState(st, { type: "edited", content: '{"a":1}\n' });
		st = reduceConfigDocState(st, { type: "saveStarted" });
		st = reduceConfigDocState(st, { type: "edited", content: '{"a":2}\n' });
		st = reduceConfigDocState(st, {
			type: "saveSucceeded",
			savedContent: '{"a":1}\n',
			revision: "rev-3",
		});
		expect(st.dirty).toBe(true);
		expect(st.baseContent).toBe('{"a":1}\n');

		// Conflict error detection matches canonical protocol ErrorCodes.configConflict.
		expect(isConfigConflictError({ code: ErrorCodes.configConflict })).toBe(true);
		expect(isConfigConflictError(new Error("Revision mismatch on settings.json"))).toBe(true);
		expect(isConfigConflictError(new Error("Invalid JSON syntax"))).toBe(false);
	});
});
