/**
 * Workspace git service (P2b, read-only): status and working-tree diff via
 * spawn('git'). Supports both single-repo workspaces and umbrella multi-repo
 * workspaces by scanning up to 2 directory levels for nested `.git` repos.
 */

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import type {
	GitDiffFile,
	GitRepoStatusSummary,
	GitStatusEntry,
	GitStatusResult,
} from "@pie/protocol";

import { isIgnoredName } from "./fs-service.js";

const exec = promisify(execFile);
const STATUS_TIMEOUT_MS = 10_000;
const DEFAULT_SCAN_DEPTH = 2;
const MAX_DISCOVERED_REPOS = 64;
const GIT_CONCURRENCY = 8;

export interface DiscoveredGitRepo {
	/** Relative POSIX path from workspace root ("." when workspace root itself has .git). */
	relativePath: string;
	/** Absolute path on disk to the git repository root. */
	repoRoot: string;
}

export class GitError extends Error {
	code: string;
	/** Preserved when a failed command still produced parseable stdout
	 *  (e.g. `git diff --no-index` exits 1 with a valid patch). */
	stdout?: string;
	constructor(code: string, message: string, stdout?: string) {
		super(message);
		this.code = code;
		if (stdout !== undefined) this.stdout = stdout;
	}
}

/**
 * Scan `root` and up to `maxDepth` (default 2) levels of subdirectories for
 * git repositories (`.git` directory or gitdir file). Ignores hidden folders
 * and well-known build/dependency directories; stops descending inside a
 * discovered child repository since its own git status owns its subtree.
 */
export async function discoverGitRepos(
	root: string,
	maxDepth = DEFAULT_SCAN_DEPTH,
): Promise<DiscoveredGitRepo[]> {
	const found: DiscoveredGitRepo[] = [];
	if (existsSync(join(root, ".git"))) {
		found.push({ relativePath: ".", repoRoot: root });
	}

	const scanDir = async (dir: string, relPrefix: string, depth: number): Promise<void> => {
		if (depth > maxDepth || found.length >= MAX_DISCOVERED_REPOS) return;
		let dirents;
		try {
			dirents = await readdir(dir, { withFileTypes: true });
		} catch {
			return;
		}
		dirents.sort((a, b) => a.name.localeCompare(b.name));
		for (const entry of dirents) {
			if (found.length >= MAX_DISCOVERED_REPOS) break;
			if (!entry.isDirectory()) continue;
			if (entry.name.startsWith(".") || isIgnoredName(entry.name)) continue;
			const childAbs = join(dir, entry.name);
			const childRel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
			if (existsSync(join(childAbs, ".git"))) {
				found.push({ relativePath: childRel, repoRoot: childAbs });
				// Do not recurse deeper inside an already-discovered child repository.
				continue;
			}
			if (depth < maxDepth) {
				await scanDir(childAbs, childRel, depth + 1);
			}
		}
	};

	await scanDir(root, "", 1);
	return found;
}

async function mapConcurrent<T, R>(
	items: readonly T[],
	limit: number,
	fn: (item: T) => Promise<R>,
): Promise<R[]> {
	const results = new Array<R>(items.length);
	let cursor = 0;
	const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
		while (cursor < items.length) {
			const idx = cursor++;
			results[idx] = await fn(items[idx]!);
		}
	});
	await Promise.all(workers);
	return results;
}

function prefixRepoPath(relRepo: string, filePath: string): string {
	return relRepo === "." ? filePath : `${relRepo}/${filePath}`;
}

/** Parse `git status --porcelain -b -z` (NUL-separated). */
export function parseStatusZ(raw: string): { branch: string | null; entries: GitStatusEntry[] } {
	const tokens = raw.split("\0");
	let branch: string | null = null;
	const entries: GitStatusEntry[] = [];
	for (let i = 0; i < tokens.length; i++) {
		const token = tokens[i]!;
		if (token.length === 0) continue;
		if (token.startsWith("#")) {
			// `## main` or `## main...origin/main [ahead 1, behind 2]`
			const after = token.slice(3);
			const m = /^(\S+?)(?:\.\.\.|\s|$)/.exec(after);
			if (m && m[1]) branch = m[1];
			continue;
		}
		if (token.length < 4) continue;
		const index = token[0]!;
		const worktree = token[1]!;
		const path = token.slice(3);
		let origPath: string | undefined;
		// porcelain -z renames/copies: `XY NQF <new>\0<old>` — the origin
		// path is the NEXT NUL-separated token.
		if ((index === "R" || index === "C" || worktree === "R" || worktree === "C") && tokens[i + 1]) {
			origPath = tokens[i + 1];
			i += 1;
		}
		entries.push({
			path,
			origPath,
			index,
			worktree,
			untracked: index === "?",
		});
	}
	return { branch, entries };
}

