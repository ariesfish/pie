/**
 * @vitest-environment jsdom
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DesktopLayoutDocument } from "@pie/protocol";

import "@/i18n/i18next";
import {
	applyStoreEvent,
	resetSessionPoolForTests,
	useConnectionStore,
} from "@/stores/connection-store";
import { useDesktopLayoutStore } from "@/stores/desktop-layout-store";
import { useSessionListStore } from "@/stores/session-list-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { SessionSlotView } from "./session-slot-view";

vi.mock("@/components/markdown/renderer", () => ({
	MarkdownRenderer: ({ text }: { text: string }) => React.createElement("span", null, text),
}));

vi.mock("@/components/chat/chat-list", () => ({
	ChatList: ({ sessionId }: { sessionId?: string | null }) => {
		const delta = useConnectionStore((s) => {
			const sid = sessionId ?? s.sessionId;
			if (!sid) return "";
			if (sid === s.sessionId) return s.deltaText;
			return s.sessionsById[sid]?.deltaText ?? "";
		});
		const perms = useConnectionStore((s) => {
			const sid = sessionId ?? s.sessionId;
			if (!sid) return 0;
			if (sid === s.sessionId) return s.permissions.length;
			return s.sessionsById[sid]?.permissions.length ?? 0;
		});
		return React.createElement(
			"div",
			{ "data-testid": `mock-chat-${sessionId ?? "none"}` },
			`${sessionId ?? "none"}|delta:${delta}|perms:${perms}`,
		);
	},
}));

vi.mock("@/components/chat/composer", () => ({
	Composer: ({
		sessionId,
		slotId,
		onInteract,
	}: {
		sessionId?: string | null;
		slotId?: string;
		onInteract?: () => void;
	}) =>
		React.createElement(
			"div",
			{ "data-testid": `mock-composer-${slotId ?? "default"}` },
			React.createElement("input", {
				id: slotId ? `pie-composer-input-${slotId}` : "pie-composer-input",
				"data-session-id": sessionId ?? "",
				onFocus: onInteract,
			}),
			React.createElement(
				"button",
				{
					"data-testid": `mock-send-${slotId ?? "default"}`,
					onClick: () =>
						void useConnectionStore
							.getState()
							.sendPrompt(`msg-for-${sessionId}`, "auto", undefined, sessionId),
				},
				"send",
			),
		),
}));

function makeDualLayout(): DesktopLayoutDocument {
	return {
		version: 1,
		id: "dual-session",
		name: "Dual Sessions",
		root: {
			type: "row",
			id: "root",
			children: [
				{ type: "block", id: "session_left", size: { weight: 1 }, content: { builtin: "session" } },
				{ type: "block", id: "session_right", size: { weight: 1 }, content: { builtin: "session" } },
			],
		},
	};
}

function makeSingleLayout(): DesktopLayoutDocument {
	return {
		version: 1,
		id: "assistant",
		name: "Assistant",
		root: {
			type: "block",
			id: "chat",
			content: { builtin: "session" },
		},
	};
}

function resetStores(request = vi.fn().mockResolvedValue({ disposition: "queued" })) {
	localStorage.clear();
	resetSessionPoolForTests();
	useDesktopLayoutStore.getState().resetForTests();
	useDesktopLayoutStore.getState().hydrate("/ws/demo");
	useWorkspaceStore.setState({ workspaceId: "/ws/demo" });
	useSessionListStore.setState({
		sessions: [
			{
				sessionId: "s1",
				workspaceId: "/ws/demo",
				path: "/tmp/s1.jsonl",
				name: "Backend API",
				firstMessage: "Design API",
				messageCount: 2,
				created: "2026-12-13T10:00:00Z",
				modified: "2026-12-13T10:05:00Z",
				open: true,
			},
			{
				sessionId: "s2",
				workspaceId: "/ws/demo",
				path: "/tmp/s2.jsonl",
				name: "Frontend Polish",
				firstMessage: "Refine layout",
				messageCount: 3,
				created: "2026-12-13T10:01:00Z",
				modified: "2026-12-13T10:06:00Z",
				open: true,
			},
		],
	});
	useConnectionStore.setState({
		conn: { request } as never,
		sessionId: "s1",
		sessionsById: {},
		revision: 0,
		olderHistory: { hasMore: false, cursor: null, loading: false },
		deltaText: "",
		deltaKind: null,
		streaming: false,
		queue: { steering: [], followUp: [] },
		usage: null,
		toolCalls: {},
		widgets: {},
		timeline: [],
		permissions: [],
		permissionSelection: [],
		dialogs: [],
		extStatuses: {},
		extTitle: null,
		lastNotify: null,
		pendingEditorText: null,
		error: null,
	});
	return request;
}

describe("SessionSlotView (feature-multi-session-layouts/T-003)", () => {
	beforeEach(() => {
		vi.stubGlobal("React", React);
	});

	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
	});

	it("renders zero extra slot header chrome in single-session layouts", () => {
		resetStores();
		const single = makeSingleLayout();
		useDesktopLayoutStore.getState().registerLayouts([single]);
		useDesktopLayoutStore.getState().runCommand("layout.switch", { name: "assistant" });

		render(<SessionSlotView nodeId="chat" />);
		expect(screen.getByTestId("builtin-session-host")).toBeTruthy();
		expect(screen.queryByTestId("session-slot-header-chat")).toBeNull();
		expect(document.getElementById("pie-composer-input")).toBeTruthy();
	});

	it("renders independent dual slots, binds second session without detaching first, and isolates live deltas & prompts", async () => {
		const request = resetStores(
			vi.fn().mockImplementation(async (cmd: string) => {
				if (cmd === "session.create") return { sessionId: "s3" };
				if (cmd === "session.prompt") return { disposition: "queued" };
				if (cmd === "session.list") return { sessions: useSessionListStore.getState().sessions };
				return {};
			}),
		);
		const dual = makeDualLayout();
		useDesktopLayoutStore.getState().registerLayouts([dual]);
		useDesktopLayoutStore.getState().runCommand("layout.switch", { name: "dual-session" });

		render(
			<div>
				<SessionSlotView nodeId="session_left" />
				<SessionSlotView nodeId="session_right" />
			</div>,
		);

		// Left slot shows primary focused session s1; right slot starts in calm unbound picker.
		expect(screen.getByTestId("session-slot-header-session_left")).toBeTruthy();
		expect(screen.getByTestId("session-slot-header-session_right")).toBeTruthy();
		expect(screen.getByTestId("mock-chat-s1")).toBeTruthy();
		expect(screen.getByTestId("session-slot-picker-session_right")).toBeTruthy();

		// Pick existing session s2 in right slot -> pins left slot to s1 and binds right slot to s2.
		await act(async () => {
			fireEvent.click(screen.getByTestId("session-slot-pick-session_right-s2"));
		});

		expect(useDesktopLayoutStore.getState().getActiveInteraction().sessionSlots).toEqual({
			session_left: "s1",
			session_right: "s2",
		});
		expect(screen.getByTestId("mock-chat-s1")).toBeTruthy();
		expect(screen.getByTestId("mock-chat-s2")).toBeTruthy();

		// Both composers have distinct DOM input IDs.
		expect(document.getElementById("pie-composer-input-slot-session_left")).toBeTruthy();
		expect(document.getElementById("pie-composer-input-slot-session_right")).toBeTruthy();

		// Zero detaches happened when binding s2 alongside s1.
		expect(request.mock.calls.filter(([cmd]) => cmd === "session.detach")).toEqual([]);

		// Concurrent live deltas & permissions route independently with zero cross-talk.
		act(() => {
			applyStoreEvent({
				ev: "session.partial.delta",
				seq: 1,
				data: { sessionId: "s1", delta: "LEFT_DELTA", kind: "text" },
			} as never);
			applyStoreEvent({
				ev: "session.partial.delta",
				seq: 2,
				data: { sessionId: "s2", delta: "RIGHT_DELTA", kind: "text" },
			} as never);
			applyStoreEvent({
				ev: "session.permission.request",
				seq: 3,
				data: {
					sessionId: "s1",
					requestId: "p-left",
					toolName: "bash",
					argsPreview: {},
					reason: "Test",
					timeoutMs: 10_000,
				},
			} as never);
		});

		expect(screen.getByTestId("mock-chat-s1").textContent).toBe("s1|delta:LEFT_DELTA|perms:1");
		expect(screen.getByTestId("mock-chat-s2").textContent).toBe("s2|delta:RIGHT_DELTA|perms:0");
		expect(screen.getByTestId("session-slot-perm-session_left")).toBeTruthy();
		expect(screen.queryByTestId("session-slot-perm-session_right")).toBeNull();

		// Sending from left slot targets s1 even while s2 is focused.
		await act(async () => {
			fireEvent.click(screen.getByTestId("mock-send-slot-session_left"));
		});
		expect(request).toHaveBeenCalledWith("session.prompt", {
			sessionId: "s1",
			message: "msg-for-s1",
			images: undefined,
			delivery: "auto",
		});

		// Creating a brand-new session inside right slot via header '+' creates s3 without detaching s1.
		await act(async () => {
			fireEvent.click(screen.getByTestId("session-slot-new-session_right"));
		});
		expect(useDesktopLayoutStore.getState().getActiveInteraction().sessionSlots).toEqual({
			session_left: "s1",
			session_right: "s3",
		});
		expect(screen.getByTestId("mock-chat-s1")).toBeTruthy();
		expect(screen.getByTestId("mock-chat-s3")).toBeTruthy();
	});
});
