import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import {
	ChevronDown,
	ChevronRight,
	FileText,
	Folder,
	GitFork,
	Package,
	RefreshCw,
	RotateCcw,
	Trash2,
} from "lucide-react";
import type {
	FsEntryInfo,
	GitStatusResult,
	PackageInfo,
	SkillInfo,
	TreeNodeMeta,
} from "@pie/protocol";

import { renderMarkdown } from "../lib/markdown";
import { subscribeDaemonEvents, useDaemonStore } from "../stores/daemon-store";
import { useSessionStore } from "../stores/session-store";
import { useShellUiStore, type InspectorMode } from "../stores/shell-ui-store";

export interface InspectorCallbacks {
	onOpenFile: (workspaceId: string, workspaceName: string, filePath: string) => void;
	onOpenChanges: (workspaceId: string, workspaceName: string, diffPath?: string) => void;
	onOpenForkedSession: (workspaceId: string, sessionId: string, sessionFile?: string) => void;
}

const INSPECTOR_MODES: readonly InspectorMode[] = [
	"files",
	"changes",
	"history",
	"resources",
	"usage",
	"activity",
];

/* ---------- 1. Dir (Lazy Files Tree) ---------- */
export function FilesInspectorPanel({
	onOpenFile,
}: {
	onOpenFile: InspectorCallbacks["onOpenFile"];
}) {
	const { t } = useTranslation();
	const conn = useDaemonStore((s) => s.conn);
	const workspaceId = useDaemonStore((s) => s.activeWorkspaceId);
	const workspaceName = useDaemonStore((s) => s.activeWorkspaceName) ?? workspaceId ?? "";

	const [entriesByDir, setEntriesByDir] = useState<Record<string, FsEntryInfo[]>>({});
	const [expanded, setExpanded] = useState<Record<string, boolean>>({});
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const expandedRef = useRef(expanded);
	expandedRef.current = expanded;

	const loadDir = useCallback(
		async (dirPath: string) => {
			if (!conn || !workspaceId) return;
			if (dirPath === "") setLoading(true);
			try {
				const res = await conn.request("fs.list", {
					workspaceId,
					path: dirPath || undefined,
				});
				setEntriesByDir((prev) => ({ ...prev, [dirPath]: res.entries }));
				setError(null);
			} catch (err) {
				setError(err instanceof Error ? err.message : String(err));
			} finally {
				if (dirPath === "") setLoading(false);
			}
		},
		[conn, workspaceId],
	);

	const refreshExpandedDirs = useCallback(() => {
		void loadDir("");
		for (const [dir, isOpen] of Object.entries(expandedRef.current)) {
			if (isOpen) void loadDir(dir);
		}
	}, [loadDir]);

	useEffect(() => {
		setEntriesByDir({});
		setExpanded({});
		if (workspaceId) void loadDir("");
	}, [workspaceId, loadDir]);

	useEffect(() => {
		return subscribeDaemonEvents((ev) => {
			if (ev.ev === "workspace.fs.changed" && ev.data.workspaceId === workspaceId) {
				refreshExpandedDirs();
			}
		});
	}, [workspaceId, refreshExpandedDirs]);

	if (!workspaceId) {
		return <div className="side-empty">{t("inspector.files.noWorkspace")}</div>;
	}

	const toggleDir = (path: string) => {
		const nextOpen = !expanded[path];
		setExpanded((prev) => ({ ...prev, [path]: nextOpen }));
		if (nextOpen && !entriesByDir[path]) {
			void loadDir(path);
		}
	};

	const renderTree = (dirPath: string, depth: number) => {
		const items = entriesByDir[dirPath] ?? [];
		return items.map((entry) => {
			const isDir = entry.kind === "dir";
			const isOpen = Boolean(expanded[entry.path]);
			return (
				<div key={entry.path}>
					<button
						type="button"
						className="fs-row"
						style={{ paddingLeft: 8 + depth * 14 }}
						aria-expanded={isDir ? isOpen : undefined}
						data-testid={`fs-entry-${entry.path}`}
						onClick={() => {
							if (isDir) toggleDir(entry.path);
							else onOpenFile(workspaceId, workspaceName, entry.path);
						}}
						title={entry.path}
					>
						{isDir ? (
							isOpen ? (
								<ChevronDown size={13} />
							) : (
								<ChevronRight size={13} />
							)
						) : (
							<FileText size={13} />
						)}
						{isDir ? <Folder size={13} /> : null}
						<span className="fs-name mono">{entry.name}</span>
					</button>
					{isDir && isOpen ? renderTree(entry.path, depth + 1) : null}
				</div>
			);
		});
	};

	const rootEntries = entriesByDir[""] ?? [];

	return (
		<div className="insp-list" data-testid="inspector-panel-files">
			<div className="insp-toolbar">
				<span className="metric-label mono">{workspaceName}</span>
				<button
					type="button"
					className="mini-btn"
					aria-label={t("inspector.refresh")}
					onClick={refreshExpandedDirs}
				>
					<RefreshCw size={12} />
				</button>
			</div>
			{error ? (
				<div className="error-inline" role="alert">
					{error}
				</div>
			) : null}
			{loading && rootEntries.length === 0 ? (
				<div className="side-empty">{t("inspector.files.loading")}</div>
			) : rootEntries.length === 0 ? (
				<div className="side-empty">{t("inspector.files.empty")}</div>
			) : (
				renderTree("", 0)
			)}
		</div>
	);
}

