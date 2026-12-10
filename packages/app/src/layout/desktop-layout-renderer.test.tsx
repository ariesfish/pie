/**
 * @vitest-environment jsdom
 */
import React from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { Text } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	BUILTIN_BLOCK_KINDS,
	type BuiltinBlockKind,
	type DesktopLayoutDocument,
} from "@pie/protocol";

import "@/i18n/i18next";
import {
	clearBuiltinBlocksForTests,
	registerBuiltinBlocks,
	type BuiltinBlockProps,
} from "@/panels/panel-registry";
import { DesktopLayoutRenderer } from "./desktop-layout-renderer";
import { useDesktopLayoutStore } from "@/stores/desktop-layout-store";

vi.mock("react-native-gesture-handler", () => ({
	Gesture: {
		Pan: () => {
			const chain = {
				minDistance: () => chain,
				onBegin: () => chain,
				onUpdate: () => chain,
				onEnd: () => chain,
				onFinalize: () => chain,
			};
			return chain;
		},
	},
	GestureDetector: ({ children }: { children: React.ReactNode }) => children,
}));

function registerStubBlocks(): void {
	const map = Object.fromEntries(
		BUILTIN_BLOCK_KINDS.map((kind) => [
			kind,
			({ nodeId }: BuiltinBlockProps) => (
				<Text testID={`stub-${kind}`}>{`block:${kind}:${nodeId}`}</Text>
			),
		]),
	) as Record<BuiltinBlockKind, React.ComponentType<BuiltinBlockProps>>;
	registerBuiltinBlocks(map);
}

describe("DesktopLayoutRenderer", () => {
	beforeEach(() => {
		vi.stubGlobal("React", React);
		localStorage.clear();
		useDesktopLayoutStore.getState().resetForTests();
		useDesktopLayoutStore.getState().hydrate("/ws/test");
		registerStubBlocks();
	});

	afterEach(() => {
		cleanup();
		clearBuiltinBlocksForTests();
	});

	it("renders the default coding layout and toggles/selects stack children via the command bus", () => {
		render(<DesktopLayoutRenderer />);

		expect(screen.getByTestId("desktop-layout-coding")).toBeTruthy();
		expect(screen.getByTestId("stub-sidebar")).toBeTruthy();
		expect(screen.getByTestId("stub-workspace_header")).toBeTruthy();
		expect(screen.getByTestId("stub-split_workspace")).toBeTruthy();
		expect(screen.queryByTestId("stub-explorer_files")).toBeNull();

		act(() => {
			useDesktopLayoutStore.getState().runCommand("layout.toggle", { id: "inspector" });
		});
		expect(screen.getByTestId("stub-explorer_files")).toBeTruthy();

		act(() => {
			useDesktopLayoutStore
				.getState()
				.runCommand("layout.select", { stack: "inspector_stack", child: "history" });
		});
		expect(screen.queryByTestId("stub-explorer_files")).toBeNull();
		expect(screen.getByTestId("stub-explorer_history")).toBeTruthy();
	});

	it("dispatches layout keybindings (including floating toggles) and escapes back to coding on invalid overrides", () => {
		const custom: DesktopLayoutDocument = {
			version: 1,
			id: "assistant",
			name: "Assistant",
			appearance: {
				surface0: "#14161A",
				fontSize: 15,
			},
			keys: {
				"ctrl+shift+f": "layout.toggle:float_card",
			},
			root: {
				type: "column",
				id: "root",
				floating: [
					{
						id: "float_card",
						edge: "right",
						align: "end",
						content: { mod: "todos" },
					},
				],
				children: [
					{
						type: "block",
						id: "chat_only",
						size: { weight: 1 },
						content: { builtin: "session", sessionId: "s-1" },
					},
					{
						type: "block",
						id: "bottom_drawer",
						size: { px: 180 },
						min: 120,
						max: 320,
						resizable: true,
						content: { builtin: "files" },
					},
				],
			},
		};

		useDesktopLayoutStore.getState().registerLayouts([
			custom,
			{ version: 1, id: "bad", name: "", root: null } as unknown as DesktopLayoutDocument,
		]);
		useDesktopLayoutStore.getState().runCommand("layout.toggle", { id: "sidebar", hidden: true });
		useDesktopLayoutStore.getState().runCommand("layout.switch", { name: "assistant" });
		// Simulate an invalid layout error banner while on custom layout.
		useDesktopLayoutStore.getState().runCommand("layout.switch", { name: "missing-layout" });

		render(<DesktopLayoutRenderer />);
		expect(screen.getByTestId("desktop-layout-assistant")).toBeTruthy();
		expect(screen.getByTestId("layout-error-banner")).toBeTruthy();
		expect(screen.getByTestId("stub-session")).toBeTruthy();
		expect(screen.getByTestId("floating-float_card")).toBeTruthy();
		expect(screen.getByLabelText("Resize panel bottom_drawer")).toBeTruthy();

		// Layout keybinding toggles the floating Mod overlay.
		act(() => {
			window.dispatchEvent(
				new KeyboardEvent("keydown", {
					key: "f",
					ctrlKey: true,
					shiftKey: true,
					bubbles: true,
					cancelable: true,
				}),
			);
		});
		expect(screen.queryByTestId("floating-float_card")).toBeNull();

		// Escape shortcut unconditionally restores shipped coding layout and clears error banner.
		act(() => {
			window.dispatchEvent(
				new KeyboardEvent("keydown", {
					key: "Escape",
					ctrlKey: true,
					altKey: true,
					shiftKey: true,
					bubbles: true,
					cancelable: true,
				}),
			);
		});

		expect(screen.getByTestId("desktop-layout-coding")).toBeTruthy();
		expect(screen.queryByTestId("layout-error-banner")).toBeNull();
		expect(screen.getByTestId("stub-sidebar")).toBeTruthy();
		expect(screen.getByTestId("stub-split_workspace")).toBeTruthy();
	});
});
