import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Columns2, RefreshCw, Rows3 } from "lucide-react";
import type { GitDiffFile } from "@pie/protocol";

import {
	buildSplitRows,
	collapseUnchangedRows,
	computeInlineDiff,
	parseUnifiedPatch,
	type DiffLine,
	type InlineSpan,
} from "../lib/diff-model";
import { subscribeDaemonEvents, useDaemonStore } from "../stores/daemon-store";

export interface ChangesViewProps {
	workspaceId: string;
	diffPath?: string;
}

function renderInlineSpans(spans: InlineSpan[] | undefined, fallback: string, cls: string) {
	if (!spans || spans.length === 0) return fallback;
	return spans.map((sp, i) =>
		sp.changed ? (
			<mark key={i} className={cls}>
				{sp.text}
			</mark>
		) : (
			<span key={i}>{sp.text}</span>
		),
	);
}

/** Precompute intra-line word highlight spans for consecutive del/add pairs in unified mode. */
function buildUnifiedInlineSpans(lines: DiffLine[]): Map<number, InlineSpan[]> {
	const map = new Map<number, InlineSpan[]>();
	let i = 0;
	while (i < lines.length) {
		if (lines[i]!.kind !== "del") {
			i += 1;
			continue;
		}
		const delStart = i;
		while (i < lines.length && lines[i]!.kind === "del") i += 1;
		const addStart = i;
		while (i < lines.length && lines[i]!.kind === "add") i += 1;
		const pairs = Math.min(addStart - delStart, i - addStart);
		for (let k = 0; k < pairs; k += 1) {
			const { oldSpans, newSpans } = computeInlineDiff(
				lines[delStart + k]!.text,
				lines[addStart + k]!.text,
			);
			map.set(delStart + k, oldSpans);
			map.set(addStart + k, newSpans);
		}
	}
	return map;
}