/* ---------- 2. Git (Changes) ---------- */
export function GitInspectorPanel({
	onOpenChanges,
}: {
	onOpenChanges: InspectorCallbacks["onOpenChanges"];
}) {
	const { t } = useTranslation();
	const conn = useDaemonStore((s) => s.conn);
	const workspaceId = useDaemonStore((s) => s.activeWorkspaceId);
	const workspaceName = useDaemonStore((s) => s.activeWorkspaceName) ?? workspaceId ?? "";

	const [git, setGit] = useState<GitStatusResult | null>(null);
	const [loading, setLoading] = useState(false);

	const loadStatus = useCallback(async () => {
		if (!conn || !workspaceId) return;
		setLoading(true);
		try {
			const res = await conn.request("git.status", { workspaceId });
			setGit(res);
		} catch {
			setGit(null);
		} finally {
			setLoading(false);
		}
	}, [conn, workspaceId]);

	useEffect(() => {
		void loadStatus();
	}, [loadStatus]);

	useEffect(() => {
		return subscribeDaemonEvents((ev) => {
			if (ev.ev === "workspace.fs.changed" && ev.data.workspaceId === workspaceId) {
				void loadStatus();
			}
		});
	}, [workspaceId, loadStatus]);

	if (!workspaceId) return <div className="side-empty">{t("inspector.files.noWorkspace")}</div>;
	if (loading && !git) return <div className="side-empty">{t("inspector.git.loading")}</div>;
	if (!git || !git.repoRoot) return <div className="side-empty">{t("inspector.git.notRepo")}</div>;

	return (
		<div className="insp-list" data-testid="inspector-panel-changes">
			<div className="insp-toolbar">
				<span className="metric-label mono">{git.branch ?? "HEAD"}</span>
				<div className="banner-actions">
					{git.entries.length > 0 ? (
						<button
							type="button"
							className="mini-btn"
							data-testid="git-view-all-diff"
							onClick={() => onOpenChanges(workspaceId, workspaceName)}
						>
							{t("inspector.git.viewAllDiff")}
						</button>
					) : null}
					<button
						type="button"
						className="mini-btn"
						aria-label={t("inspector.refresh")}
						onClick={() => void loadStatus()}
					>
						<RefreshCw size={12} />
					</button>
				</div>
			</div>

			{git.entries.length === 0 ? (
				<div className="side-empty">{t("inspector.git.clean")}</div>
			) : (
				git.entries.map((entry) => {
					const code = entry.untracked
						? "?"
						: entry.worktree !== " " && entry.worktree !== "."
							? entry.worktree
							: entry.index;
					const cls =
						code === "?" || code === "A"
							? "add"
							: code === "D"
								? "del"
								: "mod";
					return (
						<button
							key={entry.path}
							type="button"
							className="fs-row"
							data-testid={`git-entry-${entry.path}`}
							onClick={() => onOpenChanges(workspaceId, workspaceName, entry.path)}
							title={entry.path}
						>
							<span className={`git-badge mono ${cls}`}>{code}</span>
							<span className="fs-name mono">{entry.path}</span>
						</button>
					);
				})
			)}
		</div>
	);
}

/* ---------- 3. Tree (Collapsible Hierarchical Session Tree: Navigate & Fork) ---------- */
interface SessionTreeNode {
	meta: TreeNodeMeta;
	/** Linear follow-up entries belonging to this turn (assistant, tool, usage, etc.). */
	steps: SessionTreeNode[];
	/** True branching children when a node has > 1 outgoing branch. */
	branches: SessionTreeNode[];
	/** Whether this subtree contains the current active leaf. */
	containsLeaf: boolean;
}

