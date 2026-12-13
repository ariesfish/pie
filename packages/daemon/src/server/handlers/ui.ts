/**
 * Composable UI command handlers: ui.layouts.*, ui.mods.list,
 * ui.workspace.setLayout, ui.shared.get/set (ADR-0009).
 */

import type {
	UiLayoutTemplateKind,
	UiModPermission,
	UiModTemplateKind,
	UiRuntimeDiagnosticKind,
} from "@pie/protocol";
import type { CommandRouter } from "../commands.js";
import type { HandlerDeps } from "./deps.js";
import { optionalString, requiredString } from "./args.js";
import { requireHost } from "./shared.js";
import { HostSessionError } from "../../core/host-session.js";
import { UiServiceError } from "../../services/ui-service.js";

export function registerUiCommands(router: CommandRouter, deps: HandlerDeps): void {
	router.register("ui.layouts.list", async (args) => {
		const workspaceId = optionalString(args, "workspaceId");
		deps.uiService.ensureWatch(workspaceId);
		return deps.uiService.listLayouts(workspaceId);
	});

	router.register("ui.layouts.get", async (args) => {
		const workspaceId = optionalString(args, "workspaceId");
		const id = requiredString(args, "id");
		return deps.uiService.getLayout(workspaceId, id);
	});

	router.register("ui.layouts.clone", async (args) => {
		const workspaceId = optionalString(args, "workspaceId");
		const sourceId = requiredString(args, "sourceId");
		const asId = requiredString(args, "as");
		const rawScope = optionalString(args, "scope");
		const scope: "global" | "project" = rawScope === "project" ? "project" : "global";
		if (scope === "project" && workspaceId) {
			deps.trustService.setTrusted(workspaceId, true);
		}
		return deps.uiService.cloneLayout(workspaceId, sourceId, asId, scope);
	});

	router.register("ui.layouts.create", async (args) => {
		const workspaceId = optionalString(args, "workspaceId");
		const id = requiredString(args, "id");
		const name = optionalString(args, "name");
		const rawScope = optionalString(args, "scope");
		const scope: "global" | "project" = rawScope === "project" ? "project" : "global";
		const rawTemplate = optionalString(args, "template");
		const template: UiLayoutTemplateKind =
			rawTemplate === "studio" || rawTemplate === "dual-session"
				? rawTemplate
				: "split-mod";
		const modId = optionalString(args, "modId");
		if (scope === "project" && workspaceId) {
			deps.trustService.setTrusted(workspaceId, true);
		}
		return deps.uiService.createLayout(workspaceId, { id, name, scope, template, modId });
	});

	router.register("ui.mods.list", async (args) => {
		const workspaceId = optionalString(args, "workspaceId");
		deps.uiService.ensureWatch(workspaceId);
		return deps.uiService.listMods(workspaceId);
	});

	router.register("ui.mods.scaffold", async (args) => {
		const workspaceId = optionalString(args, "workspaceId");
		const id = requiredString(args, "id");
		const name = optionalString(args, "name");
		const rawScope = optionalString(args, "scope");
		const scope: "global" | "project" = rawScope === "project" ? "project" : "global";
		const rawTemplate = optionalString(args, "template");
		const template: UiModTemplateKind = rawTemplate === "canvas" ? "canvas" : "starter";
		const rawPerms = args["permissions"];
		const permissions = Array.isArray(rawPerms)
			? (rawPerms.filter((p): p is UiModPermission => typeof p === "string"))
			: undefined;
		if (scope === "project" && workspaceId) {
			deps.trustService.setTrusted(workspaceId, true);
		}
		return deps.uiService.scaffoldMod(workspaceId, { id, name, scope, template, permissions });
	});

	router.register("ui.workspace.setLayout", async (args) => {
		const workspaceId = requiredString(args, "workspaceId");
		const rawLayout = args["layoutId"];
		if (rawLayout !== null && typeof rawLayout !== "string") {
			throw new UiServiceError("invalid_args", "layoutId must be a string or null");
		}
		return deps.uiService.setWorkspaceLayout(workspaceId, rawLayout);
	});

	router.register("ui.shared.get", async (args) => {
		const workspaceId = optionalString(args, "workspaceId");
		const key = optionalString(args, "key");
		return deps.uiService.getShared(workspaceId, key);
	});

	router.register("ui.shared.set", async (args) => {
		const workspaceId = optionalString(args, "workspaceId");
		const key = requiredString(args, "key");
		return deps.uiService.setShared(workspaceId, key, args["value"]);
	});

	router.register("ui.media.ticket", async (args) => {
		const workspaceId = requiredString(args, "workspaceId");
		const path = requiredString(args, "path");
		const rawTtl = args["ttlMs"];
		const ttlMs = typeof rawTtl === "number" && Number.isFinite(rawTtl) ? rawTtl : undefined;
		return deps.uiHttpService.issueMediaTicket(workspaceId, path, ttlMs);
	});

	router.register("ui.mod.ticket", async (args) => {
		const workspaceId = optionalString(args, "workspaceId");
		const modId = requiredString(args, "modId");
		const rawTtl = args["ttlMs"];
		const ttlMs = typeof rawTtl === "number" && Number.isFinite(rawTtl) ? rawTtl : undefined;
		const mod = await deps.uiService.getMod(workspaceId, modId);
		if (!mod) {
			throw new UiServiceError("not_found", `Mod "${modId}" not found`);
		}
		return deps.uiHttpService.issueModTicket(mod, deps.daemonOrigin(), ttlMs);
	});

	router.register("ui.diagnostics.report", async (args) => {
		const workspaceId = optionalString(args, "workspaceId");
		const modId = requiredString(args, "modId");
		const kind = requiredString(args, "kind") as UiRuntimeDiagnosticKind;
		const message = requiredString(args, "message");
		const nodeId = optionalString(args, "nodeId");
		const layoutId = optionalString(args, "layoutId");
		const detail = optionalString(args, "detail");
		const source = optionalString(args, "source");
		const fatal = typeof args["fatal"] === "boolean" ? args["fatal"] : false;
		const diagnostic = await deps.uiService.reportRuntimeDiagnostic(workspaceId, {
			modId,
			kind,
			message,
			nodeId,
			layoutId,
			detail,
			source,
			fatal,
		});
		return { diagnostic };
	});

	router.register("ui.diagnostics.list", async (args) => {
		const workspaceId = optionalString(args, "workspaceId");
		const modId = optionalString(args, "modId");
		const rawLimit = args["limit"];
		const limit = typeof rawLimit === "number" && Number.isFinite(rawLimit) ? rawLimit : undefined;
		return deps.uiService.listDiagnostics(workspaceId, { modId, limit });
	});

	router.register("ui.diagnostics.clear", async (args) => {
		const workspaceId = optionalString(args, "workspaceId");
		const modId = optionalString(args, "modId");
		return deps.uiService.clearRuntimeDiagnostics(workspaceId, modId);
	});

	router.register("ui.sampleExtension.install", async (args) => {
		const workspaceId = requiredString(args, "workspaceId");
		const id = requiredString(args, "id");
		// User explicitly installing a shipped sample extension trusts this workspace.
		deps.trustService.setTrusted(workspaceId, true);
		const installed = deps.uiService.installSampleExtension(workspaceId, id);
		let reloadedSessions = 0;
		for (const host of deps.registry.open) {
			if (host.cwd === workspaceId || host.cwd.startsWith(`${workspaceId}/`)) {
				const res = await host.setProjectTrusted(true);
				if (res.status === "applied") reloadedSessions += 1;
			}
		}
		return {
			...installed,
			reloadedSessions,
		};
	});

	router.register("ext.action.list", async (args) => {
		const host = requireHost(deps, args);
		if (host instanceof HostSessionError) throw host;
		return { actions: host.listExtensionActions() };
	});

	router.register("ext.action.invoke", async (args) => {
		const action = requiredString(args, "action");
		const rawArgs = args["args"];
		if (rawArgs !== undefined && (typeof rawArgs !== "object" || rawArgs === null || Array.isArray(rawArgs))) {
			throw new UiServiceError("invalid_args", "args must be a JSON object");
		}
		const host = requireHost(deps, args);
		if (host instanceof HostSessionError) throw host;
		return host.invokeExtensionAction(action, (rawArgs as Record<string, unknown> | undefined) ?? {});
	});
}
