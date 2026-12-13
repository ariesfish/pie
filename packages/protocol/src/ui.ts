/**
 * Daemon-hosted UI resources: layouts, Mods, diagnostics, and shared state
 * (ADR-0009). Four-tier precedence: project > global > package > shipped.
 */

export type UiResourceTier = "project" | "global" | "package" | "shipped";

/** Signals explaining why a workspace requires explicit user trust before loading project configs. */
export type ProjectTrustReason =
	| "project_extensions"
	| "project_layouts"
	| "project_mods"
	| "project_settings";

export const UI_MOD_PERMISSIONS = [
	"read_fs",
	"write_fs",
	"media",
	"actions",
	"network",
] as const;

export type UiModPermission = (typeof UI_MOD_PERMISSIONS)[number];

export interface UiModManifest {
	id: string;
	name: string;
	entry: string;
	version?: string;
	permissions: UiModPermission[];
	networkAllowlist: string[];
}

export interface UiLayoutSummary {
	id: string;
	name: string;
	tier: UiResourceTier;
	readonly: boolean;
	sourcePath?: string;
	clonedFrom?: string;
	/** Non-empty when the overriding file on disk failed validation and a fallback is active. */
	error?: string;
}

export interface UiModSummary {
	id: string;
	name: string;
	tier: UiResourceTier;
	readonly: boolean;
	entry: string;
	permissions: UiModPermission[];
	networkAllowlist: string[];
	sourceDir?: string;
	error?: string;
}

export interface UiDiagnosticError {
	kind: "layout" | "mod";
	id: string;
	tier: UiResourceTier;
	path: string;
	errorFile?: string;
	message: string;
}

export type UiRuntimeDiagnosticKind =
	| "runtime_error"
	| "unhandled_rejection"
	| "csp_violation"
	| "bridge_error"
	| "console_error"
	| "load_error";

export interface UiRuntimeDiagnostic {
	id: string;
	modId: string;
	nodeId?: string;
	layoutId?: string;
	kind: UiRuntimeDiagnosticKind;
	message: string;
	detail?: string;
	source?: string;
	fatal: boolean;
	timestamp: string;
}

export type UiChangedKind = "layouts" | "mods" | "shared" | "binding" | "diagnostics";

export type UiModTemplateKind = "starter" | "canvas";

export type UiLayoutTemplateKind = "split-mod" | "studio" | "dual-session";

export interface UiMediaTicketResult {
	ticket: string;
	/** Relative HTTP path on the daemon (e.g. `/pie-media/<ticket>`). */
	urlPath: string;
	expiresAt: string;
	mimeType: string;
	size: number;
}

export interface UiModTicketResult {
	ticket: string;
	modId: string;
	/** Relative HTTP path to the Mod entry document (e.g. `/pie-mod/<ticket>/index.html`). */
	entryUrlPath: string;
	/** Base HTTP path for sibling Mod assets. */
	basePath: string;
	expiresAt: string;
	csp: string;
}

export interface ExtActionInfo {
	name: string;
	label: string;
	description: string;
	extensionPath: string;
	annotations?: {
		readOnlyHint?: boolean;
		destructiveHint?: boolean;
		idempotentHint?: boolean;
		openWorldHint?: boolean;
	};
}

export interface ExtActionInvokeResult {
	action: string;
	toolCallId: string;
	content: unknown;
	details?: unknown;
	durationMs: number;
}

export type PermissionPolicyMode = "off" | "annotations" | "ask";

export interface TrustedWorkspaceEntry {
	path: string;
	exists: boolean;
	reasons: ProjectTrustReason[];
}

export interface DaemonSecurityStatus {
	permissionMode: PermissionPolicyMode;
	persistedMode: PermissionPolicyMode;
	cliOverride: boolean;
	trustAllWorkspaces: boolean;
	currentWorkspace?: {
		path: string;
		trusted: boolean;
		requiresPrompt: boolean;
		reasons: ProjectTrustReason[];
	};
	trustedWorkspaces: TrustedWorkspaceEntry[];
}
