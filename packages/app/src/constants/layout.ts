// Layout constants (paseo's @/constants/layout pattern, trimmed):
// compact = phones / split view; regular = desktop/tablet three-pane shell.
import { useWindowDimensions } from "react-native";
import { CODING_LAYOUT_METRICS } from "@pie/protocol";

export const COMPACT_BREAKPOINT = 720;

/** Desktop header content row height. Ported from getpaseo/paseo (Apache-2.0). */
export const HEADER_INNER_HEIGHT = 36;
export const HEADER_INNER_HEIGHT_MOBILE = 56;
export const HEADER_TOP_PADDING_MOBILE = 8;

/** Secondary row under the workspace header (content toolbars). Ported from getpaseo/paseo (Apache-2.0). */
export const WORKSPACE_SECONDARY_HEADER_HEIGHT = 36;

/** Electron runtime detection re-exports. Ported from getpaseo/paseo (Apache-2.0). */
export {
	getIsElectron as getIsElectronRuntime,
	getIsElectronMac as getIsElectronRuntimeMac,
} from "./platform";

/** Compact layouts are the breakpoints below `md`. Ported from getpaseo/paseo (Apache-2.0). */
export function isCompactBreakpoint(breakpoint: string | undefined): boolean {
	return breakpoint === "xs" || breakpoint === "sm";
}

export function useIsCompactFormFactor(): boolean {
	const { width } = useWindowDimensions();
	return width < COMPACT_BREAKPOINT;
}

/** Desktop sidebar width (DESIGN.md §Grid & Container: single source from CODING_LAYOUT_METRICS). */
export const SIDEBAR_WIDTH = CODING_LAYOUT_METRICS.sidebarWidth;

/**
 * Inspector rail width (DESIGN.md §Grid & Container: 300 default, draggable
 * 264–520). Sourced from @pie/protocol CODING_LAYOUT_METRICS so the coding
 * layout declaration and compact/legacy callers share one source of truth.
 */
export const MIN_RAIL_WIDTH = CODING_LAYOUT_METRICS.inspectorMinWidth;
export const MAX_RAIL_WIDTH = CODING_LAYOUT_METRICS.inspectorMaxWidth;
export const DEFAULT_RAIL_WIDTH = CODING_LAYOUT_METRICS.inspectorWidth;

export const clampRailWidth = (px: number): number =>
	Math.max(MIN_RAIL_WIDTH, Math.min(MAX_RAIL_WIDTH, Math.round(px)));
