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
	useLocalSearchParams: () => ({ tab: "general" }),
}));

vi.mock("@/constants/layout", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/constants/layout")>();
	return { ...actual, useIsCompactFormFactor: () => false };
});

describe("SettingsScreen Security & Governance (T-002)", () => {
	beforeEach(() => {
		vi.stubGlobal("React", React);
		localStorage.clear();
		useDesktopLayoutStore.getState().resetForTests();
		useWorkspaceStore.setState({ workspaceId: "/ws/untrusted" });
	});

	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
	});

	it("renders permission policy selector, CLI override hint, current safe-mode workspace, and trusted list revoke", async () => {
		let trustedList = [
			{ path: "/ws/trusted-repo", exists: true, reasons: ["project_extensions"] as const },
		];
		const request = vi.fn().mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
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
				case "config.read":
					return { exists: false, content: "{}\n", revision: "" };
				case "daemon.security.get":
					return {
						permissionMode: "ask",
						persistedMode: "off",
						cliOverride: true,
						trustAllWorkspaces: false,
						currentWorkspace: {
							path: "/ws/untrusted",
							trusted: false,
							requiresPrompt: true,
							reasons: ["project_mods"],
						},
						trustedWorkspaces: trustedList,
					};
				case "daemon.security.set":
					return {
						permissionMode: args?.permissionMode ?? "annotations",
						persistedMode: args?.permissionMode ?? "annotations",
						cliOverride: false,
						updatedSessions: 1,
					};
				case "workspace.trust":
					if (args?.trusted === false) {
						trustedList = trustedList.filter((e) => e.path !== args.workspaceId);
					}
					return {
						workspaceId: String(args?.workspaceId ?? ""),
						trusted: Boolean(args?.trusted),
						pendingTrustReasons: args?.trusted ? [] : ["project_extensions"],
						reloadedSessions: 0,
					};
				case "workspace.open":
					return {
						workspaceId: "/ws/untrusted",
						path: "/ws/untrusted",
						name: "untrusted",
						trusted: false,
						pendingTrustReasons: ["project_mods"],
					};
				default:
					return {};
			}
		});

		useConnectionStore.setState({ conn: { request } as never, sessionId: "s-1" });

		render(<SettingsScreen />);

		await waitFor(() => {
			expect(screen.getByTestId("settings-security-section")).toBeTruthy();
			expect(screen.getByTestId("settings-cli-override-hint")).toBeTruthy();
			expect(screen.getByTestId("settings-current-untrusted")).toBeTruthy();
			expect(screen.getByTestId("settings-trusted-row-0")).toBeTruthy();
		});

		await act(async () => {
			fireEvent.click(screen.getByText("Smart"));
		});
		expect(request).toHaveBeenCalledWith("daemon.security.set", { permissionMode: "annotations" });

		await act(async () => {
			fireEvent.click(screen.getByTestId("settings-trust-revoke-0"));
		});
		expect(request).toHaveBeenCalledWith("workspace.trust", {
			workspaceId: "/ws/trusted-repo",
			trusted: false,
		});
		await waitFor(() => {
			expect(screen.queryByTestId("settings-trusted-row-0")).toBeNull();
		});
	});
});
