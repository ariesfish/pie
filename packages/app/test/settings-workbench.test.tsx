/**
 * @vitest-environment jsdom
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n/i18next";
import { useConnectionStore } from "@/stores/connection-store";
import { useDesktopLayoutStore } from "@/stores/desktop-layout-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import SettingsScreen from "@/app/settings";

vi.mock("expo-router", () => ({
	useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
	useLocalSearchParams: () => ({ tab: "extensions" }),
}));

vi.mock("@/constants/layout", () => ({
	useIsCompactFormFactor: () => false,
}));

describe("SettingsScreen Workbench UI management", () => {
	beforeEach(() => {
		vi.stubGlobal("React", React);
		localStorage.clear();
		useDesktopLayoutStore.getState().resetForTests();
		useDesktopLayoutStore.getState().hydrate("/ws/demo");
		useWorkspaceStore.setState({ workspaceId: "/ws/demo" });
	});

	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
	});

	it("displays layouts, mods, and diagnostics under Extensions and clones a layout", async () => {
		const request = vi.fn().mockImplementation(async (cmd: string) => {
			switch (cmd) {
				case "config.overview":
					return {
						agentDir: "/tmp/agent",
						authProviders: [],
						settings: {},
						models: { providers: [], details: [] },
						files: {
							settings: { path: "/tmp/agent/settings.json", exists: false, revision: "" },
							models: { path: "/tmp/agent/models.json", exists: false, revision: "" },
						},
					};
				case "packages.list":
					return { packages: [] };
				case "resources.overview":
					return { extensions: [], commands: [], skills: [], promptTemplates: [] };
				case "ui.layouts.list":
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
								path: "/ws/demo/.pi/pie/layouts/broken.json",
								message: "Invalid JSON",
							},
						],
					};
				case "ui.layouts.get":
					return {
						summary: { id: "coding", name: "Coding", tier: "shipped", readonly: true },
						layout: useDesktopLayoutStore.getState().getActiveLayout(),
					};
				case "ui.mods.list":
					return {
						mods: [
							{
								id: "assistant-todos",
								name: "Todos & Schedule",
								tier: "shipped",
								readonly: true,
								entry: "index.html",
								permissions: ["actions"],
								networkAllowlist: [],
							},
						],
						errors: [],
					};
				case "ui.shared.get":
					return { values: {} };
				case "ui.layouts.clone":
					return {
						summary: { id: "my-assistant", name: "my-assistant", tier: "project", readonly: false },
						layout: useDesktopLayoutStore.getState().getActiveLayout(),
					};
				default:
					return {};
			}
		});

		useConnectionStore.setState({ conn: { request } as never, sessionId: "s-1" });

		render(<SettingsScreen />);

		await waitFor(() => {
			expect(screen.getByTestId("settings-workbench-section")).toBeTruthy();
			expect(screen.getByTestId("settings-layout-assistant")).toBeTruthy();
			expect(screen.getByTestId("settings-mod-assistant-todos")).toBeTruthy();
			expect(screen.getByTestId("settings-workbench-diagnostics")).toBeTruthy();
		});

		fireEvent.click(screen.getByTestId("settings-clone-layout-assistant"));
		const input = screen.getByTestId("settings-clone-input");
		fireEvent.change(input, { target: { value: "my-assistant" } });

		await act(async () => {
			fireEvent.click(screen.getByText("Create clone"));
		});

		expect(request).toHaveBeenCalledWith("ui.layouts.clone", {
			workspaceId: "/ws/demo",
			sourceId: "assistant",
			as: "my-assistant",
			scope: "project",
		});
	});
});
