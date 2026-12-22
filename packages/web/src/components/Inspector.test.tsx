/**
 * @vitest-environment jsdom
 */
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../i18n/index";
import { GitInspectorPanel } from "./Inspector";
import { useDaemonStore } from "../stores/daemon-store";

describe("GitInspectorPanel multi-repo (2-level scan) view", () => {
	const requestMock = vi.fn();

	beforeEach(() => {
		vi.stubGlobal("React", React);
		requestMock.mockReset();
		useDaemonStore.setState({
			status: "connected",
			conn: { request: requestMock } as never,
			activeWorkspaceId: "/ws/umbrella",
			activeWorkspaceName: "umbrella",
		});
	});

	afterEach(() => {
		cleanup();
	});

	it("groups nested depth-1/depth-2 repos, expands dirty repos by default, and dispatches scoped diffs", async () => {
		requestMock.mockResolvedValue({
			repoRoot: "/ws/umbrella",
			branch: null,
			upstream: null,
			repos: [
				{
					relativePath: "clean-lib",
					repoRoot: "/ws/umbrella/clean-lib",
					branch: "main",
					upstream: null,
					entryCount: 0,
				},
				{
					relativePath: "services/api-repo",
					repoRoot: "/ws/umbrella/services/api-repo",
					branch: "feat/api",
					upstream: null,
					entryCount: 1,
				},
			],
			entries: [
				{
					path: "services/api-repo/src/index.ts",
					repoPath: "services/api-repo",
					index: " ",
					worktree: "M",
					untracked: false,
				},
			],
		});

		const onOpenChanges = vi.fn();
		render(<GitInspectorPanel onOpenChanges={onOpenChanges} />);

		await waitFor(() => {
			expect(screen.getByTestId("git-repo-services/api-repo")).toBeTruthy();
		});
		expect(screen.getByTestId("git-repo-clean-lib")).toBeTruthy();

		// Dirty repo is expanded by default and strips the repo prefix in the row display.
		const fileBtn = screen.getByTestId("git-entry-services/api-repo/src/index.ts");
		expect(fileBtn.textContent).toContain("src/index.ts");

		// Clicking a nested file opens ChangesView with the full workspace-relative path.
		fireEvent.click(fileBtn);
		expect(onOpenChanges).toHaveBeenCalledWith(
			"/ws/umbrella",
			"umbrella",
			"services/api-repo/src/index.ts",
		);

		// Clicking the per-repo diff button opens ChangesView scoped to that repo.
		fireEvent.click(screen.getByTestId("git-repo-diff-services/api-repo"));
		expect(onOpenChanges).toHaveBeenCalledWith("/ws/umbrella", "umbrella", "services/api-repo");

		// Clicking View All opens ChangesView across all discovered repos.
		fireEvent.click(screen.getByTestId("git-view-all-diff"));
		expect(onOpenChanges).toHaveBeenCalledWith("/ws/umbrella", "umbrella");
	});
});
