/**
 * Declarative desktop workspace layout schema (ADR-0009).
 *
 * Pure data model + validation + normalization + interaction-state merge,
 * shared by @pie/protocol, @pie/daemon, and @pie/app with zero runtime deps.
 * Compact/mobile screens ignore desktop layouts and keep the companion view.
 */

export const DESKTOP_LAYOUT_VERSION = 1 as const;

/** Canonical unbindable shortcut that always restores the shipped `coding` layout. */
export const LAYOUT_ESCAPE_SHORTCUT = "ctrl+alt+shift+escape" as const;

/**
 * Single source of truth for the shipped `coding` desktop chrome dimensions
 * (DESIGN.md §Layout / Grid & Container). App layout constants derive from this.
 */
export const CODING_LAYOUT_METRICS = {
	sidebarWidth: 232,
	inspectorWidth: 300,
	inspectorMinWidth: 264,
	inspectorMaxWidth: 520,
} as const;

export const BUILTIN_BLOCK_KINDS = [
	"sidebar",
	"workspace_header",
	"split_workspace",
	"session",
	"files",
	"changes",
	"explorer_files",
	"explorer_changes",
	"explorer_history",
	"explorer_resources",
	"explorer_usage",
	"explorer_activity",
	"widgets",
] as const;

export type BuiltinBlockKind = (typeof BUILTIN_BLOCK_KINDS)[number];

const BUILTIN_BLOCK_SET = new Set<string>(BUILTIN_BLOCK_KINDS);

export const LAYOUT_COLOR_TOKENS = [
	"surface0",
	"surface1",
	"surface2",
	"surfaceCode",
	"border",
	"foreground",
	"foregroundMuted",
	"accent",
] as const;

export type LayoutColorToken = (typeof LAYOUT_COLOR_TOKENS)[number];

const COLOR_TOKEN_SET = new Set<string>(LAYOUT_COLOR_TOKENS);
const STRICT_HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export function isValidLayoutColor(value: string): boolean {
	return COLOR_TOKEN_SET.has(value) || STRICT_HEX_COLOR.test(value);
}

export type LayoutSize = { px: number } | { weight: number };

export type LayoutFloatEdge = "top" | "right" | "bottom" | "left";
export type LayoutFloatAlign = "start" | "center" | "end";

const VALID_EDGES = new Set<string>(["top", "right", "bottom", "left"]);
const VALID_ALIGNS = new Set<string>(["start", "center", "end"]);

export interface LayoutLineSpec {
	width?: number;
	color?: string;
}

export type LayoutBlockContent =
	| {
			builtin: "session";
			/** Reserved for future multi-session layouts (ADR-0009). */
			sessionId?: string;
			props?: Record<string, unknown>;
	  }
	| {
			builtin: Exclude<BuiltinBlockKind, "session">;
			props?: Record<string, unknown>;
	  }
	| {
			mod: string;
			props?: Record<string, unknown>;
	  };

export interface LayoutFloat {
	id: string;
	content: LayoutBlockContent;
	edge: LayoutFloatEdge;
	align: LayoutFloatAlign;
	hidden?: boolean;
	width?: number;
	height?: number;
}

export interface LayoutNodeBase {
	id: string;
	size?: LayoutSize;
	min?: number;
	max?: number;
	hidden?: boolean;
	resizable?: boolean;
	/** Optional i18n key for an adjacent resize handle's accessibility label. */
	resizeLabelKey?: string;
	padding?: number | [number, number];
	gap?: number;
	divider?: LayoutLineSpec;
	background?: string;
	border?: LayoutLineSpec;
	radius?: number;
	floating?: LayoutFloat[];
}

export interface LayoutRowNode extends LayoutNodeBase {
	type: "row";
	children: LayoutNode[];
}

export interface LayoutColumnNode extends LayoutNodeBase {
	type: "column";
	children: LayoutNode[];
}

export type LayoutStackHeaderKind = "inspector";

export interface LayoutStackNode extends LayoutNodeBase {
	type: "stack";
	active: string;
	/** Optional built-in stack chrome identifier. */
	header?: LayoutStackHeaderKind;
	children: LayoutNode[];
}

export interface LayoutBlockNode extends LayoutNodeBase {
	type: "block";
	content: LayoutBlockContent;
}

export type LayoutNode =
	| LayoutRowNode
	| LayoutColumnNode
	| LayoutStackNode
	| LayoutBlockNode;

/**
 * Local appearance overrides scoped to a custom layout and injected as CSS
 * variables into Mod iframes. Host system surfaces (permission cards, settings,
 * error banners) continue to follow DESIGN.md tokens unconditionally.
 */
