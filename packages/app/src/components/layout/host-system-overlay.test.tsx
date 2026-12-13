/**
 * @vitest-environment jsdom
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesktopLayoutDocument } from "@pie/protocol";

import "@/i18n/i18next";
import { ToastProvider } from "@/contexts/toast-context";
import { applyStoreEvent, useConnectionStore } from "@/stores/connection-store";
import { useDesktopLayoutStore } from "@/stores/desktop-layout-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { HostSystemOverlay } from "./host-system-overlay";

vi.mock("@/components/markdown/renderer", () => ({
	MarkdownRenderer: ({ text }: { text: string }) => React.createElement("span", null, text),
}));

vi.mock("react-native-reanimated", async () => {
	const { View } = await import("react-native");
	return {
		default: { View },
		FadeIn: { duration: () => ({}) },
		FadeOut: { duration: () => ({}) },
	};
});

vi.mock("@/constants/layout", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/constants/layout")>();
	return {
		...actual,
		useIsCompactFormFactor: () => false,
	};
});

function resetStores(request = vi.fn().mockResolvedValue({})) {
	localStorage.clear();
	useDesktopLayoutStore.getState().resetForTests();
	useDesktopLayoutStore.getState().hydrate("/ws/test");
	useWorkspaceStore.setState({
		workspaceId: "/ws/test",
		trusted: true,
		pendingTrustReasons: [],
		trustDismissed: false,
		trustBusy: false,
	});
	useConnectionStore.setState({
		conn: { request } as never,
		sessionId: "s1",
		sessionsById: {},
		permissions: [],
		permissionSelection: [],
		dialogs: [],
		widgets: {},
		extStatuses: {},
		extTitle: null,
		lastNotify: null,
		pendingEditorText: null,
		error: null,
	});
	return request;
}

function renderOverlay() {
	return render(
		<ToastProvider>
			<HostSystemOverlay />
		</ToastProvider>,
	);
}

describe("HostSystemOverlay", () => {
	beforeEach(() => {
		vi.stubGlobal("React", React);
		document.title = "Pie";
	});

	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
	});

	it("withholds fallback permission dock when coding chat surface is visible, and shows it when chat is absent", () => {
		const request = resetStores();
		useConnectionStore.setState({
			permissions: [
				{
					sessionId: "s1",
					requestId: "p-1",
					toolName: "assistant_todos_add",
					argsPreview: { title: "Ship" },
					reason: "policy.ask",
					timeoutMs: 60_000,
				},
			],
		});

		renderOverlay();
		// Default coding layout has split_workspace visible -> ChatList renders permission cards.
		expect(screen.queryByTestId("host-permission-dock")).toBeNull();

		// Switch to a Mod-only layout with no chat block -> HostSystemOverlay takes over.
		const chatless: DesktopLayoutDocument = {
			version: 1,
			id: "studio",
			name: "Studio",
			root: {
				type: "block",
				id: "only_mod",
				content: { mod: "assistant-todos" },
			},
		};
		act(() => {
			useDesktopLayoutStore.getState().registerLayouts([chatless]);
			useDesktopLayoutStore.getState().runCommand("layout.switch", { name: "studio" });
		});

		expect(screen.getByTestId("host-permission-dock")).toBeTruthy();
		expect(screen.getByTestId("permission-card")).toBeTruthy();

		fireEvent.click(screen.getByLabelText("Allow once"));
		expect(request).toHaveBeenCalledWith("permission.respond", {
			requestId: "p-1",
			decision: "allow",
		});
	});

	it("renders all four Pi extension dialog kinds and submits responses via ext.dialog.respond", () => {
		const request = resetStores();
		renderOverlay();

		// 1. select
		act(() => {
			applyStoreEvent({
				ev: "session.ext.dialog",
				seq: 1,
				data: {
					sessionId: "s1",
					requestId: "dlg-select",
					kind: "select",
					select: { title: "Pick mode", options: ["fast", "deep"] },
				},
			} as never);
		});
		expect(screen.getByTestId("ext-dialog-modal")).toBeTruthy();
		fireEvent.click(screen.getByTestId("ext-dialog-option-1"));
		expect(request).toHaveBeenCalledWith("ext.dialog.respond", {
			requestId: "dlg-select",
			value: "deep",
		});

		// 2. confirm
		act(() => {
			applyStoreEvent({
				ev: "session.ext.dialog",
				seq: 2,
				data: {
					sessionId: "s1",
					requestId: "dlg-confirm",
					kind: "confirm",
					confirm: { title: "Archive?", message: "Move old artifacts" },
				},
			} as never);
		});
		fireEvent.click(screen.getByTestId("ext-dialog-confirm-btn"));
		expect(request).toHaveBeenCalledWith("ext.dialog.respond", {
			requestId: "dlg-confirm",
			confirmed: true,
		});

		// 3. input
		act(() => {
			applyStoreEvent({
				ev: "session.ext.dialog",
				seq: 3,
				data: {
					sessionId: "s1",
					requestId: "dlg-input",
					kind: "input",
					input: { title: "Release tag", placeholder: "v0.2.0" },
				},
			} as never);
		});
		fireEvent.change(screen.getByTestId("ext-dialog-input"), { target: { value: "v0.2.1" } });
		fireEvent.click(screen.getByTestId("ext-dialog-submit-btn"));
		expect(request).toHaveBeenCalledWith("ext.dialog.respond", {
			requestId: "dlg-input",
			value: "v0.2.1",
		});

		// 4. editor
		act(() => {
			applyStoreEvent({
				ev: "session.ext.dialog",
				seq: 4,
				data: {
					sessionId: "s1",
					requestId: "dlg-editor",
					kind: "editor",
					editor: { title: "Edit notes", prefill: "Line 1" },
				},
			} as never);
		});
		const editor = screen.getByTestId("ext-dialog-editor") as HTMLTextAreaElement;
		expect(editor.value).toBe("Line 1");
		fireEvent.change(editor, { target: { value: "Line 1\nLine 2" } });
		fireEvent.click(screen.getByTestId("ext-dialog-submit-btn"));
		expect(request).toHaveBeenCalledWith("ext.dialog.respond", {
			requestId: "dlg-editor",
			value: "Line 1\nLine 2",
		});
	});

	it("bridges session.ext.notify to toast and session.ext.title to document.title", () => {
		resetStores();
		renderOverlay();

		act(() => {
			applyStoreEvent({
				ev: "session.ext.notify",
				seq: 1,
				data: { sessionId: "s1", message: "Index rebuilt", notifyType: "info" },
			} as never);
			applyStoreEvent({
				ev: "session.ext.title",
				seq: 2,
				data: { sessionId: "s1", title: "Release Prep" },
			} as never);
		});

		expect(screen.getByTestId("ext-notify-toast")).toBeTruthy();
		expect(screen.getByText("Index rebuilt")).toBeTruthy();
		expect(document.title).toBe("Release Prep — Pie");
	});

	it("shows non-blocking project trust banner and unlocks workspace on confirmation", async () => {
		const request = vi.fn().mockResolvedValue({
			workspaceId: "/ws/test",
			trusted: true,
			pendingTrustReasons: [],
			reloadedSessions: 1,
		});
		resetStores(request);
		useWorkspaceStore.setState({
			workspaceId: "/ws/test",
			trusted: false,
			pendingTrustReasons: ["project_extensions", "project_mods"],
			trustDismissed: false,
			trustBusy: false,
		});

		renderOverlay();
		expect(screen.getByTestId("project-trust-banner")).toBeTruthy();

		await act(async () => {
			fireEvent.click(screen.getByTestId("project-trust-confirm"));
		});

		expect(request).toHaveBeenCalledWith("workspace.trust", {
			workspaceId: "/ws/test",
			trusted: true,
		});
		expect(screen.queryByTestId("project-trust-banner")).toBeNull();
	});

	it("renders host-widget-dock only when desktop layout omits both chat and widgets blocks", () => {
		resetStores();
		useConnectionStore.setState({
			sessionId: "s-1",
			widgets: {
				"s-1:sync": { sessionId: "s-1", key: "sync", lines: ["50% Syncing"] },
			},
		});

		// On coding (has split_workspace), host-widget-dock stays hidden to avoid duplicates.
		const { rerender } = renderOverlay();
		expect(screen.queryByTestId("host-widget-dock")).toBeNull();

		// On chatless layout with no widgets block -> host-widget-dock renders!
		const chatless: DesktopLayoutDocument = {
			version: 1,
			id: "mod-only-w",
			name: "Mod Only",
			root: {
				type: "block",
				id: "only_mod",
				content: { mod: "media-preview" },
			},
		};
		act(() => {
			useDesktopLayoutStore.getState().registerLayouts([chatless]);
			useDesktopLayoutStore.getState().runCommand("layout.switch", { name: "mod-only-w" });
		});
		rerender(
			<ToastProvider>
				<HostSystemOverlay />
			</ToastProvider>,
		);
		expect(screen.getByTestId("host-widget-dock")).toBeTruthy();
		expect(screen.getByTestId("ext-widget-sync")).toBeTruthy();

		// When layout explicitly mounts a built-in "widgets" block -> host-widget-dock hides again!
		const withWidgetsBlock: DesktopLayoutDocument = {
			version: 1,
			id: "with-widgets",
			name: "With Widgets",
			root: {
				type: "row",
				id: "root",
				children: [
					{ type: "block", id: "media", size: { weight: 1 }, content: { mod: "media-preview" } },
					{ type: "block", id: "w", size: { px: 280 }, content: { builtin: "widgets" } },
				],
			},
		};
		act(() => {
			useDesktopLayoutStore.getState().registerLayouts([withWidgetsBlock]);
			useDesktopLayoutStore.getState().runCommand("layout.switch", { name: "with-widgets" });
		});
		rerender(
			<ToastProvider>
				<HostSystemOverlay />
			</ToastProvider>,
		);
		expect(screen.queryByTestId("host-widget-dock")).toBeNull();
	});

	it("surfaces fallback permissions and blocking dialogs for hidden attached sessions without duplicating visible slots", async () => {
		const request = resetStores();
		const dual: DesktopLayoutDocument = {
			version: 1,
			id: "dual-overlay",
			name: "Dual Overlay",
			root: {
				type: "row",
				id: "root",
				children: [
					{ type: "block", id: "slot_left", size: { weight: 1 }, content: { builtin: "session" } },
					{
						type: "block",
						id: "slot_right",
						size: { weight: 1 },
						hidden: true,
						content: { builtin: "session", sessionId: "s2" },
					},
				],
			},
		};
		act(() => {
			useDesktopLayoutStore.getState().registerLayouts([dual]);
			useDesktopLayoutStore.getState().runCommand("layout.switch", { name: "dual-overlay" });
		});

		await act(async () => {
			await useConnectionStore.getState().acquireSession("s1");
			await useConnectionStore.getState().acquireSession("s2");
		});

		// Permission on visible s1 must NOT appear in fallback dock.
		act(() => {
			applyStoreEvent({
				ev: "session.permission.request",
				seq: 1,
				data: {
					sessionId: "s1",
					requestId: "p-visible",
					toolName: "read",
					argsPreview: {},
					reason: "Read",
					timeoutMs: 10_000,
				},
			} as never);
		});

		renderOverlay();
		expect(screen.queryByTestId("host-permission-dock")).toBeNull();

		// Permission + dialog on hidden slot s2 MUST surface in HostSystemOverlay!
		act(() => {
			applyStoreEvent({
				ev: "session.permission.request",
				seq: 2,
				data: {
					sessionId: "s2",
					requestId: "p-hidden",
					toolName: "bash",
					argsPreview: { cmd: "pwd" },
					reason: "Run bash",
					timeoutMs: 10_000,
				},
			} as never);
			applyStoreEvent({
				ev: "session.ext.dialog",
				seq: 3,
				data: {
					sessionId: "s2",
					requestId: "dlg-hidden",
					kind: "confirm",
					confirm: { title: "Background confirm", message: "From s2" },
				},
			} as never);
		});

		expect(screen.getByTestId("host-permission-dock")).toBeTruthy();
		expect(screen.getAllByTestId("permission-card")).toHaveLength(1);
		expect(screen.getByTestId("ext-dialog-modal")).toBeTruthy();
		expect(screen.getByTestId("ext-dialog-session-badge")).toBeTruthy();

		// Unhiding slot_right hides the fallback dock because s2 now renders inline.
		act(() => {
			useDesktopLayoutStore.getState().runCommand("layout.toggle", { id: "slot_right", hidden: false });
		});
		expect(screen.queryByTestId("host-permission-dock")).toBeNull();

		// Dialog still answers cleanly to daemon.
		fireEvent.click(screen.getByTestId("ext-dialog-confirm-btn"));
		expect(request).toHaveBeenCalledWith("ext.dialog.respond", {
			requestId: "dlg-hidden",
			confirmed: true,
		});
	});
});
