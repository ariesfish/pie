/**
 * Sample Pi Extension for the Personal Assistant workbench (feature-composable-ui/T-006).
 *
 * Exposes deterministic Extension Actions (`assistant_todos_list`,
 * `assistant_todos_add`, `assistant_todos_toggle`) backed by `.pi/assistant-todos.json`
 * so both the Pi Agent and the external `assistant-todos` iframe Mod share a
 * single source of truth without arbitrary shell execution.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const DEFAULT_ITEMS = [
  { id: "todo-1", title: "Review weekly voice memo", done: false },
  { id: "todo-2", title: "Check cover artwork", done: true },
];

function storePath(cwd) {
  return join(cwd, ".pi", "assistant-todos.json");
}

function readItems(cwd) {
  const path = storePath(cwd);
  if (!existsSync(path)) return DEFAULT_ITEMS.map((item) => ({ ...item }));
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return Array.isArray(parsed) ? parsed : DEFAULT_ITEMS.map((item) => ({ ...item }));
  } catch {
    return DEFAULT_ITEMS.map((item) => ({ ...item }));
  }
}

function writeItems(cwd, items) {
  const path = storePath(cwd);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(items, null, 2) + "\n", "utf8");
}

export default function assistantTodosExtension(pi) {
  pi.registerTool({
    name: "assistant_todos_list",
    label: "List assistant todos",
    description: "Read the workspace's personal assistant task list",
    parameters: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async execute(_id, _params, _signal, _onUpdate, ctx) {
      const items = readItems(ctx.cwd);
      return {
        content: [{ type: "text", text: JSON.stringify(items) }],
        details: { items },
      };
    },
  });

  pi.registerTool({
    name: "assistant_todos_add",
    label: "Add assistant todo",
    description: "Append a new task to the workspace's personal assistant task list",
    parameters: {
      type: "object",
      properties: { title: { type: "string" } },
      required: ["title"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const title = String(params?.title ?? "").trim();
      if (!title) throw new Error("Todo title must not be empty");
      const items = readItems(ctx.cwd);
      const next = { id: "todo-" + (items.length + 1), title, done: false };
      items.push(next);
      writeItems(ctx.cwd, items);
      return {
        content: [{ type: "text", text: "Added task: " + title }],
        details: { item: next, items },
      };
    },
  });

  pi.registerTool({
    name: "assistant_todos_toggle",
    label: "Toggle assistant todo",
    description: "Toggle completion state for one personal assistant task",
    parameters: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const targetId = String(params?.id ?? "");
      const items = readItems(ctx.cwd);
      const found = items.find((item) => item.id === targetId);
      if (!found) throw new Error("Todo not found: " + targetId);
      found.done = !found.done;
      writeItems(ctx.cwd, items);
      return {
        content: [{ type: "text", text: "Toggled " + targetId + " -> " + String(found.done) }],
        details: { item: found, items },
      };
    },
  });
}
