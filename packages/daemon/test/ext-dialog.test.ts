import { describe, expect, it } from "vitest";
import type { ExtDialogRequest, ExtDialogSettledData } from "@pie/protocol";
import { createHostUiContext } from "../src/pi/ui-context.js";

describe("Host ExtensionUIContext dialogs & settlement", () => {
	it("publishes select/confirm/input/editor dialogs and emits user settled events", async () => {
		const published: ExtDialogRequest[] = [];
		const settled: ExtDialogSettledData[] = [];
		const extEvents: Array<{ ev: string; data: Record<string, unknown> }> = [];

		const { ui, dialogs } = createHostUiContext({
			sessionId: "s-ext",
			emitExt: (ev, data) => extEvents.push({ ev, data }),
			publishDialog: (req) => published.push(req),
			publishDialogSettled: (s) => settled.push(s),
		});

		const selectP = ui.select("Pick target", ["alpha", "beta"]);
		expect(published).toHaveLength(1);
		expect(published[0]!.kind).toBe("select");
		expect(dialogs.respond(published[0]!.requestId, { value: "beta" })).toBe(true);
		await expect(selectP).resolves.toBe("beta");

		const confirmP = ui.confirm("Deploy?", "Ship build 42");
		expect(published).toHaveLength(2);
		expect(dialogs.respond(published[1]!.requestId, { confirmed: true })).toBe(true);
		await expect(confirmP).resolves.toBe(true);

		const inputP = ui.input("Branch name", "feat/…");
		expect(dialogs.respond(published[2]!.requestId, { value: "feat/hardening" })).toBe(true);
		await expect(inputP).resolves.toBe("feat/hardening");

		const editorP = ui.editor("Notes", "initial");
		expect(dialogs.respond(published[3]!.requestId, { cancelled: true })).toBe(true);
		await expect(editorP).resolves.toBeUndefined();

		expect(settled).toEqual(
			published.map((r) => ({
				sessionId: "s-ext",
				requestId: r.requestId,
				source: "user",
			})),
		);

		ui.notify("Saved", "info");
		ui.setStatus("sync", "synced");
		ui.setTitle("Workbench");
		ui.setEditorText("prefill");
		expect(extEvents.map((e) => e.ev)).toEqual([
			"session.ext.notify",
			"session.ext.status",
			"session.ext.title",
			"session.ext.editorText",
		]);
	});

	it("emits timeout and dispose settled events on expiry, abort, and cancelAll", async () => {
		const published: ExtDialogRequest[] = [];
		const settled: ExtDialogSettledData[] = [];

		const { ui, dialogs } = createHostUiContext({
			sessionId: "s-life",
			emitExt: () => {},
			publishDialog: (req) => published.push(req),
			publishDialogSettled: (s) => settled.push(s),
		});

		const timedOut = ui.confirm("Timeout test", "Wait", { timeout: 25 });
		await expect(timedOut).resolves.toBe(false);
		expect(settled[0]).toEqual({
			sessionId: "s-life",
			requestId: published[0]!.requestId,
			source: "timeout",
		});

		const ac = new AbortController();
		const aborted = ui.input("Aborted", undefined, { signal: ac.signal });
		ac.abort();
		await expect(aborted).resolves.toBeUndefined();
		expect(settled[1]).toEqual({
			sessionId: "s-life",
			requestId: published[1]!.requestId,
			source: "dispose",
		});

		const disposed = ui.select("Will dispose", ["x"]);
		dialogs.cancelAll();
		await expect(disposed).resolves.toBeUndefined();
		expect(settled[2]).toEqual({
			sessionId: "s-life",
			requestId: published[2]!.requestId,
			source: "dispose",
		});
	});
});
