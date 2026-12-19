import { describe, expect, it } from "vitest";
import { renderMarkdown } from "./markdown";

describe("@pie/web markdown renderer", () => {
	it("escapes raw HTML while highlighting fenced code blocks with copy metadata", () => {
		const html = renderMarkdown(
			'Hello <script>alert(1)</script>\n\n```ts\nconst answer = 42;\n```',
		);
		expect(html).not.toContain("<script>");
		expect(html).toContain("&lt;script&gt;");
		expect(html).toContain('class="code-block"');
		expect(html).toContain('data-lang="ts"');
		expect(html).toContain("hl-keyword");
		expect(html).toContain("42");
	});

	it("wraps markdown tables in horizontal scroll containers", () => {
		const html = renderMarkdown("| Col A | Col B |\n| --- | --- |\n| 1 | 2 |");
		expect(html).toContain('<div class="md-table-wrap"><table>');
		expect(html).toContain("</table>\n</div>");
		expect(html).toContain("<th>Col A</th>");
	});

	it("renders mermaid fences to themed inline SVG with diagram/source toggle and degrades cleanly", () => {
		const html = renderMarkdown("```mermaid\ngraph LR\n  A[Client] --> B[Daemon]\n```");
		expect(html).toContain('class="mermaid-block"');
		expect(html).toContain("<svg");
		expect(html).toContain("data-mermaid-toggle");
		expect(html).not.toContain("fonts.googleapis.com");

		// Invalid / incomplete streaming mermaid falls back gracefully without throwing
		const partial = renderMarkdown("```mermaid\n\n```");
		expect(partial).toContain('class="code-block"');
	});
});