/** Map status letters to a coarse change kind for diff views. */
export function changeKindOf(entry: GitStatusEntry): GitDiffFile["change"] {
	const c = entry.index === "?" ? entry.worktree : entry.index;
	if (c === "A") return "added";
	if (c === "D") return "deleted";
	if (c === "R") return "renamed";
	if (c === "C") return "copied";
	if (c === "?") return "untracked";
	return "modified";
}

export class GitService {
	/** Run git in cwd; ENOENT/no-repo map to typed errors, never to stdout. */
	private async git(cwd: string, args: string[]): Promise<string> {
		try {
			const { stdout } = await exec("git", args, {
				cwd,
				maxBuffer: 16 * 1024 * 1024,
				timeout: STATUS_TIMEOUT_MS,
			});
			return stdout;
		} catch (err) {
			const e = err as NodeJS.ErrnoException & {
				stderr?: string;
				stdout?: string;
				killed?: boolean;
			};
			if (e.code === "ENOENT") {
				throw new GitError("git_unavailable", "git executable not found on the daemon host");
			}
			if (typeof e.stderr === "string" && /not a git repository/i.test(e.stderr)) {
				throw new GitError("not_a_repo", "workspace is not a git repository");
			}
			if (e.killed) {
				throw new GitError("timeout", `git ${args[0]} timed out`);
			}
			const message = e.stderr || e.message || "git failed";
			throw new GitError("git_failed", message.trim(), e.stdout);
		}
	}

	private async statusSingleRepo(repoRoot: string): Promise<{
		branch: string | null;
		upstream: { ahead: number; behind: number } | null;
		entries: GitStatusEntry[];
	}> {
		const raw = await this.git(repoRoot, ["status", "--porcelain=v1", "-b", "-z"]);
		const { branch, entries } = parseStatusZ(raw);
		let upstream: { ahead: number; behind: number } | null = null;
		const rawAB = await this.git(repoRoot, [
			"rev-list",
			"--left-right",
			"--count",
			"@{upstream}...HEAD",
		]).catch(() => null);
		if (rawAB) {
			const parts = rawAB.trim().split(/\s+/).map((n) => Number.parseInt(n, 10)) as [number?, number?];
			const behind = parts[0] ?? NaN;
			const ahead = parts[1] ?? NaN;
			if (Number.isFinite(ahead) && Number.isFinite(behind)) upstream = { ahead, behind };
		}
		return { branch, upstream, entries };
	}

