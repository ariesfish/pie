/**
 * @vitest-environment jsdom
 */
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "./i18n/index";
import { App } from "./App";
import { useDaemonStore } from "./stores/daemon-store";
import { useShellUiStore } from "./stores/shell-ui-store";
import { THEME_STORAGE_KEY } from "./styles/themes";

describe("@pie/web App shortcuts, URL token stripping, and reconnect banner", () => {
	beforeEach(() => {
		vi.stubGlobal("React", React);
		localStorage.clear();
		sessionStorage.clear();
		window.history.replaceState(null, "", "/");
		useShellUiStore.setState({
			theme: "obsidian",
			inspectorOpen: true,
			inspectorMode: "usage",
		});
		useDaemonStore.setState({
			status: "idle",
			conn: null,
			wsUrl: null,
			token: "",
			serverId: null,
			daemonVersion: null,
			piVersion: null,
			piAgentDir: null,
			workspaces: [],
			activeWorkspaceId: null,
			activeWorkspaceName: null,
			activeBranch: null,
			errorKind: null,
			error: null,
		});
		document.documentElement.dataset.theme = "obsidian";
	});

	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
	});

	it("switches themes on 1..5 outside inputs and ignores keys while typing in an input", () => {
		render(<App />);

		const urlInput = screen.getByLabelText(/Daemon WebSocket/i);
		fireEvent.keyDown(urlInput, { key: "4" });
		expect(useShellUiStore.getState().theme).toBe("obsidian");

		fireEvent.keyDown(document.body, { key: "3" });
		expect(useShellUiStore.getState().theme).toBe("violet");
		expect(document.documentElement.dataset.theme).toBe("violet");
		expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("violet");
	});

	it("strips ?token= from URL bar after reading query params and preserves user theme", () => {
		localStorage.setItem(THEME_STORAGE_KEY, "obsidian");
		window.history.replaceState(
			null,
			"",
			"/?url=ws%3A%2F%2F127.0.0.1%3A8760&token=secret-tok&workspace=%2Ftmp%2Fproj&theme=emerald",
		);
		const connectSpy = vi.spyOn(useDaemonStore.getState(), "connect").mockResolvedValue(true);

		render(<App />);

		expect(connectSpy).toHaveBeenCalledWith("ws://127.0.0.1:8760", "secret-tok", "/tmp/proj");
		expect(window.location.search).not.toContain("secret-tok");
		expect(window.location.search).toContain("url=");
		// Query ?theme= applies transiently without clobbering persisted preference.
		expect(document.documentElement.dataset.theme).toBe("emerald");
		expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("obsidian");
	});

	it("keeps reconnect banner and disconnect escape hatch visible when reconnect fails", () => {
		useDaemonStore.setState({
			status: "failed",
			serverId: "srv-1",
			wsUrl: "ws://127.0.0.1:8760",
			token: "tok",
			errorKind: "connect",
			error: "ECONNREFUSED",
		});

		render(<App />);

		const banner = screen.getByTestId("reconnect-banner");
		expect(banner.textContent).toContain("ECONNREFUSED");

		// Clicking Disconnect returns cleanly to the manual connect screen.
		fireEvent.click(screen.getByRole("button", { name: /Disconnect|断开连接/i }));
		expect(screen.getByTestId("connect-screen")).toBeTruthy();
	});
});
