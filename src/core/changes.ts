import { isRecord, readEntry, roundPrice, stripFlexSuffix } from "./flexCatalog";
import type { NeuralwattModelEntry, NeuralwattModelsDoc } from "./flexCatalog";
import type { DriftRow } from "./drift";

export const CHANGES_BASELINE_VERSION = 3;

export interface FlexCapture {
  flexSlugs: string[];
  flexPresent: boolean;
}

export type PriceField = "input" | "output" | "cached";

const PRICE_FIELDS: readonly PriceField[] = ["input", "output", "cached"];

export interface PriceEntry {
  slug: string;
  baseSlug: string;
  input: number | null;
  output: number | null;
  cached: number | null;
}

export interface PriceCapture {
  prices: PriceEntry[];
  pricesPresent: boolean;
}

export interface BoardState {
  boardSlugs: string[];
  boardPresent: boolean;
  capturedAt: string;
  flex: FlexCapture | null;
  prices: PriceCapture | null;
}

export interface ChangesBaselineData {
  version: number;
  board: BoardState | null;
}

export type ChangeKind = "added" | "removed" | "flex-joined" | "flex-left";

export interface BoardChange {
  kind: "added" | "removed";
  slug: string;
}

export interface FlexChange {
  kind: "flex-joined" | "flex-left";
  slug: string;
}

export interface PriceFieldDiff {
  field: PriceField;
  before: number;
  after: number;
}

export interface PriceChange {
  slug: string;
  baseSlug: string;
  diffs: PriceFieldDiff[];
}

export interface ChangesListSection {
  kind: "changes";
  since: string;
  added: string[];
  removed: string[];
  flexJoined: string[];
  flexLeft: string[];
  flexUnavailable: boolean;
  priceChanges: PriceChange[];
  priceUnavailable: boolean;
}

export type ChangesSection = ChangesListSection | { kind: "unavailable" };

export function emptyChangesBaseline(): ChangesBaselineData {
  return { version: CHANGES_BASELINE_VERSION, board: null };
}

function normalizeSlugs(raw: unknown): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  if (!Array.isArray(raw)) return out;
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const slug = item.trim();
    if (slug === "" || seen.has(slug)) continue;
    seen.add(slug);
    out.push(slug);
  }
  return out;
}

export function captureFlexState(
  entries: ReadonlyArray<{ baseSlug: string }>,
  membershipSourcePresent: boolean,
): FlexCapture {
  return {
    flexSlugs: normalizeSlugs(entries.map((entry) => entry.baseSlug)),
    flexPresent: membershipSourcePresent,
  };
}

function finiteNumberOrRounded(x: unknown): number | null {
  return typeof x === "number" && Number.isFinite(x) ? roundPrice(x) : null;
}

function readPriceEntry(entry: NeuralwattModelEntry): PriceEntry | null {
  if (!isRecord(entry)) return null;
  const rawId = (entry as { id?: unknown }).id;
  if (typeof rawId !== "string") return null;
  const slug = rawId.trim();
  if (slug === "") return null;
  const pricing = readEntry(entry);
  const rounded = (x: number | null): number | null => (x === null ? null : roundPrice(x));
  return {
    slug,
    baseSlug: stripFlexSuffix(slug),
    input: rounded(pricing.input),
    output: rounded(pricing.output),
    cached: rounded(pricing.cached),
  };
}

export function capturePricesState(doc: NeuralwattModelsDoc | null): PriceCapture {
  if (!doc) return { prices: [], pricesPresent: false };
  const prices: PriceEntry[] = [];
  const seen = new Set<string>();
  for (const entry of doc.data) {
    const price = readPriceEntry(entry);
    if (!price || seen.has(price.slug)) continue;
    seen.add(price.slug);
    prices.push(price);
  }
  return { prices, pricesPresent: true };
}

export function captureBoardState(
  rows: ReadonlyArray<{ slug: string }>,
  boardPresent: boolean,
  capturedAt: string,
  flex: FlexCapture | null,
  prices: PriceCapture | null,
): BoardState {
  return {
    boardSlugs: normalizeSlugs(rows.map((row) => row.slug)),
    boardPresent,
    capturedAt,
    flex: flex ? { flexSlugs: normalizeSlugs(flex.flexSlugs), flexPresent: flex.flexPresent } : null,
    prices: prices ? normalizePriceCapture(prices) : null,
  };
}

