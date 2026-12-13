/**
 * Local daemon HTTP service for workspace media streaming (HTTP Range) and
 * sandboxed Mod static assets (dynamic CSP), gated by short-lived opaque
 * tickets so the long-lived daemon token never enters an iframe URL or DOM
 * (ADR-0009, feature-composable-ui/T-003).
 */

import { createReadStream, existsSync, realpathSync, statSync } from "node:fs";
import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, extname, join, relative, resolve, sep } from "node:path";
import type { UiMediaTicketResult, UiModSummary, UiModTicketResult } from "@pie/protocol";

const DEFAULT_MEDIA_TTL_MS = 5 * 60_000;
const MAX_MEDIA_TTL_MS = 30 * 60_000;
const DEFAULT_MOD_TTL_MS = 30 * 60_000;
const MAX_MOD_TTL_MS = 2 * 60 * 60_000;
const ABSOLUTE_TICKET_CAP_MS = 2 * 60 * 60_000;
const MIN_TTL_MS = 10;

export class UiHttpError extends Error {
	constructor(
		readonly code: string,
		message: string,
	) {
		super(message);
		this.name = "UiHttpError";
	}
}

interface MediaTicketRecord {
	filePath: string;
	mimeType: string;
	size: number;
	ttlMs: number;
	expiresAt: number;
	hardExpiresAt: number;
}

interface ModTicketRecord {
	modId: string;
	rootDir: string;
	entry: string;
	csp: string;
	ttlMs: number;
	expiresAt: number;
	hardExpiresAt: number;
}

const MIME_BY_EXT: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".htm": "text/html; charset=utf-8",
	".js": "application/javascript; charset=utf-8",
	".mjs": "application/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
	".ico": "image/x-icon",
	".mp4": "video/mp4",
	".webm": "video/webm",
	".mov": "video/quicktime",
	".mp3": "audio/mpeg",
	".wav": "audio/wav",
	".ogg": "audio/ogg",
	".m4a": "audio/mp4",
	".flac": "audio/flac",
	".pdf": "application/pdf",
	".txt": "text/plain; charset=utf-8",
	".md": "text/markdown; charset=utf-8",
	".woff": "font/woff",
	".woff2": "font/woff2",
	".ttf": "font/ttf",
};

export function mimeTypeForPath(filePath: string): string {
	return MIME_BY_EXT[extname(filePath).toLowerCase()] ?? "application/octet-stream";
}

function isWithinRoot(rootReal: string, candidateReal: string): boolean {
	const rel = relative(rootReal, candidateReal);
	return rel !== "" && !rel.startsWith("..") && !rel.startsWith(sep) && !rel.includes(`..${sep}`);
}

/**
 * Builds a strict Content-Security-Policy for a sandboxed Mod iframe.
 * Because `sandbox="allow-scripts"` assigns an opaque origin, `'self'` alone
 * cannot match the daemon origin; we explicitly scope allowed local origins to
 * `daemonOrigin` and keep external `connect-src` at `'none'` unless the Mod
 * declares both `permissions: ["network"]` and explicit `networkAllowlist`.
 */
export function buildModCsp(mod: UiModSummary, daemonOrigin: string): string {
	const hasNetwork = mod.permissions.includes("network") && mod.networkAllowlist.length > 0;
	const allowOrigins = hasNetwork ? mod.networkAllowlist.join(" ") : "";
	const connectSrc = hasNetwork ? allowOrigins : "'none'";
	const imgSrc = [daemonOrigin, "data:", "blob:", allowOrigins].filter(Boolean).join(" ");
	const mediaSrc = [daemonOrigin, "blob:", allowOrigins].filter(Boolean).join(" ");
	return [
		"default-src 'none'",
		`script-src ${daemonOrigin} 'unsafe-inline'`,
		`style-src ${daemonOrigin} 'unsafe-inline'`,
		`img-src ${imgSrc}`,
		`media-src ${mediaSrc}`,
		`font-src ${daemonOrigin} data:`,
		`connect-src ${connectSrc}`,
		"object-src 'none'",
		"base-uri 'none'",
		"form-action 'none'",
	].join("; ");
}