function buildCollapsibleSessionTree(
	entries: TreeNodeMeta[],
	leafId: string | null,
): { roots: SessionTreeNode[]; turnCount: number; nodeIds: string[] } {
	if (entries.length === 0) return { roots: [], turnCount: 0, nodeIds: [] };
	const byId = new Map<string, TreeNodeMeta>(entries.map((n) => [n.id, n]));
	const childrenMap = new Map<string | null, TreeNodeMeta[]>();
	for (const node of entries) {
		const parentKey = node.parentId && byId.has(node.parentId) ? node.parentId : null;
		const list = childrenMap.get(parentKey) ?? [];
		list.push(node);
		childrenMap.set(parentKey, list);
	}

	const pathToLeaf = new Set<string>();
	let cur = leafId;
	while (cur && byId.has(cur)) {
		pathToLeaf.add(cur);
		cur = byId.get(cur)!.parentId;
	}

	const allIds: string[] = [];
	let turnCount = 0;

	/**
	 * Walks a chain starting at `start`, grouping consecutive non-user entries
	 * under the leading turn node until either the next `user` turn starts or a
	 * real branch point (`children.length > 1`) splits the path.
	 */
	const buildChain = (start: TreeNodeMeta): SessionTreeNode[] => {
		const sequence: SessionTreeNode[] = [];
		let head: TreeNodeMeta | null = start;

		while (head) {
			const group: SessionTreeNode = {
				meta: head,
				steps: [],
				branches: [],
				containsLeaf: pathToLeaf.has(head.id),
			};
			allIds.push(head.id);
			if (head.role === "user") turnCount += 1;
			sequence.push(group);

			let cursor: TreeNodeMeta = head;
			let nextHead: TreeNodeMeta | null = null;

			while (true) {
				const kids = childrenMap.get(cursor.id) ?? [];
				if (kids.length === 0) break;
				if (kids.length > 1) {
					// Real branch point: attach branches to the current cursor node.
					const target =
						cursor.id === group.meta.id
							? group
							: group.steps[group.steps.length - 1] ?? group;
					for (const branchStart of kids) {
						const branchSeq = buildChain(branchStart);
						for (const bn of branchSeq) {
							target.branches.push(bn);
							if (bn.containsLeaf) {
								target.containsLeaf = true;
								group.containsLeaf = true;
							}
						}
					}
					break;
				}
				const onlyChild = kids[0]!;
				if (onlyChild.role === "user") {
					nextHead = onlyChild;
					break;
				}
				const stepNode: SessionTreeNode = {
					meta: onlyChild,
					steps: [],
					branches: [],
					containsLeaf: pathToLeaf.has(onlyChild.id),
				};
				allIds.push(onlyChild.id);
				group.steps.push(stepNode);
				if (stepNode.containsLeaf) group.containsLeaf = true;
				cursor = onlyChild;
			}

			head = nextHead;
		}

		return sequence;
	};

	const rootEntries = childrenMap.get(null) ?? [];
	const roots: SessionTreeNode[] = [];
	for (const r of rootEntries) {
		roots.push(...buildChain(r));
	}
	return { roots, turnCount: Math.max(turnCount, roots.length), nodeIds: allIds };
}

