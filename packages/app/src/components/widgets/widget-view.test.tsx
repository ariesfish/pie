/**
 * @vitest-environment jsdom
 */
import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "@/i18n/i18next";
import {
	decomposeWidgetLines,
	splitWidgetsByPlacement,
} from "@/components/widgets/widget-model";
import { WidgetView, WidgetsPanel } from "@/components/widgets/widget-view";
import { useConnectionStore } from "@/stores/connection-store";

vi.mock("@/components/markdown/renderer", () => ({
	MarkdownRenderer: ({ text }: { text: string }) => React.createElement("span", null, text),
}));

describe("Extension Widget model & view (T-003)", () => {
	beforeEach(() => {
		vi.stubGlobal("React", React);
	});

	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
	});

	it("decomposes progress bars, checklists, consecutive key:value metric chips, and markdown", () => {
		const lines = [
			"[75%] Indexing repository",
			"Files: 12 / 16",
			"Elapsed: 4.2s",
			"- [x] Scan workspace",
			"- [ ] Build symbols",
			"Visit https://example.com for docs",
		];
		const parsed = decomposeWidgetLines(lines);
		expect(parsed.progress).toEqual({
			ratio: 0.75,
			percent: 75,
			label: "Indexing repository",
		});
		expect(parsed.chunks).toEqual([
			{
				kind: "metrics",
				items: [
					{ label: "Files", value: "12 / 16" },
					{ label: "Elapsed", value: "4.2s" },
				],
			},
			{
				kind: "plan",
				rows: [
					{ text: "Scan workspace", done: true },
					{ text: "Build symbols", done: false },
				],
			},
			{ kind: "md", text: "Visit https://example.com for docs" },
		]);
		expect(parsed.summaryText).toBe("75% · Indexing repository");
	});

	it("splits widgets by placement (aboveEditor default vs belowEditor)", () => {
		const { aboveEditor, belowEditor } = splitWidgetsByPlacement([
			{ sessionId: "s-1", key: "build", lines: ["50%"] },
			{ sessionId: "s-1", key: "footer", lines: ["Ready"], placement: "belowEditor" },
			{ sessionId: "s-1", key: "plan", lines: ["- [ ] Ship"], placement: "aboveEditor" },
		]);
		expect(aboveEditor.map((w) => w.key)).toEqual(["build", "plan"]);
		expect(belowEditor.map((w) => w.key)).toEqual(["footer"]);
	});

	it("renders structured chunks cleanly without raw placement text and collapses/expands on toggle", () => {
		render(
			<WidgetView
				widget={{
					sessionId: "s-1",
					key: "release",
					placement: "aboveEditor",
					lines: [
						"Build: 60%",
						"Branch: main",
						"Checks: 112/112",
						"- [x] Typecheck",
						"- [ ] Tag",
					],
				}}
			/>,
		);

		expect(screen.getByTestId("ext-widget-release")).toBeTruthy();
		expect(screen.getByTestId("ext-widget-progress-release")).toBeTruthy();
		expect(screen.getByTestId("ext-widget-metrics-release")).toBeTruthy();
		expect(screen.getByTestId("ext-widget-plan-release")).toBeTruthy();
		// Raw placement string must never leak into rendered text.
		expect(screen.queryByText("aboveEditor")).toBeNull();

		fireEvent.click(screen.getByTestId("ext-widget-toggle-release"));
		expect(screen.queryByTestId("ext-widget-body-release")).toBeNull();
		expect(screen.getByText("60% · Build")).toBeTruthy();

		fireEvent.click(screen.getByTestId("ext-widget-toggle-release"));
		expect(screen.getByTestId("ext-widget-body-release")).toBeTruthy();
	});

	it("renders active-session widgets inside the built-in WidgetsPanel block", () => {
		useConnectionStore.setState({
			sessionId: "s-1",
			widgets: {
				"s-1:idx": { sessionId: "s-1", key: "idx", lines: ["40% Indexing"] },
				"s-2:other": { sessionId: "s-2", key: "other", lines: ["90% Other"] },
			},
		});
		render(<WidgetsPanel />);
		expect(screen.getByTestId("builtin-widgets-panel")).toBeTruthy();
		expect(screen.getByTestId("ext-widget-idx")).toBeTruthy();
		expect(screen.queryByTestId("ext-widget-other")).toBeNull();
	});
});
