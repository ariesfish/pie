export type DiffLineKind = "context" | "add" | "del";

export interface DiffLine {
	kind: DiffLineKind;
	text: string;
	oldLine: number | null;
	newLine: number | null;
}

export interface DiffHunk {
	header: string;
	oldStart: number;
	newStart: number;
	lines: DiffLine[];
}

export interface ParsedPatch {
	hunks: DiffHunk[];
	additions: number;
	deletions: number;
}

export interface InlineSpan {
	text: string;
	changed: boolean;
}

export interface SplitRow {
	left: DiffLine | null;
	right: DiffLine | null;
	leftSpans?: InlineSpan[];
	rightSpans?: InlineSpan[];
}

export type CollapsedItem<T> =
	| { type: "row"; row: T; index: number }
	| { type: "fold"; id: string; lines: T[] };

const HUNK_HEADER_RE = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/;

export function parseUnifiedPatch(patch: string): ParsedPatch {
	if (!patch) return { hunks: [], additions: 0, deletions: 0 };
	const rawLines = patch.split(/\r?\n/);
	const hunks: DiffHunk[] = [];
	let current: DiffHunk | null = null;
	let oldLine = 0;
	let newLine = 0;
	let additions = 0;
	let deletions = 0;

	for (const line of rawLines) {
		const m = HUNK_HEADER_RE.exec(line);
		if (m) {
			oldLine = Number(m[1]);
			newLine = Number(m[2]);
			current = {
				header: line,
				oldStart: oldLine,
				newStart: newLine,
				lines: [],
			};
			hunks.push(current);
			continue;
		}
		if (!current) continue;
		if (line.startsWith("\\ No newline")) continue;

		if (line.startsWith("+")) {
			current.lines.push({ kind: "add", text: line.slice(1), oldLine: null, newLine });
			newLine += 1;
			additions += 1;
		} else if (line.startsWith("-")) {
			current.lines.push({ kind: "del", text: line.slice(1), oldLine, newLine: null });
			oldLine += 1;
			deletions += 1;
		} else if (line.startsWith(" ")) {
			current.lines.push({ kind: "context", text: line.slice(1), oldLine, newLine });
			oldLine += 1;
			newLine += 1;
		}
	}

	return { hunks, additions, deletions };
}

/**
 * Compute lightweight word/prefix-suffix intra-line diff spans for a paired
 * deleted/added line. Preserves exact original text on both sides.
 */
export function computeInlineDiff(
	oldText: string,
	newText: string,
): { oldSpans: InlineSpan[]; newSpans: InlineSpan[] } {
	if (oldText === newText) {
		return {
			oldSpans: oldText ? [{ text: oldText, changed: false }] : [],
			newSpans: newText ? [{ text: newText, changed: false }] : [],
		};
	}

	const tokenize = (s: string) => s.match(/\w+|\s+|[^\w\s]+/g) ?? [];
	const a = tokenize(oldText);
	const b = tokenize(newText);

	let prefix = 0;
	const minLen = Math.min(a.length, b.length);
	while (prefix < minLen && a[prefix] === b[prefix]) prefix += 1;

	let suffix = 0;
	while (
		suffix < minLen - prefix &&
		a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
	) {
		suffix += 1;
	}

	const buildSpans = (tokens: string[], midEnd: number): InlineSpan[] => {
		const spans: InlineSpan[] = [];
		const pre = tokens.slice(0, prefix).join("");
		const mid = tokens.slice(prefix, midEnd).join("");
		const suf = suffix > 0 ? tokens.slice(midEnd).join("") : "";
		if (pre) spans.push({ text: pre, changed: false });
		if (mid) spans.push({ text: mid, changed: true });
		if (suf) spans.push({ text: suf, changed: false });
		return spans;
	};

	return {
		oldSpans: buildSpans(a, a.length - suffix),
		newSpans: buildSpans(b, b.length - suffix),
	};
}

/** Pair consecutive del/add runs side-by-side with inline word highlights. */
export function buildSplitRows(lines: DiffLine[]): SplitRow[] {
	const rows: SplitRow[] = [];
	let i = 0;
	while (i < lines.length) {
		const line = lines[i]!;
		if (line.kind === "context") {
			rows.push({ left: line, right: line });
			i += 1;
			continue;
		}
		const dels: DiffLine[] = [];
		const adds: DiffLine[] = [];
		while (i < lines.length && lines[i]!.kind === "del") {
			dels.push(lines[i]!);
			i += 1;
		}
		while (i < lines.length && lines[i]!.kind === "add") {
			adds.push(lines[i]!);
			i += 1;
		}
		const count = Math.max(dels.length, adds.length);
		for (let k = 0; k < count; k += 1) {
			const left = dels[k] ?? null;
			const right = adds[k] ?? null;
			if (left && right) {
				const { oldSpans, newSpans } = computeInlineDiff(left.text, right.text);
				rows.push({ left, right, leftSpans: oldSpans, rightSpans: newSpans });
			} else {
				rows.push({ left, right });
			}
		}
	}
	return rows;
}

/** Collapse long unchanged context runs (> 2 * keepEdge + 2) into expandable folds. */
export function collapseUnchangedRows(
	lines: DiffLine[],
	keepEdge = 3,
): CollapsedItem<DiffLine>[] {
	const out: CollapsedItem<DiffLine>[] = [];
	let i = 0;
	let foldSeq = 0;
	while (i < lines.length) {
		if (lines[i]!.kind !== "context") {
			out.push({ type: "row", row: lines[i]!, index: i });
			i += 1;
			continue;
		}
		const start = i;
		while (i < lines.length && lines[i]!.kind === "context") i += 1;
		const runLen = i - start;
		if (runLen <= keepEdge * 2 + 2) {
			for (let k = start; k < i; k += 1) {
				out.push({ type: "row", row: lines[k]!, index: k });
			}
		} else {
			for (let k = start; k < start + keepEdge; k += 1) {
				out.push({ type: "row", row: lines[k]!, index: k });
			}
			foldSeq += 1;
			out.push({
				type: "fold",
				id: `fold-${foldSeq}-${start}`,
				lines: lines.slice(start + keepEdge, i - keepEdge),
			});
			for (let k = i - keepEdge; k < i; k += 1) {
				out.push({ type: "row", row: lines[k]!, index: k });
			}
		}
	}
	return out;
}