export interface LayoutAppearanceOverrides {
	surface0?: string;
	surface1?: string;
	surface2?: string;
	surfaceCode?: string;
	border?: string;
	foreground?: string;
	foregroundMuted?: string;
	accent?: string;
	fontSize?: number;
}

export interface DesktopLayoutDocument {
	version: typeof DESKTOP_LAYOUT_VERSION;
	id: string;
	name: string;
	readonly?: boolean;
	appearance?: LayoutAppearanceOverrides;
	keys?: Record<string, string>;
	root: LayoutNode;
}

/**
 * User interaction overrides persisted separately from the layout declaration
 * (resized px dimensions, toggled visibility, active stack child, float spots).
 */
export interface DesktopLayoutInteractionState {
	sizes: Record<string, number>;
	hidden: Record<string, boolean>;
	activeStack: Record<string, string>;
	floatingPositions: Record<string, { edge: LayoutFloatEdge; align: LayoutFloatAlign }>;
	/** Interactive per-node session binding overrides (nodeId -> sessionId). */
	sessionSlots: Record<string, string>;
}

export function emptyLayoutInteractionState(): DesktopLayoutInteractionState {
	return {
		sizes: {},
		hidden: {},
		activeStack: {},
		floatingPositions: {},
		sessionSlots: {},
	};
}

export type LayoutValidationResult =
	| { ok: true; layout: DesktopLayoutDocument }
	| { ok: false; errors: string[] };

const SAFE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const FORBIDDEN_KEYS = new Set<string>(["__proto__", "prototype", "constructor"]);

