export function normalizePinnedSlugs(raw: unknown): Set<string> {
  const out = new Set<string>();
  if (!Array.isArray(raw)) return out;
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (trimmed !== "") out.add(trimmed);
  }
  return out;
}

export function addPinnedSlug(current: readonly string[], slug: string): string[] {
  const trimmed = slug.trim();
  if (trimmed === "") return [...current];
  if (current.includes(trimmed)) return [...current];
  return [...current, trimmed];
}

export function removePinnedSlug(current: readonly string[], slug: string): string[] {
  const trimmed = slug.trim();
  return current.filter((s) => s !== trimmed);
}

export function pinnedLabel(baseLabel: string, pinned: boolean): string {
  return pinned ? `📌 ${baseLabel}` : baseLabel;
}

export function pinnedContextValue(baseContext: string, pinned: boolean): string {
  return pinned ? `${baseContext}.pinned` : baseContext;
}

export interface PinnedBoardPartition<T, F> {
  pinnedRanked: T[];
  unpinnedRanked: T[];
  pinnedFlex: F[];
  unpinnedFlex: F[];
  pinnedNoEnergy: T[];
  unpinnedNoEnergy: T[];
}

export function partitionPinnedBoard<
  T extends { quote: { slug: string } },
  F extends { slug: string },
>(
  ranked: readonly T[],
  flex: readonly F[],
  noEnergy: readonly T[],
  pinned: ReadonlySet<string>,
): PinnedBoardPartition<T, F> {
  const pinnedRanked: T[] = [];
  const unpinnedRanked: T[] = [];
  for (const item of ranked) {
    if (pinned.has(item.quote.slug)) pinnedRanked.push(item);
    else unpinnedRanked.push(item);
  }

  const pinnedFlex: F[] = [];
  const unpinnedFlex: F[] = [];
  for (const item of flex) {
    if (pinned.has(item.slug)) pinnedFlex.push(item);
    else unpinnedFlex.push(item);
  }

  const pinnedNoEnergy: T[] = [];
  const unpinnedNoEnergy: T[] = [];
  for (const item of noEnergy) {
    if (pinned.has(item.quote.slug)) pinnedNoEnergy.push(item);
    else unpinnedNoEnergy.push(item);
  }

  return {
    pinnedRanked,
    unpinnedRanked,
    pinnedFlex,
    unpinnedFlex,
    pinnedNoEnergy,
    unpinnedNoEnergy,
  };
}
