import MarkdownIt from "markdown-it";
import { highlightCode } from "@getpaseo/highlight";
import { renderMermaidSVG } from "beautiful-mermaid";

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

function fakeFilenameForLang(lang: string): string {
	const clean = lang.trim().toLowerCase().split(/\s+/)[0] ?? "";
	const map: Record<string, string> = {
		ts: "file.ts",
		typescript: "file.ts",
		tsx: "file.tsx",
		js: "file.js",
		javascript: "file.js",
		jsx: "file.jsx",
		json: "file.json",
		css: "file.css",
		html: "file.html",
		xml: "file.xml",
		md: "file.md",
		markdown: "file.md",
		py: "file.py",
		python: "file.py",
		rs: "file.rs",
		rust: "file.rs",
		go: "file.go",
		sh: "file.sh",
		bash: "file.sh",
		zsh: "file.sh",
		yaml: "file.yaml",
		yml: "file.yml",
		sql: "file.sql",
		c: "file.c",
		cpp: "file.cpp",
	};
	return map[clean] ?? (clean ? `file.${clean}` : "file.txt");
}

function renderHighlightedCode(code: string, lang: string): string {
	const normalized = code.replace(/\n$/, "");
	const filename = fakeFilenameForLang(lang);
	try {
		const lines = highlightCode(normalized, filename);
		return lines
			.map((tokens) =>
				tokens
					.map((tok) => {
						if (!tok.style) return escapeHtml(tok.text);
						const safeClass = tok.style.replace(/[^a-z0-9_-]/gi, "");
						return `<span class="hl-${safeClass}">${escapeHtml(tok.text)}</span>`;
					})
					.join(""),
			)
			.join("\n");
	} catch {
		return escapeHtml(normalized);
	}
}

function renderMermaidSafe(code: string): string | null {
	const trimmed = code.trim();
	if (!trimmed) return null;
	try {
		const rawSvg = renderMermaidSVG(trimmed, {
			bg: "var(--mm-bg)",
			fg: "var(--mm-fg)",
			line: "var(--mm-line)",
			accent: "var(--mm-accent)",
			muted: "var(--mm-muted)",
			surface: "var(--mm-surface)",
			border: "var(--mm-border)",
			transparent: true,
			font: "Inter, ui-sans-serif, system-ui, sans-serif",
		});
		if (!rawSvg || !rawSvg.includes("<svg")) return null;
		// Strip external Google Fonts @import so rendering stays 100% offline & crisp.
		return rawSvg.replace(/@import\s+url\([^)]+\);?/gi, "");
	} catch {
		return null;
	}
}

interface MarkdownEnv {
	copyLabel?: string;
	diagramLabel?: string;
	sourceLabel?: string;
}

const md = new MarkdownIt({
	html: false,
	linkify: true,
	breaks: true,
});

md.renderer.rules.fence = (tokens, idx, _options, env: unknown) => {
	const token = tokens[idx]!;
	const lang = (token.info ?? "").trim().split(/\s+/)[0] ?? "";
	const lowerLang = lang.toLowerCase();
	const safeLang = escapeHtml(lang || "text");
	const mEnv = env && typeof env === "object" ? (env as MarkdownEnv) : {};
	const copyText = escapeHtml(mEnv.copyLabel ?? "Copy");
	const diagramText = escapeHtml(mEnv.diagramLabel ?? "Diagram");
	const sourceText = escapeHtml(mEnv.sourceLabel ?? "Source");
	const encodedRaw = encodeURIComponent(token.content);

	if (lowerLang === "mermaid") {
		const svg = renderMermaidSafe(token.content);
		if (svg) {
			const codeBody = escapeHtml(token.content.replace(/\n$/, ""));
			return (
				`<div class="mermaid-block" data-lang="mermaid" data-view="diagram">` +
				`<div class="code-head">` +
				`<span class="code-lang mono">mermaid</span>` +
				`<div class="code-head-actions">` +
				`<button type="button" class="code-copy" data-mermaid-toggle="1" data-label-diagram="${diagramText}" data-label-source="${sourceText}">${sourceText}</button>` +
				`<button type="button" class="code-copy" data-copy-code="${encodedRaw}">${copyText}</button>` +
				`</div>` +
				`</div>` +
				`<div class="mermaid-canvas">${svg}</div>` +
				`<pre class="mermaid-source mono"><code>${codeBody}</code></pre>` +
				`</div>`
			);
		}
	}

	const body = renderHighlightedCode(token.content, lang);
	return `<div class="code-block" data-lang="${safeLang}"><div class="code-head"><span class="code-lang mono">${safeLang}</span><button type="button" class="code-copy" data-copy-code="${encodedRaw}">${copyText}</button></div><pre class="mono"><code>${body}</code></pre></div>`;
};

const defaultTableOpen =
	md.renderer.rules.table_open ??
	((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
const defaultTableClose =
	md.renderer.rules.table_close ??
	((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

md.renderer.rules.table_open = (tokens, idx, options, env, self) =>
	`<div class="md-table-wrap">${defaultTableOpen(tokens, idx, options, env, self)}`;

md.renderer.rules.table_close = (tokens, idx, options, env, self) =>
	`${defaultTableClose(tokens, idx, options, env, self)}</div>`;

const defaultLinkOpen =
	md.renderer.rules.link_open ??
	((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
	const token = tokens[idx]!;
	const rawHref = token.attrGet("href");
	const href = typeof rawHref === "string" ? rawHref : "";
	if (/^(https?:)?\/\//i.test(href)) {
		token.attrSet("target", "_blank");
		token.attrSet("rel", "noopener noreferrer");
	}
	return defaultLinkOpen(tokens, idx, options, env, self);
};

export function renderMarkdown(
	source: string,
	opts?: { copyLabel?: string; diagramLabel?: string; sourceLabel?: string },
): string {
	if (!source) return "";
	return md.render(source, {
		copyLabel: opts?.copyLabel ?? "Copy",
		diagramLabel: opts?.diagramLabel ?? "Diagram",
		sourceLabel: opts?.sourceLabel ?? "Source",
	} satisfies MarkdownEnv);
}
