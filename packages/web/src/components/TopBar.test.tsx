/**
 * @vitest-environment jsdom
 */
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../i18n/index";
import { TopBar } from "./TopBar";
import { useDaemonStore } from "../stores/daemon-store";
import { useLayoutStore } from "../stores/layout-store";
import { useShellUiStore } from "../stores/shell-ui-store";

describe("TopBar layout switcher and shell controls", () => {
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
		useLayoutStore.setState({
			layouts: [
				{ id: "coding", name: "Coding", tier: "shipped", readonly: true },
				{ id: "assistant", name: "Personal Assistant", tier: "shipped", readonly: true },
			],
			activeLayoutId: "coding",
		});
	});

	afterEach(() => {
		cleanup();
	});

	it("places layout switcher on the left without redundant theme dropdown and handles Escape", () => {
		const onSelectLayout = vi.fn();
		render(<TopBar onSelectLayout={onSelectLayout} />);

		expect(screen.getByTestId("brand-mark")).toBeTruthy();
		expect(screen.queryByTestId("theme-switcher")).toBeNull();

		const trigger = screen.getByTestId("layout-switcher");
		fireEvent.click(trigger);
		const menu = screen.getByTestId("layout-menu");
		expect(menu).toBeTruthy();
		// Menu portals to document.body so custom layouts' overflow:hidden nodes never clip it.
		expect(menu.parentElement).toBe(document.body);

		// Escape closes menu and restores focus to trigger.
		fireEvent.keyDown(window, { key: "Escape" });
		expect(screen.queryByTestId("layout-menu")).toBeNull();
		expect(document.activeElement).toBe(trigger);

		// Re-open and select Personal Assistant.
		fireEvent.click(trigger);
		fireEvent.click(screen.getByTestId("layout-option-assistant"));
		expect(onSelectLayout).toHaveBeenCalledWith("assistant");
		expect(screen.queryByTestId("layout-menu")).toBeNull();
	});
});