function parseRangeHeader(
	header: string,
	totalSize: number,
): { start: number; end: number } | "invalid" {
	const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
	if (!match) return "invalid";
	const [, startRaw, endRaw] = match;
	if (!startRaw && !endRaw) return "invalid";

	let start: number;
	let end: number;
	if (!startRaw) {
		const suffix = Number(endRaw);
		if (!Number.isFinite(suffix) || suffix <= 0) return "invalid";
		start = Math.max(0, totalSize - suffix);
		end = totalSize - 1;
	} else {
		start = Number(startRaw);
		end = endRaw ? Number(endRaw) : totalSize - 1;
	}

	if (
		!Number.isInteger(start) ||
		!Number.isInteger(end) ||
		start < 0 ||
		start >= totalSize ||
		end < start
	) {
		return "invalid";
	}
	return { start, end: Math.min(end, totalSize - 1) };
}

/**
 * Lightweight browser bootstrap script served at `/pie-mod-sdk.js`.
 * Exposes `window.pie` inside sandboxed Mod iframes (`sandbox="allow-scripts"`):
 * applies injected `--pie-*` CSS custom properties automatically, bridges
 * reactive state and RPC calls over `postMessage`, and reports uncaught errors
 * back to the host slot for isolated recovery.
 */
export const PIE_MOD_SDK_SOURCE = `(() => {
  const CHANNEL = "pie-mod";
  const VERSION = 1;
  let seq = 0;
  let currentState = null;
  let currentProps = {};
  let currentTheme = {};
  const pending = new Map();
  const initListeners = new Set();
  const stateListeners = new Set();
  const themeListeners = new Set();

  function applyThemeVars(vars) {
    if (!vars || typeof vars !== "object") return;
    currentTheme = vars;
    const root = document.documentElement;
    for (const [k, v] of Object.entries(vars)) {
      if (k.startsWith("--pie-") && typeof v === "string") {
        root.style.setProperty(k, v);
      }
    }
  }

  function post(msg) {
    window.parent.postMessage({ channel: CHANNEL, v: VERSION, ...msg }, "*");
  }

  function request(method, args = {}) {
    const id = "m-" + (++seq);
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      post({ type: "request", id, method, args });
    });
  }

  window.addEventListener("message", (event) => {
    const msg = event.data;
    if (!msg || typeof msg !== "object" || msg.channel !== CHANNEL || msg.v !== VERSION) return;
    if (msg.type === "init" && msg.payload) {
      currentProps = msg.payload.props || {};
      currentState = msg.payload.state || null;
      applyThemeVars(msg.payload.themeVars);
      for (const cb of initListeners) cb(msg.payload);
      if (currentState) for (const cb of stateListeners) cb(currentState);
      for (const cb of themeListeners) cb(currentTheme);
    } else if (msg.type === "state") {
      currentState = msg.payload || null;
      for (const cb of stateListeners) cb(currentState);
    } else if (msg.type === "theme") {
      applyThemeVars(msg.payload);
      for (const cb of themeListeners) cb(currentTheme);
    } else if (msg.type === "response" && typeof msg.id === "string") {
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      if (msg.ok) entry.resolve(msg.data);
      else entry.reject(new Error(String(msg.error || "bridge_error")));
    }
  });

  function cleanSourcePath(raw) {
    if (typeof raw !== "string" || !raw) return "";
    return raw
      .replace(new RegExp("https?://[^/\\\\s]+/pie-mod/[^/\\\\s]+/", "g"), "")
      .replace(new RegExp("/pie-mod/[^/\\\\s]+/", "g"), "");
  }

  function formatLocation(file, line, col) {
    const clean = cleanSourcePath(file);
    if (!clean) return undefined;
    if (typeof line === "number" && line > 0) {
      return typeof col === "number" && col > 0 ? clean + ":" + line + ":" + col : clean + ":" + line;
    }
    return clean;
  }

  function trimText(val, maxLen) {
    const s = String(val == null ? "" : val).trim();
    return s.length > maxLen ? s.slice(0, maxLen) + "…" : s;
  }

  function emitDiagnostic(kind, message, opts) {
    const o = opts || {};
    post({
      type: "diagnostic",
      kind,
      message: trimText(message || "Mod runtime error", 400),
      ...(o.detail ? { detail: trimText(cleanSourcePath(o.detail), 1200) } : {}),
      ...(o.source ? { source: trimText(o.source, 240) } : {}),
      fatal: Boolean(o.fatal),
    });
  }

  window.addEventListener("error", (ev) => {
    const stack = ev.error && typeof ev.error.stack === "string" ? ev.error.stack : undefined;
    emitDiagnostic("runtime_error", ev.message || "Uncaught Mod error", {
      source: formatLocation(ev.filename, ev.lineno, ev.colno),
      detail: stack,
      fatal: true,
    });
  });
  window.addEventListener("unhandledrejection", (ev) => {
    const reason = ev.reason;
    const message = reason && reason.message ? reason.message : (reason || "Unhandled rejection");
    const stack = reason && typeof reason.stack === "string" ? reason.stack : undefined;
    emitDiagnostic("unhandled_rejection", message, {
      detail: stack,
      fatal: true,
    });
  });
  document.addEventListener("securitypolicyviolation", (ev) => {
    const directive = ev.effectiveDirective || ev.violatedDirective || "csp";
    const blocked = cleanSourcePath(ev.blockedURI || "inline");
    emitDiagnostic("csp_violation", "CSP blocked " + directive + " (" + blocked + ")", {
      source: formatLocation(ev.sourceFile, ev.lineNumber, ev.columnNumber),
      detail: "violatedDirective=" + (ev.violatedDirective || directive) + "; blockedURI=" + blocked,
      fatal: false,
    });
  });

  if (typeof console !== "undefined" && typeof console.error === "function") {
    const origConsoleError = console.error.bind(console);
    let consoleErrCount = 0;
    console.error = (...args) => {
      origConsoleError(...args);
      if (consoleErrCount >= 20) return;
      consoleErrCount += 1;
      const text = args
        .map((a) => {
          if (a instanceof Error) return a.message || String(a);
          if (typeof a === "string") return a;
          try { return JSON.stringify(a); } catch { return String(a); }
        })
        .join(" ");
      if (text.trim()) {
        emitDiagnostic("console_error", text, { fatal: false });
      }
    };
  }

  window.pie = Object.freeze({
    version: VERSION,
    getState: () => currentState,
    getProps: () => currentProps,
    getTheme: () => currentTheme,
    onInit: (cb) => { initListeners.add(cb); return () => initListeners.delete(cb); },
    onState: (cb) => { stateListeners.add(cb); if (currentState) cb(currentState); return () => stateListeners.delete(cb); },
    onTheme: (cb) => { themeListeners.add(cb); return () => themeListeners.delete(cb); },
    run: (command, args) => request("run", { command, args: args || {} }),
    setShared: (key, value) => request("shared.set", { key, value }),
    listFiles: (path) => request("fs.list", path ? { path } : {}),
    readFile: (path) => request("fs.read", { path }),
    writeFile: (path, content, expectedRevision) => request("fs.write", { path, content, expectedRevision }),
    getMediaUrl: (path) => request("media.ticket", { path }).then((r) => r.url),
    getMediaTicket: (path) => request("media.ticket", { path }),
    invokeAction: (action, args, sessionId) => request("action.invoke", { action, args: args || {}, ...(sessionId ? { sessionId } : {}) }),
    reportError: (message, detail) => emitDiagnostic("runtime_error", message, { detail, fatal: false }),
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => post({ type: "ready" }), { once: true });
  } else {
    post({ type: "ready" });
  }
})();
`;

