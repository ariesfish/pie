/**
 * @vitest-environment jsdom
 */
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../i18n/index";
import { CockpitView } from "./CockpitView";
import { useDaemonStore } from "../stores/daemon-store";
import { useSessionStore } from "../stores/session-store";

describe("CockpitView streaming, tools, permissions, and Command-Dock controls", () => {
	const requestMock = vi.fn(async () => ({ settled: ["p1", "p2"], unknown: [] }));

	beforeEach(() => {
		vi.stubGlobal("React", React);
		requestMock.mockClear();
		useDaemonStore.setState({
			status: "connected",
			conn: { request: requestMock } as never,
			modelsByWorkspace: {
				"/ws/a": [{ provider: "anthropic", id: "claude-sonnet-4" }],
			},
		});
		useSessionStore.getState().reset();
		useSessionStore.setState({
			activeSessionId: "s-1",
			activeWorkspaceId: "/ws/a",
			isStreaming: true,
			streamingThinking: "Inspecting auth middleware first.",
			streamingText: "Here is the fix:\n\n```ts\nconst ok = true;\n```",
			queues: { steering: ["Keep diff minimal"], followUp: ["Run vitest after"] },
			contextUsage: { tokens: 42000, contextWindow: 100000, percent: 42 },
			activeTools: {
				t1: {
					toolCallId: "t1",
					toolName: "bash",
					args: { command: "npm test" },
					status: "running",
					startedAt: Date.now(),
					partialOutput: "PASS 12/12",
				},
			},
			permissions: [
				{
					sessionId: "s-1",
					requestId: "p1",
					toolName: "bash",
					argsPreview: { command: "rm -rf dist" },
					reason: "Destructive command",
					timeoutMs: 60000,
				},
				{
					sessionId: "s-1",
					requestId: "p2",
					toolName: "write",
					argsPreview: { path: "a.ts" },
					reason: "Write file",
					timeoutMs: 60000,
				},
			],
		});
	});

	afterEach(() => {
		cleanup();
	});

	it("renders reasoning, tool cards, batch permissions, queue viewer, and explicit Stop/Steer/Follow-up", async () => {
		render(<CockpitView />);

		expect(screen.getByTestId("reasoning-block")).toBeTruthy();
		expect(screen.getByTestId("tool-card-bash")).toBeTruthy();
		expect(screen.getByTestId("perm-batch-bar")).toBeTruthy();
		expect(screen.getByTestId("dock-queue")).toBeTruthy();
		expect(screen.getByTestId("dock-ctx-meter").textContent).toContain("42%");

		// While streaming, explicit Stop / Steer / Follow-up replace Send,
		// and plain Enter does not auto-send.
		const input = screen.getByTestId("dock-input");
		fireEvent.change(input, { target: { value: "Focus on unit tests" } });
		fireEvent.keyDown(input, { key: "Enter" });
		expect(requestMock).not.toHaveBeenCalled();

		// Clicking Follow-up explicitly invokes session.followUp.
		fireEvent.click(screen.getByTestId("dock-followup-btn"));
		expect(requestMock).toHaveBeenCalledWith("session.followUp", {
			sessionId: "s-1",
			message: "Focus on unit tests",
			images: undefined,
		});

		// Clicking Stop invokes session.abort.
		fireEvent.click(screen.getByTestId("dock-stop-btn"));
		expect(requestMock).toHaveBeenCalledWith("session.abort", { sessionId: "s-1" });

		// Clicking Allow All invokes permission.respondMany.
		fireEvent.click(screen.getByTestId("perm-allow-all"));
		expect(requestMock).toHaveBeenCalledWith("permission.respondMany", {
			requestIds: ["p1", "p2"],
			decision: "allow",
		});
	});
});