export function TreeInspectorPanel({
	onOpenForkedSession,
}: {
	onOpenForkedSession: InspectorCallbacks["onOpenForkedSession"];
}) {
	const { t } = useTranslation();
	const conn = useDaemonStore((s) => s.conn);
	const refreshSessions = useDaemonStore((s) => s.refreshSessions);
	const sessionId = useSessionStore((s) => s.activeSessionId);
	const workspaceId = useSessionStore((s) => s.activeWorkspaceId);
	const tree = useSessionStore((s) => s.tree);
	const leafId = useSessionStore((s) => s.leafId);
	const isStreaming = useSessionStore((s) => s.isStreaming);

	const [busyId, setBusyId] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

	const { roots, turnCount, nodeIds } = useMemo(
		() => buildCollapsibleSessionTree(tree, leafId),
		[tree, leafId],
	);

	// Initialize smart default expansion when session or tree changes:
	// small sessions (<= 12 nodes) expand fully; long sessions expand the active
	// tail and real branch points so the user gets an instant overview.
	useEffect(() => {
		if (tree.length === 0) {
			setExpandedIds({});
			return;
		}
		if (tree.length <= 12) {
			const all: Record<string, boolean> = {};
			for (const id of nodeIds) all[id] = true;
			setExpandedIds(all);
			return;
		}
		const initial: Record<string, boolean> = {};
		const markDefaults = (nodes: SessionTreeNode[]) => {
			const activeIndices: number[] = [];
			nodes.forEach((n, idx) => {
				if (n.containsLeaf) activeIndices.push(idx);
			});
			const recentActive = new Set(activeIndices.slice(-2));
			nodes.forEach((n, idx) => {
				if (n.branches.length > 0 || recentActive.has(idx)) {
					initial[n.meta.id] = true;
				}
				for (const s of n.steps) {
					if (s.branches.length > 0) initial[s.meta.id] = true;
				}
				if (n.branches.length > 0) markDefaults(n.branches);
			});
		};
		markDefaults(roots);
		setExpandedIds(initial);
	}, [sessionId, tree.length, leafId, roots, nodeIds]);

	if (!sessionId || !workspaceId) {
		return <div className="side-empty">{t("inspector.tree.noSession")}</div>;
	}

	const handleNavigate = async (entryId: string) => {
		if (!conn || isStreaming) return;
		setBusyId(entryId);
		setError(null);
		try {
			// Daemon session.navigate broadcasts an authoritative session.snapshot /
			// session.leaf.changed on the existing attachment — never detach!
			await conn.request("session.navigate", { sessionId, entryId });
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusyId(null);
		}
	};

	const handleFork = async (entryId: string) => {
		if (!conn) return;
		setBusyId(entryId);
		setError(null);
		try {
			const res = await conn.request("session.forkAt", { sessionId, entryId });
			void refreshSessions(workspaceId);
			onOpenForkedSession(workspaceId, res.sessionId, res.sessionFile);
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusyId(null);
		}
	};

	const toggleNode = (id: string) => {
		setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
	};

	const expandAll = () => {
		const next: Record<string, boolean> = {};
		for (const id of nodeIds) next[id] = true;
		setExpandedIds(next);
	};

	const collapseAll = () => setExpandedIds({});

	const renderTreeNode = (item: SessionTreeNode, depth: number) => {
		const { meta, steps, branches } = item;
		const isLeaf = meta.id === leafId;
		const hasChildren = steps.length > 0 || branches.length > 0;
		const isOpen = Boolean(expandedIds[meta.id]);
		const roleTag = meta.role ?? meta.type;
		const label = meta.label || meta.preview || `${meta.type} · ${meta.id.slice(0, 6)}`;

		return (
			<div key={meta.id} className="stree-branch">
				<div
					className={`stree-row${item.containsLeaf ? " on-path" : ""}${isLeaf ? " active" : ""}`}
					data-testid={`tree-node-${meta.id}`}
				>
					<button
						type="button"
						className={`stree-toggle${hasChildren ? "" : " leaf"}`}
						aria-expanded={hasChildren ? isOpen : undefined}
						aria-label={label}
						disabled={!hasChildren}
						onClick={() => hasChildren && toggleNode(meta.id)}
					>
						{hasChildren ? (
							isOpen ? (
								<ChevronDown size={12} />
							) : (
								<ChevronRight size={12} />
							)
						) : (
							<span className="stree-dot" aria-hidden="true" />
						)}
					</button>

					<span className={`stree-role mono role-${roleTag}`}>{roleTag}</span>
					<span
						className="stree-label"
						title={label}
						onClick={() => hasChildren && toggleNode(meta.id)}
					>
						{label}
					</span>

					{branches.length > 1 ? (
						<span className="chip warn mono">
							{t("inspector.tree.branchesCount", { count: branches.length })}
						</span>
					) : steps.length > 0 && !isOpen ? (
						<span className="stree-count mono">+{steps.length}</span>
					) : null}

					{isLeaf ? (
						<span className="chip run mono">{t("inspector.tree.activeLeaf")}</span>
					) : null}

					<div className="stree-actions">
						<button
							type="button"
							className="icon-btn stree-act-btn"
							title={t("inspector.tree.navigate")}
							aria-label={`${t("inspector.tree.navigate")} ${meta.id}`}
							disabled={busyId !== null || isStreaming || isLeaf}
							data-testid={`tree-navigate-${meta.id}`}
							onClick={() => void handleNavigate(meta.id)}
						>
							<RotateCcw size={11} />
						</button>
						<button
							type="button"
							className="icon-btn stree-act-btn"
							title={t("inspector.tree.fork")}
							aria-label={`${t("inspector.tree.fork")} ${meta.id}`}
							disabled={busyId !== null}
							data-testid={`tree-fork-${meta.id}`}
							onClick={() => void handleFork(meta.id)}
						>
							<GitFork size={11} />
						</button>
					</div>
				</div>

				{hasChildren && isOpen ? (
					<div className="stree-children" style={{ marginLeft: depth < 5 ? 11 : 6 }}>
						{steps.map((step) => renderTreeNode(step, depth + 1))}
						{branches.map((br) => renderTreeNode(br, depth + 1))}
					</div>
				) : null}
			</div>
		);
	};

	return (
		<div className="tree-list" data-testid="inspector-panel-history">
			<div className="insp-toolbar" style={{ flexWrap: "nowrap" }}>
				<span className="metric-label mono" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
					{t("inspector.tree.summary", { nodes: tree.length, turns: turnCount })}
				</span>
				<div className="banner-actions" style={{ flexWrap: "nowrap", flexShrink: 0 }}>
					<button type="button" className="mini-btn" onClick={expandAll}>
						{t("inspector.tree.expandAll")}
					</button>
					<button type="button" className="mini-btn" onClick={collapseAll}>
						{t("inspector.tree.collapseAll")}
					</button>
				</div>
			</div>
			{error ? (
				<div className="error-inline" role="alert">
					{error}
				</div>
			) : null}
			{roots.length === 0 ? (
				<div className="side-empty">{t("inspector.tree.empty")}</div>
			) : (
				<div className="stree-root">{roots.map((r) => renderTreeNode(r, 0))}</div>
			)}
		</div>
	);
}