export class UiHttpService {
	private readonly mediaTickets = new Map<string, MediaTicketRecord>();
	private readonly modTickets = new Map<string, ModTicketRecord>();

	constructor(private readonly agentDir: string) {}

	private pruneExpired(now = Date.now()): void {
		for (const [k, v] of this.mediaTickets) {
			if (v.expiresAt <= now || v.hardExpiresAt <= now) this.mediaTickets.delete(k);
		}
		for (const [k, v] of this.modTickets) {
			if (v.expiresAt <= now || v.hardExpiresAt <= now) this.modTickets.delete(k);
		}
	}

	private renewSliding(rec: { ttlMs: number; expiresAt: number; hardExpiresAt: number }, now: number): void {
		rec.expiresAt = Math.min(rec.hardExpiresAt, now + rec.ttlMs);
	}

	issueMediaTicket(
		workspaceDir: string,
		relPath: string,
		ttlMs = DEFAULT_MEDIA_TTL_MS,
		hardMaxTtlMs?: number,
	): UiMediaTicketResult {
		this.pruneExpired();
		if (!relPath || relPath.startsWith("/") || relPath.startsWith("\\") || relPath.includes("\0")) {
			throw new UiHttpError("invalid_args", "Media path must be a relative workspace path");
		}
		const segments = relPath.split(/[\\/]/);
		if (segments.some((s) => s === "" || s === "." || s === "..")) {
			throw new UiHttpError("forbidden", "Path traversal is not permitted");
		}

		let workspaceReal: string;
		try {
			workspaceReal = realpathSync(resolve(workspaceDir));
		} catch {
			throw new UiHttpError("not_found", "Workspace directory not found");
		}

		const candidate = join(workspaceReal, relPath);
		if (!existsSync(candidate)) {
			throw new UiHttpError("not_found", `Media file not found: ${relPath}`);
		}

		let targetReal: string;
		try {
			targetReal = realpathSync(candidate);
		} catch {
			throw new UiHttpError("not_found", `Media file unreadable: ${relPath}`);
		}

		if (!isWithinRoot(workspaceReal, targetReal)) {
			throw new UiHttpError("forbidden", "Media path escapes workspace boundary");
		}

		const authReal = existsSync(join(this.agentDir, "auth.json"))
			? realpathSync(join(this.agentDir, "auth.json"))
			: resolve(this.agentDir, "auth.json");
		if (targetReal === authReal || basename(targetReal) === "auth.json") {
			throw new UiHttpError("forbidden", "auth.json is never exposed over HTTP");
		}

		const st = statSync(targetReal);
		if (!st.isFile()) {
			throw new UiHttpError("invalid_args", "Media target must be a regular file");
		}

		const clampedTtl = Math.max(MIN_TTL_MS, Math.min(MAX_MEDIA_TTL_MS, Math.round(ttlMs)));
		const now = Date.now();
		const expiresAt = now + clampedTtl;
		const hardSpan =
			hardMaxTtlMs !== undefined
				? Math.max(clampedTtl, Math.min(ABSOLUTE_TICKET_CAP_MS, Math.round(hardMaxTtlMs)))
				: ABSOLUTE_TICKET_CAP_MS;
		const hardExpiresAt = now + hardSpan;
		const ticket = randomBytes(24).toString("base64url");
		const mimeType = mimeTypeForPath(targetReal);
		this.mediaTickets.set(ticket, {
			filePath: targetReal,
			mimeType,
			size: st.size,
			ttlMs: clampedTtl,
			expiresAt,
			hardExpiresAt,
		});

		return {
			ticket,
			urlPath: `/pie-media/${ticket}`,
			expiresAt: new Date(expiresAt).toISOString(),
			mimeType,
			size: st.size,
		};
	}

