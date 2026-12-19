import { isThemeId, type ThemeId } from "../styles/themes";

export interface SavedConnection {
	url: string;
	workspace: string;
}

export interface InitialConnectionParams extends SavedConnection {
	token: string;
	theme: ThemeId | null;
	autoConnect: boolean;
	hasQueryToken: boolean;
}

const CONNECTION_STORAGE_KEY = "pie-web-connection";
const SESSION_TOKEN_KEY = "pie-web-session-token";
export const DEFAULT_DAEMON_URL = "ws://127.0.0.1:8760";

export function normalizeWsUrl(raw: string): string | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;
	const candidate = /^[a-z]+:\/\//i.test(trimmed) ? trimmed : `ws://${trimmed}`;
	try {
		const parsed = new URL(candidate);
		if (parsed.protocol === "http:") parsed.protocol = "ws:";
		else if (parsed.protocol === "https:") parsed.protocol = "wss:";
		else if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") return null;
		const cleanPath = parsed.pathname === "/" ? "" : parsed.pathname;
		return `${parsed.protocol}//${parsed.host}${cleanPath}`;
	} catch {
		return null;
	}
}

export function readSavedConnection(): SavedConnection {
	if (typeof localStorage === "undefined") {
		return { url: DEFAULT_DAEMON_URL, workspace: "" };
	}
	try {
		const raw = localStorage.getItem(CONNECTION_STORAGE_KEY);
		if (!raw) return { url: DEFAULT_DAEMON_URL, workspace: "" };
		const parsed = JSON.parse(raw) as Partial<SavedConnection>;
		return {
			url: (typeof parsed.url === "string" && normalizeWsUrl(parsed.url)) || DEFAULT_DAEMON_URL,
			workspace: typeof parsed.workspace === "string" ? parsed.workspace : "",
		};
	} catch {
		return { url: DEFAULT_DAEMON_URL, workspace: "" };
	}
}

export function saveConnection(conn: SavedConnection): void {
	if (typeof localStorage === "undefined") return;
	try {
		// Persist only non-sensitive connection metadata (never bearer tokens in localStorage).
		localStorage.setItem(
			CONNECTION_STORAGE_KEY,
			JSON.stringify({ url: conn.url, workspace: conn.workspace }),
		);
	} catch {
		// Ignore quota errors.
	}
}

export function readSessionToken(): string {
	if (typeof sessionStorage === "undefined") return "";
	try {
		return sessionStorage.getItem(SESSION_TOKEN_KEY) ?? "";
	} catch {
		return "";
	}
}

export function writeSessionToken(token: string): void {
	if (typeof sessionStorage === "undefined") return;
	try {
		if (token) sessionStorage.setItem(SESSION_TOKEN_KEY, token);
		else sessionStorage.removeItem(SESSION_TOKEN_KEY);
	} catch {
		// Ignore storage errors.
	}
}

export function parseInitialConnectionParams(search: string): InitialConnectionParams {
	const saved = readSavedConnection();
	const sp = new URLSearchParams(search);
	const rawUrl = sp.get("url");
	const rawToken = sp.get("token");
	const rawWorkspace = sp.get("workspace");
	const rawTheme = sp.get("theme");

	const normalizedQueryUrl = rawUrl ? normalizeWsUrl(rawUrl) : null;
	const hasQueryToken = Boolean(rawToken && rawToken.trim());
	const hasQueryAuth = Boolean(normalizedQueryUrl && hasQueryToken);

	return {
		url: normalizedQueryUrl ?? saved.url,
		token: rawToken !== null ? rawToken.trim() : readSessionToken(),
		workspace: rawWorkspace !== null ? rawWorkspace.trim() : saved.workspace,
		theme: isThemeId(rawTheme) ? rawTheme : null,
		autoConnect: hasQueryAuth,
		hasQueryToken,
	};
}

/**
 * Strip `?token=` from browser URL bar / history immediately after reading it
 * so bearer credentials never linger in history or Referer headers.
 */
export function stripTokenFromLocation(): void {
	if (typeof window === "undefined" || !window.history?.replaceState) return;
	try {
		const url = new URL(window.location.href);
		if (!url.searchParams.has("token")) return;
		url.searchParams.delete("token");
		window.history.replaceState(null, "", url.pathname + url.search + url.hash);
	} catch {
		// Ignore malformed URLs in synthetic environments.
	}
}
