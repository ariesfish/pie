/**
 * Built-in zero-build templates for `ui.mods.scaffold` and `ui.layouts.create`
 * (ADR-0009, feature-mod-authoring-studio/T-002).
 */

import type {
	DesktopLayoutDocument,
	UiLayoutTemplateKind,
	UiModManifest,
	UiModPermission,
	UiModTemplateKind,
} from "@pie/protocol";

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;");
}

export interface ScaffoldedModFiles {
	manifest: UiModManifest;
	html: string;
	js: string;
}

export function buildModScaffoldFiles(opts: {
	id: string;
	name: string;
	template: UiModTemplateKind;
	permissions: UiModPermission[];
}): ScaffoldedModFiles {
	const manifest: UiModManifest = {
		id: opts.id,
		name: opts.name,
		entry: "index.html",
		version: "0.1.0",
		permissions: opts.permissions,
		networkAllowlist: [],
	};

	const safeTitle = escapeHtml(opts.name);

	if (opts.template === "canvas") {
		const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle}</title>
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      height: 100%;
      background: var(--pie-surface-0, #FFFFFF);
      color: var(--pie-foreground, #14161A);
      font-family: system-ui, -apple-system, sans-serif;
      font-size: var(--pie-font-size, 14px);
    }
    .shell { display: flex; flex-direction: column; height: 100%; }
    .toolbar {
      display: flex; align-items: center; justify-content: space-between; gap: 8px;
      padding: 8px 12px;
      background: var(--pie-surface-1, #F6F7F9);
      border-bottom: 1px solid var(--pie-border, #E4E7EC);
    }
    .title { font-weight: 600; font-size: 13px; }
    .actions { display: flex; gap: 6px; }
    button {
      height: 28px; padding: 0 10px; border-radius: 6px; cursor: pointer;
      border: 1px solid var(--pie-border-strong, #D0D5DD);
      background: var(--pie-surface-0, #FFFFFF);
      color: var(--pie-foreground, #14161A);
      font-size: 12px; font-weight: 500;
    }
    button.primary {
      background: var(--pie-accent, #14161A);
      color: var(--pie-on-accent, #FFFFFF);
      border-color: transparent;
    }
    .stage { flex: 1; position: relative; min-height: 160px; overflow: hidden; }
    canvas { width: 100%; height: 100%; display: block; cursor: crosshair; }
    .status {
      padding: 6px 12px; font-size: 12px;
      color: var(--pie-foreground-muted, #4B5361);
      background: var(--pie-surface-1, #F6F7F9);
      border-top: 1px solid var(--pie-border, #E4E7EC);
    }
  </style>
</head>
<body>
  <div class="shell">
    <div class="toolbar">
      <span class="title">${safeTitle}</span>
      <div class="actions">
        <button id="clear-btn" type="button">Clear pins</button>
        <button id="ask-btn" type="button" class="primary">Send to Pi</button>
      </div>
    </div>
    <div class="stage">
      <canvas id="stage-canvas"></canvas>
    </div>
    <div id="status" class="status">Click canvas to place pins.</div>
  </div>
  <script src="/pie-mod-sdk.js" crossorigin="anonymous"></script>
  <script src="./app.js" crossorigin="anonymous"></script>
</body>
</html>
`;
		const js = `(() => {
  const canvas = document.getElementById("stage-canvas");
  const statusEl = document.getElementById("status");
  const clearBtn = document.getElementById("clear-btn");
  const askBtn = document.getElementById("ask-btn");
  const ctx = canvas.getContext("2d");
  const SHARED_KEY = ${JSON.stringify(`mod:${opts.id}:pins`)};

  let pins = [];

  function cssVar(name, fallback) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  }

  function draw() {
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    ctx.fillStyle = cssVar("--pie-surface-0", "#FFFFFF");
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = cssVar("--pie-border", "#E4E7EC");
    ctx.lineWidth = 1;
    for (let x = 32; x < w; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, h);
      ctx.stroke();
    }
    for (let y = 32; y < h; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(w, y + 0.5);
      ctx.stroke();
    }

    const accent = cssVar("--pie-accent", "#14161A");
    const onAccent = cssVar("--pie-on-accent", "#FFFFFF");
    pins.forEach((pin, idx) => {
      const px = pin.x * w;
      const py = pin.y * h;
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(px, py, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = onAccent;
      ctx.font = "600 11px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(idx + 1), px, py);
    });
    statusEl.textContent = pins.length + " pin(s) placed.";
  }

  canvas.addEventListener("pointerdown", (ev) => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
    pins = [...pins, { x: Number(x.toFixed(3)), y: Number(y.toFixed(3)) }];
    draw();
    void window.pie.setShared(SHARED_KEY, pins);
  });

  clearBtn.addEventListener("click", () => {
    pins = [];
    draw();
    void window.pie.setShared(SHARED_KEY, pins);
  });

  askBtn.addEventListener("click", () => {
    void window.pie.run("session.prompt", {
      text: "Review " + pins.length + " canvas pin(s) from Mod ${opts.id}: " + JSON.stringify(pins),
    });
  });

  window.pie.onState((state) => {
    const remote = state && state.shared && state.shared[SHARED_KEY];
    if (Array.isArray(remote)) {
      pins = remote;
      draw();
    }
  });
  window.pie.onTheme(() => draw());

  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(() => resize()).observe(canvas);
  }
  window.addEventListener("resize", resize);
  resize();
})();
`;
		return { manifest, html, js };
	}

	// Default "starter" interactive panel template.
	const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${safeTitle}</title>
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      height: 100%;
      background: var(--pie-surface-0, #FFFFFF);
      color: var(--pie-foreground, #14161A);
      font-family: system-ui, -apple-system, sans-serif;
      font-size: var(--pie-font-size, 14px);
    }
    .panel { display: flex; flex-direction: column; height: 100%; padding: 14px; gap: 12px; }
    .head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .title { margin: 0; font-size: 15px; font-weight: 600; }
    .badge {
      padding: 2px 8px; border-radius: 999px; font-size: 12px;
      background: var(--pie-surface-2, #EEF0F4);
      color: var(--pie-foreground-muted, #4B5361);
    }
    .card {
      padding: 12px; border-radius: 8px;
      background: var(--pie-surface-1, #F6F7F9);
      border: 1px solid var(--pie-border, #E4E7EC);
      display: flex; flex-direction: column; gap: 8px;
    }
    label { font-size: 12px; color: var(--pie-foreground-muted, #4B5361); }
    input {
      width: 100%; height: 34px; padding: 0 10px; border-radius: 6px;
      border: 1px solid var(--pie-border-strong, #D0D5DD);
      background: var(--pie-surface-0, #FFFFFF);
      color: var(--pie-foreground, #14161A);
      font-size: 13px;
    }
    .row { display: flex; gap: 8px; }
    button {
      height: 32px; padding: 0 12px; border-radius: 6px; cursor: pointer;
      border: 1px solid var(--pie-border-strong, #D0D5DD);
      background: var(--pie-surface-0, #FFFFFF);
      color: var(--pie-foreground, #14161A);
      font-size: 13px; font-weight: 500;
    }
    button.primary {
      background: var(--pie-accent, #14161A);
      color: var(--pie-on-accent, #FFFFFF);
      border-color: transparent;
    }
    .meta { font-size: 12px; color: var(--pie-foreground-muted, #4B5361); }
  </style>
</head>
<body>
  <div class="panel">
    <div class="head">
      <h1 class="title">${safeTitle}</h1>
      <span id="layout-badge" class="badge">ready</span>
    </div>
    <div class="card">
      <label for="note-input">Shared workspace note</label>
      <input id="note-input" type="text" placeholder="Write a note synced across panels…" />
      <div class="row">
        <button id="save-btn" type="button" class="primary">Save note</button>
        <button id="prompt-btn" type="button">Send to Pi</button>
      </div>
      <div id="status" class="meta">Waiting for Pie state…</div>
    </div>
  </div>
  <script src="/pie-mod-sdk.js" crossorigin="anonymous"></script>
  <script src="./app.js" crossorigin="anonymous"></script>
</body>
</html>
`;

	const js = `(() => {
  const inputEl = document.getElementById("note-input");
  const saveBtn = document.getElementById("save-btn");
  const promptBtn = document.getElementById("prompt-btn");
  const badgeEl = document.getElementById("layout-badge");
  const statusEl = document.getElementById("status");
  const SHARED_KEY = ${JSON.stringify(`mod:${opts.id}:note`)};

  async function saveNote() {
    const value = inputEl.value.trim();
    statusEl.textContent = "Saving…";
    await window.pie.setShared(SHARED_KEY, value);
    statusEl.textContent = value ? "Saved: " + value : "Cleared note.";
  }

  saveBtn.addEventListener("click", () => void saveNote());
  inputEl.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      void saveNote();
    }
  });
  promptBtn.addEventListener("click", () => {
    const note = inputEl.value.trim() || "(empty note)";
    void window.pie.run("session.prompt", {
      text: "Update from Mod ${opts.id}: " + note,
    });
  });

  window.pie.onState((state) => {
    if (!state) return;
    badgeEl.textContent = state.activeLayoutId || "ready";
    const saved = state.shared && state.shared[SHARED_KEY];
    if (typeof saved === "string" && document.activeElement !== inputEl) {
      inputEl.value = saved;
    }
    statusEl.textContent = state.streaming ? "Pi is responding…" : "Connected to Pie.";
  });
})();
`;
	return { manifest, html, js };
}

export function buildLayoutTemplateDocument(opts: {
	id: string;
	name: string;
	template: UiLayoutTemplateKind;
	modId?: string;
}): DesktopLayoutDocument {
	const primaryContent = opts.modId
		? ({ mod: opts.modId } as const)
		: ({ builtin: "widgets" } as const);

	if (opts.template === "dual-session") {
		return {
			version: 1,
			id: opts.id,
			name: opts.name,
			readonly: false,
			keys: {
				"ctrl+shift+b": "layout.toggle:sidebar",
			},
			root: {
				type: "column",
				id: "root",
				background: "surface0",
				children: [
					{
						type: "block",
						id: "workspace_header",
						content: { builtin: "workspace_header" },
					},
					{
						type: "row",
						id: "dual_body",
						size: { weight: 1 },
						divider: { width: 1, color: "border" },
						children: [
							{
								type: "block",
								id: "sidebar",
								size: { px: 240 },
								min: 200,
								max: 360,
								resizable: true,
								hidden: true,
								background: "surface1",
								content: { builtin: "sidebar" },
							},
							{
								type: "block",
								id: "session_left",
								size: { weight: 1 },
								background: "surface0",
								content: { builtin: "session" },
							},
							{
								type: "block",
								id: "session_right",
								size: { weight: 1 },
								background: "surface0",
								content: { builtin: "session" },
							},
						],
					},
				],
			},
		};
	}

	if (opts.template === "studio") {
		return {
			version: 1,
			id: opts.id,
			name: opts.name,
			readonly: false,
			keys: {
				"ctrl+shift+f": "layout.toggle:studio_files",
			},
			root: {
				type: "column",
				id: "root",
				background: "surface0",
				children: [
					{
						type: "block",
						id: "workspace_header",
						content: { builtin: "workspace_header" },
					},
					{
						type: "row",
						id: "studio_body",
						size: { weight: 1 },
						divider: { width: 1, color: "border" },
						children: [
							{
								type: "block",
								id: "studio_files",
								size: { px: 340 },
								min: 240,
								max: 560,
								resizable: true,
								content: { builtin: "files" },
							},
							{
								type: "block",
								id: "studio_stage",
								size: { weight: 1 },
								content: primaryContent,
							},
							{
								type: "block",
								id: "studio_session",
								size: { px: 360 },
								min: 280,
								max: 540,
								resizable: true,
								content: { builtin: "session" },
							},
						],
					},
				],
			},
		};
	}

	// Default "split-mod": header + primary stage (Mod or Files) + right Pi session.
	return {
		version: 1,
		id: opts.id,
		name: opts.name,
		readonly: false,
		root: {
			type: "column",
			id: "root",
			background: "surface0",
			children: [
				{
					type: "block",
					id: "workspace_header",
					content: { builtin: "workspace_header" },
				},
				{
					type: "row",
					id: "main_body",
					size: { weight: 1 },
					divider: { width: 1, color: "border" },
					children: [
						{
							type: "block",
							id: "primary_stage",
							size: { weight: 1 },
							content: opts.modId ? { mod: opts.modId } : { builtin: "files" },
						},
						{
							type: "block",
							id: "copilot_session",
							size: { px: 380 },
							min: 280,
							max: 560,
							resizable: true,
							content: { builtin: "session" },
						},
					],
				},
			],
		},
	};
}
