import type { PermissionPolicyMode } from "@pie/protocol";
import { HostSessionError } from "../../core/host-session.js";
import type { CommandRouter } from "../commands.js";
import { DAEMON_VERSION } from "../../version.js";
import { optionalString } from "./args.js";
import type { HandlerDeps } from "./deps.js";

export function registerSystemCommands(router: CommandRouter, deps: HandlerDeps): void {
	router.register("daemon.status", async (_args, ctx) => ({
		version: DAEMON_VERSION,
		serverId: ctx.serverId,
		pi: { version: deps.piVersion, agentDir: deps.piAgentDir },
		uptimeMs: ctx.uptimeMs,
		attachedClients: deps.attachedClients(),
		openSessions: deps.registry.size,
	}));

	router.register("daemon.security.get", async (args) => {
		const workspaceId = optionalString(args, "workspaceId");
		const policy = deps.securityPolicy.snapshot();
		const currentWorkspace = workspaceId
			? (() => {
					const evaluated = deps.trustService.evaluate(workspaceId);
					return {
						path: workspaceId,
						trusted: evaluated.trusted,
						requiresPrompt: evaluated.requiresPrompt,
						reasons: evaluated.reasons,
					};
				})()
			: undefined;
		return {
			...policy,
			trustAllWorkspaces: deps.trustService.trustAllWorkspaces,
			...(currentWorkspace ? { currentWorkspace } : {}),
			trustedWorkspaces: deps.trustService.listTrustedWithStatus(),
		};
	});

	router.register("daemon.security.set", async (args) => {
		const rawMode = args["permissionMode"];
		if (rawMode !== "off" && rawMode !== "annotations" && rawMode !== "ask") {
			throw new HostSessionError(
				`permissionMode must be off | annotations | ask, got ${String(rawMode)}`,
				"invalid_args",
			);
		}
		const mode: PermissionPolicyMode = rawMode;
		const snapshot = deps.securityPolicy.setPermissionMode(mode);
		let updatedSessions = 0;
		for (const host of deps.registry.open) {
			host.permissionGate.setMode(mode);
			updatedSessions += 1;
		}
		deps.broadcastAll("daemon.security.changed", snapshot);
		return {
			...snapshot,
			updatedSessions,
		};
	});

	router.register("sync", async (args, ctx) => ctx.connection.replaySince(Number(args["sinceSeq"] ?? -1)));

	router.register("workspace.list", async () => ({ workspaces: deps.registry.workspacesInfo() }));
}
