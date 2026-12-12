/**
 * @vitest-environment jsdom
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesktopLayoutDocument } from "@pie/protocol";

import "@/i18n/i18next";
import { useConnectionStore } from "@/stores/connection-store";
import { useDesktopLayoutStore } from "@/stores/desktop-layout-store";
import { useSessionListStore } from "@/stores/session-list-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { WorkspaceHeaderBar } from "./workspace-header-bar";

const mockPush = vi.fn();
vi.mock("expo-router", () => ({
	useRouter: () => ({ push: mockPush, back: vi.fn() }),
}));

vi.mock("@/components/layout/app-container", () => ({
	MobileSessionsButton: () => null,
}));

vi.mock("@/constants/layout", () => ({
	useIsCompactFormFactor: () => false,
	DEFAULT_RAIL_WIDTH: 300,
	MIN_RAIL_WIDTH: 264,
	MAX_RAIL_WIDTH: 520,
	SIDEBAR_WIDTH: 232,
}));

const ASSISTANT_LAYOUT: DesktopLayoutDocument = {
	version: 1,
	id: "assistant",
	name: "Personal Assistant",
	readonly: true,
	root: {
		type: "column",
		id: "root",
		children: [
			{ type: "block", id: "workspace_header", content: { builtin: "workspace_header" } },
			{ type: "block", id: "chat", size: { weight: 1 }, content: { builtin: "session" } },
		],
	},
};

describe("WorkspaceHeaderBar workbench discovery & sidebar-less navigation", () => {
	beforeEach(() => {
		vi.stubGlobal("React", React);
		mockPush.mockReset();
		localStorage.clear();
		useDesktopLayoutStore.getState().resetForTests();
		useDesktopLayoutStore.getState().hydrate("/ws/demo");
		useDesktopLayoutStore.getState().registerLayouts([ASSISTANT_LAYOUT]);
		useDesktopLayoutStore.setState({
			layoutSummaries: [
				{ id: "coding", name: "Coding", tier: "shipped", readonly: true },
				{ id: "assistant", name: "Personal Assistant", tier: "shipped", readonly: true },
			],
		});
		useWorkspaceStore.setState({ workspaceId: "/ws/demo" });
		useConnectionStore.setState({
			conn: { request: vi.fn().mockResolvedValue({ workspaceId: "/ws/demo", defaultLayoutId: "assistant" }) } as never,
			sessionId: "s-1",
			extStatuses: {
				"s-1:sync": { sessionId: "s-1", key: "sync", text: "Synced 2 tasks" },
			},
		});
		useSessionListStore.setState({
			sessions: [
				{
					sessionId: "s-1",
					path: "/tmp/s1.jsonl",
					workspaceId: "/ws/demo",
					name: "Main chat",
					created: "2026-12-12T00:00:00Z",
					modified: "2026-12-12T01:00:00Z",
					messageCount: 2,
					firstMessage: "hi",
					open: true,
				},
			],
		});
	});

	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
	});

	it("renders layout switcher and ext status strip on coding without showing sidebar-less nav button", () => {
		render(<WorkspaceHeaderBar workspaceName="demo" />);

		expect(screen.getByTestId("layout-switcher-trigger")).toBeTruthy();
		expect(screen.queryByTestId("layout-nav-trigger")).toBeNull();
		expect(screen.getByTestId("ext-status-strip")).toBeTruthy();
		expect(screen.getByText("Synced 2 tasks")).toBeTruthy();

		fireEvent.click(screen.getByTestId("layout-switcher-trigger"));
		expect(screen.getByTestId("layout-switcher-menu")).toBeTruthy();

		fireEvent.click(screen.getByTestId("layout-menu-item-assistant"));
		expect(useDesktopLayoutStore.getState().activeLayoutId).toBe("assistant");
	});

	it("shows sidebar-less navigation trigger on layouts without a sidebar block and navigates to settings", () => {
		act(() => {
			useDesktopLayoutStore.getState().runCommand("layout.switch", { name: "assistant" });
		});

		render(<WorkspaceHeaderBar workspaceName="demo" />);

		const navBtn = screen.getByTestId("layout-nav-trigger");
		expect(navBtn).toBeTruthy();
		fireEvent.click(navBtn);
		expect(screen.getByTestId("layout-nav-menu")).toBeTruthy();
		expect(screen.getByText("Main chat")).toBeTruthy();

		fireEvent.click(screen.getByTestId("layout-nav-settings"));
		expect(mockPush).toHaveBeenCalledWith("/settings");
	});
});