/* ---------- 4. Pkg (Packages & Loaded Skills) ---------- */
export function PackagesInspectorPanel() {
	const { t } = useTranslation();
	const conn = useDaemonStore((s) => s.conn);
	const workspaceId = useDaemonStore((s) => s.activeWorkspaceId);
	const sessionId = useSessionStore((s) => s.activeSessionId);

	const [packages, setPackages] = useState<PackageInfo[]>([]);
	const [skills, setSkills] = useState<SkillInfo[]>([]);
	const [installSource, setInstallSource] = useState("");
	const [projectScope, setProjectScope] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [skillFilter, setSkillFilter] = useState("");
	const [expandedSkillGroups, setExpandedSkillGroups] = useState<Record<string, boolean>>({});
	const [readingSkill, setReadingSkill] = useState<{ name: string; content: string } | null>(null);

	const loadPackages = useCallback(async () => {
		if (!conn || !workspaceId) return;
		try {
			const res = await conn.request("packages.list", { workspaceId });
			setPackages(res.packages);
		} catch {
			setPackages([]);
		}
	}, [conn, workspaceId]);

	const loadSkills = useCallback(async () => {
		if (!conn || !sessionId) {
			setSkills([]);
			return;
		}
		try {
			const res = await conn.request("skills.list", { sessionId });
			setSkills(res.skills);
		} catch {
			setSkills([]);
		}
	}, [conn, sessionId]);

	useEffect(() => {
		void loadPackages();
	}, [loadPackages]);

	useEffect(() => {
		void loadSkills();
	}, [loadSkills]);

	const handleInstall = async (ev: FormEvent) => {
		ev.preventDefault();
		const src = installSource.trim();
		if (!conn || !workspaceId || !src) return;
		setBusy(true);
		setError(null);
		try {
			await conn.request("packages.install", {
				workspaceId,
				source: src,
				project: projectScope,
			});
			setInstallSource("");
			await loadPackages();
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	const handleRemove = async (pkg: PackageInfo) => {
		if (!conn || !workspaceId) return;
		setBusy(true);
		setError(null);
		try {
			await conn.request("packages.remove", {
				workspaceId,
				source: pkg.source,
				project: pkg.scope === "project",
			});
			await loadPackages();
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	const handleUpdateAll = async () => {
		if (!conn || !workspaceId) return;
		setBusy(true);
		setError(null);
		try {
			await conn.request("packages.update", { workspaceId });
			await loadPackages();
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	const handleReadSkill = async (skill: SkillInfo) => {
		if (!conn || !sessionId) return;
		setError(null);
		try {
			const res = await conn.request("skills.read", { sessionId, filePath: skill.filePath });
			setReadingSkill({ name: skill.name, content: res.content });
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		}
	};

	const copyLabel = t("common.copy");
	const skillHtml = useMemo(
		() => (readingSkill ? renderMarkdown(readingSkill.content, { copyLabel }) : ""),
		[readingSkill, copyLabel],
	);

	const needle = skillFilter.trim().toLowerCase();
	const filteredSkills = needle
		? skills.filter(
				(s) =>
					s.name.toLowerCase().includes(needle) ||
					(s.description ?? "").toLowerCase().includes(needle),
			)
		: skills;

	const skillGroups = useMemo(() => {
		const classify = (origin: string): { key: string; label: string; rank: number } => {
			if (origin.startsWith("top-level:project")) {
				return { key: "project", label: t("inspector.pkg.groupProject"), rank: 0 };
			}
			if (origin.startsWith("top-level:user")) {
				return { key: "user", label: t("inspector.pkg.groupUser"), rank: 1 };
			}
			if (origin.startsWith("package:")) {
				const raw = origin.replace(/^package:[^:]+:/, "");
				const shortName = raw.split("/").pop() || raw;
				return {
					key: `pkg:${raw}`,
					label: t("inspector.pkg.groupPackage", { name: shortName }),
					rank: 2,
				};
			}
			if (origin.includes("extension")) {
				return { key: "extension", label: t("inspector.pkg.groupExtension"), rank: 3 };
			}
			return { key: `other:${origin}`, label: t("inspector.pkg.groupOther"), rank: 4 };
		};
		const map = new Map<string, { key: string; label: string; rank: number; items: SkillInfo[] }>();
		for (const sk of filteredSkills) {
			const g = classify(sk.origin ?? "");
			const existing = map.get(g.key);
			if (existing) existing.items.push(sk);
			else map.set(g.key, { ...g, items: [sk] });
		}
		return [...map.values()].sort(
			(a, b) => a.rank - b.rank || a.label.localeCompare(b.label),
		);
	}, [filteredSkills, t]);

	if (readingSkill) {
		return (
			<div className="insp-list" data-testid="skill-reader">
				<div className="insp-toolbar">
					<span className="tool-name mono">{readingSkill.name}</span>
					<button
						type="button"
						className="mini-btn"
						onClick={() => setReadingSkill(null)}
					>
						{t("inspector.pkg.closeSkill")}
					</button>
				</div>
				<div
					className="assistant-msg"
					style={{ fontSize: 13 }}
					dangerouslySetInnerHTML={{ __html: skillHtml }}
				/>
			</div>
		);
	}

	return (
		<div className="insp-list" data-testid="inspector-panel-resources" style={{ gap: 12 }}>
			{error ? (
				<div className="error-inline" role="alert">
					{error}
				</div>
			) : null}

			<div className="metric-card">
				<div className="insp-toolbar">
					<span className="metric-label">{t("inspector.pkg.packagesTitle")}</span>
					<button
						type="button"
						className="mini-btn"
						disabled={busy || !workspaceId}
						onClick={() => void handleUpdateAll()}
					>
						{t("inspector.pkg.updateAll")}
					</button>
				</div>

				<form className="pkg-form" onSubmit={(e) => void handleInstall(e)}>
					<input
						type="text"
						className="mono"
						value={installSource}
						onChange={(e) => setInstallSource(e.target.value)}
						placeholder={t("inspector.pkg.installPlaceholder")}
						aria-label={t("inspector.pkg.installPlaceholder")}
						data-testid="pkg-install-input"
					/>
					<div className="pkg-form-row">
						<label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
							<input
								type="checkbox"
								checked={projectScope}
								onChange={(e) => setProjectScope(e.target.checked)}
							/>
							<span>{t("inspector.pkg.projectScope")}</span>
						</label>
						<button
							type="submit"
							className="mini-btn"
							disabled={busy || !installSource.trim() || !workspaceId}
							data-testid="pkg-install-btn"
						>
							<Package size={12} />
							<span>{t("inspector.pkg.install")}</span>
						</button>
					</div>
				</form>

				{packages.length === 0 ? (
					<div className="side-empty">{t("inspector.pkg.noPackages")}</div>
				) : (
					packages.map((pkg) => (
						<div key={`${pkg.scope}:${pkg.source}`} className="pkg-card">
							<div className="pkg-card-top mono">
								<span>{pkg.source}</span>
								<span className="chip neutral">{pkg.scope}</span>
							</div>
							<div className="tree-node-actions">
								<button
									type="button"
									className="mini-btn"
									disabled={busy}
									onClick={() => void handleRemove(pkg)}
								>
									<Trash2 size={11} />
									<span>{t("inspector.pkg.remove")}</span>
								</button>
							</div>
						</div>
					))
				)}
			</div>

			<div className="metric-card">
				<div className="insp-toolbar">
					<span className="metric-label">
						{t("inspector.pkg.skillsTitle")} ({skills.length})
					</span>
				</div>
				<input
					type="text"
					value={skillFilter}
					onChange={(e) => setSkillFilter(e.target.value)}
					placeholder={t("inspector.pkg.searchSkills")}
					aria-label={t("inspector.pkg.searchSkills")}
					style={{
						height: 28,
						padding: "0 8px",
						borderRadius: 6,
						border: "1px solid var(--border-strong)",
						background: "var(--s1)",
						fontSize: 12.5,
					}}
				/>
				{skillGroups.length === 0 ? (
					<div className="side-empty">{t("inspector.pkg.noSkills")}</div>
				) : (
					<div className="collapse-group-list">
						{skillGroups.map((group) => {
							const isOpen = needle.length > 0 || Boolean(expandedSkillGroups[group.key]);
							return (
								<div key={group.key} className="collapse-group">
									<button
										type="button"
										className="collapse-group-head"
										aria-expanded={isOpen}
										data-testid={`skill-group-${group.key}`}
										onClick={() =>
											setExpandedSkillGroups((prev) => ({
												...prev,
												[group.key]: !prev[group.key],
											}))
										}
									>
										<span className="collapse-group-left">
											{isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
											<span>{group.label}</span>
										</span>
										<span className="ws-count mono">{group.items.length}</span>
									</button>
									{isOpen ? (
										<div className="collapse-group-body">
											{group.items.map((skill) => (
												<button
													key={skill.filePath}
													type="button"
													className="fs-row"
													onClick={() => void handleReadSkill(skill)}
													title={skill.description ?? skill.filePath}
												>
													<span className="fs-name mono">{skill.name}</span>
												</button>
											))}
										</div>
									) : null}
								</div>
							);
						})}
					</div>
				)}
			</div>
		</div>
	);
}

/* ---------- 5. Ctx (Usage Cards) ---------- */
export function UsageInspectorPanel() {
	const { t } = useTranslation();
	const contextUsage = useSessionStore((s) => s.contextUsage);
	const stats = useSessionStore((s) => s.stats);
	const entries = useSessionStore((s) => s.entries);

	const pct =
		contextUsage?.percent !== null && contextUsage?.percent !== undefined
			? Math.max(0, Math.min(100, Math.round(contextUsage.percent)))
			: 0;

	const input = stats?.tokens.input ?? 0;
	const output = stats?.tokens.output ?? 0;
	const cacheRead = stats?.tokens.cacheRead ?? 0;
	const cacheDenom = input + cacheRead;
	const cacheHitPct = cacheDenom > 0 ? Math.round((cacheRead / cacheDenom) * 100) : 0;

	const totalCost = useMemo(() => {
		let sum = 0;
		let hasCost = false;
		for (const entry of entries) {
			if (entry.type === "usage" && "usage" in entry) {
				const cost = (entry as { usage?: { cost?: number } }).usage?.cost;
				if (typeof cost === "number" && Number.isFinite(cost)) {
					sum += cost;
					hasCost = true;
				}
			}
		}
		return hasCost ? sum : null;
	}, [entries]);

	const fmtNum = (n: number) =>
		n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);

	return (
		<div className="insp-list" data-testid="inspector-panel-usage" style={{ gap: 12 }}>
			<div className="metric-card">
				<div className="metric-top">
					<span className="metric-label">{t("inspector.usage.contextWindow")}</span>
					<span className="metric-val mono">
						{contextUsage?.percent !== null && contextUsage?.percent !== undefined
							? `${pct}%`
							: "—"}
					</span>
				</div>
				<div
					className="meter-bar"
					role="progressbar"
					aria-label={t("inspector.usage.contextWindow")}
					aria-valuemin={0}
					aria-valuemax={100}
					aria-valuenow={pct}
				>
					<div className="meter-fill" style={{ width: `${pct}%` }} />
				</div>
				<span className="metric-label mono">
					{contextUsage?.tokens !== null && contextUsage?.tokens !== undefined
						? t("inspector.usage.tokensUsed", {
								used: fmtNum(contextUsage.tokens),
								total: fmtNum(contextUsage.contextWindow),
							})
						: t("inspector.usage.noUsage")}
				</span>
			</div>

			<div className="metric-grid">
				<div className="mini-stat">
					<span className="mini-k">{t("inspector.usage.inputTokens")}</span>
					<span className="mini-v mono">{fmtNum(input)}</span>
				</div>
				<div className="mini-stat">
					<span className="mini-k">{t("inspector.usage.outputTokens")}</span>
					<span className="mini-v mono">{fmtNum(output)}</span>
				</div>
				<div className="mini-stat">
					<span className="mini-k">{t("inspector.usage.cacheHit")}</span>
					<span className="mini-v mono">{cacheHitPct}%</span>
				</div>
				<div className="mini-stat">
					<span className="mini-k">{t("inspector.usage.cost")}</span>
					<span className="mini-v mono">
						{totalCost !== null ? `$${totalCost.toFixed(4)}` : "—"}
					</span>
				</div>
			</div>

			{stats ? (
				<div className="metric-grid">
					<div className="mini-stat">
						<span className="mini-k">{t("inspector.usage.messages")}</span>
						<span className="mini-v mono">{stats.totalMessages}</span>
					</div>
					<div className="mini-stat">
						<span className="mini-k">{t("inspector.usage.toolCalls")}</span>
						<span className="mini-v mono">{stats.toolCalls}</span>
					</div>
				</div>
			) : null}
		</div>
	);
}

/* ---------- 6. Log (Activity Timeline) ---------- */
export function ActivityInspectorPanel() {
	const { t } = useTranslation();
	const activityLog = useDaemonStore((s) => s.activityLog);
	const clearActivityLog = useDaemonStore((s) => s.clearActivityLog);

	return (
		<div className="insp-list" data-testid="inspector-panel-activity" style={{ gap: 8 }}>
			<p className="connect-tip" style={{ margin: 0 }}>
				{t("inspector.activity.hint")}
			</p>
			<div className="insp-toolbar">
				<span className="metric-label mono">{activityLog.length}</span>
				<button
					type="button"
					className="mini-btn"
					disabled={activityLog.length === 0}
					onClick={clearActivityLog}
				>
					{t("inspector.activity.clear")}
				</button>
			</div>

			{activityLog.length === 0 ? (
				<div className="side-empty">{t("inspector.activity.empty")}</div>
			) : (
				activityLog.map((row) => (
					<div key={row.id} className="activity-row">
						<div className="activity-top mono">
							<span>{row.ev}</span>
							<span className="metric-label">#{row.seq}</span>
						</div>
						{row.summary ? <span className="activity-summary mono">{row.summary}</span> : null}
					</div>
				))
			)}
		</div>
	);
}

/* ---------- Resizable 6-Mode Inspector Container ---------- */
export function Inspector({
	onOpenFile,
	onOpenChanges,
	onOpenForkedSession,
}: InspectorCallbacks) {
	const { t } = useTranslation();
	const inspectorMode = useShellUiStore((s) => s.inspectorMode);
	const inspectorWidth = useShellUiStore((s) => s.inspectorWidth);
	const setInspectorMode = useShellUiStore((s) => s.setInspectorMode);
	const setInspectorWidth = useShellUiStore((s) => s.setInspectorWidth);

	const dragCleanupRef = useRef<(() => void) | null>(null);

	useEffect(() => {
		return () => {
			dragCleanupRef.current?.();
		};
	}, []);

	const startResize = (clientX: number) => {
		dragCleanupRef.current?.();
		const startX = clientX;
		const startWidth = inspectorWidth;
		const onMove = (ev: MouseEvent) => {
			setInspectorWidth(startWidth + (startX - ev.clientX));
		};
		const cleanup = () => {
			window.removeEventListener("mousemove", onMove);
			window.removeEventListener("mouseup", cleanup);
			dragCleanupRef.current = null;
		};
		dragCleanupRef.current = cleanup;
		window.addEventListener("mousemove", onMove);
		window.addEventListener("mouseup", cleanup);
	};

	return (
		<>
			<div
				className="insp-resize-handle"
				role="separator"
				aria-orientation="vertical"
				aria-label={t("inspector.resizeLabel")}
				aria-valuenow={inspectorWidth}
				aria-valuemin={240}
				aria-valuemax={520}
				tabIndex={0}
				onMouseDown={(e) => {
					e.preventDefault();
					startResize(e.clientX);
				}}
				onKeyDown={(e) => {
					if (e.key === "ArrowLeft") {
						e.preventDefault();
						setInspectorWidth(inspectorWidth + 16);
					} else if (e.key === "ArrowRight") {
						e.preventDefault();
						setInspectorWidth(inspectorWidth - 16);
					}
				}}
			/>
			<aside
				className="inspector"
				style={{ width: inspectorWidth }}
				data-testid="web-inspector"
			>
				<div className="insp-head">
					<span>{t(`inspector.titles.${inspectorMode}`)}</span>
				</div>
				<div className="insp-seg mono" role="tablist" aria-label={t("inspector.tablistLabel")}>
					{INSPECTOR_MODES.map((mode) => (
						<button
							key={mode}
							id={`insp-tab-${mode}`}
							type="button"
							role="tab"
							aria-selected={inspectorMode === mode}
							aria-controls={`insp-panel-${mode}`}
							data-testid={`insp-tab-${mode}`}
							className={`seg-btn${inspectorMode === mode ? " active" : ""}`}
							onClick={() => setInspectorMode(mode)}
						>
							{t(`inspector.modes.${mode}`)}
						</button>
					))}
				</div>
				<div
					id={`insp-panel-${inspectorMode}`}
					role="tabpanel"
					aria-labelledby={`insp-tab-${inspectorMode}`}
					className="insp-body"
				>
					{inspectorMode === "files" ? (
						<FilesInspectorPanel onOpenFile={onOpenFile} />
					) : inspectorMode === "changes" ? (
						<GitInspectorPanel onOpenChanges={onOpenChanges} />
					) : inspectorMode === "history" ? (
						<TreeInspectorPanel onOpenForkedSession={onOpenForkedSession} />
					) : inspectorMode === "resources" ? (
						<PackagesInspectorPanel />
					) : inspectorMode === "usage" ? (
						<UsageInspectorPanel />
					) : (
						<ActivityInspectorPanel />
					)}
				</div>
			</aside>
		</>
	);
}
