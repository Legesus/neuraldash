import type { NeuralwattModelsDoc } from "./flexCatalog";
import { isRecord } from "./flexCatalog";
import { escapeMarkdownLocal } from "./rowView";

export interface ModelCapabilityInfo {
  readonly vision: boolean;
  readonly tools: boolean;
  readonly jsonMode: boolean;
  readonly audioInput: boolean;
  readonly streaming: boolean;
  readonly systemRole: boolean;
  readonly modality: string | null;
  readonly maxModelLen: number | null;
  readonly provider: string | null;
  readonly huggingfaceId: string | null;
  readonly description: string | null;
}

type CapabilityKey = "vision" | "tools" | "jsonMode" | "audioInput" | "streaming" | "systemRole";

const BADGE_GLYPHS: readonly (readonly [CapabilityKey, string])[] = [
  ["vision", "\u{1F441}"],
  ["tools", "\u{1F527}"],
  ["jsonMode", "{}"],
  ["audioInput", "\u{1F3A7}"],
];

const CAPABILITY_LABELS: readonly (readonly [CapabilityKey, string])[] = [
  ["vision", "vision"],
  ["tools", "tools"],
  ["jsonMode", "json-mode"],
  ["audioInput", "audio-input"],
  ["streaming", "streaming"],
  ["systemRole", "system-role"],
];

const HUGGINGFACE_URL_BASE = "https://huggingface.co/";

function nonEmptyString(x: unknown): string | null {
  return typeof x === "string" && x !== "" ? x : null;
}

function flag(record: Record<string, unknown> | null, key: string): boolean {
  return record?.[key] === true;
}

function positiveFinite(x: unknown): number | null {
  return typeof x === "number" && Number.isFinite(x) && x > 0 ? x : null;
}

function capabilityRecord(entry: Record<string, unknown>, key: string): Record<string, unknown> | null {
  const nested = entry[key];
  return isRecord(nested) ? nested : null;
}

export function capabilityInfo(entry: unknown): ModelCapabilityInfo | null {
  if (!isRecord(entry)) return null;
  const metadata = capabilityRecord(entry, "metadata");
  const caps = metadata ? capabilityRecord(metadata, "capabilities") : null;
  const arch = capabilityRecord(entry, "architecture");
  const info: ModelCapabilityInfo = {
    vision: flag(caps, "vision"),
    tools: flag(caps, "tools"),
    jsonMode: flag(caps, "json_mode"),
    audioInput: flag(caps, "audio_input"),
    streaming: flag(caps, "streaming"),
    systemRole: flag(caps, "system_role"),
    modality: arch ? nonEmptyString(arch["modality"]) : null,
    maxModelLen: positiveFinite(entry["max_model_len"]),
    provider: metadata ? nonEmptyString(metadata["provider"]) : null,
    huggingfaceId: metadata ? nonEmptyString(metadata["huggingface_id"]) : null,
    description: metadata ? nonEmptyString(metadata["description"]) : null,
  };
  const displayable =
    info.vision ||
    info.tools ||
    info.jsonMode ||
    info.audioInput ||
    info.streaming ||
    info.systemRole ||
    info.modality != null ||
    info.maxModelLen != null ||
    info.provider != null ||
    info.huggingfaceId != null ||
    info.description != null;
  return displayable ? info : null;
}

export function buildCapabilityMap(doc: NeuralwattModelsDoc | null): ReadonlyMap<string, ModelCapabilityInfo> {
  const out = new Map<string, ModelCapabilityInfo>();
  const data = (doc as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return out;
  for (const entry of data) {
    if (!isRecord(entry)) continue;
    const id = nonEmptyString(entry["id"]);
    if (id == null || out.has(id)) continue;
    const parsed = capabilityInfo(entry);
    if (parsed) out.set(id, parsed);
  }
  return out;
}

export function capabilityFor(
  map: ReadonlyMap<string, ModelCapabilityInfo>,
  candidates: readonly (string | null | undefined)[],
): ModelCapabilityInfo | null {
  for (const c of candidates) {
    if (c == null || c === "") continue;
    const hit = map.get(c);
    if (hit != null) return hit;
  }
  return null;
}

export function badgeSuffix(meta: ModelCapabilityInfo | null): string {
  if (!meta) return "";
  return BADGE_GLYPHS.filter(([key]) => meta[key] === true)
    .map(([, glyph]) => glyph)
    .join(" ");
}

export function ctxChip(meta: ModelCapabilityInfo | null): string | null {
  const len = meta?.maxModelLen ?? null;
  if (len == null || !Number.isFinite(len) || len < 1000) return null;
  if (len >= 1_000_000) return `${(len / 1_000_000).toFixed(1)}M ctx`;
  return `${Math.round(len / 1000)}K ctx`;
}

export function capabilityBadgesSuffix(meta: ModelCapabilityInfo | null): string {
  const parts = [badgeSuffix(meta), ctxChip(meta)];
  return parts.filter((p): p is string => p != null && p !== "").join(" \u00b7 ");
}

function weightsLink(id: string): string {
  const href = id
    .split("/")
    .map((segment) => encodeURIComponent(segment).replace(/\(/g, "%28").replace(/\)/g, "%29"))
    .join("/");
  return `[Weights ${escapeMarkdownLocal(`huggingface.co/${id}`)}](${HUGGINGFACE_URL_BASE}${href})`;
}

export function capabilityTooltipSection(meta: ModelCapabilityInfo | null): string {
  if (!meta) return "";
  const lines: string[] = [];
  if (meta.description != null) lines.push(escapeMarkdownLocal(meta.description));
  const ctx = ctxChip(meta);
  const facts = [
    meta.provider != null ? `Provider ${escapeMarkdownLocal(meta.provider)}` : null,
    meta.modality != null ? `Modality ${escapeMarkdownLocal(meta.modality)}` : null,
    ctx != null ? `Context ${ctx}` : null,
  ].filter((p): p is string => p != null);
  if (facts.length > 0) lines.push(facts.join(" \u00b7 "));
  const caps = CAPABILITY_LABELS.filter(([key]) => meta[key] === true).map(([, label]) => label);
  if (caps.length > 0) lines.push(`Capabilities ${caps.join(" \u00b7 ")}`);
  if (meta.huggingfaceId != null) lines.push(weightsLink(meta.huggingfaceId));
  return lines.join("  \n");
}
