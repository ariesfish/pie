/**
 * Pure heuristic parser & placement splitter for Pi Extension Widgets
 * (`session.ext.widget`, feature-pi-native-governance/T-003).
 *
 * Converts v1 terminal line arrays into typed visual chunks:
 *   - bounded progress bar (`45%`, `[75%] Building…`, `80%: Indexing`)
 *   - checklist / plan blocks (`- [x] ...`, `[ ] ...`, `* [✓] ...`)
 *   - tabular metric strips (2+ consecutive `Key: Value` rows)
 *   - markdown fallback for arbitrary text
 */

export interface WidgetSurface {
	sessionId: string;
	key: string;
	lines: string[];
	placement?: "aboveEditor" | "belowEditor" | string;
}

export interface WidgetProgress {
	ratio: number;
	percent: number;
	label?: string;
}

export interface WidgetChecklistRow {
	text: string;
	done: boolean;
}

export interface WidgetMetricItem {
	label: string;
	value: string;
}

export type WidgetChunk =
	| { kind: "md"; text: string }
	| { kind: "plan"; rows: WidgetChecklistRow[] }
	| { kind: "metrics"; items: WidgetMetricItem[] };

export interface DecomposedWidget {
	chunks: WidgetChunk[];
	progress: WidgetProgress | null;
	summaryText: string;
}

const PROGRESS_RE = /^\[?(\d{1,3})\s*%\]?\s*:?\s*(.*)$/;
const PROGRESS_LABELED_RE = /^([A-Za-z0-9\u4e00-\u9fff _-]{1,28}?)\s*:\s*(\d{1,3})\s*%$/;
const CHECKBOX_RE = /^\s*[-*]?\s*\[([ xX✓✔])\]\s+(.+)$/;
const METRIC_RE = /^([A-Za-z0-9\u4e00-\u9fff][A-Za-z0-9\u4e00-\u9fff _/.-]{0,27}):\s+(.+)$/;

function isMetricLine(line: string): { label: string; value: string } | null {
	const trimmed = line.trim();
	if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("-") || trimmed.startsWith("*")) {
		return null;
	}
	if (trimmed.includes("://") || trimmed.startsWith("```")) return null;
	const match = METRIC_RE.exec(trimmed);
	if (!match) return null;
	const label = match[1]!.trim();
	const value = match[2]!.trim();
	if (!label || !value || value.length > 64) return null;
	return { label, value };
}

export function decomposeWidgetLines(lines: readonly string[]): DecomposedWidget {
	const chunks: WidgetChunk[] = [];
	let md: string[] = [];
	let progress: WidgetProgress | null = null;
	let inCodeFence = false;

	const flushMd = () => {
		const joined = md.join("\n").trim();
		if (joined.length > 0) {
			chunks.push({ kind: "md", text: joined });
		}
		md = [];
	};

	let i = 0;
	while (i < lines.length) {
		const rawLine = lines[i] ?? "";
		const trimmed = rawLine.trim();

		if (trimmed.startsWith("```")) {
			inCodeFence = !inCodeFence;
			md.push(rawLine);
			i += 1;
			continue;
		}
		if (inCodeFence) {
			md.push(rawLine);
			i += 1;
			continue;
		}

		// Consecutive checklist rows -> plan block
		if (CHECKBOX_RE.test(rawLine)) {
			flushMd();
			const rows: WidgetChecklistRow[] = [];
			while (i < lines.length && CHECKBOX_RE.test(lines[i] ?? "")) {
				const m = CHECKBOX_RE.exec(lines[i] ?? "")!;
				rows.push({
					text: m[2]!.trim(),
					done: m[1] !== " ",
				});
				i += 1;
			}
			chunks.push({ kind: "plan", rows });
			continue;
		}

		// Progress indicator line
		const pm = PROGRESS_RE.exec(trimmed);
		if (pm) {
			const pct = Number.parseInt(pm[1]!, 10);
			if (pct >= 0 && pct <= 100) {
				const label = pm[2]?.trim() || undefined;
				progress = {
					ratio: pct / 100,
					percent: pct,
					...(label ? { label } : {}),
				};
				i += 1;
				continue;
			}
		}
		const plm = PROGRESS_LABELED_RE.exec(trimmed);
		if (plm) {
			const pct = Number.parseInt(plm[2]!, 10);
			if (pct >= 0 && pct <= 100) {
				const label = plm[1]?.trim() || undefined;
				progress = {
					ratio: pct / 100,
					percent: pct,
					...(label ? { label } : {}),
				};
				i += 1;
				continue;
			}
		}

		// Two or more consecutive `Key: Value` lines -> compact metric chip strip
		const firstMetric = isMetricLine(rawLine);
		if (firstMetric && i + 1 < lines.length && isMetricLine(lines[i + 1] ?? "")) {
			flushMd();
			const items: WidgetMetricItem[] = [];
			while (i < lines.length) {
				const parsed = isMetricLine(lines[i] ?? "");
				if (!parsed) break;
				items.push(parsed);
				i += 1;
			}
			chunks.push({ kind: "metrics", items });
			continue;
		}

		md.push(rawLine);
		i += 1;
	}
	flushMd();

	const summaryText = buildSummary(progress, chunks, lines);
	return { chunks, progress, summaryText };
}

function buildSummary(
	progress: WidgetProgress | null,
	chunks: WidgetChunk[],
	rawLines: readonly string[],
): string {
	if (progress) {
		return progress.label ? `${progress.percent}% · ${progress.label}` : `${progress.percent}%`;
	}
	for (const chunk of chunks) {
		if (chunk.kind === "plan") {
			const done = chunk.rows.filter((r) => r.done).length;
			return `${done}/${chunk.rows.length}`;
		}
		if (chunk.kind === "metrics" && chunk.items.length > 0) {
			return chunk.items
				.slice(0, 2)
				.map((m) => `${m.label}: ${m.value}`)
				.join(" · ");
		}
	}
	const firstNonEmpty = rawLines.find((l) => l.trim().length > 0)?.trim() ?? "";
	return firstNonEmpty.length > 60 ? `${firstNonEmpty.slice(0, 57)}…` : firstNonEmpty;
}

export function splitWidgetsByPlacement(widgets: readonly WidgetSurface[]): {
	aboveEditor: WidgetSurface[];
	belowEditor: WidgetSurface[];
} {
	const aboveEditor: WidgetSurface[] = [];
	const belowEditor: WidgetSurface[] = [];
	for (const w of widgets) {
		if (w.placement === "belowEditor") belowEditor.push(w);
		else aboveEditor.push(w);
	}
	return { aboveEditor, belowEditor };
}
