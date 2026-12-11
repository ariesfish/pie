/**
 * @vitest-environment jsdom
 */
import React from "react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "@/i18n/i18next";
import { ModFrame } from "./mod-frame";
import { useConnectionStore } from "@/stores/connection-store";
import { useDesktopLayoutStore } from "@/stores/desktop-layout-store";

describe("ModFrame sandbox, drag mask, and fault isolation", () => {
	beforeEach(() => {
		vi.stubGlobal("React", React);
		localStorage.clear();
		useDesktopLayoutStore.getState().resetForTests();
		useDesktopLayoutStore.getState().hydrate("/ws/mod-test");
		useDesktopLayoutStore.setState({
			mods: [
				{
					id: "todos",
					name: "Todos",
					tier: "project",
					readonly: false,
					entry: "index.html",
					permissions: ["read_fs"],
					networkAllowlist: [],
				},
			],
		});
		const fakeConn = {
			request: vi.fn(async (cmd: string) => {
				if (cmd === "ui.mod.ticket") {
					return {
						ticket: "mod-tkt-1",
						modId: "todos",
						entryUrlPath: "/pie-mod/mod-tkt-1/index.html",
						basePath: "/pie-mod/mod-tkt-1/",
						expiresAt: "2026-12-11T01:00:00Z",
						csp: "default-src 'none'",
					};
				}
				return {};
			}),
		};
		useConnectionStore.setState({
			conn: fakeConn as never,
			wsUrl: "ws://127.0.0.1:8760",
			status: "connected",
		});
	});

	afterEach(() => {
		cleanup();
		useConnectionStore.setState({ conn: null, wsUrl: null, status: "idle" });
	});

	it("mounts a strictly sandboxed iframe, toggles drag mask on split drag, and isolates Mod errors", async () => {
		render(<ModFrame modId="todos" nodeId="todos_pane" />);

		const iframe = await waitFor(() => {
			const el = document.querySelector('iframe[data-mod-id="todos"]') as HTMLIFrameElement | null;
			expect(el).toBeTruthy();
			return el!;
		});
		expect(iframe.getAttribute("sandbox")).toBe("allow-scripts");
		expect(iframe.getAttribute("referrerpolicy")).toBe("no-referrer");
		expect(iframe.getAttribute("src")).toBe(
			"http://127.0.0.1:8760/pie-mod/mod-tkt-1/index.html",
		);

		// Spoofed message from a foreign source is ignored.
		act(() => {
			window.dispatchEvent(
				new MessageEvent("message", {
					source: window,
					data: {
						channel: "pie-mod",
						v: 1,
						type: "error",
						message: "spoofed foreign error",
					},
				}),
			);
		});
		expect(screen.queryByTestId("mod-error-todos_pane")).toBeNull();

		// Dragging a split divider raises the transparent cross-iframe drag mask.
		expect(screen.queryByTestId("mod-drag-mask-todos_pane")).toBeNull();
		act(() => {
			useDesktopLayoutStore.getState().setDraggingSplit(true);
		});
		expect(screen.getByTestId("mod-drag-mask-todos_pane")).toBeTruthy();
		act(() => {
			useDesktopLayoutStore.getState().setDraggingSplit(false);
		});
		expect(screen.queryByTestId("mod-drag-mask-todos_pane")).toBeNull();

		// Uncaught error reported from the iframe isolates inside this ModFrame with a reload button.
		act(() => {
			window.dispatchEvent(
				new MessageEvent("message", {
					source: iframe.contentWindow,
					data: {
						channel: "pie-mod",
						v: 1,
						type: "error",
						message: "TypeError: boom in mod",
					},
				}),
			);
		});
		expect(screen.getByTestId("mod-error-todos_pane")).toBeTruthy();
		expect(screen.getByText(/boom in mod/)).toBeTruthy();
	});
});
