/**
 * @vitest-environment jsdom
 */
import React from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n/i18next";
import { ToastProvider } from "@/contexts/toast-context";
import { useConnectionStore } from "@/stores/connection-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { Composer, type ComposerHandle } from "@/components/chat/composer";
import {
	MAX_COMPOSER_IMAGE_BYTES,
	MAX_COMPOSER_IMAGES,
	validateIncomingImageFiles,
} from "@/components/chat/composer/attach.traits";
import {
	applyFileMention,
	detectFileMention,
	filterWorkspaceFiles,
} from "@/components/chat/composer/file-mention-model";

vi.mock("react-native-reanimated", async () => {
	const { View } = await import("react-native");
	return {
		default: { View },
		FadeIn: { duration: () => ({}) },
		FadeOut: { duration: () => ({}) },
	};
});

vi.mock("@/components/markdown/renderer", () => ({
	MarkdownRenderer: ({ text }: { text: string }) => React.createElement("span", null, text),
}));

const compact = vi.hoisted(() => vi.fn(() => false));
vi.mock("@/constants/layout", () => ({
	useIsCompactFormFactor: compact,
	HEADER_INNER_HEIGHT: 44,
	HEADER_INNER_HEIGHT_MOBILE: 48,
	HEADER_TOP_PADDING_MOBILE: 0,
}));