	issueModTicket(
		mod: UiModSummary,
		daemonOrigin: string,
		ttlMs = DEFAULT_MOD_TTL_MS,
		hardMaxTtlMs?: number,
	): UiModTicketResult {
		this.pruneExpired();
		if (!mod.sourceDir || !existsSync(mod.sourceDir)) {
			throw new UiHttpError("not_found", `Mod "${mod.id}" has no source directory`);
		}
		const rootReal = realpathSync(mod.sourceDir);
		const entryPath = resolve(rootReal, mod.entry);
		if (!existsSync(entryPath) || !isWithinRoot(rootReal, realpathSync(entryPath))) {
			throw new UiHttpError("not_found", `Mod "${mod.id}" entry "${mod.entry}" is missing or invalid`);
		}

		const clampedTtl = Math.max(MIN_TTL_MS, Math.min(MAX_MOD_TTL_MS, Math.round(ttlMs)));
		const now = Date.now();
		const expiresAt = now + clampedTtl;
		const hardSpan =
			hardMaxTtlMs !== undefined
				? Math.max(clampedTtl, Math.min(ABSOLUTE_TICKET_CAP_MS, Math.round(hardMaxTtlMs)))
				: ABSOLUTE_TICKET_CAP_MS;
		const hardExpiresAt = now + hardSpan;
		const ticket = randomBytes(24).toString("base64url");
		const csp = buildModCsp(mod, daemonOrigin);
		this.modTickets.set(ticket, {
			modId: mod.id,
			rootDir: rootReal,
			entry: mod.entry,
			csp,
			ttlMs: clampedTtl,
			expiresAt,
			hardExpiresAt,
		});

		const basePath = `/pie-mod/${ticket}/`;
		return {
			ticket,
			modId: mod.id,
			entryUrlPath: `${basePath}${mod.entry}`,
			basePath,
			expiresAt: new Date(expiresAt).toISOString(),
			csp,
		};
	}