export function compareBoard(current: BoardState, baseline: BoardState): BoardChange[] {
  const baseSet = new Set(baseline.boardSlugs);
  const currentSet = new Set(current.boardSlugs);
  const added = [...currentSet].filter((slug) => !baseSet.has(slug)).sort();
  const removed = [...baseSet].filter((slug) => !currentSet.has(slug)).sort();
  return [
    ...added.map((slug) => ({ kind: "added" as const, slug })),
    ...removed.map((slug) => ({ kind: "removed" as const, slug })),
  ];
}

export function compareFlex(current: BoardState, baseline: BoardState): FlexChange[] {
  const baseFlex = baseline.flex;
  const currentFlex = current.flex;
  if (!baseFlex || !baseFlex.flexPresent || !currentFlex || !currentFlex.flexPresent) return [];
  const baseSet = new Set(baseFlex.flexSlugs);
  const currentSet = new Set(currentFlex.flexSlugs);
  const joined = [...currentSet].filter((slug) => !baseSet.has(slug)).sort();
  const left = [...baseSet].filter((slug) => !currentSet.has(slug)).sort();
  return [
    ...joined.map((slug) => ({ kind: "flex-joined" as const, slug })),
    ...left.map((slug) => ({ kind: "flex-left" as const, slug })),
  ];
}

function pricesComparable(current: BoardState, baseline: BoardState): boolean {
  return !!(baseline.prices?.pricesPresent && current.prices?.pricesPresent);
}

export function comparePrices(current: BoardState, baseline: BoardState): PriceChange[] {
  const base = baseline.prices;
  const cur = current.prices;
  if (!pricesComparable(current, baseline) || !base || !cur) return [];
  const baseMap = new Map(base.prices.map((price) => [price.slug, price]));
  const changes: PriceChange[] = [];
  for (const price of [...cur.prices].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))) {
    const old = baseMap.get(price.slug);
    if (!old) continue;
    const diffs: PriceFieldDiff[] = [];
    for (const field of PRICE_FIELDS) {
      const before = old[field];
      const after = price[field];
      if (before === null || after === null) continue;
      if (roundPrice(before) !== roundPrice(after)) {
        diffs.push({ field, before: roundPrice(before), after: roundPrice(after) });
      }
    }
    if (diffs.length > 0) changes.push({ slug: price.slug, baseSlug: price.baseSlug, diffs });
  }
  return changes;
}

export function changesSection(current: BoardState | null, baseline: BoardState | null): ChangesSection | null {
  if (!baseline || !baseline.boardPresent || !current || !current.boardPresent) return { kind: "unavailable" };
  const added: string[] = [];
  const removed: string[] = [];
  for (const change of compareBoard(current, baseline)) {
    if (change.kind === "added") added.push(change.slug);
    else removed.push(change.slug);
  }
  const flexComparable = !!(baseline.flex?.flexPresent && current.flex?.flexPresent);
  const flexJoined: string[] = [];
  const flexLeft: string[] = [];
  if (flexComparable) {
    for (const change of compareFlex(current, baseline)) {
      if (change.kind === "flex-joined") flexJoined.push(change.slug);
      else flexLeft.push(change.slug);
    }
  }
  const priceComparable = pricesComparable(current, baseline);
  const priceChanges = priceComparable ? comparePrices(current, baseline) : [];
  const quiet =
    added.length === 0 &&
    removed.length === 0 &&
    flexJoined.length === 0 &&
    flexLeft.length === 0 &&
    priceChanges.length === 0 &&
    flexComparable &&
    priceComparable;
  if (quiet) return null;
  return {
    kind: "changes",
    since: baseline.capturedAt,
    added,
    removed,
    flexJoined,
    flexLeft,
    flexUnavailable: !flexComparable,
    priceChanges,
    priceUnavailable: !priceComparable,
  };
}

export function changesCount(section: ChangesSection | null, driftRows: readonly DriftRow[] = []): number {
  const drift = driftRows.length;
  if (!section || section.kind === "unavailable") return drift;
  return (
    section.added.length +
    section.removed.length +
    section.flexJoined.length +
    section.flexLeft.length +
    section.priceChanges.length +
    drift
  );
}

export type BaselinePlan =
  | { kind: "ignore" }
  | { kind: "replace"; baseline: BoardState }
  | { kind: "adopt"; baseline: BoardState }
  | { kind: "compare"; baseline: BoardState };

