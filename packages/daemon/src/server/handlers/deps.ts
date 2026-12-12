import type { EventName } from "@pie/protocol";
import type { SessionRegistry } from "../../core/daemon.js";
import type { HostSession } from "../../core/host-session.js";
import type { FsService } from "../../services/fs-service.js";
import type { GitService } from "../../services/git-service.js";
import type { PackageService } from "../../services/package-service.js";
import type { ConfigService } from "../../services/config-service.js";
import type { UiService } from "../../services/ui-service.js";
import type { UiHttpService } from "../../services/ui-http-service.js";
import type { ProjectTrustService } from "../../services/project-trust-service.js";
import type { SecurityPolicyService } from "../../services/security-policy-service.js";
import type { PermissionMode } from "../../pi/permissions.js";

/** One session-scoped wire event (the server adds no envelope here). */
export interface SessionEvent {
	ev: EventName;
	data: unknown;
}

/**
 * Everything a command domain needs from the server. The server keeps
 * transport/lifecycle; modules only see services, registry and fan-out.
 */
export interface HandlerDeps {
	registry: SessionRegistry;
	fsService: FsService;
	gitService: GitService;
	packageService: PackageService;
	configService: ConfigService;
	uiService: UiService;
	uiHttpService: UiHttpService;
	trustService: ProjectTrustService;
	securityPolicy: SecurityPolicyService;
	daemonOrigin: () => string;
	piVersion: string;
	piAgentDir: string;
	getPermissionMode: () => PermissionMode;
	permissionTimeoutMs?: number;
	attachedClients: () => number;
	broadcast: (sessionId: string, ev: EventName, data: unknown) => void;
	broadcastAll: (ev: EventName, data: unknown) => void;
	forwardBySession: (ev: SessionEvent) => void;
	getCatalogRuntime: () => Promise<(() => ReturnType<HostSession["models"]>) | null>;
	/** Drop memoized config-derived state after a successful config write. */
	onConfigChanged?: () => void;
}
