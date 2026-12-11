#!/usr/bin/env tsx
/**
 * Headless validator CLI for Pie desktop Layouts and external Mods
 * (ADR-0009, feature-composable-ui/T-007).
 *
 * Usage:
 *   npm run ui:check -- path/to/layout.json path/to/mods/my-mod
 */

import { validateUiPath } from "../packages/daemon/src/services/ui-validator.js";

const targets = process.argv.slice(2).filter((arg) => arg !== "--");
if (targets.length === 0) {
	console.error("Usage: npm run ui:check -- <layout.json | mod-dir> [...]");
	process.exit(2);
}

let failed = 0;
for (const target of targets) {
	const result = validateUiPath(target);
	if (result.ok) {
		console.log(`OK    [${result.kind}] ${result.target}`);
	} else {
		failed += 1;
		console.error(`FAIL  [${result.kind}] ${result.target}`);
		for (const err of result.errors) {
			console.error(`  - ${err}`);
		}
	}
	for (const warn of result.warnings) {
		console.warn(`  ! ${warn}`);
	}
}

if (failed > 0) {
	process.exit(1);
}