	async status(root: string): Promise<GitStatusResult> {
		const discovered = await discoverGitRepos(root);

		// Case 1: No `.git` found at depth 0..2 -> run git directly on `root`
		// (handles subdirectories of an outer git repo, or throws `not_a_repo`).
		if (discovered.length === 0) {
			const single = await this.statusSingleRepo(root);
			return {
				repoRoot: root,
				branch: single.branch,
				upstream: single.upstream,
				entries: single.entries,
				repos: [
					{
						relativePath: ".",
						repoRoot: root,
						branch: single.branch,
						upstream: single.upstream,
						entryCount: single.entries.length,
					},
				],
			};
		}

		// Case 2: Standard single root repository (depth 0 only).
		if (discovered.length === 1 && discovered[0]!.relativePath === ".") {
			const single = await this.statusSingleRepo(root);
			return {
				repoRoot: root,
				branch: single.branch,
				upstream: single.upstream,
				entries: single.entries,
				repos: [
					{
						relativePath: ".",
						repoRoot: root,
						branch: single.branch,
						upstream: single.upstream,
						entryCount: single.entries.length,
					},
				],
			};
		}

		// Case 3: Multi-repo umbrella workspace (1+ nested repos within depth 1..2,
		// optionally alongside a root "." repo).
		const childRepoSet = new Set(
			discovered.filter((r) => r.relativePath !== ".").map((r) => r.relativePath),
		);

		const perRepo = await mapConcurrent(discovered, GIT_CONCURRENCY, async (repo) => {
			try {
				const st = await this.statusSingleRepo(repo.repoRoot);
				return { repo, st };
			} catch (err) {
				if (err instanceof GitError && err.code === "git_unavailable") throw err;
				return null;
			}
		});

		const repos: GitRepoStatusSummary[] = [];
		const entries: GitStatusEntry[] = [];

		for (const item of perRepo) {
			if (!item) continue;
			const { repo, st } = item;
			// When "." coexists with nested child repos, drop duplicate submodule/nested-dir
			// markers reported by the outer repo so each nested repo owns its own files.
			const filtered =
				repo.relativePath === "." && childRepoSet.size > 0
					? st.entries.filter((e) => {
							const clean = e.path.replace(/\/+$/, "");
							return !childRepoSet.has(clean);
						})
					: st.entries;

			repos.push({
				relativePath: repo.relativePath,
				repoRoot: repo.repoRoot,
				branch: st.branch,
				upstream: st.upstream,
				entryCount: filtered.length,
			});

			for (const e of filtered) {
				entries.push({
					...e,
					path: prefixRepoPath(repo.relativePath, e.path),
					...(e.origPath ? { origPath: prefixRepoPath(repo.relativePath, e.origPath) } : {}),
					repoPath: repo.relativePath,
				});
			}
		}

		if (repos.length === 0) {
			throw new GitError("not_a_repo", "workspace is not a git repository");
		}

		const singleRepo = repos.length === 1 ? repos[0]! : null;
		return {
			repoRoot: root,
			branch: singleRepo ? singleRepo.branch : null,
			upstream: singleRepo ? singleRepo.upstream : null,
			entries,
			repos,
		};
	}

