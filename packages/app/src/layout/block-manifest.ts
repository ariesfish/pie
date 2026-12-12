/**
 * Built-in block manifest (pure data, zero RN imports — mirrors
 * panels/panel-manifest.ts). TypeScript `satisfies` guarantees every declared
 * BuiltinBlockKind has an entry here.
 */
import type { BuiltinBlockKind } from "@pie/protocol";

export interface BuiltinBlockManifest {
	kind: BuiltinBlockKind;
	/** Whether the block can be placed in desktop floating overlays. */
	supportsFloating: boolean;
	/** Default i18n key for chrome / palette labels. */
	labelKey: string;
}

const MANIFESTS = {
	sidebar: {
		kind: "sidebar",
		supportsFloating: false,
		labelKey: "panels.sidebar",
	},
	workspace_header: {
		kind: "workspace_header",
		supportsFloating: false,
		labelKey: "workspaces.title",
	},
	split_workspace: {
		kind: "split_workspace",
		supportsFloating: false,
		labelKey: "panels.chat",
	},
	session: {
		kind: "session",
		supportsFloating: true,
		labelKey: "panels.chat",
	},
	files: {
		kind: "files",
		supportsFloating: true,
		labelKey: "panels.files",
	},
	changes: {
		kind: "changes",
		supportsFloating: true,
		labelKey: "panels.changes",
	},
	explorer_files: {
		kind: "explorer_files",
		supportsFloating: true,
		labelKey: "workspace.rail.files",
	},
	explorer_changes: {
		kind: "explorer_changes",
		supportsFloating: true,
		labelKey: "workspace.rail.changes",
	},
	explorer_history: {
		kind: "explorer_history",
		supportsFloating: true,
		labelKey: "workspace.rail.history",
	},
	explorer_resources: {
		kind: "explorer_resources",
		supportsFloating: true,
		labelKey: "workspace.rail.resources",
	},
	explorer_usage: {
		kind: "explorer_usage",
		supportsFloating: true,
		labelKey: "workspace.rail.usage",
	},
	explorer_activity: {
		kind: "explorer_activity",
		supportsFloating: true,
		labelKey: "workspace.rail.activity",
	},
	widgets: {
		kind: "widgets",
		supportsFloating: true,
		labelKey: "panels.widgets",
	},
} satisfies Record<BuiltinBlockKind, BuiltinBlockManifest>;

export function getBuiltinBlockManifest(kind: BuiltinBlockKind): BuiltinBlockManifest {
	return MANIFESTS[kind];
}

export function listBuiltinBlockManifests(): BuiltinBlockManifest[] {
	return Object.values(MANIFESTS);
}
