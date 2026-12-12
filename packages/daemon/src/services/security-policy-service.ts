/**
 * Daemon security policy service (feature-pi-native-governance/T-002).
 *
 * Persists the user's tool permission policy atomically under
 * `<agentDir>/pie/policy.json` without touching Pi's own `settings.json`.
 *
 * Precedence at startup:
 *   1. Explicit CLI `--permission <mode>` override (`cliOverride: true`)
 *   2. Persisted `<agentDir>/pie/policy.json`
 *   3. Default `"off"` (Pi TUI parity)
 *
 * Runtime `setPermissionMode(mode)` persists the new value, applies it
 * immediately to the running daemon, and clears any boot-time CLI override.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import type { PermissionPolicyMode } from "@pie/protocol";

export interface SecurityPolicyServiceOptions {
	agentDir: string;
	/** Explicit CLI/constructor override when caller deliberately specified `--permission`. */
	cliPermissionMode?: PermissionPolicyMode;
}

export interface SecurityPolicySnapshot {
	permissionMode: PermissionPolicyMode;
	persistedMode: PermissionPolicyMode;
	cliOverride: boolean;
}

export function isPermissionPolicyMode(value: unknown): value is PermissionPolicyMode {
	return value === "off" || value === "annotations" || value === "ask";
}

function atomicWriteJson(targetPath: string, payload: unknown): void {
	mkdirSync(dirname(targetPath), { recursive: true });
	const tmp = `${targetPath}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
	writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
	renameSync(tmp, targetPath);
}

export class SecurityPolicyService {
	private effectiveMode: PermissionPolicyMode;
	private persistedMode: PermissionPolicyMode;
	private cliOverride: boolean;

	constructor(private readonly opts: SecurityPolicyServiceOptions) {
		this.persistedMode = this.readPersistedMode();
		if (opts.cliPermissionMode !== undefined) {
			this.effectiveMode = opts.cliPermissionMode;
			this.cliOverride = true;
		} else {
			this.effectiveMode = this.persistedMode;
			this.cliOverride = false;
		}
	}

	private storePath(): string {
		return join(this.opts.agentDir, "pie", "policy.json");
	}

	private readPersistedMode(): PermissionPolicyMode {
		const path = this.storePath();
		if (!existsSync(path)) return "off";
		try {
			const raw = JSON.parse(readFileSync(path, "utf8")) as { permissionMode?: unknown };
			return isPermissionPolicyMode(raw?.permissionMode) ? raw.permissionMode : "off";
		} catch {
			return "off";
		}
	}

	get permissionMode(): PermissionPolicyMode {
		return this.effectiveMode;
	}

	snapshot(): SecurityPolicySnapshot {
		return {
			permissionMode: this.effectiveMode,
			persistedMode: this.persistedMode,
			cliOverride: this.cliOverride,
		};
	}

	setPermissionMode(mode: PermissionPolicyMode): SecurityPolicySnapshot {
		atomicWriteJson(this.storePath(), {
			version: 1,
			permissionMode: mode,
		});
		this.persistedMode = mode;
		this.effectiveMode = mode;
		this.cliOverride = false;
		return this.snapshot();
	}
}