function isSafeRecordKey(key: string): boolean {
	return SAFE_ID_PATTERN.test(key) && !FORBIDDEN_KEYS.has(key);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFinitePositive(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function isFiniteNonNegative(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/**
 * Canonicalizes a shortcut string to canonical modifier order
 * (`ctrl+alt+shift+meta+<key>`), preventing modifier-order bypasses of the
 * unbindable escape shortcut and enabling consistent runtime matching.
 */
export function normalizeShortcut(raw: string): string | null {
	const parts = raw
		.trim()
		.toLowerCase()
		.split("+")
		.map((p) => p.trim())
		.filter(Boolean);
	if (parts.length === 0) return null;

	let ctrl = false;
	let alt = false;
	let shift = false;
	let meta = false;
	let key: string | null = null;

	for (const part of parts) {
		if (part === "ctrl" || part === "control") ctrl = true;
		else if (part === "alt" || part === "option" || part === "opt") alt = true;
		else if (part === "shift") shift = true;
		else if (part === "meta" || part === "cmd" || part === "command" || part === "super") {
			meta = true;
		} else {
			if (key !== null) return null;
			key = part === "esc" ? "escape" : part;
		}
	}
	if (!key) return null;

	const ordered: string[] = [];
	if (ctrl) ordered.push("ctrl");
	if (alt) ordered.push("alt");
	if (shift) ordered.push("shift");
	if (meta) ordered.push("meta");
	ordered.push(key);
	return ordered.join("+");
}

function validateBlockContent(
	value: unknown,
	path: string,
	errors: string[],
): LayoutBlockContent | null {
	if (!isRecord(value)) {
		errors.push(`${path}: content must be an object`);
		return null;
	}
	const hasBuiltin = "builtin" in value && value.builtin !== undefined;
	const hasMod = "mod" in value && value.mod !== undefined;
	if (hasBuiltin === hasMod) {
		errors.push(`${path}: content must specify exactly one of "builtin" or "mod"`);
		return null;
	}
	let props: Record<string, unknown> | undefined;
	if (value.props !== undefined) {
		if (!isRecord(value.props)) {
			errors.push(`${path}.props: must be an object`);
		} else {
			props = value.props;
		}
	}
	if (hasBuiltin) {
		if (typeof value.builtin !== "string" || !BUILTIN_BLOCK_SET.has(value.builtin)) {
			errors.push(`${path}.builtin: unknown built-in block "${String(value.builtin)}"`);
			return null;
		}
		if (value.builtin === "session") {
			let sessionId: string | undefined;
			if (value.sessionId !== undefined) {
				if (typeof value.sessionId !== "string" || !value.sessionId.trim()) {
					errors.push(`${path}.sessionId: must be a non-empty string`);
				} else {
					sessionId = value.sessionId.trim();
				}
			}
			return {
				builtin: "session",
				...(sessionId ? { sessionId } : {}),
				...(props ? { props } : {}),
			};
		}
		return props
			? { builtin: value.builtin as Exclude<BuiltinBlockKind, "session">, props }
			: { builtin: value.builtin as Exclude<BuiltinBlockKind, "session"> };
	}
	if (typeof value.mod !== "string" || !isSafeRecordKey(value.mod)) {
		errors.push(`${path}.mod: invalid mod id "${String(value.mod)}"`);
		return null;
	}
	return props ? { mod: value.mod, props } : { mod: value.mod };
}

function validateSize(value: unknown, path: string, errors: string[]): LayoutSize | undefined {
	if (value === undefined) return undefined;
	if (!isRecord(value)) {
		errors.push(`${path}.size: must be { px } or { weight }`);
		return undefined;
	}
	const hasPx = value.px !== undefined;
	const hasWeight = value.weight !== undefined;
	if (hasPx === hasWeight) {
		errors.push(`${path}.size: must specify exactly one of "px" or "weight"`);
		return undefined;
	}
	if (hasPx) {
		if (!isFinitePositive(value.px)) {
			errors.push(`${path}.size.px: must be a positive finite number`);
			return undefined;
		}
		return { px: value.px };
	}
	if (!isFinitePositive(value.weight)) {
		errors.push(`${path}.size.weight: must be a positive finite number`);
		return undefined;
	}
	return { weight: value.weight };
}

function validateFloat(
	value: unknown,
	path: string,
	seenIds: Set<string>,
	errors: string[],
): LayoutFloat | null {
	if (!isRecord(value)) {
		errors.push(`${path}: floating item must be an object`);
		return null;
	}
	const id = typeof value.id === "string" ? value.id.trim() : "";
	if (!id || !isSafeRecordKey(id)) {
		errors.push(`${path}.id: invalid floating id`);
		return null;
	}
	if (seenIds.has(id)) {
		errors.push(`${path}.id: duplicate node id "${id}"`);
	}
	seenIds.add(id);

	if (typeof value.edge !== "string" || !VALID_EDGES.has(value.edge)) {
		errors.push(`${path}.edge: invalid edge "${String(value.edge)}"`);
		return null;
	}
	if (typeof value.align !== "string" || !VALID_ALIGNS.has(value.align)) {
		errors.push(`${path}.align: invalid align "${String(value.align)}"`);
		return null;
	}
	const content = validateBlockContent(value.content, `${path}.content`, errors);
	if (!content) return null;

	const item: LayoutFloat = {
		id,
		content,
		edge: value.edge as LayoutFloatEdge,
		align: value.align as LayoutFloatAlign,
	};
	if (typeof value.hidden === "boolean") item.hidden = value.hidden;
	if (isFinitePositive(value.width)) item.width = value.width;
	if (isFinitePositive(value.height)) item.height = value.height;
	return item;
}

function validateLineSpec(value: unknown, path: string, errors: string[]): LayoutLineSpec | undefined {
	if (value === undefined) return undefined;
	if (!isRecord(value)) {
		errors.push(`${path}: must be an object`);
		return undefined;
	}
	const spec: LayoutLineSpec = {};
	if (value.width !== undefined) {
		if (!isFiniteNonNegative(value.width)) errors.push(`${path}.width: must be non-negative number`);
		else spec.width = value.width;
	}
	if (value.color !== undefined) {
		if (typeof value.color !== "string" || !isValidLayoutColor(value.color)) {
			errors.push(`${path}.color: must be a theme token or hex color`);
		} else {
			spec.color = value.color;
		}
	}
	return spec;
}

function validateNode(
	value: unknown,
	path: string,
	seenIds: Set<string>,
	errors: string[],
): LayoutNode | null {
	if (!isRecord(value)) {
		errors.push(`${path}: node must be an object`);
		return null;
	}
	const id = typeof value.id === "string" ? value.id.trim() : "";
	if (!id || !isSafeRecordKey(id)) {
		errors.push(`${path}.id: invalid node id "${String(value.id)}"`);
		return null;
	}
	if (seenIds.has(id)) {
		errors.push(`${path}.id: duplicate node id "${id}"`);
	}
	seenIds.add(id);

	const base: LayoutNodeBase = { id };
	const size = validateSize(value.size, path, errors);
	if (size) base.size = size;
	if (value.min !== undefined) {
		if (!isFiniteNonNegative(value.min)) errors.push(`${path}.min: must be a non-negative finite number`);
		else base.min = value.min;
	}
	if (value.max !== undefined) {
		if (!isFinitePositive(value.max)) errors.push(`${path}.max: must be a positive finite number`);
		else base.max = value.max;
	}
	if (base.min !== undefined && base.max !== undefined && base.min > base.max) {
		errors.push(`${path}: min (${base.min}) cannot exceed max (${base.max})`);
	}
	if (typeof value.hidden === "boolean") base.hidden = value.hidden;
	if (typeof value.resizable === "boolean") base.resizable = value.resizable;
	if (typeof value.resizeLabelKey === "string" && value.resizeLabelKey.trim()) {
		base.resizeLabelKey = value.resizeLabelKey;
	}
	if (value.padding !== undefined) {
		if (isFiniteNonNegative(value.padding)) {
			base.padding = value.padding;
		} else if (
			Array.isArray(value.padding) &&
			value.padding.length === 2 &&
			isFiniteNonNegative(value.padding[0]) &&
			isFiniteNonNegative(value.padding[1])
		) {
			base.padding = [value.padding[0], value.padding[1]];
		} else {
			errors.push(`${path}.padding: must be number or [vertical, horizontal]`);
		}
	}
	if (value.gap !== undefined) {
		if (!isFiniteNonNegative(value.gap)) errors.push(`${path}.gap: must be non-negative number`);
		else base.gap = value.gap;
	}
	const divider = validateLineSpec(value.divider, `${path}.divider`, errors);
	if (divider) base.divider = divider;
	if (value.background !== undefined) {
		if (typeof value.background !== "string" || !isValidLayoutColor(value.background)) {
			errors.push(`${path}.background: must be a theme token or hex color`);
		} else {
			base.background = value.background;
		}
	}
	const border = validateLineSpec(value.border, `${path}.border`, errors);
	if (border) base.border = border;
	if (value.radius !== undefined) {
		if (!isFiniteNonNegative(value.radius)) errors.push(`${path}.radius: must be non-negative number`);
		else base.radius = value.radius;
	}
	if (value.floating !== undefined) {
		if (!Array.isArray(value.floating)) {
			errors.push(`${path}.floating: must be an array`);
		} else {
			const floats: LayoutFloat[] = [];
			for (let i = 0; i < value.floating.length; i += 1) {
				const item = validateFloat(value.floating[i], `${path}.floating[${i}]`, seenIds, errors);
				if (item) floats.push(item);
			}
			if (floats.length > 0) base.floating = floats;
		}
	}

	const type = value.type;
	if (type === "block") {
		const content = validateBlockContent(value.content, `${path}.content`, errors);
		if (!content) return null;
		return { ...base, type: "block", content };
	}

	if (type === "row" || type === "column" || type === "stack") {
		if (!Array.isArray(value.children) || value.children.length === 0) {
			errors.push(`${path}.children: ${type} must have at least one child`);
			return null;
		}
		const children: LayoutNode[] = [];
		for (let i = 0; i < value.children.length; i += 1) {
			const child = validateNode(value.children[i], `${path}.children[${i}]`, seenIds, errors);
			if (child) children.push(child);
		}
		if (type === "stack") {
			const active = typeof value.active === "string" ? value.active.trim() : "";
			if (!active || !children.some((c) => c.id === active)) {
				errors.push(`${path}.active: stack active child "${String(value.active)}" does not match any child id`);
			}
			const stack: LayoutStackNode = {
				...base,
				type: "stack",
				active,
				children,
			};
			if (value.header !== undefined) {
				if (value.header !== "inspector") {
					errors.push(`${path}.header: unsupported stack header "${String(value.header)}"`);
				} else {
					stack.header = value.header;
				}
			}
			return stack;
		}
		return { ...base, type, children };
	}

	errors.push(`${path}.type: unknown node type "${String(type)}"`);
	return null;
}

function validateAppearance(
	value: unknown,
	errors: string[],
): LayoutAppearanceOverrides | undefined {
	if (value === undefined) return undefined;
	if (!isRecord(value)) {
		errors.push("appearance: must be an object");
		return undefined;
	}
	const out: LayoutAppearanceOverrides = {};
	for (const key of LAYOUT_COLOR_TOKENS) {
		if (value[key] !== undefined) {
			if (typeof value[key] !== "string" || !isValidLayoutColor(value[key])) {
				errors.push(`appearance.${key}: must be a theme token or hex color`);
			} else {
				out[key] = value[key];
			}
		}
	}
	if (value.fontSize !== undefined) {
		if (typeof value.fontSize !== "number" || !Number.isFinite(value.fontSize) || value.fontSize < 12) {
			errors.push("appearance.fontSize: must be a finite number >= 12");
		} else {
			out.fontSize = value.fontSize;
		}
	}
	return Object.keys(out).length > 0 ? out : undefined;
}

export function validateDesktopLayout(input: unknown): LayoutValidationResult {
	const errors: string[] = [];
	if (!isRecord(input)) {
		return { ok: false, errors: ["layout must be a JSON object"] };
	}
	if (input.version !== DESKTOP_LAYOUT_VERSION) {
		errors.push(`version: expected ${DESKTOP_LAYOUT_VERSION}, got ${String(input.version)}`);
	}
	const id = typeof input.id === "string" ? input.id.trim() : "";
	if (!id || !isSafeRecordKey(id)) {
		errors.push(`id: invalid layout id "${String(input.id)}"`);
	}
	const name = typeof input.name === "string" ? input.name.trim() : "";
	if (!name) {
		errors.push("name: layout name must be a non-empty string");
	}
	const appearance = validateAppearance(input.appearance, errors);

	let keys: Record<string, string> | undefined;
	if (input.keys !== undefined) {
		if (!isRecord(input.keys)) {
			errors.push("keys: must be an object mapping shortcut to command");
		} else {
			keys = {};
			for (const [rawShortcut, v] of Object.entries(input.keys)) {
				const normalized = normalizeShortcut(rawShortcut);
				if (!normalized) {
					errors.push(`keys["${rawShortcut}"]: invalid shortcut`);
					continue;
				}
				if (normalized === LAYOUT_ESCAPE_SHORTCUT) {
					errors.push(`keys: cannot rebind escape shortcut "${LAYOUT_ESCAPE_SHORTCUT}"`);
					continue;
				}
				if (typeof v !== "string" || !v.trim()) {
					errors.push(`keys["${rawShortcut}"]: command must be a non-empty string`);
				} else {
					keys[normalized] = v.trim();
				}
			}
		}
	}

	const seenIds = new Set<string>();
	const root = validateNode(input.root, "root", seenIds, errors);

	if (errors.length > 0 || !root) {
		return { ok: false, errors: errors.length > 0 ? errors : ["root: missing layout root"] };
	}

	const doc: DesktopLayoutDocument = {
		version: DESKTOP_LAYOUT_VERSION,
		id,
		name,
		root,
	};
	if (typeof input.readonly === "boolean") doc.readonly = input.readonly;
	if (appearance) doc.appearance = appearance;
	if (keys && Object.keys(keys).length > 0) doc.keys = keys;
	return { ok: true, layout: doc };
}

/**
 * Shipped read-only `coding` desktop layout: reproduces Pie's DESIGN.md v1.8
 * three-column workspace (232px sidebar | workspace header + split panes |
 * resizable 300px inspector stack with 6 explorer blocks).
 */
export function createCodingLayout(): DesktopLayoutDocument {
	return {
		version: DESKTOP_LAYOUT_VERSION,
		id: "coding",
		name: "Coding",
		readonly: true,
		root: {
			type: "row",
			id: "root",
			background: "surface0",
			divider: { width: 1, color: "border" },
			children: [
				{
					type: "block",
					id: "sidebar",
					size: { px: CODING_LAYOUT_METRICS.sidebarWidth },
					resizable: false,
					content: { builtin: "sidebar" },
				},
				{
					type: "row",
					id: "workspace_shell",
					size: { weight: 1 },
					divider: { width: 1, color: "border" },
					children: [
						{
							type: "column",
							id: "work",
							size: { weight: 1 },
							children: [
								{
									type: "block",
									id: "workspace_header",
									content: { builtin: "workspace_header" },
								},
								{
									type: "block",
									id: "main",
									size: { weight: 1 },
									content: { builtin: "split_workspace" },
								},
							],
						},
						{
							type: "column",
							id: "inspector",
							size: { px: CODING_LAYOUT_METRICS.inspectorWidth },
							min: CODING_LAYOUT_METRICS.inspectorMinWidth,
							max: CODING_LAYOUT_METRICS.inspectorMaxWidth,
							hidden: true,
							resizable: true,
							resizeLabelKey: "panels.resizeExplorer",
							background: "surface1",
							children: [
								{
									type: "stack",
									id: "inspector_stack",
									active: "files",
									header: "inspector",
									size: { weight: 1 },
									children: [
										{
											type: "block",
											id: "files",
											content: { builtin: "explorer_files" },
										},
										{
											type: "block",
											id: "changes",
											content: { builtin: "explorer_changes" },
										},
										{
											type: "block",
											id: "history",
											content: { builtin: "explorer_history" },
										},
										{
											type: "block",
											id: "resources",
											content: { builtin: "explorer_resources" },
										},
										{
											type: "block",
											id: "usage",
											content: { builtin: "explorer_usage" },
										},
										{
											type: "block",
											id: "activity",
											content: { builtin: "explorer_activity" },
										},
									],
								},
							],
						},
					],
				},
			],
		},
	};
}

export function normalizeDesktopLayout(
	input: unknown,
	fallback: DesktopLayoutDocument = createCodingLayout(),
): DesktopLayoutDocument {
	const result = validateDesktopLayout(input);
	return result.ok ? result.layout : fallback;
}

export function findLayoutNode(root: LayoutNode, id: string): LayoutNode | null {
	if (root.id === id) return root;
	if (root.type === "block") return null;
	for (const child of root.children) {
		const found = findLayoutNode(child, id);
		if (found) return found;
	}
	return null;
}

export type LayoutTarget =
	| { kind: "node"; node: LayoutNode }
	| { kind: "float"; float: LayoutFloat };

/** Finds either a structural node or a floating item attached anywhere in the tree. */
export function findLayoutTarget(root: LayoutNode, id: string): LayoutTarget | null {
	if (root.id === id) return { kind: "node", node: root };
	if (root.floating) {
		for (const item of root.floating) {
			if (item.id === id) return { kind: "float", float: item };
		}
	}
	if (root.type === "block") return null;
	for (const child of root.children) {
		const found = findLayoutTarget(child, id);
		if (found) return found;
	}
	return null;
}

export function sanitizeLayoutInteractionState(input: unknown): DesktopLayoutInteractionState {
	const out = emptyLayoutInteractionState();
	if (!isRecord(input)) return out;

	if (isRecord(input.sizes)) {
		for (const [k, v] of Object.entries(input.sizes)) {
			if (isSafeRecordKey(k) && isFinitePositive(v)) out.sizes[k] = Math.round(v);
		}
	}
	if (isRecord(input.hidden)) {
		for (const [k, v] of Object.entries(input.hidden)) {
			if (isSafeRecordKey(k) && typeof v === "boolean") out.hidden[k] = v;
		}
	}
	if (isRecord(input.activeStack)) {
		for (const [k, v] of Object.entries(input.activeStack)) {
			if (isSafeRecordKey(k) && typeof v === "string" && isSafeRecordKey(v.trim())) {
				out.activeStack[k] = v.trim();
			}
		}
	}
	if (isRecord(input.floatingPositions)) {
		for (const [k, v] of Object.entries(input.floatingPositions)) {
			if (
				isSafeRecordKey(k) &&
				isRecord(v) &&
				typeof v.edge === "string" &&
				VALID_EDGES.has(v.edge) &&
				typeof v.align === "string" &&
				VALID_ALIGNS.has(v.align)
			) {
				out.floatingPositions[k] = {
					edge: v.edge as LayoutFloatEdge,
					align: v.align as LayoutFloatAlign,
				};
			}
		}
	}
	if (isRecord(input.sessionSlots)) {
		for (const [k, v] of Object.entries(input.sessionSlots)) {
			if (isSafeRecordKey(k) && typeof v === "string") {
				const trimmed = v.trim();
				if (trimmed.length > 0 && trimmed.length <= 128 && !FORBIDDEN_KEYS.has(trimmed)) {
					out.sessionSlots[k] = trimmed;
				}
			}
		}
	}
	return out;
}

export interface ResolvedLayoutNodeState {
	hidden: boolean;
	px: number | null;
	weight: number | null;
	activeChildId: string | null;
}

export function clampLayoutNodePx(node: LayoutNodeBase, px: number): number {
	const rounded = Math.round(px);
	const withMin = node.min !== undefined ? Math.max(node.min, rounded) : rounded;
	return node.max !== undefined ? Math.min(node.max, withMin) : withMin;
}

export function resolveNodeState(
	node: LayoutNode,
	interaction: DesktopLayoutInteractionState,
): ResolvedLayoutNodeState {
	const hidden = Object.hasOwn(interaction.hidden, node.id)
		? Boolean(interaction.hidden[node.id])
		: Boolean(node.hidden);

	let px: number | null = null;
	let weight: number | null = null;
	if (Object.hasOwn(interaction.sizes, node.id)) {
		px = clampLayoutNodePx(node, interaction.sizes[node.id]!);
	} else if (node.size && "px" in node.size) {
		px = clampLayoutNodePx(node, node.size.px);
	} else if (node.size && "weight" in node.size) {
		weight = node.size.weight;
	}

	let activeChildId: string | null = null;
	if (node.type === "stack") {
		const candidate = Object.hasOwn(interaction.activeStack, node.id)
			? interaction.activeStack[node.id]
			: undefined;
		if (candidate && node.children.some((c) => c.id === candidate)) {
			activeChildId = candidate;
		} else {
			activeChildId = node.active;
		}
	}

	return { hidden, px, weight, activeChildId };
}

function isBlockOfKinds(
	content: LayoutBlockContent,
	kinds: ReadonlySet<BuiltinBlockKind>,
): boolean {
	return "builtin" in content && kinds.has(content.builtin);
}

/**
 * Returns true when at least one visible node or floating overlay in the
 * active desktop layout mounts any of the given built-in block kinds.
 * Respects `hidden` overrides on ancestors and active children inside stacks.
 */
export function hasVisibleBuiltinBlock(
	layout: DesktopLayoutDocument,
	interaction: DesktopLayoutInteractionState,
	kinds: readonly BuiltinBlockKind[],
): boolean {
	const targetKinds = new Set<BuiltinBlockKind>(kinds);

	const walk = (node: LayoutNode): boolean => {
		const resolved = resolveNodeState(node, interaction);
		if (resolved.hidden) return false;

		if (node.floating) {
			for (const item of node.floating) {
				const floatHidden = Object.hasOwn(interaction.hidden, item.id)
					? Boolean(interaction.hidden[item.id])
					: Boolean(item.hidden);
				if (!floatHidden && isBlockOfKinds(item.content, targetKinds)) {
					return true;
				}
			}
		}

		if (node.type === "block") {
			return isBlockOfKinds(node.content, targetKinds);
		}
		if (node.type === "stack") {
			const activeId = resolved.activeChildId ?? node.active;
			const activeChild =
				node.children.find((child) => child.id === activeId) ?? node.children[0];
			return activeChild ? walk(activeChild) : false;
		}
		return node.children.some((child) => walk(child));
	};

	return walk(layout.root);
}

/**
 * True when the active desktop layout currently renders a visible chat surface
 * (`session` or `split_workspace`). When false, the host system overlay takes
 * over rendering pending permission cards so Mod-triggered approvals never stall.
 */
export function hasVisibleChatSurface(
	layout: DesktopLayoutDocument,
	interaction: DesktopLayoutInteractionState,
): boolean {
	return hasVisibleBuiltinBlock(layout, interaction, ["session", "split_workspace"]);
}

/** True when the active desktop layout currently renders a visible `sidebar` block. */
export function hasVisibleSidebar(
	layout: DesktopLayoutDocument,
	interaction: DesktopLayoutInteractionState,
): boolean {
	return hasVisibleBuiltinBlock(layout, interaction, ["sidebar"]);
}

/**
 * True when the active desktop layout currently renders a surface that displays
 * extension widgets (`session`, `split_workspace`, or `widgets`). When false,
 * `HostSystemOverlay` renders a fallback widget dock so live widgets stay visible.
 */
export function hasVisibleWidgetSurface(
	layout: DesktopLayoutDocument,
	interaction: DesktopLayoutInteractionState,
): boolean {
	return hasVisibleBuiltinBlock(layout, interaction, ["session", "split_workspace", "widgets"]);
}

export interface VisibleSessionSlotInfo {
	nodeId: string;
	declaredSessionId?: string;
	boundSessionId?: string;
	/** True for the first declared `session` block in the layout document. */
	isPrimary: boolean;
}

/** Collects all `builtin: "session"` node/float IDs in deterministic DFS order. */
export function collectSessionBlockIds(layout: DesktopLayoutDocument): string[] {
	const ids: string[] = [];
	const walk = (node: LayoutNode): void => {
		if (node.floating) {
			for (const item of node.floating) {
				if ("builtin" in item.content && item.content.builtin === "session") {
					ids.push(item.id);
				}
			}
		}
		if (node.type === "block") {
			if ("builtin" in node.content && node.content.builtin === "session") {
				ids.push(node.id);
			}
			return;
		}
		for (const child of node.children) {
			walk(child);
		}
	};
	walk(layout.root);
	return ids;
}

/** Counts how many `builtin: "session"` blocks exist in the layout document. */
export function countSessionBlocks(layout: DesktopLayoutDocument): number {
	return collectSessionBlockIds(layout).length;
}

/**
 * Resolves the effective sessionId for a `session` block slot:
 * `interaction.sessionSlots[nodeId]` > declared `content.sessionId` >
 * (primary slot falls back to `focusedSessionId`; secondary unbound slots return `null`).
 */
export function resolveSessionSlotId(opts: {
	nodeId: string;
	declaredSessionId?: string;
	interaction: DesktopLayoutInteractionState;
	focusedSessionId: string | null;
	isPrimary: boolean;
}): string | null {
	const slots = opts.interaction.sessionSlots ?? {};
	if (Object.hasOwn(slots, opts.nodeId) && slots[opts.nodeId]) {
		return slots[opts.nodeId]!;
	}
	if (opts.declaredSessionId && opts.declaredSessionId.trim()) {
		return opts.declaredSessionId.trim();
	}
	return opts.isPrimary ? opts.focusedSessionId : null;
}

/** Collects currently visible `session` blocks and whether a `split_workspace` block is visible. */
export function collectVisibleSessionSlots(
	layout: DesktopLayoutDocument,
	interaction: DesktopLayoutInteractionState,
): { hasSplitWorkspace: boolean; slots: VisibleSessionSlotInfo[] } {
	const allIds = collectSessionBlockIds(layout);
	const primaryId = allIds[0] ?? null;
	const slots: VisibleSessionSlotInfo[] = [];
	const sessionSlots = interaction.sessionSlots ?? {};
	let hasSplitWorkspace = false;

	const recordContent = (nodeId: string, content: LayoutBlockContent) => {
		if (!("builtin" in content)) return;
		if (content.builtin === "split_workspace") {
			hasSplitWorkspace = true;
		} else if (content.builtin === "session") {
			slots.push({
				nodeId,
				declaredSessionId: content.sessionId,
				boundSessionId: Object.hasOwn(sessionSlots, nodeId)
					? sessionSlots[nodeId]
					: undefined,
				isPrimary: nodeId === primaryId,
			});
		}
	};

	const walk = (node: LayoutNode): void => {
		const resolved = resolveNodeState(node, interaction);
		if (resolved.hidden) return;

		if (node.floating) {
			for (const item of node.floating) {
				const floatHidden = Object.hasOwn(interaction.hidden, item.id)
					? Boolean(interaction.hidden[item.id])
					: Boolean(item.hidden);
				if (!floatHidden) {
					recordContent(item.id, item.content);
				}
			}
		}

		if (node.type === "block") {
			recordContent(node.id, node.content);
			return;
		}
		if (node.type === "stack") {
			const activeId = resolved.activeChildId ?? node.active;
			const activeChild =
				node.children.find((child) => child.id === activeId) ?? node.children[0];
			if (activeChild) walk(activeChild);
			return;
		}
		for (const child of node.children) {
			walk(child);
		}
	};

	walk(layout.root);
	return { hasSplitWorkspace, slots };
}

/**
 * True when `sessionId` is currently rendered inline by a visible `session`
 * slot or a visible `split_workspace` session tab. Used by `HostSystemOverlay`
 * so background/unmounted attached sessions surface fallback permission cards
 * without duplicating inline cards (CONSTRAINTS C8).
 */
export function isSessionRenderedOnChatSurface(
	layout: DesktopLayoutDocument,
	interaction: DesktopLayoutInteractionState,
	sessionId: string,
	focusedSessionId: string | null,
	visibleSplitSessionIds?: ReadonlySet<string>,
): boolean {
	if (!sessionId) return false;
	const { hasSplitWorkspace, slots } = collectVisibleSessionSlots(layout, interaction);
	if (hasSplitWorkspace) {
		if (visibleSplitSessionIds && visibleSplitSessionIds.size > 0) {
			if (visibleSplitSessionIds.has(sessionId)) return true;
		} else if (sessionId === focusedSessionId) {
			return true;
		}
	}
	for (const slot of slots) {
		const effective = resolveSessionSlotId({
			nodeId: slot.nodeId,
			declaredSessionId: slot.declaredSessionId,
			interaction,
			focusedSessionId,
			isPrimary: slot.isPrimary,
		});
		if (effective === sessionId) return true;
	}
	return false;
}

/**
 * True when `sessionId`'s extension widgets are currently rendered on a visible
 * chat surface or a visible `widgets` block.
 */
export function isSessionRenderedOnWidgetSurface(
	layout: DesktopLayoutDocument,
	interaction: DesktopLayoutInteractionState,
	sessionId: string,
	focusedSessionId: string | null,
	visibleSplitSessionIds?: ReadonlySet<string>,
): boolean {
	if (
		isSessionRenderedOnChatSurface(
			layout,
			interaction,
			sessionId,
			focusedSessionId,
			visibleSplitSessionIds,
		)
	) {
		return true;
	}
	if (sessionId === focusedSessionId && hasVisibleBuiltinBlock(layout, interaction, ["widgets"])) {
		return true;
	}
	return false;
}
