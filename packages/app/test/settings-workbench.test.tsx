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

const routerMock = { push: vi.fn(), back: vi.fn() };
vi.mock("expo-router", () => ({
	useRouter: () => routerMock,
	useLocalSearchParams: () => ({ tab: "extensions" }),
}));

vi.mock("@/constants/layout", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/constants/layout")>();
	return { ...actual, useIsCompactFormFactor: () => false };
});

describe("SettingsScreen Workbench UI management", () => {
	beforeEach(() => {
		vi.stubGlobal("React", React);
		localStorage.clear();
		routerMock.push.mockReset();
		routerMock.back.mockReset();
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

	it("scaffolds Mods & Layouts, opens project files in FilesPanel, and manages runtime diagnostics", async () => {
		const sendPrompt = vi.fn(async () => "started" as const);
		const openPath = vi.fn(async () => {});
		useWorkspaceStore.setState({ workspaceId: "/ws/demo", openPath: openPath as never });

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
							{
								id: "my-desk",
								name: "My Desk",
								tier: "project",
								readonly: false,
								sourcePath: "/ws/demo/.pi/pie/layouts/my-desk.json",
							},
						],
						defaultLayoutId: "coding",
						errors: [],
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
								id: "demo-mod",
								name: "Demo Mod",
								tier: "project",
								readonly: false,
								entry: "index.html",
								permissions: [],
								networkAllowlist: [],
								sourceDir: "/ws/demo/.pi/pie/mods/demo-mod",
							},
						],
						errors: [],
					};
				case "ui.shared.get":
					return { values: {} };
				case "ui.diagnostics.list":
					return {
						staticErrors: [],
						runtimeErrors: [
							{
								id: "diag-1",
								modId: "demo-mod",
								kind: "csp_violation",
								message: "CSP blocked connect-src (https://blocked.example)",
								source: "app.js:9:2",
								fatal: false,
								timestamp: "2026-12-13T00:00:00Z",
							},
						],
					};
				case "ui.diagnostics.clear":
					return { cleared: 1 };
				case "ui.mods.scaffold":
					return {
						mod: {
							id: "canvas-lab",
							name: "canvas-lab",
							tier: "project",
							readonly: false,
							entry: "index.html",
							permissions: [],
							networkAllowlist: [],
						},
						files: [],
						entryPath: "/ws/demo/.pi/pie/mods/canvas-lab/app.js",
						relativeEntryPath: ".pi/pie/mods/canvas-lab/app.js",
					};
				case "ui.layouts.create":
					return {
						summary: { id: "lab-studio", name: "lab-studio", tier: "project", readonly: false },
						layout: useDesktopLayoutStore.getState().getActiveLayout(),
						relativePath: ".pi/pie/layouts/lab-studio.json",
					};
				default:
					return {};
			}
		});

		useConnectionStore.setState({
			conn: { request } as never,
			sessionId: "s-1",
			sendPrompt: sendPrompt as never,
		});

		render(<SettingsScreen />);

		await waitFor(() => {
			expect(screen.getByTestId("settings-runtime-diagnostics")).toBeTruthy();
			expect(screen.getByTestId("settings-edit-layout-my-desk")).toBeTruthy();
			expect(screen.getByTestId("settings-edit-mod-demo-mod")).toBeTruthy();
		});

		// Scaffold a new Mod
		fireEvent.click(screen.getByTestId("settings-new-mod-btn"));
		fireEvent.change(screen.getByTestId("settings-new-mod-input"), { target: { value: "canvas-lab" } });
		await act(async () => {
			fireEvent.click(screen.getByTestId("settings-new-mod-confirm"));
		});
		expect(request).toHaveBeenCalledWith("ui.mods.scaffold", {
			workspaceId: "/ws/demo",
			id: "canvas-lab",
			scope: "project",
			template: "starter",
		});

		// Create a new Layout
		fireEvent.click(screen.getByTestId("settings-new-layout-btn"));
		fireEvent.change(screen.getByTestId("settings-new-layout-input"), { target: { value: "lab-studio" } });
		await act(async () => {
			fireEvent.click(screen.getByTestId("settings-new-layout-confirm"));
		});
		expect(request).toHaveBeenCalledWith("ui.layouts.create", {
			workspaceId: "/ws/demo",
			id: "lab-studio",
			scope: "project",
			template: "studio",
		});

		// Edit project Mod opens its entry in FilesPanel and navigates back
		await act(async () => {
			fireEvent.click(screen.getByTestId("settings-edit-mod-demo-mod"));
		});
		expect(openPath).toHaveBeenCalledWith(".pi/pie/mods/demo-mod/index.html");
		expect(routerMock.back).toHaveBeenCalledTimes(1);

		// Ask Pi to fix runtime diagnostic
		fireEvent.click(screen.getByTestId("settings-ask-pi-fix-0"));
		expect(sendPrompt).toHaveBeenCalledWith(
			expect.stringContaining('Pie Mod "demo-mod"'),
			"auto",
		);
		expect(routerMock.back).toHaveBeenCalledTimes(2);

		// Clear runtime diagnostics
		await act(async () => {
			fireEvent.click(screen.getByTestId("settings-clear-diagnostics"));
		});
		expect(request).toHaveBeenCalledWith("ui.diagnostics.clear", {
			workspaceId: "/ws/demo",
		});
	});
});
