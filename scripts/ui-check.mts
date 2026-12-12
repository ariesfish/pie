#!/usr/bin/env tsx
/**
 * Headless validator CLI for Pie desktop Layouts and external Mods
 * (ADR-0009, feature-composable-ui/T-007, feature-workbench-hardening/T-005).
 *
 * Usage:
 *   npm run ui:check -- [--workspace <dir>] [--agent-dir <dir>] <layout.json | mod-dir> [...]
 */

import { validateUiPath, type UiCheckOptions } from "../packages/daemon/src/services/ui-validator.js";

const rawArgs = process.argv.slice(2).filter((arg) => arg !== "--");
const opts: UiCheckOptions = {};
const targets: string[] = [];

for (let i = 0; i < rawArgs.length; i += 1) {
	const arg = rawArgs[i]!;
	if (arg === "--workspace") {
		const next = rawArgs[++i];
		if (!next) {
			console.error("--workspace requires a directory path");
			process.exit(2);
		}
		opts.workspaceDir = next;
	} else if (arg === "--agent-dir") {
		const next = rawArgs[++i];
		if (!next) {
			console.error("--agent-dir requires a directory path");
			process.exit(2);
		}
		opts.agentDir = next;
	} else {
		targets.push(arg);
	}
}

if (targets.length === 0) {
	console.error(
		"Usage: npm run ui:check -- [--workspace <dir>] [--agent-dir <dir>] <layout.json | mod-dir> [...]",
	);
	process.exit(2);
}

let failed = 0;
for (const target of targets) {
	const result = validateUiPath(target, opts);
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
