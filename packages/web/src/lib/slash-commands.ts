export type SlashCommandSource = "builtin" | "extension" | "prompt" | "skill";

export interface SlashCommandItem {
	name: string;
	description?: string;
	source: SlashCommandSource;
	/** Optional argument hint, e.g. `[instructions]`. */
	argHint?: string;
}

/**
 * Only session-level actions without dedicated UI chrome remain built-in.
 * Model, thinking, theme, layout, settings, new chat, and rename live in the UI.
 */
export const BUILTIN_SLASH_COMMANDS: readonly SlashCommandItem[] = [
	{ name: "compact", argHint: "[instructions]", description: "Compact session context window", source: "builtin" },
	{ name: "clear", description: "Clear queued steering/follow-up messages", source: "builtin" },
];

export interface ParsedSlashInput {
	name: string;
	arg: string;
	raw: string;
}

export function parseSlashInput(raw: string): ParsedSlashInput | null {
	const trimmed = raw.trim();
	if (!trimmed.startsWith("/")) return null;
	const match = /^\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(trimmed);
	if (!match) return null;
	return {
		name: match[1]!.toLowerCase(),
		arg: (match[2] ?? "").trim(),
		raw: trimmed,
	};
}

export function extractSlashQuery(draft: string): string | null {
	if (!draft.startsWith("/")) return null;
	if (draft.includes("\n") || draft.includes(" ")) return null;
	return draft.slice(1).toLowerCase();
}

export function mergeSlashCommands(
	remote: readonly Array<{ name: string; description?: string; source: "extension" | "prompt" | "skill" }>[number][],
): SlashCommandItem[] {
	const seen = new Set<string>();
	const out: SlashCommandItem[] = [];
	for (const cmd of BUILTIN_SLASH_COMMANDS) {
		seen.add(cmd.name.toLowerCase());
		out.push(cmd);
	}
	for (const cmd of remote) {
		const key = cmd.name.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		out.push({
			name: cmd.name,
			description: cmd.description,
			source: cmd.source,
		});
	}
	return out;
}

export function filterSlashCommands(
	commands: readonly SlashCommandItem[],
	query: string,
): SlashCommandItem[] {
	const q = query.trim().toLowerCase();
	if (!q) return [...commands];
	return commands
		.map((cmd) => {
			const name = cmd.name.toLowerCase();
			const desc = (cmd.description ?? "").toLowerCase();
			let score = 0;
			if (name.startsWith(q)) score = 3;
			else if (name.includes(q)) score = 2;
			else if (desc.includes(q)) score = 1;
			return { cmd, score };
		})
		.filter((x) => x.score > 0)
		.sort((a, b) => b.score - a.score)
		.map((x) => x.cmd);
}
