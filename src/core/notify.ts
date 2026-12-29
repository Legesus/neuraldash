import { formatDriftPct } from "./drift";
import type { DriftRow } from "./drift";
import type { ChangesSection } from "./changes";
import { resolveDisplayName, resolveFlexDisplayName, resolvePriceDisplayName } from "./displayNames";

export interface NotifyDecisionInput {
  section: ChangesSection | null;
  driftRows: readonly DriftRow[];
  names: ReadonlyMap<string, string>;
  watched: readonly string[];
  notifyEnabled: unknown;
  now: number;
  muteUntil: unknown;
  alertedDrift: unknown;
  alertedChanges: unknown;
}

export interface NotificationDecision {
  notification: { message: string } | null;
  alertedDrift: string[];
  alertedChanges: string[];
}

interface NotifyItem {
  key: string;
  label: string;
}

const MAX_MESSAGE_ITEMS = 3;

export function nextLocalMidnight(now: number): number {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 0, 0, 0).getTime();
}

function normalizeKeys(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const key = item.trim();
    if (key === "" || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

function normalizeNotifyEnabled(raw: unknown): boolean {
  return raw === true;
}

function mutedUntil(raw: unknown, now: number): boolean {
  return typeof raw === "number" && Number.isFinite(raw) && raw > now;
}

function watchedSet(raw: readonly unknown[]): Set<string> {
  const out = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const slug = item.trim();
    if (slug !== "") out.add(slug);
  }
  return out;
}

function matchWatched(watched: ReadonlySet<string>, slug: string, baseSlug = slug): boolean {
  return watched.has(slug) || watched.has(baseSlug);
}

function collectNewDrift(
  driftRows: readonly DriftRow[],
  names: ReadonlyMap<string, string>,
  watched: ReadonlySet<string>,
  alreadyAlerted: ReadonlySet<string>,
): NotifyItem[] {
  const items: NotifyItem[] = [];
  for (const row of driftRows) {
    if (!watched.has(row.slug) || alreadyAlerted.has(row.slug)) continue;
    items.push({ key: row.slug, label: `${names.get(row.slug) ?? row.displayName} drift ${formatDriftPct(row.driftPct)}` });
  }
  return items;
}

function collectNewChanges(
  section: ChangesSection | null,
  names: ReadonlyMap<string, string>,
  watched: ReadonlySet<string>,
  alreadyAlerted: ReadonlySet<string>,
): NotifyItem[] {
  if (!section || section.kind !== "changes") return [];
  const items: NotifyItem[] = [];
  const push = (key: string, slug: string, baseSlug: string, label: string): void => {
    if (!matchWatched(watched, slug, baseSlug) || alreadyAlerted.has(key)) return;
    items.push({ key, label });
  };
  for (const slug of section.added) push(`added:${slug}`, slug, slug, `${resolveDisplayName(slug, names)} added`);
  for (const slug of section.removed) push(`removed:${slug}`, slug, slug, `${resolveDisplayName(slug, names)} removed`);
  for (const slug of section.flexJoined) push(`flex-joined:${slug}`, slug, slug, `${resolveFlexDisplayName(slug, names)} joined Flex`);
  for (const slug of section.flexLeft) push(`flex-left:${slug}`, slug, slug, `${resolveFlexDisplayName(slug, names)} left Flex`);
  for (const change of section.priceChanges) {
    push(`price:${change.slug}`, change.slug, change.baseSlug, `${resolvePriceDisplayName(change, names)} price`);
  }
  return items;
}

function buildMessage(items: readonly NotifyItem[]): string {
  const shown = items.slice(0, MAX_MESSAGE_ITEMS).map((item) => item.label);
  const extra = items.length - shown.length;
  const list = extra > 0 ? [...shown, `and ${extra} more`].join(", ") : shown.join(", ");
  const noun = items.length === 1 ? "change" : "changes";
  return `NeuralDash: ${items.length} watched-model ${noun} (${list})`;
}

export function decideNotification(input: NotifyDecisionInput): NotificationDecision {
  const alertedDrift = normalizeKeys(input.alertedDrift);
  const alertedChanges = normalizeKeys(input.alertedChanges);
  if (!normalizeNotifyEnabled(input.notifyEnabled) || mutedUntil(input.muteUntil, input.now)) {
    return { notification: null, alertedDrift, alertedChanges };
  }
  const watched = watchedSet(input.watched);
  const watchedDrift = input.driftRows.filter((row) => watched.has(row.slug));
  const liveDrift = new Set(watchedDrift.map((row) => row.slug));
  const prunedDrift = alertedDrift.filter((slug) => liveDrift.has(slug));
  const newDrift = collectNewDrift(watchedDrift, input.names, watched, new Set(prunedDrift));
  const newChanges = collectNewChanges(input.section, input.names, watched, new Set(alertedChanges));
  if (newDrift.length === 0 && newChanges.length === 0) {
    return { notification: null, alertedDrift: prunedDrift, alertedChanges };
  }
  const items = [...newDrift, ...newChanges];
  return {
    notification: { message: buildMessage(items) },
    alertedDrift: [...new Set([...prunedDrift, ...newDrift.map((item) => item.key)])],
    alertedChanges: [...new Set([...alertedChanges, ...newChanges.map((item) => item.key)])],
  };
}