	private async diffSingleRepo(
		repoRoot: string,
		opts: { path?: string; staged?: boolean; includeUntracked?: boolean },
	): Promise<GitDiffFile[]> {
		const status = await this.statusSingleRepo(repoRoot);
		const files: GitDiffFile[] = [];
		const env = status.entries.filter(
			(e) => !opts.path || e.path === opts.path || e.origPath === opts.path,
		);

		const diffTargets = env.filter((e) => !e.untracked);
		if (diffTargets.length > 0) {
			// Prefixes are pinned below: parseUnifiedDiff splits on the exact `a/`/`b/`
			// markers, which a user-global diff.mnemonicPrefix (i/ w/) or diff.noprefix
			// would silently rename — every diff would parse to [].
			const args = ["diff", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/"];
			if (opts.staged) args.push("--cached", "HEAD");
			if (opts.path) args.push("--", opts.path);
			else args.push("--");
			const raw = await this.git(repoRoot, args);
			for (const f of parseUnifiedDiff(raw)) files.push(f);
		}

		if (opts.includeUntracked) {
			for (const e of env.filter((x) => x.untracked && !x.origPath)) {
				// Best-effort: untracked content becomes an add patch via
				// `git diff --no-index /dev/null <path>` (exits 1; stdout still parses).
				const raw = await this.git(repoRoot, [
					"diff",
					"--no-color",
					"--no-ext-diff",
					"--src-prefix=a/",
					"--dst-prefix=b/",
					"--no-index",
					"--",
					"/dev/null",
					e.path,
				]).catch((err: unknown) => {
					const out = (err as { stdout?: string }).stdout;
					return typeof out === "string" && out.length > 0 ? out : null;
				});
				if (raw) {
					const parsed = parseUnifiedDiff(raw);
					if (parsed.length > 0) files.push({ ...parsed[0]!, path: e.path, change: "untracked" });
				} else {
					files.push({ path: e.path, change: "untracked", patch: "", binary: false });
				}
			}
		}
		return files;
	}

	/**
	 * Working-tree diff. `staged` swaps to `git diff --cached HEAD`; untracked
	 * files are synthesized as additions by reading their content (opt-in).
	 * Supports multi-repo workspaces: `opts.path` may be omitted (all repos),
	 * a nested repo prefix (`"backend/api"`), or a workspace-relative file path
	 * (`"backend/api/src/index.ts"`).
	 */
	async diff(
		root: string,
		opts: { path?: string; staged?: boolean; includeUntracked?: boolean },
	): Promise<{ files: GitDiffFile[] }> {
		const discovered = await discoverGitRepos(root);

		if (
			discovered.length === 0 ||
			(discovered.length === 1 && discovered[0]!.relativePath === ".")
		) {
			return { files: await this.diffSingleRepo(root, opts) };
		}

		// When a specific path or repo prefix is requested, match the most specific repo first.
		if (opts.path) {
			const cleanPath = normPath(opts.path).replace(/^\/+|\/+$/g, "");
			const sortedBySpecificity = [...discovered].sort((a, b) => {
				if (a.relativePath === ".") return 1;
				if (b.relativePath === ".") return -1;
				return b.relativePath.length - a.relativePath.length;
			});
			for (const repo of sortedBySpecificity) {
				if (repo.relativePath === ".") {
					const files = await this.diffSingleRepo(repo.repoRoot, { ...opts, path: cleanPath });
					return { files };
				}
				if (cleanPath === repo.relativePath) {
					const rawFiles = await this.diffSingleRepo(repo.repoRoot, {
						...opts,
						path: undefined,
					});
					return {
						files: rawFiles.map((f) => ({
							...f,
							path: prefixRepoPath(repo.relativePath, f.path),
							...(f.origPath ? { origPath: prefixRepoPath(repo.relativePath, f.origPath) } : {}),
						})),
					};
				}
				if (cleanPath.startsWith(`${repo.relativePath}/`)) {
					const localPath = cleanPath.slice(repo.relativePath.length + 1);
					const rawFiles = await this.diffSingleRepo(repo.repoRoot, {
						...opts,
						path: localPath,
					});
					return {
						files: rawFiles.map((f) => ({
							...f,
							path: prefixRepoPath(repo.relativePath, f.path),
							...(f.origPath ? { origPath: prefixRepoPath(repo.relativePath, f.origPath) } : {}),
						})),
					};
				}
			}
			return { files: [] };
		}

		// No path filter: aggregate diffs across all discovered repos.
		const childRepoSet = new Set(
			discovered.filter((r) => r.relativePath !== ".").map((r) => r.relativePath),
		);
		const chunks = await mapConcurrent(discovered, GIT_CONCURRENCY, async (repo) => {
			try {
				const rawFiles = await this.diffSingleRepo(repo.repoRoot, {
					...opts,
					path: undefined,
				});
				const filtered =
					repo.relativePath === "." && childRepoSet.size > 0
						? rawFiles.filter((f) => !childRepoSet.has(f.path.replace(/\/+$/, "")))
						: rawFiles;
				return filtered.map((f) => ({
					...f,
					path: prefixRepoPath(repo.relativePath, f.path),
					...(f.origPath ? { origPath: prefixRepoPath(repo.relativePath, f.origPath) } : {}),
				}));
			} catch (err) {
				if (err instanceof GitError && err.code === "git_unavailable") throw err;
				return [] as GitDiffFile[];
			}
		});

		return { files: chunks.flat() };
	}
}

/** Split one unified diff stream into per-file bodies (paths normalized to POSIX). */
export function parseUnifiedDiff(raw: string): GitDiffFile[] {
	const out: GitDiffFile[] = [];
	let current: GitDiffFile | null = null;
	for (const line of raw.split("\n")) {
		// `diff --git a/<old> b/<new>` — the b side is the working-tree name.
		const m = /^diff --git "?(?:a\/(.+?))? ?"?"?b\/(.+?)"?$/.exec(line);
		if (m) {
			if (current) out.push(current);
			current = {
				path: normPath(m[2]!),
				change: "modified",
				patch: "",
				binary: false,
				...(m[1] && m[1] !== m[2] ? { origPath: normPath(m[1]) } : {}),
			};
			continue;
		}
		if (!current) continue;
		if (line.startsWith("new file mode")) current.change = "added";
		else if (line.startsWith("deleted file mode")) current.change = "deleted";
		else if (line.startsWith("Binary files")) current.binary = true;
		else if (line.startsWith("rename from")) current.change = "renamed";
		else if (line.startsWith("GIT binary patch")) current.binary = true;
		current.patch += line + "\n";
	}
	if (current) out.push(current);
	return out;
}

function normPath(p: string): string {
	return p.replace(/\\/g, "/");
}