describe("Composer multimodal attachments & @ file mentions (T-004)", () => {
	beforeEach(() => {
		vi.stubGlobal("React", React);
		compact.mockReturnValue(false);
	});

	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
	});

	it("expands one phone editor without losing the draft or sending on a return key", () => {
		compact.mockReturnValue(true);
		const sendPrompt = vi.fn();
		useConnectionStore.setState({ sessionId: "phone", streaming: false, widgets: {}, models: [], sendPrompt });
		render(<Composer />);
		const input = screen.getByRole("textbox") as HTMLTextAreaElement;
		expect(screen.queryByTestId("phone-agent-controls")).toBeNull();
		const send = screen.getByLabelText("Send");
		expect(send.getAttribute("aria-disabled")).toBe("true");
		fireEvent.focus(input);
		expect(screen.getByTestId("phone-agent-controls")).toBeTruthy();
		fireEvent.change(input, { target: { value: "看看改动" } });
		fireEvent.keyDown(input, { key: "Enter" });
		fireEvent.blur(input);
		expect(screen.getByRole("textbox")).toBe(input);
		expect(input.value).toBe("看看改动");
		expect(sendPrompt).not.toHaveBeenCalled();
	});

	it("adds a starter to the selected phone draft without overwriting or sending it", () => {
		compact.mockReturnValue(true);
		const sendPrompt = vi.fn();
		useConnectionStore.setState({ sessionId: "phone", streaming: false, widgets: {}, models: [], sendPrompt });
		const editor = React.createRef<ComposerHandle>();
		render(<Composer ref={editor} />);
		const input = screen.getByRole("textbox") as HTMLTextAreaElement;
		fireEvent.change(input, { target: { value: "Keep my notes" } });
		act(() => editor.current?.appendPrompt("Review changes"));
		expect(input.value).toBe("Keep my notes\nReview changes");
		expect(document.activeElement).toBe(input);
		expect(sendPrompt).not.toHaveBeenCalled();
	});

	it("keeps stop, steer and follow-up independent while the phone is streaming", async () => {
		compact.mockReturnValue(true);
		const abortRun = vi.fn();
		const sendPrompt = vi.fn().mockResolvedValue("rejected");
		useConnectionStore.setState({
			sessionId: "phone", streaming: true, widgets: {}, models: [], sendPrompt, abortRun,
		});
		render(<Composer />);
		expect(screen.queryByLabelText("Send")).toBeNull();
		const input = screen.getByRole("textbox") as HTMLTextAreaElement;
		fireEvent.change(input, { target: { value: "draft" } });
		await act(async () => {
			fireEvent.click(screen.getByLabelText("Steer now"));
			fireEvent.click(screen.getByLabelText("Follow up"));
			fireEvent.click(screen.getByLabelText("Stop run"));
		});
		expect(sendPrompt.mock.calls).toEqual([
			["draft", "steer", undefined, "phone"],
			["draft", "followUp", undefined, "phone"],
		]);
		expect(abortRun).toHaveBeenCalledWith("phone");
		expect(input.value).toBe("draft");
	});

	it("enforces image mime type, 5 MiB per-file limit, and 8-image message cap", () => {
		const res = validateIncomingImageFiles(
			[
				{ type: "image/png", size: 1024 },
				{ type: "image/jpeg", size: MAX_COMPOSER_IMAGE_BYTES + 1 },
				{ type: "application/pdf", size: 2048 },
				{ type: "image/webp", size: 2048 },
			],
			MAX_COMPOSER_IMAGES - 1,
		);
		expect(res.accepted).toHaveLength(1);
		expect(res.oversizedCount).toBe(1);
		expect(res.nonImageCount).toBe(1);
		expect(res.overLimitCount).toBe(1);
	});

	it("detects, ranks, and replaces @ workspace file mentions while ignoring email addresses", () => {
		expect(detectFileMention("user@example.com", 16)).toBeNull();
		expect(detectFileMention("check @app", 10)).toEqual({ start: 6, end: 10, query: "app" });
		expect(detectFileMention("@src/in", 7)).toEqual({ start: 0, end: 7, query: "src/in" });

		const ranked = filterWorkspaceFiles(
			["README.md", "src/app.ts", "packages/app/index.ts", "src/utils/apply.ts"],
			"app",
		);
		expect(ranked[0]).toBe("src/app.ts");
		expect(ranked).toContain("packages/app/index.ts");

		const applied = applyFileMention("check @app please", { start: 6, end: 10 }, "src/app.ts");
		expect(applied.nextText).toBe("check @src/app.ts please");
		expect(applied.nextCursor).toBe("check @src/app.ts ".length);
	});

	it("opens @ file mention popover from fs.list and inserts path on Enter without sending prompt", async () => {
		const request = vi.fn().mockImplementation(async (cmd: string, args?: { path?: string }) => {
			if (cmd === "fs.list") {
				if (!args?.path) {
					return {
						entries: [
							{ name: "README.md", path: "README.md", kind: "file" },
							{ name: "src", path: "src", kind: "dir" },
						],
					};
				}
				if (args.path === "src") {
					return {
						entries: [{ name: "app.ts", path: "src/app.ts", kind: "file" }],
					};
				}
			}
			return {};
		});
		const sendPrompt = vi.fn().mockResolvedValue("queued");
		useWorkspaceStore.setState({ workspaceId: "/ws/demo" });
		useConnectionStore.setState({
			conn: { request } as never,
			sessionId: "s-1",
			streaming: false,
			models: [],
			widgets: {},
			sendPrompt,
		});

		render(
			<ToastProvider>
				<Composer />
			</ToastProvider>,
		);

		const input = document.getElementById("pie-composer-input") as HTMLTextAreaElement;
		expect(input).toBeTruthy();

		await act(async () => {
			fireEvent.change(input, { target: { value: "review @app" } });
		});

		await waitFor(() => {
			expect(screen.getByTestId("composer-file-mention-menu")).toBeTruthy();
			expect(screen.getByText("src/app.ts")).toBeTruthy();
		});

		await act(async () => {
			fireEvent.keyDown(input, { key: "Enter" });
		});

		expect(sendPrompt).not.toHaveBeenCalled();
		expect(input.value).toBe("review @src/app.ts ");
		expect(screen.queryByTestId("composer-file-mention-menu")).toBeNull();
	});

	it("attaches pasted clipboard images and toasts oversized or non-image drops", async () => {
		const request = vi.fn().mockResolvedValue({ entries: [] });
		useWorkspaceStore.setState({ workspaceId: "/ws/demo" });
		useConnectionStore.setState({
			conn: { request } as never,
			sessionId: "s-1",
			streaming: false,
			models: [],
			widgets: {},
		});

		render(
			<ToastProvider>
				<Composer />
			</ToastProvider>,
		);

		const input = document.getElementById("pie-composer-input") as HTMLTextAreaElement;
		const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
		const pngFile = new File([pngBytes], "clip.png", { type: "image/png" });

		await act(async () => {
			const pasteEvent = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
			Object.defineProperty(pasteEvent, "clipboardData", {
				value: { files: [pngFile], items: [] },
			});
			input.dispatchEvent(pasteEvent);
		});

		await waitFor(() => {
			expect(screen.getByTestId("composer-attach-strip")).toBeTruthy();
			expect(screen.getByTestId("composer-attach-thumb-0")).toBeTruthy();
		});

		// Dropping a non-image file triggers localized guidance toast.
		const card = document.getElementById("pie-composer-card") as HTMLElement;
		const pdfFile = new File(["%PDF-1.4"], "notes.pdf", { type: "application/pdf" });
		await act(async () => {
			const dropEvent = new Event("drop", { bubbles: true, cancelable: true }) as DragEvent;
			Object.defineProperty(dropEvent, "dataTransfer", {
				value: { files: [pdfFile], types: ["Files"] },
			});
			card.dispatchEvent(dropEvent);
		});

		await waitFor(() => {
			expect(screen.getByTestId("composer-attach-toast")).toBeTruthy();
		});
	});
});
