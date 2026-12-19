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
});
