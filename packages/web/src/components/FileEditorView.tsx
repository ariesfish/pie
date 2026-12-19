import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Eye, Pencil, RefreshCw, Save } from "lucide-react";
import { Compartment, EditorState } from "@codemirror/state";
import { EditorView, highlightActiveLine, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { LanguageSupport, syntaxHighlighting } from "@codemirror/language";
import {
	createCodeMirrorHighlightStyle,
	darkHighlightColors,
	getLanguageForFile,
	lightHighlightColors,
} from "@getpaseo/highlight";

import {
	createInitialFileEditorState,
	reduceFileEditorState,
} from "../lib/file-cas";
import { renderMarkdown } from "../lib/markdown";
import { subscribeDaemonEvents, useDaemonStore } from "../stores/daemon-store";
import { useShellUiStore } from "../stores/shell-ui-store";
import { getThemeMeta } from "../styles/themes";

export interface FileEditorViewProps {
	workspaceId: string;
	filePath: string;
}

function isMarkdownPath(path: string): boolean {
	return /\.(md|mdx|markdown)$/i.test(path);
}

function makeCodeMirrorThemeExtensions(themeMode: "dark" | "light") {
	const highlightStyle = createCodeMirrorHighlightStyle(
		themeMode === "dark" ? darkHighlightColors : lightHighlightColors,
	);
	const chromeTheme = EditorView.theme(
		{
			"&": { backgroundColor: "var(--s0)", color: "var(--fg)" },
			".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--accent)" },
			"&.cm-focused .cm-selectionBackground, .cm-selectionBackground": {
				backgroundColor: "var(--accent-ring)",
			},
			".cm-content": { caretColor: "var(--accent)" },
		},
		{ dark: themeMode === "dark" },
	);
	return [chromeTheme, syntaxHighlighting(highlightStyle)];
}

