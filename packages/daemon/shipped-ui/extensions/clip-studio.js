/**
 * Sample Pi Extension for the Clip Studio vertical showcase
 * (ADR-0009, feature-mod-authoring-studio/T-004).
 *
 * Persists `.pi/clip-project.json` in the workspace and exposes deterministic
 * Extension Actions (`clip_project_get`, `clip_marker_add`, `clip_marker_remove`,
 * `clip_trim_set`) shared by both Pi Agent and the `clip-timeline` Mod.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const DEFAULT_PROJECT = {
  mediaPath: "",
  durationSec: 60,
  trimInSec: 4,
  trimOutSec: 48,
  markers: [
    { id: "mk-1", timeSec: 6.5, label: "Hook intro", kind: "cut" },
    { id: "mk-2", timeSec: 21.0, label: "Demo transition", kind: "note" },
    { id: "mk-3", timeSec: 42.5, label: "Outro CTA", kind: "cut" },
  ],
};

function storePath(cwd) {
  return join(cwd, ".pi", "clip-project.json");
}

function normalizeProject(raw) {
  const durationSec =
    typeof raw?.durationSec === "number" && Number.isFinite(raw.durationSec) && raw.durationSec > 0
      ? Number(raw.durationSec.toFixed(2))
      : DEFAULT_PROJECT.durationSec;
  const trimInRaw =
    typeof raw?.trimInSec === "number" && Number.isFinite(raw.trimInSec)
      ? raw.trimInSec
      : DEFAULT_PROJECT.trimInSec;
  const trimOutRaw =
    typeof raw?.trimOutSec === "number" && Number.isFinite(raw.trimOutSec)
      ? raw.trimOutSec
      : Math.min(durationSec, DEFAULT_PROJECT.trimOutSec);
  const trimInSec = Math.max(0, Math.min(durationSec - 0.5, Number(trimInRaw.toFixed(2))));
  const trimOutSec = Math.max(trimInSec + 0.5, Math.min(durationSec, Number(trimOutRaw.toFixed(2))));
  const mediaPath = typeof raw?.mediaPath === "string" ? raw.mediaPath.trim() : "";
  const markers = Array.isArray(raw?.markers)
    ? raw.markers
        .filter((m) => m && typeof m.id === "string" && typeof m.label === "string")
        .map((m) => ({
          id: String(m.id),
          timeSec: Math.max(0, Math.min(durationSec, Number(Number(m.timeSec || 0).toFixed(2)))),
          label: String(m.label).trim().slice(0, 120),
          kind: m.kind === "cut" || m.kind === "issue" ? m.kind : "note",
        }))
        .sort((a, b) => a.timeSec - b.timeSec)
    : DEFAULT_PROJECT.markers.map((m) => ({ ...m }));
  return { mediaPath, durationSec, trimInSec, trimOutSec, markers };
}

function readProject(cwd) {
  const path = storePath(cwd);
  if (!existsSync(path)) return normalizeProject(DEFAULT_PROJECT);
  try {
    return normalizeProject(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return normalizeProject(DEFAULT_PROJECT);
  }
}

function writeProject(cwd, project) {
  const path = storePath(cwd);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(project, null, 2) + "\n", "utf8");
}

export default function clipStudioExtension(pi) {
  pi.registerTool({
    name: "clip_project_get",
    label: "Get clip project",
    description: "Read the workspace clip timeline project (media path, trim In/Out, and markers)",
    parameters: { type: "object", properties: {} },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    async execute(_id, _params, _signal, _onUpdate, ctx) {
      const project = readProject(ctx.cwd);
      return {
        content: [{ type: "text", text: JSON.stringify(project) }],
        details: { project },
      };
    },
  });

  pi.registerTool({
    name: "clip_marker_add",
    label: "Add clip marker",
    description: "Add a timestamped marker to the workspace clip timeline project",
    parameters: {
      type: "object",
      properties: {
        timeSec: { type: "number" },
        label: { type: "string" },
        kind: { type: "string", enum: ["note", "cut", "issue"] },
      },
      required: ["timeSec", "label"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const label = String(params?.label ?? "").trim();
      const timeSec = Number(params?.timeSec);
      if (!label) throw new Error("Marker label must not be empty");
      if (!Number.isFinite(timeSec) || timeSec < 0) throw new Error("Marker timeSec must be >= 0");
      const kind = params?.kind === "cut" || params?.kind === "issue" ? params.kind : "note";
      const project = readProject(ctx.cwd);
      const next = {
        id: "mk-" + Date.now().toString(36) + "-" + (project.markers.length + 1),
        timeSec: Math.max(0, Math.min(project.durationSec, Number(timeSec.toFixed(2)))),
        label: label.slice(0, 120),
        kind,
      };
      project.markers = [...project.markers, next].sort((a, b) => a.timeSec - b.timeSec);
      writeProject(ctx.cwd, project);
      return {
        content: [{ type: "text", text: "Added marker " + next.label + " at " + next.timeSec + "s" }],
        details: { marker: next, project },
      };
    },
  });

  pi.registerTool({
    name: "clip_marker_remove",
    label: "Remove clip marker",
    description: "Delete one marker from the workspace clip timeline project by id",
    parameters: {
      type: "object",
      properties: { id: { type: "string" } },
      required: ["id"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const targetId = String(params?.id ?? "").trim();
      if (!targetId) throw new Error("Marker id is required");
      const project = readProject(ctx.cwd);
      const before = project.markers.length;
      project.markers = project.markers.filter((m) => m.id !== targetId);
      if (project.markers.length === before) {
        throw new Error("Marker not found: " + targetId);
      }
      writeProject(ctx.cwd, project);
      return {
        content: [{ type: "text", text: "Removed marker " + targetId }],
        details: { removedId: targetId, project },
      };
    },
  });

  pi.registerTool({
    name: "clip_trim_set",
    label: "Set clip trim range",
    description: "Persist In/Out trim range and optional media path/duration for the clip project",
    parameters: {
      type: "object",
      properties: {
        trimInSec: { type: "number" },
        trimOutSec: { type: "number" },
        mediaPath: { type: "string" },
        durationSec: { type: "number" },
      },
      required: ["trimInSec", "trimOutSec"],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const current = readProject(ctx.cwd);
      const next = normalizeProject({
        ...current,
        ...(typeof params?.mediaPath === "string" ? { mediaPath: params.mediaPath } : {}),
        ...(typeof params?.durationSec === "number" ? { durationSec: params.durationSec } : {}),
        trimInSec: Number(params?.trimInSec),
        trimOutSec: Number(params?.trimOutSec),
      });
      writeProject(ctx.cwd, next);
      return {
        content: [
          {
            type: "text",
            text: "Updated trim range to " + next.trimInSec + "s – " + next.trimOutSec + "s",
          },
        ],
        details: { project: next },
      };
    },
  });
}
