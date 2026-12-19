import { describe, expect, it } from "vitest";
import {
	DEFAULT_DAEMON_URL,
	normalizeWsUrl,
	parseInitialConnectionParams,
	readSavedConnection,
	readSessionToken,
	saveConnection,
	writeSessionToken,
} from "./connection-params";

function makeFakeStorage() {
	const store = new Map<string, string>();
	return {
		store,
		storage: {
			getItem: (k: string) => store.get(k) ?? null,
			setItem: (k: string, v: string) => {
				store.set(k, v);
			},
			removeItem: (k: string) => {
				store.delete(k);
			},
		},
	};
}

describe("@pie/web connection params", () => {
	it("normalizes ws/http/bare host daemon URLs and rejects invalid ones", () => {
		expect(normalizeWsUrl("127.0.0.1:8760")).toBe("ws://127.0.0.1:8760");
		expect(normalizeWsUrl("http://127.0.0.1:8760/")).toBe("ws://127.0.0.1:8760");
		expect(normalizeWsUrl("https://pie.local:8443/ws")).toBe("wss://pie.local:8443/ws");
		expect(normalizeWsUrl("ws://127.0.0.1:9000")).toBe("ws://127.0.0.1:9000");
		expect(normalizeWsUrl("ftp://example.com")).toBeNull();
		expect(normalizeWsUrl("   ")).toBeNull();
	});

	it("never stores bearer token in localStorage and enables auto-connect only with query auth", () => {
		const local = makeFakeStorage();
		const session = makeFakeStorage();
		const prevLocal = (globalThis as { localStorage?: unknown }).localStorage;
		const prevSession = (globalThis as { sessionStorage?: unknown }).sessionStorage;
		Object.defineProperty(globalThis, "localStorage", { configurable: true, value: local.storage });
		Object.defineProperty(globalThis, "sessionStorage", {
			configurable: true,
			value: session.storage,
		});

		try {
			expect(readSavedConnection()).toEqual({ url: DEFAULT_DAEMON_URL, workspace: "" });

			saveConnection({ url: "ws://127.0.0.1:8799", workspace: "/tmp/proj" });
			writeSessionToken("tok-123");

			expect(local.store.get("pie-web-connection")).not.toContain("tok-123");
			expect(readSessionToken()).toBe("tok-123");

			const fromSaved = parseInitialConnectionParams("");
			expect(fromSaved.autoConnect).toBe(false);
			expect(fromSaved.hasQueryToken).toBe(false);
			expect(fromSaved.url).toBe("ws://127.0.0.1:8799");
			expect(fromSaved.token).toBe("tok-123");
			expect(fromSaved.workspace).toBe("/tmp/proj");

			const fromQuery = parseInitialConnectionParams(
				"?url=http%3A%2F%2F127.0.0.1%3A9100&token=abc&workspace=%2Fwork&theme=emerald",
			);
			expect(fromQuery).toEqual({
				url: "ws://127.0.0.1:9100",
				token: "abc",
				workspace: "/work",
				theme: "emerald",
				autoConnect: true,
				hasQueryToken: true,
			});

			writeSessionToken("");
			expect(readSessionToken()).toBe("");
		} finally {
			Object.defineProperty(globalThis, "localStorage", { configurable: true, value: prevLocal });
			Object.defineProperty(globalThis, "sessionStorage", {
				configurable: true,
				value: prevSession,
			});
		}
	});
});
