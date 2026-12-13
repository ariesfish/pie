/**
 * Built-in desktop layout block registry (ADR-0009).
 *
 * Pure registry seam mapping each declared BuiltinBlockKind to its host React
 * component and manifest metadata.
 */
import type { ComponentType } from "react";
import type { BuiltinBlockKind } from "@pie/protocol";
import { getBuiltinBlockManifest, type BuiltinBlockManifest } from "./block-manifest";

export interface BuiltinBlockProps {
	nodeId: string;
	/** Optional declared sessionId from `{ builtin: "session", sessionId }` (ADR-0009). */
	sessionId?: string;
	props?: Record<string, unknown>;
}

export interface BuiltinBlockRegistration extends BuiltinBlockManifest {
	component: ComponentType<BuiltinBlockProps>;
}

const registry = new Map<BuiltinBlockKind, BuiltinBlockRegistration>();

export function registerBuiltinBlock(
	kind: BuiltinBlockKind,
	component: ComponentType<BuiltinBlockProps>,
): void {
	registry.set(kind, {
		...getBuiltinBlockManifest(kind),
		component,
	});
}

export function registerBuiltinBlocks(
	map: Record<BuiltinBlockKind, ComponentType<BuiltinBlockProps>>,
): void {
	for (const [kind, component] of Object.entries(map) as Array<
		[BuiltinBlockKind, ComponentType<BuiltinBlockProps>]
	>) {
		registerBuiltinBlock(kind, component);
	}
}

export function getBuiltinBlock(kind: BuiltinBlockKind): BuiltinBlockRegistration | undefined {
	return registry.get(kind);
}

export function listBuiltinBlocks(): BuiltinBlockRegistration[] {
	return [...registry.values()];
}

export function clearBuiltinBlocksForTests(): void {
	registry.clear();
}