export function FileEditorView({ workspaceId, filePath }: FileEditorViewProps) {
	const { t } = useTranslation();
	const conn = useDaemonStore((s) => s.conn);
	const themeId = useShellUiStore((s) => s.theme);
	const themeMode = getThemeMeta(themeId).mode;

	const [state, dispatch] = useReducer(
		reduceFileEditorState,
		undefined,
		createInitialFileEditorState,
	);
	const [previewMode, setPreviewMode] = useState(false);

	const hostRef = useRef<HTMLDivElement | null>(null);
	const viewRef = useRef<EditorView | null>(null);
	const themeCompartmentRef = useRef(new Compartment());
	const stateRef = useRef(state);
	stateRef.current = state;

	const readOnly = state.binary || state.truncated;
	const isMd = isMarkdownPath(filePath);

	const loadFile = useCallback(
		async (opts?: { silent?: boolean }) => {
			if (!conn) return;
			if (!opts?.silent) dispatch({ type: "loadStarted" });
			try {
				const res = await conn.request("fs.read", { workspaceId, path: filePath });
				dispatch({
					type: "loaded",
					content: res.text ?? "",
					revision: res.version.revision,
					modifiedAt: res.version.modifiedAt,
					binary: res.binary,
					truncated: res.truncated,
				});
				const view = viewRef.current;
				if (view && res.text !== null && view.state.doc.toString() !== res.text) {
					view.dispatch({
						changes: { from: 0, to: view.state.doc.length, insert: res.text },
					});
				}
			} catch (err) {
				dispatch({
					type: "loadFailed",
					error: err instanceof Error ? err.message : String(err),
				});
			}
		},
		[conn, workspaceId, filePath],
	);

	const saveFile = useCallback(
		async (forceOverwrite = false) => {
			const cur = stateRef.current;
			if (!conn || cur.binary || cur.truncated || cur.saving) return;
			// Never silently degrade a regular save to an unconditional overwrite before load.
			if (!forceOverwrite && !cur.revision && !cur.modifiedAt) return;

			const contentSnapshot = cur.draft;
			// When resolving a conflict, CAS-check against the last known diskRevision
			// (unless the file was deleted) so concurrent agent edits are still caught.
			const expectedRevision = forceOverwrite
				? cur.conflict?.diskDeleted
					? undefined
					: (cur.conflict?.diskRevision ?? undefined)
				: (cur.revision ?? undefined);
			const expectedModifiedAt =
				!forceOverwrite && !expectedRevision ? (cur.modifiedAt ?? undefined) : undefined;

			dispatch({ type: "saveStarted" });
			try {
				const res = await conn.request("fs.write", {
					workspaceId,
					path: filePath,
					content: contentSnapshot,
					expectedRevision,
					expectedModifiedAt,
				});
				if (res.status === "written") {
					dispatch({
						type: "saveSucceeded",
						savedContent: contentSnapshot,
						revision: res.version.revision,
						modifiedAt: res.version.modifiedAt,
					});
				} else {
					dispatch({
						type: "saveConflict",
						diskRevision: res.version?.revision ?? null,
						diskDeleted: res.version === null,
					});
				}
			} catch (err) {
				dispatch({
					type: "saveFailed",
					error: err instanceof Error ? err.message : String(err),
				});
			}
		},
		[conn, workspaceId, filePath],
	);

	// Initial load whenever workspaceId or filePath changes.
	useEffect(() => {
		setPreviewMode(false);
		void loadFile({ silent: false });
	}, [loadFile]);

	// Watch workspace.fs.changed: compare disk revision first to ignore self-writes,
	// silently reload when clean (preserving CodeMirror instance), flag banner when dirty.
	useEffect(() => {
		return subscribeDaemonEvents((ev) => {
			if (ev.ev !== "workspace.fs.changed") return;
			if (ev.data.workspaceId !== workspaceId) return;
			if (!ev.data.paths.includes(filePath)) return;
			if (!conn || stateRef.current.saving) return;

			void conn
				.request("fs.read", { workspaceId, path: filePath })
				.then((res) => {
					const cur = stateRef.current;
					if (res.version.revision === cur.revision) return;
					if (cur.dirty) {
						dispatch({ type: "externalChanged" });
					} else {
						dispatch({
							type: "loaded",
							content: res.text ?? "",
							revision: res.version.revision,
							modifiedAt: res.version.modifiedAt,
							binary: res.binary,
							truncated: res.truncated,
						});
						const view = viewRef.current;
						if (view && res.text !== null && view.state.doc.toString() !== res.text) {
							view.dispatch({
								changes: { from: 0, to: view.state.doc.length, insert: res.text },
							});
						}
					}
				})
				.catch(() => {
					if (stateRef.current.dirty) dispatch({ type: "externalChanged" });
				});
		});
	}, [conn, workspaceId, filePath]);

	// Mount CodeMirror 6 instance once text loads (not torn down on silent reloads).
	useEffect(() => {
		if (previewMode || state.loading || state.binary || !hostRef.current) return;

		const lang = getLanguageForFile(filePath);
		const extensions = [
			lineNumbers(),
			highlightActiveLine(),
			history(),
			keymap.of([
				{
					key: "Mod-s",
					run: () => {
						void saveFile(false);
						return true;
					},
				},
				...defaultKeymap,
				...historyKeymap,
			]),
			EditorView.editable.of(!readOnly),
			EditorState.readOnly.of(readOnly),
			themeCompartmentRef.current.of(makeCodeMirrorThemeExtensions(themeMode)),
			EditorView.updateListener.of((update) => {
				if (update.docChanged) {
					dispatch({ type: "edited", content: update.state.doc.toString() });
				}
			}),
			...(lang ? [new LanguageSupport(lang)] : []),
		];

		const view = new EditorView({
			state: EditorState.create({
				doc: stateRef.current.draft,
				extensions,
			}),
			parent: hostRef.current,
		});
		viewRef.current = view;

		return () => {
			view.destroy();
			viewRef.current = null;
		};
	}, [filePath, previewMode, readOnly, saveFile, state.binary, state.loading]);

	// Dynamically re-sync dark/light theme & syntax highlight across all 5 themes.
	useEffect(() => {
		const view = viewRef.current;
		if (!view) return;
		view.dispatch({
			effects: themeCompartmentRef.current.reconfigure(makeCodeMirrorThemeExtensions(themeMode)),
		});
	}, [themeMode]);

	const copyLabel = t("common.copy");
	const previewHtml = useMemo(
		() => (previewMode ? renderMarkdown(state.draft, { copyLabel }) : ""),
		[previewMode, state.draft, copyLabel],
	);

	return (
		<div className="file-tab-wrap" data-testid="file-editor-view">
			<div className="sub-toolbar">
				<div className="sub-toolbar-left">
					<span className="sub-path mono" title={filePath}>
						{filePath}
					</span>
					{state.dirty ? (
						<span className="chip warn mono" data-testid="file-dirty-badge">
							{t("editor.unsaved")}
						</span>
					) : !state.loading && !state.binary ? (
						<span className="chip ok mono" data-testid="file-saved-badge">
							{t("editor.saved")}
						</span>
					) : null}
				</div>

				<div className="sub-toolbar-right">
					{isMd ? (
						<button
							type="button"
							className="mini-btn"
							data-testid="file-md-preview-toggle"
							onClick={() => setPreviewMode((v) => !v)}
						>
							{previewMode ? <Pencil size={12} /> : <Eye size={12} />}
							<span>{previewMode ? t("editor.editMode") : t("editor.previewMode")}</span>
						</button>
					) : null}

					<button
						type="button"
						className="mini-btn"
						onClick={() => void loadFile({ silent: true })}
						aria-label={t("editor.reloadDisk")}
					>
						<RefreshCw size={12} />
					</button>

					{!readOnly ? (
						<button
							type="button"
							className={`btn ${state.conflict ? "btn-sec" : "btn-accent"}`}
							data-testid="file-save-btn"
							disabled={state.saving || !state.dirty || Boolean(state.conflict)}
							onClick={() => void saveFile(false)}
						>
							<Save size={13} />
							<span>{state.saving ? t("editor.saving") : t("editor.save")}</span>
						</button>
					) : null}
				</div>
			</div>

			{state.conflict ? (
				<div className="banner-strip warn" role="alert" data-testid="file-cas-conflict">
					<span>
						{state.conflict.diskDeleted
							? t("editor.conflictDeleted")
							: t("editor.conflictChanged")}
					</span>
					<div className="banner-actions">
						<button
							type="button"
							className="btn btn-sec"
							data-testid="file-cas-reload"
							onClick={() => void loadFile({ silent: true })}
						>
							{t("editor.reloadDisk")}
						</button>
						<button
							type="button"
							className="btn btn-accent"
							data-testid="file-cas-overwrite"
							onClick={() => void saveFile(true)}
						>
							{t("editor.overwriteDisk")}
						</button>
					</div>
				</div>
			) : state.externallyChanged ? (
				<div className="banner-strip warn" role="status" data-testid="file-external-changed">
					<span>{t("editor.externalChanged")}</span>
					<div className="banner-actions">
						<button
							type="button"
							className="btn btn-sec"
							onClick={() => void loadFile({ silent: true })}
						>
							{t("editor.reloadDisk")}
						</button>
					</div>
				</div>
			) : null}

			{state.error ? (
				<div className="error-inline" role="alert" style={{ margin: 12 }}>
					{state.error}
				</div>
			) : null}

			{state.loading ? (
				<div className="stream-empty">{t("editor.loading")}</div>
			) : state.binary ? (
				<div className="stream-empty">{t("editor.binary")}</div>
			) : previewMode ? (
				<div className="md-preview-scroll" data-testid="file-md-preview">
					<div
						className="md-preview-col assistant-msg"
						dangerouslySetInnerHTML={{ __html: previewHtml }}
					/>
				</div>
			) : (
				<>
					{state.truncated ? (
						<div className="banner-strip warn">{t("editor.truncated")}</div>
					) : null}
					<div className="editor-host" ref={hostRef} data-testid="codemirror-host" />
				</>
			)}
		</div>
	);
}
