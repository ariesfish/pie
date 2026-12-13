/**
 * Generates version-synced `AGENTS.md` and `pie-mod.d.ts` under
 * `<agentDir>/pie/` so Pi Agents authoring desktop layouts and Mods always read
 * the live contract for this daemon version (ADR-0009, feature-composable-ui/T-007).
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import {
	BUILTIN_BLOCK_KINDS,
	DESKTOP_LAYOUT_VERSION,
	LAYOUT_COLOR_TOKENS,
	LAYOUT_ESCAPE_SHORTCUT,
	UI_MOD_PERMISSIONS,
} from "@pie/protocol";

function writeIfChanged(targetPath: string, content: string): void {
	if (existsSync(targetPath)) {
		try {
			if (readFileSync(targetPath, "utf8") === content) return;
		} catch {
			// Fall through and rewrite.
		}
	}
	mkdirSync(dirname(targetPath), { recursive: true });
	const tmp = `${targetPath}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
	writeFileSync(tmp, content, "utf8");
	renameSync(tmp, targetPath);
}

export function generatePieUiAgentsMd(): string {
	const blocksList = BUILTIN_BLOCK_KINDS.map((k) => `\`${k}\``).join(", ");
	const colorTokensList = LAYOUT_COLOR_TOKENS.map((t) => `\`${t}\``).join(", ");
	const permsList = UI_MOD_PERMISSIONS.map((p) => `\`${p}\``).join(", ");

	return `# Pie Composable UI Guide

<!-- Generated automatically by @pie/daemon on startup. Do not edit by hand. -->

This folder controls Pie's **desktop** (Electron and wide Web) workbench interface
as files. Mobile/compact screens (\`< 720px\`) always keep Pie's companion view and
do not render desktop multi-column layouts or external Mods.

## Resolution Precedence (highest wins)

1. **Project**: \`<workspace>/.pi/pie/\`
2. **Global**: \`~/.pi/agent/pie/\` (this directory)
3. **Installed Pi Packages**: \`<package>/pie/\`
4. **Shipped** (read-only): built-in \`coding\` layout and bundled sample templates

Shipped layouts cannot be overwritten in place. Clone first via \`ui.layouts.clone\`
or create a new file under \`layouts/<name>.json\`.

## Layouts (\`layouts/<name>.json\`)

- Schema version: \`${DESKTOP_LAYOUT_VERSION}\`; filename \`<name>.json\` must match \`"id": "<name>"\`.
- Node types: \`row\`, \`column\`, \`stack\` (with \`active\` child id), \`block\`, plus optional \`floating\` overlays (\`edge\`: \`top|right|bottom|left\`, \`align\`: \`start|center|end\`).
- Built-in blocks: ${blocksList}.
  - \`session\` blocks support concurrent multi-session layouts: place two or more \`session\` blocks side-by-side (optionally pinning a default \`sessionId\`, or switching interactively per slot via \`layout.bindSession\`). Each slot streams independently with isolated transcripts, tool calls, widgets, and permission cards.
- Appearance color tokens: ${colorTokensList} (or strict hex \`#rgb\` / \`#rrggbb\`; arbitrary CSS strings are rejected).
- Host system surfaces (permission cards, settings, error banners) always preserve \`DESIGN.md\` contrast regardless of layout appearance overrides.
- Unbindable escape shortcut: \`${LAYOUT_ESCAPE_SHORTCUT}\` always restores the shipped \`coding\` layout and resets broken/hidden interaction state. Layouts attempting to rebind it are rejected.
- Broken saves keep the last known-good layout running and write diagnostics to \`<name>.error\`. Fixing the file clears \`<name>.error\` and hot-reloads live.

## Layout Commands

- \`layout.toggle\` \`{ id, hidden? }\` — toggle or set visibility of any node or floating overlay
- \`layout.resize\` \`{ id, px }\` — resize a fixed-size panel (clamped to \`min\`/\`max\`)
- \`layout.select\` \`{ stack, child }\` — switch the active child of a \`stack\`
- \`layout.switch\` \`{ name? }\` — switch to a named layout (or cycle)
- \`layout.reset\` \`{ name? }\` — clear persisted interaction overrides for a layout
- \`layout.bindSession\` \`{ id, sessionId }\` — bind (or unbind with \`null\`) a \`session\` block slot to a specific Pi session id without editing the layout declaration JSON

## External Mods (\`mods/<name>/\`)

\`\`\`text
mods/<name>/
  mod.json        # { "id", "name", "entry": "index.html", "permissions": [...], "networkAllowlist": [...] }
  index.html      # Standard HTML/CSS/JS; include <script src="/pie-mod-sdk.js" crossorigin="anonymous"></script> (use crossorigin="anonymous" on local scripts for full stack traces in sandboxed iframes)
  *.js, *.css     # Standard Web assets (Canvas/SVG/Video supported)
\`\`\`

### Sandbox & Security Boundaries

- Mods run inside a strict \`<iframe sandbox="allow-scripts">\` (no \`allow-same-origin\`, no \`allow-forms\`, no host storage sharing, \`Referrer-Policy: no-referrer\`). Use \`<button type="button">\` + \`click\`/\`keydown\` handlers rather than native \`<form>\` submission.
- **No arbitrary shell \`exec\`**: domain operations live in Pi extensions and are invoked deterministically via \`pie.invokeAction(name, args)\` (no LLM turn, enforced by ADR-0002 permissions and project trust).
- Valid \`mod.json\` permissions: ${permsList}.
- External network requests are blocked by default (\`connect-src 'none'\`). Declare both \`"network"\` in \`permissions\` and explicit origins in \`networkAllowlist\`.
- Workspace media streaming uses \`pie.getMediaUrl(relPath)\`, which exchanges a short-lived single-path HTTP Range ticket without exposing the daemon token. \`auth.json\` is never accessible.
- See \`pie-mod.d.ts\` beside this file for the exact \`window.pie\` API and \`--pie-*\` CSS custom properties.

## Validate Before Finishing

\`\`\`sh
npm run ui:check -- path/to/layout.json path/to/mods/my-mod
\`\`\`

- \`ui:check\` exits \`0\` when valid and non-zero with exact field/syntax diagnostics on failure.
- After hot-reloading a Mod in Pie Desktop/Web, browser runtime errors, unhandled promise rejections, CSP violations, \`console.error\`, and \`pie\` Bridge rejections are captured automatically and mirrored to:
  - \`~/.pi/agent/pie/runtime-diagnostics.json\` (all workspaces, newest entries appended)
  - \`<modDir>/mod.runtime.log\` (writable project/global Mods; cleared automatically on clean reload)
- Always inspect \`runtime-diagnostics.json\` or \`mod.runtime.log\` after editing a Mod to verify zero runtime or CSP errors, and fix any reported issues before finishing.
- For visual confirmation of desktop and compact screens, run \`npm run ui-walkthrough\` and inspect the captured screenshots.
`;
}

export function generatePieModDts(): string {
	return `// Generated automatically by @pie/daemon. Do not edit by hand.
// Matches /pie-mod-sdk.js and packages/app/src/layout/mod-bridge.ts (Bridge v1).

export interface PieAttachedSessionSummary {
  sessionId: string;
  streaming: boolean;
  pendingPermissions: number;
  focused: boolean;
}

export interface PieModStateSnapshot {
  workspaceId: string | null;
  activeLayoutId: string;
  sessionId: string | null;
  streaming: boolean;
  attachedSessions: PieAttachedSessionSummary[];
  shared: Record<string, unknown>;
  widgets: Array<{ key: string; lines: string[]; placement?: string }>;
  toolCalls: Array<{ toolCallId: string; toolName: string; status: string }>;
}

export interface PieModThemeVars {
  "--pie-surface-0"?: string;
  "--pie-surface-1"?: string;
  "--pie-surface-2"?: string;
  "--pie-surface-code"?: string;
  "--pie-border"?: string;
  "--pie-border-strong"?: string;
  "--pie-foreground"?: string;
  "--pie-foreground-muted"?: string;
  "--pie-foreground-subtle"?: string;
  "--pie-accent"?: string;
  "--pie-on-accent"?: string;
  "--pie-success"?: string;
  "--pie-warning"?: string;
  "--pie-danger"?: string;
  "--pie-font-size"?: string;
  [cssVar: \`--pie-\${string}\`]: string | undefined;
}

export interface PieModInitPayload {
  modId: string;
  nodeId: string;
  props: Record<string, unknown>;
  state: PieModStateSnapshot;
  themeVars: PieModThemeVars;
}

export interface PieMediaTicketInfo {
  url: string;
  expiresAt: string;
  mimeType: string;
  size: number;
}

export interface PieExtActionResult {
  action: string;
  toolCallId: string;
  content: unknown;
  details?: unknown;
  durationMs: number;
}

export type PieLayoutCommand =
  | "layout.toggle"
  | "layout.resize"
  | "layout.select"
  | "layout.switch"
  | "layout.reset"
  | "layout.bindSession"
  | "session.prompt"
  | "ui.sampleExtension.install";

export interface PieModFsEntry {
  path: string;
  name: string;
  kind: "file" | "dir" | "symlink";
  size: number | null;
  modifiedAt: string | null;
}

export interface PieModApi {
  readonly version: 1;
  getState(): PieModStateSnapshot | null;
  getProps(): Record<string, unknown>;
  getTheme(): PieModThemeVars;
  onInit(cb: (payload: PieModInitPayload) => void): () => void;
  onState(cb: (state: PieModStateSnapshot) => void): () => void;
  onTheme(cb: (vars: PieModThemeVars) => void): () => void;
  run(command: PieLayoutCommand | string, args?: Record<string, unknown>): Promise<unknown>;
  setShared(key: string, value: unknown): Promise<{ values: Record<string, unknown> }>;
  listFiles(path?: string): Promise<{ entries: PieModFsEntry[] }>;
  readFile(path: string): Promise<{ path: string; content: string; binary: boolean; truncated: boolean; bytes: number }>;
  writeFile(path: string, content: string, expectedRevision?: string): Promise<unknown>;
  getMediaUrl(path: string): Promise<string>;
  getMediaTicket(path: string): Promise<PieMediaTicketInfo>;
  invokeAction(action: string, args?: Record<string, unknown>, sessionId?: string): Promise<PieExtActionResult>;
  reportError(message: string, detail?: string): void;
}

declare global {
  interface Window {
    readonly pie: PieModApi;
  }
}

export {};
`;
}

export function syncGeneratedUiDocs(agentDir: string): {
	agentsMdPath: string;
	dtsPath: string;
} {
	const pieDir = join(agentDir, "pie");
	const agentsMdPath = join(pieDir, "AGENTS.md");
	const dtsPath = join(pieDir, "pie-mod.d.ts");
	writeIfChanged(agentsMdPath, generatePieUiAgentsMd());
	writeIfChanged(dtsPath, generatePieModDts());
	return { agentsMdPath, dtsPath };
}