export function ChangesView({ workspaceId, diffPath }: ChangesViewProps) {
	const { t } = useTranslation();
	const conn = useDaemonStore((s) => s.conn);
	const [mode, setMode] = useState<"unified" | "split">("unified");
	const [files, setFiles] = useState<GitDiffFile[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [expandedFolds, setExpandedFolds] = useState<Record<string, boolean>>({});

	const loadDiff = useCallback(async () => {
		if (!conn) return;
		setLoading(true);
		setError(null);
		try {
			// Fetch working-tree diff (incl. untracked) and staged diff in parallel so
			// both unstaged edits and staged-only files always render cleanly.
			const [unstagedRes, stagedRes] = await Promise.all([
				conn.request("git.diff", {
					workspaceId,
					path: diffPath,
					staged: false,
					includeUntracked: true,
				}),
				conn.request("git.diff", {
					workspaceId,
					path: diffPath,
					staged: true,
					includeUntracked: false,
				}),
			]);
			const byPath = new Map<string, GitDiffFile>();
			for (const f of unstagedRes.files) byPath.set(f.path, f);
			for (const f of stagedRes.files) {
				if (!byPath.has(f.path)) byPath.set(f.path, f);
			}
			setFiles([...byPath.values()]);
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setLoading(false);
		}
	}, [conn, workspaceId, diffPath]);

	useEffect(() => {
		void loadDiff();
	}, [loadDiff]);

	useEffect(() => {
		return subscribeDaemonEvents((ev) => {
			if (ev.ev === "workspace.fs.changed" && ev.data.workspaceId === workspaceId) {
				void loadDiff();
			}
		});
	}, [workspaceId, loadDiff]);

	return (
		<div className="diff-tab-wrap" data-testid="changes-diff-view">
			<div className="sub-toolbar">
				<div className="sub-toolbar-left">
					<span className="sub-path mono">{diffPath ?? t("inspector.git.viewAllDiff")}</span>
				</div>
				<div className="sub-toolbar-right">
					<div className="seg-track seg-track-inline" role="group" aria-label="Diff view mode">
						<button
							type="button"
							className={`seg-btn${mode === "unified" ? " active" : ""}`}
							aria-pressed={mode === "unified"}
							data-testid="diff-mode-unified"
							onClick={() => setMode("unified")}
						>
							<Rows3 size={13} strokeWidth={1.7} aria-hidden="true" />
							<span>{t("diff.unified")}</span>
						</button>
						<button
							type="button"
							className={`seg-btn${mode === "split" ? " active" : ""}`}
							aria-pressed={mode === "split"}
							data-testid="diff-mode-split"
							onClick={() => setMode("split")}
						>
							<Columns2 size={13} strokeWidth={1.7} aria-hidden="true" />
							<span>{t("diff.split")}</span>
						</button>
					</div>
					<button
						type="button"
						className="mini-btn"
						aria-label={t("inspector.refresh")}
						onClick={() => void loadDiff()}
					>
						<RefreshCw size={12} />
					</button>
				</div>
			</div>

			{error ? (
				<div className="error-inline" role="alert" style={{ margin: 14 }}>
					{error}
				</div>
			) : null}

			{loading ? (
				<div className="stream-empty">{t("diff.loading")}</div>
			) : files.length === 0 ? (
				<div className="stream-empty">{t("diff.empty")}</div>
			) : (
				<div className="diff-scroll">
					{files.map((file) => {
						const parsed = parseUnifiedPatch(file.patch);
						return (
							<section
								key={file.path}
								className="diff-file-card"
								data-testid={`diff-file-${file.path}`}
							>
								<div className="diff-file-head mono">
									<span>
										{file.origPath ? `${file.origPath} → ${file.path}` : file.path}
									</span>
									<span className="sub-toolbar-right">
										<span className="chip neutral">{file.change}</span>
										<span className="chip ok">+{parsed.additions}</span>
										<span className="chip bad">-{parsed.deletions}</span>
									</span>
								</div>

								{file.binary ? (
									<div className="side-empty">{t("diff.binary")}</div>
								) : (
									parsed.hunks.map((hunk, hIdx) => {
										const collapsed = collapseUnchangedRows(hunk.lines, 3);

										if (mode === "split") {
											return (
												<div key={hIdx}>
													<div className="diff-hunk-head mono">{hunk.header}</div>
													{(() => {
														const blocks: Array<
															| { kind: "lines"; lines: DiffLine[]; key: string }
															| { kind: "fold"; lines: DiffLine[]; key: string }
														> = [];
														let acc: DiffLine[] = [];
														const flush = (idx: number) => {
															if (acc.length > 0) {
																blocks.push({ kind: "lines", lines: acc, key: `b-${idx}` });
																acc = [];
															}
														};
														collapsed.forEach((item, idx) => {
															if (item.type === "row") {
																acc.push(item.row);
															} else {
																const foldKey = `${file.path}:${hIdx}:${item.id}`;
																if (expandedFolds[foldKey]) {
																	acc.push(...item.lines);
																} else {
																	flush(idx);
																	blocks.push({ kind: "fold", lines: item.lines, key: foldKey });
																}
															}
														});
														flush(collapsed.length);

														return blocks.map((block) => {
															if (block.kind === "fold") {
																return (
																	<button
																		key={block.key}
																		type="button"
																		className="diff-fold-btn mono"
																		onClick={() =>
																			setExpandedFolds((prev) => ({
																				...prev,
																				[block.key]: true,
																			}))
																		}
																	>
																		{t("diff.expandLines", { count: block.lines.length })}
																	</button>
																);
															}
															const splitRows = buildSplitRows(block.lines);
															return (
																<div key={block.key} className="diff-split-grid mono">
																	{splitRows.map((row, rIdx) => (
																		<div key={rIdx} style={{ display: "contents" }}>
																			<div
																				className={`diff-split-cell${row.left?.kind === "del" ? " diff-row-del" : ""}`}
																			>
																				<span className="diff-ln">{row.left?.oldLine ?? ""}</span>
																				<span className="diff-sign">
																					{row.left?.kind === "del" ? "-" : " "}
																				</span>
																				<span>
																					{row.left
																						? renderInlineSpans(
																								row.leftSpans,
																								row.left.text,
																								"diff-inline-del",
																							)
																						: ""}
																				</span>
																			</div>
																			<div
																				className={`diff-split-cell${row.right?.kind === "add" ? " diff-row-add" : ""}`}
																			>
																				<span className="diff-ln">{row.right?.newLine ?? ""}</span>
																				<span className="diff-sign">
																					{row.right?.kind === "add" ? "+" : " "}
																				</span>
																				<span>
																					{row.right
																						? renderInlineSpans(
																								row.rightSpans,
																								row.right.text,
																								"diff-inline-add",
																							)
																						: ""}
																				</span>
																			</div>
																		</div>
																	))}
																</div>
															);
														});
													})()}
												</div>
											);
										}

										const inlineSpans = buildUnifiedInlineSpans(hunk.lines);
										return (
											<div key={hIdx}>
												<div className="diff-hunk-head mono">{hunk.header}</div>
												<table className="diff-table mono">
													<tbody>
														{collapsed.map((item) => {
															if (item.type === "fold") {
																const foldKey = `${file.path}:${hIdx}:${item.id}`;
																if (!expandedFolds[foldKey]) {
																	return (
																		<tr key={foldKey}>
																			<td colSpan={4} style={{ padding: 0 }}>
																				<button
																					type="button"
																					className="diff-fold-btn mono"
																					onClick={() =>
																						setExpandedFolds((prev) => ({
																							...prev,
																							[foldKey]: true,
																						}))
																					}
																				>
																					{t("diff.expandLines", { count: item.lines.length })}
																				</button>
																			</td>
																		</tr>
																	);
																}
																return item.lines.map((ln, i) => (
																	<tr key={`${foldKey}-${i}`}>
																		<td className="diff-ln">{ln.oldLine ?? ""}</td>
																		<td className="diff-ln">{ln.newLine ?? ""}</td>
																		<td className="diff-sign"> </td>
																		<td>{ln.text}</td>
																	</tr>
																));
															}

															const ln = item.row;
															const spans = inlineSpans.get(item.index);
															const rowClass =
																ln.kind === "add"
																	? "diff-row-add"
																	: ln.kind === "del"
																		? "diff-row-del"
																		: "";
															return (
																<tr key={`${hIdx}-${item.index}`} className={rowClass}>
																	<td className="diff-ln">{ln.oldLine ?? ""}</td>
																	<td className="diff-ln">{ln.newLine ?? ""}</td>
																	<td className="diff-sign">
																		{ln.kind === "add" ? "+" : ln.kind === "del" ? "-" : " "}
																	</td>
																	<td>
																		{ln.kind === "add"
																			? renderInlineSpans(spans, ln.text, "diff-inline-add")
																			: ln.kind === "del"
																				? renderInlineSpans(spans, ln.text, "diff-inline-del")
																				: ln.text}
																	</td>
																</tr>
															);
														})}
													</tbody>
												</table>
											</div>
										);
									})
								)}
							</section>
						);
					})}
				</div>
			)}
		</div>
	);
}
