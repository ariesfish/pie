import { request as httpRequest } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DaemonServer } from "../src/server/server.js";
import { UiHttpError } from "../src/services/ui-http-service.js";

describe("UiHttpService — short-lived tickets, HTTP Range media, Mod CSP, and traversal guards", () => {
	let root: string;
	let agentDir: string;
	let workspaceDir: string;
	let outsideDir: string;
	let server: DaemonServer;
	let baseUrl: string;

	beforeEach(async () => {
		root = mkdtempSync(join(tmpdir(), "pie-ui-http-"));
		agentDir = join(root, "agent");
		workspaceDir = join(root, "workspace");
		outsideDir = join(root, "outside");
		mkdirSync(agentDir, { recursive: true });
		mkdirSync(workspaceDir, { recursive: true });
		mkdirSync(outsideDir, { recursive: true });

		writeFileSync(join(agentDir, "auth.json"), JSON.stringify({ secret: "top-secret" }), "utf8");
		writeFileSync(join(outsideDir, "secret.txt"), "do-not-leak", "utf8");
		writeFileSync(join(workspaceDir, "clip.mp4"), Buffer.from("0123456789abcdefghij"), "utf8");
		symlinkSync(join(outsideDir, "secret.txt"), join(workspaceDir, "escape-link.txt"));
		symlinkSync(join(agentDir, "auth.json"), join(workspaceDir, "auth-link.json"));

		// Two project Mods: one default (no network), one with explicit network allowlist.
		const safeMod = join(workspaceDir, ".pi", "pie", "mods", "viewer");
		mkdirSync(safeMod, { recursive: true });
		writeFileSync(
			join(safeMod, "mod.json"),
			JSON.stringify({ id: "viewer", name: "Viewer", entry: "index.html" }),
			"utf8",
		);
		writeFileSync(join(safeMod, "index.html"), "<!doctype html><h1>Viewer</h1>", "utf8");
		writeFileSync(join(safeMod, "main.js"), "export const ok = true;\n", "utf8");
		symlinkSync(join(outsideDir, "secret.txt"), join(safeMod, "leak.txt"));

		const netMod = join(workspaceDir, ".pi", "pie", "mods", "fetcher");
		mkdirSync(netMod, { recursive: true });
		writeFileSync(
			join(netMod, "mod.json"),
			JSON.stringify({
				id: "fetcher",
				name: "Fetcher",
				entry: "index.html",
				permissions: ["network"],
				networkAllowlist: ["https://api.example.com"],
			}),
			"utf8",
		);
		writeFileSync(join(netMod, "index.html"), "<!doctype html><h1>Fetcher</h1>", "utf8");

		server = new DaemonServer({
			listenHost: "127.0.0.1",
			listenPort: 0,
			token: "test-daemon-token",
			agentDir,
			servePage: false,
			piVersion: "1.1.0",
			piAgentDir: agentDir,
			trustAllWorkspaces: true,
		});
		const bound = await server.start();
		baseUrl = `http://127.0.0.1:${bound.port}`;
	});

	afterEach(async () => {
		await server.stop();
		rmSync(root, { recursive: true, force: true });
	});

	it("streams workspace media via short-lived tickets with HTTP Range 206 and rejects bad/expired tickets", async () => {
		const ticket = server.uiHttpService.issueMediaTicket(workspaceDir, "clip.mp4");
		expect(ticket.urlPath).toMatch(/^\/pie-media\//);
		expect(ticket.urlPath).not.toContain("test-daemon-token");
		expect(ticket.mimeType).toBe("video/mp4");
		expect(ticket.size).toBe(20);

		// Full fetch
		const full = await fetch(`${baseUrl}${ticket.urlPath}`);
		expect(full.status).toBe(200);
		expect(full.headers.get("accept-ranges")).toBe("bytes");
		expect(full.headers.get("referrer-policy")).toBe("no-referrer");
		expect(await full.text()).toBe("0123456789abcdefghij");

		// Partial Range fetch
		const partial = await fetch(`${baseUrl}${ticket.urlPath}`, {
			headers: { Range: "bytes=4-9" },
		});
		expect(partial.status).toBe(206);
		expect(partial.headers.get("content-range")).toBe("bytes 4-9/20");
		expect(await partial.text()).toBe("456789");

		// Unsatisfiable Range
		const oob = await fetch(`${baseUrl}${ticket.urlPath}`, {
			headers: { Range: "bytes=50-60" },
		});
		expect(oob.status).toBe(416);

		// Unknown ticket rejected
		const unknown = await fetch(`${baseUrl}/pie-media/not-a-real-ticket`);
		expect(unknown.status).toBe(401);

		// Expired ticket rejected
		const shortLived = server.uiHttpService.issueMediaTicket(workspaceDir, "clip.mp4", 15);
		await new Promise((r) => setTimeout(r, 40));
		const expired = await fetch(`${baseUrl}${shortLived.urlPath}`);
		expect(expired.status).toBe(401);
	});

	it("rejects path traversal, symlink escapes, and auth.json exposure", () => {
		expect(() => server.uiHttpService.issueMediaTicket(workspaceDir, "../outside/secret.txt")).toThrow(
			UiHttpError,
		);
		expect(() => server.uiHttpService.issueMediaTicket(workspaceDir, "escape-link.txt")).toThrow(
			UiHttpError,
		);
		expect(() => server.uiHttpService.issueMediaTicket(workspaceDir, "auth-link.json")).toThrow(
			UiHttpError,
		);
	});

	it("serves Mod static assets with strict default CSP, allowlist expansion, and traversal rejection", async () => {
		const modSummary = await server.uiService.getMod(workspaceDir, "viewer");
		expect(modSummary).not.toBeNull();
		const modTicket = server.uiHttpService.issueModTicket(modSummary!, baseUrl);

		const htmlRes = await fetch(`${baseUrl}${modTicket.entryUrlPath}`);
		expect(htmlRes.status).toBe(200);
		expect(htmlRes.headers.get("content-type")).toContain("text/html");
		expect(htmlRes.headers.get("content-security-policy")).toContain("connect-src 'none'");
		expect(await htmlRes.text()).toContain("<h1>Viewer</h1>");

		const jsRes = await fetch(`${baseUrl}${modTicket.basePath}main.js`);
		expect(jsRes.status).toBe(200);
		expect(jsRes.headers.get("content-type")).toContain("javascript");

		// Traversal & symlink escape inside Mod dir rejected (raw HTTP path bypasses WHATWG fetch normalization)
		const rawStatus = (rawPath: string) =>
			new Promise<number>((resolve, reject) => {
				const u = new URL(baseUrl);
				const req = httpRequest(
					{ host: u.hostname, port: Number(u.port), path: rawPath, method: "GET" },
					(res) => {
						res.resume();
						resolve(res.statusCode ?? 0);
					},
				);
				req.on("error", reject);
				req.end();
			});
		expect(await rawStatus(`${modTicket.basePath}../outside/secret.txt`)).toBe(403);
		expect(await rawStatus(`${modTicket.basePath}%2e%2e/secret.txt`)).toBe(403);
		const symRes = await fetch(`${baseUrl}${modTicket.basePath}leak.txt`);
		expect(symRes.status).toBe(403);

		// Mod with explicit network permission + allowlist expands connect-src safely
		const netSummary = await server.uiService.getMod(workspaceDir, "fetcher");
		const netTicket = server.uiHttpService.issueModTicket(netSummary!, baseUrl);
		const netRes = await fetch(`${baseUrl}${netTicket.entryUrlPath}`);
		expect(netRes.status).toBe(200);
		expect(netRes.headers.get("content-security-policy")).toContain(
			"connect-src https://api.example.com",
		);
	});

	it("slides active ticket expiry forward up to the absolute hard ceiling, then rejects with 401", async () => {
		// 60ms sliding TTL, 140ms hard ceiling: accessing at 35ms and 70ms keeps it alive
		// past the initial 60ms TTL, while accessing after 160ms hits the hard ceiling.
		const ticket = server.uiHttpService.issueMediaTicket(workspaceDir, "clip.mp4", 60, 140);
		await new Promise((r) => setTimeout(r, 35));
		const first = await fetch(`${baseUrl}${ticket.urlPath}`, { headers: { Range: "bytes=0-3" } });
		expect(first.status).toBe(206);

		await new Promise((r) => setTimeout(r, 40)); // ~75ms total (> 60ms initial TTL, < 140ms cap)
		const second = await fetch(`${baseUrl}${ticket.urlPath}`, { headers: { Range: "bytes=4-7" } });
		expect(second.status).toBe(206);

		await new Promise((r) => setTimeout(r, 95)); // ~170ms total (> 140ms hard cap)
		const expired = await fetch(`${baseUrl}${ticket.urlPath}`);
		expect(expired.status).toBe(401);
	});
});
