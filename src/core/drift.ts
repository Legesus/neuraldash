import type { ModelQuote } from "./types";

export const DEFAULT_DRIFT_THRESHOLD_PCT = 25;

export interface DriftRow {
  slug: string;
  displayName: string;
  rightNowMwh: number;
  typicalMwh: number;
  driftPct: number;
  capturedAt: string;
}

type DriftQuote = Pick<
  ModelQuote,
  "slug" | "displayName" | "rightNowMwh" | "typicalMwh" | "capturedAt"
>;

export function normalizeDriftThresholdPct(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) {
    return DEFAULT_DRIFT_THRESHOLD_PCT;
  }
  return raw;
}

export function collectWatchedSlugs(myModel: unknown, pinned: Iterable<unknown>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [myModel, ...pinned]) {
    if (typeof raw !== "string") continue;
    const slug = raw.trim();
    if (slug === "" || seen.has(slug)) continue;
    seen.add(slug);
    out.push(slug);
  }
  return out;
}

function usableTypical(mwh: number | null | undefined): mwh is number {
  return mwh != null && Number.isFinite(mwh) && mwh > 0;
}

function usableRightNow(mwh: number | null | undefined): mwh is number {
  return mwh != null && Number.isFinite(mwh);
}

export function computeDrift(
  quotes: ReadonlyArray<DriftQuote>,
  watchedSlugs: readonly string[],
  thresholdPct: number,
): DriftRow[] {
  const threshold = normalizeDriftThresholdPct(thresholdPct);
  const watched = new Set<string>();
  for (const raw of watchedSlugs) {
    const slug = raw.trim();
    if (slug !== "") watched.add(slug);
  }
  const rows: DriftRow[] = [];
  const seen = new Set<string>();
  for (const quote of quotes) {
    if (!watched.has(quote.slug) || seen.has(quote.slug)) continue;
    if (!usableRightNow(quote.rightNowMwh) || !usableTypical(quote.typicalMwh)) continue;
    const driftPct = ((quote.rightNowMwh - quote.typicalMwh) / quote.typicalMwh) * 100;
    if (!Number.isFinite(driftPct) || Math.abs(driftPct) <= threshold) continue;
    seen.add(quote.slug);
    rows.push({
      slug: quote.slug,
      displayName: quote.displayName,
      rightNowMwh: quote.rightNowMwh,
      typicalMwh: quote.typicalMwh,
      driftPct,
      capturedAt: quote.capturedAt,
    });
  }
  rows.sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  return rows;
}

export function formatDriftPct(pct: number): string {
  const rounded = Math.round(pct);
  if (rounded === 0) return "0%";
  return rounded > 0 ? `+${rounded}%` : `\u2212${-rounded}%`;
}
