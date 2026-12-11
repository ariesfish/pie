/**
 * Derives the daemon's HTTP origin from a WebSocket URL (`ws://` -> `http://`,
 * `wss://` -> `https://`) so Mod iframes and media streams never construct
 * URLs with the long-lived daemon token.
 */
export function daemonHttpOriginFromWsUrl(wsUrl: string | null): string | null {
	if (!wsUrl) return null;
	try {
		const u = new URL(wsUrl);
		if (u.protocol === "ws:") u.protocol = "http:";
		else if (u.protocol === "wss:") u.protocol = "https:";
		else if (u.protocol !== "http:" && u.protocol !== "https:") return null;
		return u.origin;
	} catch {
		return null;
	}
}

export function resolveDaemonTicketUrl(wsUrl: string | null, urlPath: string): string | null {
	const origin = daemonHttpOriginFromWsUrl(wsUrl);
	if (!origin || !urlPath.startsWith("/")) return null;
	return `${origin}${urlPath}`;
}
