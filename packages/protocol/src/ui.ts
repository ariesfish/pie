/**
 * Daemon-hosted UI resources: layouts, Mods, diagnostics, and shared state
 * (ADR-0009). Four-tier precedence: project > global > package > shipped.
 */

export type UiResourceTier = "project" | "global" | "package" | "shipped";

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

export type UiChangedKind = "layouts" | "mods" | "shared" | "binding";