function adoptSlots(baseline: BoardState, current: BoardState): BoardState | null {
  const flex =
    (!baseline.flex || !baseline.flex.flexPresent) && current.flex?.flexPresent ? current.flex : baseline.flex;
  const prices =
    (!baseline.prices || !baseline.prices.pricesPresent) && current.prices?.pricesPresent
      ? current.prices
      : baseline.prices;
  if (flex === baseline.flex && prices === baseline.prices) return null;
  return { ...baseline, flex, prices };
}

export function planBaselineUpdate(current: BoardState | null, baseline: BoardState | null): BaselinePlan {
  if (!current || !current.boardPresent) return { kind: "ignore" };
  if (!baseline || !baseline.boardPresent) return { kind: "replace", baseline: current };
  const adopted = adoptSlots(baseline, current);
  if (adopted) return { kind: "adopt", baseline: adopted };
  return { kind: "compare", baseline };
}

export interface ChangesBaselineStorage {
  read(): Promise<ChangesBaselineData | null>;
  write(data: ChangesBaselineData): Promise<void>;
}

function normalizeFlex(raw: unknown): FlexCapture | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { flexSlugs?: unknown; flexPresent?: unknown };
  if (!Array.isArray(r.flexSlugs) || typeof r.flexPresent !== "boolean") return null;
  return { flexSlugs: normalizeSlugs(r.flexSlugs), flexPresent: r.flexPresent };
}

function normalizePriceCapture(raw: unknown): PriceCapture | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as { prices?: unknown; pricesPresent?: unknown };
  if (!Array.isArray(r.prices) || typeof r.pricesPresent !== "boolean") return null;
  const prices: PriceEntry[] = [];
  const seen = new Set<string>();
  for (const item of r.prices) {
    const price = normalizePriceEntry(item);
    if (!price || seen.has(price.slug)) continue;
    seen.add(price.slug);
    prices.push(price);
  }
  return { prices, pricesPresent: r.pricesPresent };
}

function normalizePriceEntry(raw: unknown): PriceEntry | null {
  if (!isRecord(raw)) return null;
  const rawSlug = raw["slug"];
  if (typeof rawSlug !== "string") return null;
  const slug = rawSlug.trim();
  if (slug === "") return null;
  const rawBase = raw["baseSlug"];
  const baseSlug = typeof rawBase === "string" && rawBase.trim() !== "" ? rawBase.trim() : stripFlexSuffix(slug);
  return {
    slug,
    baseSlug,
    input: finiteNumberOrRounded(raw["input"]),
    output: finiteNumberOrRounded(raw["output"]),
    cached: finiteNumberOrRounded(raw["cached"]),
  };
}

function normalizeBoard(raw: unknown): BoardState | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as {
    boardSlugs?: unknown;
    boardPresent?: unknown;
    capturedAt?: unknown;
    flex?: unknown;
    prices?: unknown;
  };
  if (!Array.isArray(r.boardSlugs) || typeof r.boardPresent !== "boolean" || typeof r.capturedAt !== "string") {
    return null;
  }
  return {
    boardSlugs: normalizeSlugs(r.boardSlugs),
    boardPresent: r.boardPresent,
    capturedAt: r.capturedAt,
    flex: normalizeFlex(r.flex),
    prices: normalizePriceCapture(r.prices),
  };
}

export class ChangesBaselineManager {
  constructor(private readonly storage: ChangesBaselineStorage) {}

  async load(): Promise<ChangesBaselineData> {
    try {
      const data = await this.storage.read();
      const version = data?.version;
      if (version !== CHANGES_BASELINE_VERSION && version !== 1 && version !== 2) return emptyChangesBaseline();
      return { version: CHANGES_BASELINE_VERSION, board: normalizeBoard(data?.board) };
    } catch {
      return emptyChangesBaseline();
    }
  }

  async save(state: BoardState): Promise<ChangesBaselineData> {
    const next: ChangesBaselineData = {
      version: CHANGES_BASELINE_VERSION,
      board: {
        boardSlugs: normalizeSlugs(state.boardSlugs),
        boardPresent: state.boardPresent,
        capturedAt: state.capturedAt,
        flex: state.flex
          ? { flexSlugs: normalizeSlugs(state.flex.flexSlugs), flexPresent: state.flex.flexPresent }
          : null,
        prices: state.prices ? normalizePriceCapture(state.prices) : null,
      },
    };
    await this.storage.write(next);
    return next;
  }
}
