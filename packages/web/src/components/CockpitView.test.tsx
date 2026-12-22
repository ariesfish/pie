/**
 * @vitest-environment jsdom
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../i18n/index";
import { CockpitView } from "./CockpitView";
import { useDaemonStore } from "../stores/daemon-store";
import { useSessionStore } from "../stores/session-store";
import { useShellUiStore } from "../stores/shell-ui-store";

describe("CockpitView streaming, tools, permissions, and Command-Dock controls", () => {
	const requestMock = vi.fn(async () => ({ settled: ["p1", "p2"], unknown: [] }));

	beforeEach(() => {
		vi.stubGlobal("React", React);
		requestMock.mockClear();
		useShellUiStore.setState({ expandReasoningByDefault: false });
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

	it("opens custom model and thinking popover pickers and dispatches selections cleanly", () => {
		useDaemonStore.setState({
			status: "connected",
			conn: { request: requestMock } as never,
			modelsByWorkspace: {
				"/ws/a": [
					{ provider: "anthropic", id: "claude-sonnet-4", name: "Claude Sonnet 4", contextWindow: 200000 },
					{ provider: "openai", id: "gpt-4.1", name: "GPT-4.1", contextWindow: 128000 },
				],
			},
		});
		render(<CockpitView />);

		// Model custom picker opens, displays provider-grouped options, and dispatches model.set.
		fireEvent.click(screen.getByTestId("dock-model-select"));
		expect(screen.getByTestId("dock-model-menu")).toBeTruthy();
		fireEvent.click(screen.getByTestId("dock-model-option-openai-gpt-4.1"));
		expect(screen.queryByTestId("dock-model-menu")).toBeNull();
		expect(requestMock).toHaveBeenCalledWith("model.set", {
			sessionId: "s-1",
			model: { provider: "openai", id: "gpt-4.1", name: "GPT-4.1", contextWindow: 128000 },
			persist: true,
		});

		// Thinking custom picker opens and dispatches thinking.set.
		fireEvent.click(screen.getByTestId("dock-thinking-select"));
		expect(screen.getByTestId("dock-thinking-menu")).toBeTruthy();
		fireEvent.click(screen.getByTestId("dock-thinking-option-high"));
		expect(screen.queryByTestId("dock-thinking-menu")).toBeNull();
		expect(requestMock).toHaveBeenCalledWith("thinking.set", {
			sessionId: "s-1",
			level: "high",
			persist: true,
		});
	});

	it("keeps streaming reasoning collapsed by default, respects settings toggle, and places live blocks at the bottom", () => {
		useSessionStore.setState({
			entries: [
				{
					id: "e-u1",
					parentId: null,
					timestamp: "2026-01-01T00:00:00.000Z",
					type: "message",
					message: { role: "user", content: "Check files" },
				},
				{
					id: "e-a1",
					parentId: "e-u1",
					timestamp: "2026-01-01T00:00:01.000Z",
					type: "message",
					message: {
						role: "assistant",
						content: [{ type: "text", text: "Earlier committed assistant turn" }],
					},
				},
			],
			isStreaming: true,
			streamingThinking: "Fresh turn 2 reasoning",
			streamingText: "Fresh turn 2 text",
			liveAssistantFallback: {
				role: "assistant",
				provider: "anthropic",
				model: "claude-sonnet-4",
				content: [{ type: "text", text: "Stale fallback must stay hidden during live stream" }],
			},
			activeTools: {
				t2: {
					toolCallId: "t2",
					toolName: "read",
					args: { path: "index.ts" },
					status: "running",
					startedAt: Date.now(),
					partialOutput: "",
				},
			},
		});

		const { container } = render(<CockpitView />);

		// Default is collapsed even while streaming.
		const reasoningBtn = screen.getByTestId("reasoning-block").querySelector("button")!;
		expect(reasoningBtn.getAttribute("aria-expanded")).toBe("false");
		expect(screen.queryByTestId("reasoning-body")).toBeNull();

		// Stale fallback must NOT render while live turn is active.
		expect(container.textContent).not.toContain("Stale fallback must stay hidden");

		// Live reasoning, streaming text, and running tool card all appear AFTER committed history.
		const fullText = container.textContent ?? "";
		const committedIdx = fullText.indexOf("Earlier committed assistant turn");
		const liveReasoningIdx = fullText.indexOf("Reasoning");
		const liveTextIdx = fullText.indexOf("Fresh turn 2 text");
		const liveToolIdx = fullText.indexOf("index.ts");
		expect(committedIdx).toBeGreaterThan(-1);
		expect(liveReasoningIdx).toBeGreaterThan(committedIdx);
		expect(liveTextIdx).toBeGreaterThan(liveReasoningIdx);
		expect(liveToolIdx).toBeGreaterThan(liveTextIdx);

		// Toggling the user setting to expanded opens non-manually-toggled reasoning blocks.
		act(() => {
			useShellUiStore.getState().setExpandReasoningByDefault(true);
		});
		expect(screen.getByTestId("reasoning-body").textContent).toContain("Fresh turn 2 reasoning");

		// Clicking toggles manually regardless of default setting.
		fireEvent.click(reasoningBtn);
		expect(screen.queryByTestId("reasoning-body")).toBeNull();
	});
});