	/**
	 * Attempts to serve `/pie-media/<ticket>` or `/pie-mod/<ticket>/<asset>`.
	 * Returns `true` when the route matched and the response has been handled.
	 */
	handleHttpRequest(req: IncomingMessage, res: ServerResponse): boolean {
		const rawUrl = req.url ?? "";
		const pathname = rawUrl.split("?")[0] ?? "";
		if (pathname === "/pie-mod-sdk.js") {
			if (req.method !== "GET" && req.method !== "HEAD") {
				res.writeHead(405);
				res.end();
				return true;
			}
			const body = Buffer.from(PIE_MOD_SDK_SOURCE, "utf8");
			res.writeHead(200, {
				"content-type": "application/javascript; charset=utf-8",
				"content-length": String(body.length),
				"cache-control": "no-store",
				"x-content-type-options": "nosniff",
				"access-control-allow-origin": "*",
				"cross-origin-resource-policy": "cross-origin",
			});
			if (req.method === "HEAD") res.end();
			else res.end(body);
			return true;
		}
		if (pathname.startsWith("/pie-media/")) {
			this.serveMedia(req, res, pathname.slice("/pie-media/".length));
			return true;
		}
		if (pathname.startsWith("/pie-mod/")) {
			this.serveModAsset(req, res, pathname.slice("/pie-mod/".length));
			return true;
		}
		return false;
	}

