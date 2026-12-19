/**
 * @vitest-environment jsdom
 */
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../i18n/index";
import { TopBar } from "./TopBar";
import { useDaemonStore } from "../stores/daemon-store";
import { useShellUiStore } from "../stores/shell-ui-store";
import { THEME_STORAGE_KEY } from "../styles/themes";

describe("TopBar theme switching and shell controls", () => {
	beforeEach(() => {
		vi.stubGlobal("React", React);
		localStorage.clear();
		useShellUiStore.setState({
			theme: "obsidian",
			inspectorOpen: true,
			inspectorMode: "usage",
		});
		useDaemonStore.setState({
			status: "connected",
			activeWorkspaceId: "/Users/dev/pie",
			activeWorkspaceName: "pie",
			activeBranch: "main",
		});
		document.documentElement.dataset.theme = "obsidian";
	});

	afterEach(() => {
		cleanup();
	});

	it("renders workspace + git branch breadcrumb and switches themes with keyboard escape support", () => {
		render(<TopBar />);

		expect(screen.getByText("pie")).toBeTruthy();
		expect(screen.getByText("main")).toBeTruthy();
		expect(screen.getByText("Obsidian Signal")).toBeTruthy();

		const trigger = screen.getByTestId("theme-switcher");
		fireEvent.click(trigger);
		expect(screen.getByTestId("theme-menu")).toBeTruthy();

		// Escape closes menu and restores focus to trigger.
		fireEvent.keyDown(window, { key: "Escape" });
		expect(screen.queryByTestId("theme-menu")).toBeNull();
		expect(document.activeElement).toBe(trigger);

		// Re-open and pick Warm Paper.
		fireEvent.click(trigger);
		fireEvent.click(screen.getByTestId("theme-option-warmPaper"));

		expect(document.documentElement.dataset.theme).toBe("warmPaper");
		expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("warmPaper");
		expect(screen.getByText("Warm Paper")).toBeTruthy();
		expect(screen.queryByTestId("theme-menu")).toBeNull();
	});
});
