import { beforeEach, describe, expect, it, vi } from "vitest";
import { createCodingLayout } from "@pie/protocol";
import { useLayoutStore } from "./layout-store";

describe("@pie/web layout-store lifecycle, hot reload, and escape recovery", () => {
	beforeEach(() => {
		useLayoutStore.getState().reset();
	});

	it("loads layouts/mods/shared state, switches layout, handles broken-layout errors, and escapes to coding", async () => {
		const assistantDoc = {
			...createCodingLayout(),
			id: "assistant",
			name: "Personal Assistant",
		};
		const request = vi.fn(async (cmd: string, args: unknown) => {
			if (cmd === "ui.layouts.list") {
				return {
					layouts: [
						{ id: "coding", name: "Coding", tier: "shipped", readonly: true },
						{ id: "assistant", name: "Personal Assistant", tier: "shipped", readonly: true },
					],
					defaultLayoutId: "coding",
					errors: [
						{
							kind: "layout",
							id: "broken",
							tier: "project",
							path: ".pi/pie/layouts/broken.json",
							message: "Invalid JSON",
						},
					],
				};
			}
			if (cmd === "ui.mods.list") {
				return {
					mods: [
						{
							id: "assistant-todos",
							name: "Assistant Todos",
							tier: "shipped",
							readonly: true,
							entry: "index.html",
							permissions: ["actions"],
							networkAllowlist: [],
						},
					],
					errors: [],
				};
			}
			if (cmd === "ui.shared.get") {
				return { values: { selectedMedia: "cover.svg" } };
			}
			if (cmd === "ui.layouts.get") {
				const id = (args as { id: string }).id;
				return {
					summary: { id, name: id === "assistant" ? "Personal Assistant" : "Coding", tier: "shipped", readonly: true },
					layout: id === "assistant" ? assistantDoc : createCodingLayout(),
				};
			}
			if (cmd === "ui.workspace.setLayout") {
				const layoutId = (args as { layoutId: string | null }).layoutId ?? "coding";
				return { workspaceId: "/ws/demo", defaultLayoutId: layoutId };
			}
			return {};
		});

		const conn = { request } as never;
		await useLayoutStore.getState().loadWorkspaceUi(conn, "/ws/demo");
		expect(useLayoutStore.getState().activeLayoutId).toBe("coding");
		expect(useLayoutStore.getState().layouts).toHaveLength(2);
		expect(useLayoutStore.getState().diagnostics).toHaveLength(1);
		expect(useLayoutStore.getState().sharedState).toEqual({ selectedMedia: "cover.svg" });

		await useLayoutStore.getState().selectLayout(conn, "/ws/demo", "assistant");
		expect(useLayoutStore.getState().activeLayoutId).toBe("assistant");
		expect(useLayoutStore.getState().activeDocument.name).toBe("Personal Assistant");

		useLayoutStore.getState().toggleNodeHidden("assistant_media");
		expect(useLayoutStore.getState().interaction.hidden["assistant_media"]).toBe(true);

		// Escape shortcut always restores coding and clears hidden overrides.
		await useLayoutStore.getState().escapeToCoding(conn, "/ws/demo");
		expect(useLayoutStore.getState().activeLayoutId).toBe("coding");
		expect(useLayoutStore.getState().interaction.hidden).toEqual({});
	});
});