	private serveMedia(req: IncomingMessage, res: ServerResponse, rawTicket: string): void {
		if (req.method !== "GET" && req.method !== "HEAD") {
			res.writeHead(405);
			res.end();
			return;
		}
		const now = Date.now();
		this.pruneExpired(now);
		const ticket = rawTicket.trim();
		const rec = this.mediaTickets.get(ticket);
		if (!rec || rec.expiresAt <= now || rec.hardExpiresAt <= now) {
			res.writeHead(401, { "content-type": "text/plain; charset=utf-8" });
			res.end("invalid or expired media ticket");
			return;
		}
		this.renewSliding(rec, now);

		let size: number;
		try {
			const st = statSync(rec.filePath);
			if (!st.isFile()) {
				res.writeHead(404);
				res.end();
				return;
			}
			size = st.size;
		} catch {
			res.writeHead(404);
			res.end();
			return;
		}

		const commonHeaders: Record<string, string> = {
			"content-type": rec.mimeType,
			"accept-ranges": "bytes",
			"cache-control": "private, no-store",
			"referrer-policy": "no-referrer",
			"x-content-type-options": "nosniff",
			"access-control-allow-origin": "*",
			"cross-origin-resource-policy": "cross-origin",
		};

		const rangeHeader = req.headers.range;
		if (rangeHeader) {
			const parsed = parseRangeHeader(rangeHeader, size);
			if (parsed === "invalid") {
				res.writeHead(416, {
					...commonHeaders,
					"content-range": `bytes */${size}`,
				});
				res.end();
				return;
			}
			const { start, end } = parsed;
			const length = end - start + 1;
			res.writeHead(206, {
				...commonHeaders,
				"content-range": `bytes ${start}-${end}/${size}`,
				"content-length": String(length),
			});
			if (req.method === "HEAD") {
				res.end();
				return;
			}
			const stream = createReadStream(rec.filePath, { start, end });
			stream.on("error", () => {
				if (!res.headersSent) res.writeHead(500);
				res.end();
			});
			stream.pipe(res);
			return;
		}

		res.writeHead(200, {
			...commonHeaders,
			"content-length": String(size),
		});
		if (req.method === "HEAD") {
			res.end();
			return;
		}
		const stream = createReadStream(rec.filePath);
		stream.on("error", () => {
			if (!res.headersSent) res.writeHead(500);
			res.end();
		});
		stream.pipe(res);
	}

	private serveModAsset(req: IncomingMessage, res: ServerResponse, rest: string): void {
		if (req.method !== "GET" && req.method !== "HEAD") {
			res.writeHead(405);
			res.end();
			return;
		}
		const now = Date.now();
		this.pruneExpired(now);
		const slash = rest.indexOf("/");
		const ticket = slash >= 0 ? rest.slice(0, slash) : rest;
		const rawRel = slash >= 0 ? rest.slice(slash + 1) : "";
		const rec = this.modTickets.get(ticket);
		if (!rec || rec.expiresAt <= now || rec.hardExpiresAt <= now) {
			res.writeHead(401, { "content-type": "text/plain; charset=utf-8" });
			res.end("invalid or expired mod ticket");
			return;
		}
		this.renewSliding(rec, now);

		let decoded: string;
		try {
			decoded = decodeURIComponent(rawRel);
		} catch {
			res.writeHead(400);
			res.end();
			return;
		}
		const relPath = decoded === "" ? rec.entry : decoded;
		if (
			relPath.startsWith("/") ||
			relPath.startsWith("\\") ||
			relPath.includes("\0") ||
			relPath.split(/[\\/]/).some((seg) => seg === ".." || seg === ".")
		) {
			res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
			res.end("forbidden");
			return;
		}

		const candidate = join(rec.rootDir, relPath);
		if (!existsSync(candidate)) {
			res.writeHead(404);
			res.end();
			return;
		}

		let targetReal: string;
		try {
			targetReal = realpathSync(candidate);
		} catch {
			res.writeHead(404);
			res.end();
			return;
		}

		if (!isWithinRoot(rec.rootDir, targetReal)) {
			res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
			res.end("forbidden");
			return;
		}

		const st = statSync(targetReal);
		if (!st.isFile()) {
			res.writeHead(404);
			res.end();
			return;
		}

		res.writeHead(200, {
			"content-type": mimeTypeForPath(targetReal),
			"content-length": String(st.size),
			"content-security-policy": rec.csp,
			"cache-control": "no-store",
			"referrer-policy": "no-referrer",
			"x-content-type-options": "nosniff",
			"access-control-allow-origin": "*",
			"cross-origin-resource-policy": "cross-origin",
		});
		if (req.method === "HEAD") {
			res.end();
			return;
		}
		const stream = createReadStream(targetReal);
		stream.on("error", () => {
			if (!res.headersSent) res.writeHead(500);
			res.end();
		});
		stream.pipe(res);
	}

	clear(): void {
		this.mediaTickets.clear();
		this.modTickets.clear();
	}
}
