import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  CHANGES_BASELINE_VERSION,
  ChangesBaselineManager,
  captureBoardState,
  captureFlexState,
  capturePricesState,
  changesCount,
  changesSection,
  compareBoard,
  compareFlex,
  comparePrices,
  emptyChangesBaseline,
  planBaselineUpdate,
} from "../src/core/changes";
import type { BoardState, ChangesBaselineData, ChangesListSection, FlexCapture, PriceCapture, PriceEntry } from "../src/core/changes";
import type { DriftRow } from "../src/core/drift";
import { parseNeuralwattModels } from "../src/core/flexCatalog";
import type { NeuralwattModelsDoc } from "../src/core/flexCatalog";

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const T0 = "2026-01-01T00:00:00.000Z";
const T1 = "2026-01-02T00:00:00.000Z";

function makeRow(slug: string, mwh: number | null = null) {
  return { slug, rightNowMwh: mwh };
}

function flexState(slugs: string[], present = true): FlexCapture {
  return { flexSlugs: slugs, flexPresent: present };
}

function priceEntry(
  slug: string,
  input: number | null,
  output: number | null,
  cached: number | null = null,
): PriceEntry {
  return { slug, baseSlug: slug.endsWith("-flex") ? slug.slice(0, -"-flex".length) : slug, input, output, cached };
}

function priceState(prices: PriceEntry[] = [], present = true): PriceCapture {
  return { prices, pricesPresent: present };
}

function v1Doc(entries: Array<Record<string, unknown>>): NeuralwattModelsDoc | null {
  return parseNeuralwattModels({ data: entries });
}

function boardState(
  slugs: string[],
  present = true,
  capturedAt = T0,
  flex: FlexCapture | null = flexState([]),
  prices: PriceCapture | null = priceState([]),
): BoardState {
  return { boardSlugs: slugs, boardPresent: present, capturedAt, flex, prices };
}

function expectedSection(
  since: string,
  added: string[],
  removed: string[],
  flexJoined: string[],
  flexLeft: string[],
  flexUnavailable: boolean,
  priceChanges: Array<{ slug: string; baseSlug: string; diffs: Array<{ field: string; before: number; after: number }> }> = [],
  priceUnavailable: boolean = false,
) {
  return {
    kind: "changes",
    since,
    added,
    removed,
    flexJoined,
    flexLeft,
    flexUnavailable,
    priceChanges,
    priceUnavailable,
  };
}

function memoryStorage(initial: ChangesBaselineData | null = null) {
  let data: ChangesBaselineData | null = initial;
  return {
    async read(): Promise<ChangesBaselineData | null> {
      return data;
    },
    async write(d: ChangesBaselineData): Promise<void> {
      data = d;
    },
  };
}

describe("changes — capture", () => {
  it("dedupes slugs, drops empties, records presence and capture time", () => {
    const state = captureBoardState([makeRow("alpha"), makeRow("alpha"), makeRow("  "), makeRow("beta")], true, T0, null, null);
    assert.deepEqual(state.boardSlugs, ["alpha", "beta"]);
    assert.equal(state.boardPresent, true);
    assert.equal(state.capturedAt, T0);
    assert.equal(state.flex, null);
  });

  it("ignores energy entirely: same slugs at different energies produce no changes", () => {
    const before = captureBoardState([makeRow("alpha", 1.2), makeRow("beta", 4.5)], true, T0, flexState([]), priceState([]));
    const after = captureBoardState([makeRow("alpha", 9.9), makeRow("beta", 0.1)], true, T1, flexState([]), priceState([]));
    assert.deepEqual(compareBoard(after, before), []);
    assert.equal(changesSection(after, before), null);
  });

  it("captureFlexState dedupes base slugs and records membership-source presence", () => {
    assert.deepEqual(captureFlexState([{ baseSlug: "alpha" }, { baseSlug: "alpha" }, { baseSlug: "  " }, { baseSlug: "beta" }], true), {
      flexSlugs: ["alpha", "beta"],
      flexPresent: true,
    });
    assert.deepEqual(captureFlexState([{ baseSlug: "alpha" }], false), { flexSlugs: ["alpha"], flexPresent: false });
  });

  it("captureBoardState normalizes the flex slot", () => {
    const state = captureBoardState([makeRow("alpha")], true, T0, flexState([" alpha ", "alpha", "beta"]), null);
    assert.deepEqual(state.flex, { flexSlugs: ["alpha", "beta"], flexPresent: true });
  });

  it("capturePricesState reads standard and exact flex alias ids with per-million prices", () => {
    const doc = v1Doc([
      { id: "alpha", metadata: { pricing: { input_per_million: 2, output_per_million: 8.5, cached_input_per_million: 0.4 } } },
      { id: "alpha-flex", metadata: { pricing: { input_per_million: 1.3, output_per_million: 5.2 } } },
    ]);
    const capture = capturePricesState(doc);
    assert.equal(capture.pricesPresent, true);
    assert.deepEqual(capture.prices, [
      priceEntry("alpha", 2, 8.5, 0.4),
      priceEntry("alpha-flex", 1.3, 5.2, null),
    ]);
    assert.deepEqual(capture.prices[1]!.baseSlug, "alpha");
  });

  it("capturePricesState records a missing v1 doc as prices unavailable", () => {
    assert.deepEqual(capturePricesState(null), { prices: [], pricesPresent: false });
  });

  it("capturePricesState dedupes ids, drops empty ids and nulls absent pricing fields", () => {
    const doc = v1Doc([
      { id: "alpha", metadata: { pricing: { input_per_million: 1 } } },
      { id: "alpha", metadata: { pricing: { input_per_million: 999 } } },
      { id: "  " },
      { id: "unpriced" },
      { metadata: { pricing: { input_per_million: 1 } } },
      { id: "nonfinite", metadata: { pricing: { input_per_million: "x" } } },
    ]);
    const capture = capturePricesState(doc);
    assert.deepEqual(capture.prices, [
      priceEntry("alpha", 1, null, null),
      priceEntry("unpriced", null, null, null),
      priceEntry("nonfinite", null, null, null),
    ]);
  });

  it("captureBoardState normalizes the prices slot", () => {
    const state = captureBoardState(
      [makeRow("alpha")],
      true,
      T0,
      null,
      priceState([priceEntry(" alpha ", 1.0000000004, null, null), priceEntry("alpha", 3, null, null)], false),
    );
    assert.deepEqual(state.prices, {
      prices: [priceEntry("alpha", 1, null, null)],
      pricesPresent: false,
    });
  });
});

describe("changes — compare", () => {
  it("added and removed depend only on row membership", () => {
    const baseline = boardState(["alpha", "beta", "gamma"]);
    const current = boardState(["gamma", "delta", "alpha"]);
    assert.deepEqual(compareBoard(current, baseline), [
      { kind: "added", slug: "delta" },
      { kind: "removed", slug: "beta" },
    ]);
  });

  it("sorts added and removed deterministically", () => {
    const baseline = boardState(["zulu", "bravo"]);
    const current = boardState(["zulu", "alpha", "charlie"]);
    assert.deepEqual(compareBoard(current, baseline), [
      { kind: "added", slug: "alpha" },
      { kind: "added", slug: "charlie" },
      { kind: "removed", slug: "bravo" },
    ]);
  });

  it("identical states produce no changes", () => {
    const a = boardState(["alpha", "beta"], true, T0, flexState(["alpha-flex-base"]));
    const b = boardState(["beta", "alpha"], true, T1, flexState(["alpha-flex-base"]));
    assert.deepEqual(compareBoard(b, a), []);
    assert.deepEqual(compareFlex(b, a), []);
    assert.equal(changesSection(b, a), null);
  });

  it("duplicate slugs on either side never duplicate a change", () => {
    const baseline = boardState(["alpha", "alpha", "beta"]);
    const current = boardState(["gamma", "gamma", "beta"]);
    assert.deepEqual(compareBoard(current, baseline), [
      { kind: "added", slug: "gamma" },
      { kind: "removed", slug: "alpha" },
    ]);
  });

  it("an empty board is a real state, not a missing source", () => {
    const baseline = boardState(["alpha"]);
    const current = boardState([], true, T1);
    assert.deepEqual(changesSection(current, baseline), expectedSection(T0, [], ["alpha"], [], [], false));
  });
});

describe("changes — flex compare", () => {
  it("joined and left depend only on Flex membership", () => {
    const baseline = boardState(["alpha"], true, T0, flexState(["alpha", "beta"]));
    const current = boardState(["alpha"], true, T1, flexState(["beta", "gamma"]));
    assert.deepEqual(compareFlex(current, baseline), [
      { kind: "flex-joined", slug: "gamma" },
      { kind: "flex-left", slug: "alpha" },
    ]);
    assert.deepEqual(changesSection(current, baseline), expectedSection(T0, [], [], ["gamma"], ["alpha"], false));
  });

  it("duplicate flex slugs on either side never duplicate a change", () => {
    const baseline = boardState(["alpha"], true, T0, flexState(["alpha", "alpha", "beta"]));
    const current = boardState(["alpha"], true, T1, flexState(["beta", "beta", "gamma"]));
    assert.deepEqual(compareFlex(current, baseline), [
      { kind: "flex-joined", slug: "gamma" },
      { kind: "flex-left", slug: "alpha" },
    ]);
  });

  it("an empty Flex catalog is a real state, not a missing source", () => {
    const baseline = boardState(["alpha"], true, T0, flexState([]));
    const current = boardState(["alpha"], true, T1, flexState(["alpha"]));
    assert.deepEqual(compareFlex(current, baseline), [{ kind: "flex-joined", slug: "alpha" }]);
  });

  it("sorts joined and left deterministically", () => {
    const baseline = boardState(["alpha"], true, T0, flexState(["zulu", "bravo"]));
    const current = boardState(["alpha"], true, T1, flexState(["charlie", "alpha"]));
    assert.deepEqual(compareFlex(current, baseline), [
      { kind: "flex-joined", slug: "alpha" },
      { kind: "flex-joined", slug: "charlie" },
      { kind: "flex-left", slug: "bravo" },
      { kind: "flex-left", slug: "zulu" },
    ]);
  });
});

describe("changes — price compare", () => {
  it("reports an input price change with old and new values", () => {
    const baseline = boardState(["alpha"], true, T0, flexState([]), priceState([priceEntry("alpha", 2, 8, null)]));
    const current = boardState(["alpha"], true, T1, flexState([]), priceState([priceEntry("alpha", 2.5, 8, null)]));
    assert.deepEqual(comparePrices(current, baseline), [
      { slug: "alpha", baseSlug: "alpha", diffs: [{ field: "input", before: 2, after: 2.5 }] },
    ]);
  });

  it("reports an output price change", () => {
    const baseline = boardState(["alpha"], true, T0, flexState([]), priceState([priceEntry("alpha", 2, 8, null)]));
    const current = boardState(["alpha"], true, T1, flexState([]), priceState([priceEntry("alpha", 2, 9, null)]));
    assert.deepEqual(comparePrices(current, baseline), [
      { slug: "alpha", baseSlug: "alpha", diffs: [{ field: "output", before: 8, after: 9 }] },
    ]);
  });

  it("reports a cached price change", () => {
    const baseline = boardState(["alpha"], true, T0, flexState([]), priceState([priceEntry("alpha", 2, 8, 0.4)]));
    const current = boardState(["alpha"], true, T1, flexState([]), priceState([priceEntry("alpha", 2, 8, 0.5)]));
    assert.deepEqual(comparePrices(current, baseline), [
      { slug: "alpha", baseSlug: "alpha", diffs: [{ field: "cached", before: 0.4, after: 0.5 }] },
    ]);
  });

  it("reports an exact flex alias price change independently of its standard id", () => {
    const baseline = boardState(["alpha"], true, T0, flexState([]), priceState([
      priceEntry("alpha", 2, 8, null),
      priceEntry("alpha-flex", 1.3, 5.2, null),
    ]));
    const current = boardState(["alpha"], true, T1, flexState([]), priceState([
      priceEntry("alpha", 2, 8, null),
      priceEntry("alpha-flex", 1.3, 5.5, null),
    ]));
    assert.deepEqual(comparePrices(current, baseline), [
      { slug: "alpha-flex", baseSlug: "alpha", diffs: [{ field: "output", before: 5.2, after: 5.5 }] },
    ]);
  });

  it("identical prices produce no changes", () => {
    const baseline = boardState(["alpha"], true, T0, flexState([]), priceState([priceEntry("alpha", 2, 8, 0.4)]));
    const current = boardState(["alpha"], true, T1, flexState([]), priceState([priceEntry("alpha", 2, 8, 0.4)]));
    assert.deepEqual(comparePrices(current, baseline), []);
    assert.equal(changesSection(current, baseline), null);
  });

  it("float-representation noise is rounded away, not reported", () => {
    const baseline = boardState(["alpha"], true, T0, flexState([]), priceState([priceEntry("alpha", 1.0000000004, 8.00000002, null)]));
    const current = boardState(["alpha"], true, T1, flexState([]), priceState([priceEntry("alpha", 1, 8, null)]));
    assert.deepEqual(comparePrices(current, baseline), []);
  });

  it("a field appearing or disappearing (price going tbd) is not a price change; other fields still compare", () => {
    const baseline = boardState(["alpha"], true, T0, flexState([]), priceState([priceEntry("alpha", 2, 8, 0.4)]));
    const disappeared = boardState(["alpha"], true, T1, flexState([]), priceState([priceEntry("alpha", null, 8, null)]));
    assert.deepEqual(comparePrices(disappeared, baseline), []);
    const beforeAppear = boardState(["alpha"], true, T1, flexState([]), priceState([priceEntry("alpha", null, 8, 0.4)]));
    const appeared = boardState(["alpha"], true, T1, flexState([]), priceState([priceEntry("alpha", 2.25, 8, 0.4)]));
    assert.deepEqual(comparePrices(appeared, beforeAppear), []);
    const oneGoneOneChanged = boardState(["alpha"], true, T1, flexState([]), priceState([priceEntry("alpha", null, 9, 0.4)]));
    assert.deepEqual(comparePrices(oneGoneOneChanged, baseline), [
      { slug: "alpha", baseSlug: "alpha", diffs: [{ field: "output", before: 8, after: 9 }] },
    ]);
  });

  it("a model present on only one side is not a price change", () => {
    const baseline = boardState(["alpha", "beta"], true, T0, flexState([]), priceState([
      priceEntry("alpha", 2, 8, null),
      priceEntry("beta", 3, 9, null),
    ]));
    const current = boardState(["alpha"], true, T1, flexState([]), priceState([priceEntry("alpha", 2, 8, null)]));
    assert.deepEqual(comparePrices(current, baseline), []);
  });

  it("combines multiple field diffs of one model into a single change", () => {
    const baseline = boardState(["alpha"], true, T0, flexState([]), priceState([priceEntry("alpha", 2, 8, 0.4)]));
    const current = boardState(["alpha"], true, T1, flexState([]), priceState([priceEntry("alpha", 2.5, 9, 0.4)]));
    assert.deepEqual(comparePrices(current, baseline), [
      {
        slug: "alpha",
        baseSlug: "alpha",
        diffs: [
          { field: "input", before: 2, after: 2.5 },
          { field: "output", before: 8, after: 9 },
        ],
      },
    ]);
  });

  it("sorts price changes deterministically by slug", () => {
    const baseline = boardState(["alpha"], true, T0, flexState([]), priceState([
      priceEntry("alpha", 2, 8, null),
      priceEntry("alpha-flex", 1.3, 5.2, null),
      priceEntry("zeta", 4, 6, null),
    ]));
    const current = boardState(["alpha"], true, T1, flexState([]), priceState([
      priceEntry("zeta", 4, 7, null),
      priceEntry("alpha", 2.25, 8, null),
      priceEntry("alpha-flex", 1.4, 5.2, null),
    ]));
    assert.deepEqual(
      comparePrices(current, baseline).map((change) => change.slug),
      ["alpha", "alpha-flex", "zeta"],
    );
  });

  it("a missing prices source on either side yields no changes", () => {
    const withPrices = boardState(["alpha"], true, T0, flexState([]), priceState([priceEntry("alpha", 2, 8, null)]));
    const without = boardState(["alpha"], true, T1, flexState([]), priceState([], false));
    assert.deepEqual(comparePrices(without, withPrices), []);
    assert.deepEqual(comparePrices(withPrices, without), []);
    const both = boardState(["alpha"], true, T1, flexState([]), null);
    assert.deepEqual(comparePrices(both, withPrices), []);
  });
});

describe("changes — section availability", () => {
  it("baseline with missing board source is unavailable, never removals", () => {
    const baseline = boardState(["alpha", "beta"], false, T0);
    const current = boardState(["alpha"], true, T1);
    assert.deepEqual(changesSection(current, baseline), { kind: "unavailable" });
  });

  it("current with missing board source is unavailable, never removals", () => {
    const baseline = boardState(["alpha", "beta"], true, T0);
    const current = boardState(["alpha"], false, T1);
    assert.deepEqual(changesSection(current, baseline), { kind: "unavailable" });
  });

  it("a missing current capture (null) is unavailable", () => {
    const baseline = boardState(["alpha", "beta"], true, T0);
    assert.deepEqual(changesSection(null, baseline), { kind: "unavailable" });
  });

  it("a changes section carries the baseline capture time as since", () => {
    const baseline = boardState(["alpha"], true, T0);
    const current = boardState(["alpha", "beta"], true, T1);
    assert.deepEqual(changesSection(current, baseline), expectedSection(T0, ["beta"], [], [], [], false));
  });

  it("a missing Flex source on the current side is flex-unavailable, board changes still work", () => {
    const baseline = boardState(["alpha"], true, T0, flexState(["alpha"]));
    const current = boardState(["alpha", "beta"], true, T1, flexState(["alpha"], false));
    assert.deepEqual(changesSection(current, baseline), expectedSection(T0, ["beta"], [], [], [], true));
  });

  it("a missing Flex source on the baseline side is flex-unavailable, never bogus joined", () => {
    const baseline = boardState(["alpha"], true, T0, flexState(["alpha"], false));
    const current = boardState(["alpha"], true, T1, flexState(["alpha"]));
    assert.deepEqual(changesSection(current, baseline), expectedSection(T0, [], [], [], [], true));
  });

  it("a baseline without flex data (old baseline) never produces joined or left", () => {
    const baseline = boardState(["alpha"], true, T0, null);
    const current = boardState(["alpha"], true, T1, flexState(["alpha"]));
    assert.deepEqual(changesSection(current, baseline), expectedSection(T0, [], [], [], [], true));
  });

  it("no board changes but flex-unavailable still shows the section with the quiet line", () => {
    const baseline = boardState(["alpha"], true, T0, flexState(["alpha"]));
    const current = boardState(["alpha"], true, T1, flexState(["alpha"], false));
    assert.deepEqual(changesSection(current, baseline), expectedSection(T0, [], [], [], [], true));
  });

  it("a price change appears in the section with old and new values", () => {
    const baseline = boardState(["alpha"], true, T0, flexState([]), priceState([priceEntry("alpha", 2, 8, null)]));
    const current = boardState(["alpha"], true, T1, flexState([]), priceState([priceEntry("alpha", 2.5, 8, null)]));
    assert.deepEqual(changesSection(current, baseline), expectedSection(T0, [], [], [], [], false, [
      { slug: "alpha", baseSlug: "alpha", diffs: [{ field: "input", before: 2, after: 2.5 }] },
    ]));
  });

  it("a missing prices source on either side is price-unavailable, board and flex changes still work", () => {
    const baselineFlex = flexState(["alpha"]);
    const boardPrices = priceState([priceEntry("alpha", 2, 8, null)]);
    const base = boardState(["alpha"], true, T0, baselineFlex, boardPrices);
    const missingCurrent = boardState(["alpha", "beta"], true, T1, baselineFlex, priceState([], false));
    assert.deepEqual(changesSection(missingCurrent, base), expectedSection(T0, ["beta"], [], [], [], false, [], true));
    const missingBaseline = boardState(["alpha", "gamma"], true, T0, baselineFlex, priceState([], false));
    const present = boardState(["alpha"], true, T1, baselineFlex, boardPrices);
    assert.deepEqual(changesSection(present, missingBaseline), expectedSection(T0, [], ["gamma"], [], [], false, [], true));
  });

  it("price unavailable alone still shows the section with only the quiet line", () => {
    const baseline = boardState(["alpha"], true, T0, flexState(["alpha"]), priceState([priceEntry("alpha", 2, 8, null)]));
    const current = boardState(["alpha"], true, T1, flexState(["alpha"]), priceState([], false));
    assert.deepEqual(changesSection(current, baseline), expectedSection(T0, [], [], [], [], false, [], true));
  });

  it("every group quiet with every source present hides the section", () => {
    const baseline = boardState(["alpha"], true, T0, flexState(["alpha"]), priceState([priceEntry("alpha", 2, 8, null)]));
    const current = boardState(["alpha"], true, T1, flexState(["alpha"]), priceState([priceEntry("alpha", 2, 8, null)]));
    assert.equal(changesSection(current, baseline), null);
  });
});

describe("changes — baseline plan", () => {
  it("a missing current capture never touches the baseline", () => {
    assert.deepEqual(planBaselineUpdate(null, boardState(["alpha"])), { kind: "ignore" });
    assert.deepEqual(planBaselineUpdate(null, null), { kind: "ignore" });
  });

  it("an unavailable board never saves a first-run baseline", () => {
    assert.deepEqual(planBaselineUpdate(boardState(["alpha"], false, T1), null), { kind: "ignore" });
  });

  it("an unavailable board keeps a present baseline for later comparison", () => {
    const baseline = boardState(["alpha", "beta"], true, T0);
    assert.deepEqual(planBaselineUpdate(boardState(["alpha"], false, T1), baseline), { kind: "ignore" });
  });

  it("an unavailable board keeps a phantom baseline instead of overwriting it", () => {
    const phantom = boardState(["alpha"], false, T0);
    assert.deepEqual(planBaselineUpdate(boardState(["alpha"], false, T1), phantom), { kind: "ignore" });
  });

  it("first run with a present board replaces the missing baseline silently", () => {
    const current = boardState(["alpha", "beta"], true, T1, flexState(["alpha"]));
    assert.deepEqual(planBaselineUpdate(current, null), { kind: "replace", baseline: current });
  });

  it("a present board silently replaces a baseline captured while unavailable", () => {
    const current = boardState(["alpha", "beta"], true, T1);
    const phantom = boardState(["stale"], false, T0);
    assert.deepEqual(planBaselineUpdate(current, phantom), { kind: "replace", baseline: current });
  });

  it("present board against a present baseline compares", () => {
    const current = boardState(["alpha", "gamma"], true, T1, flexState(["alpha"]));
    const baseline = boardState(["alpha", "beta"], true, T0, flexState(["beta"]));
    assert.deepEqual(planBaselineUpdate(current, baseline), { kind: "compare", baseline });
  });

  it("a baseline lacking flex data adopts the current flex membership silently", () => {
    const currentFlex = flexState(["alpha"]);
    const current = boardState(["alpha"], true, T1, currentFlex);
    const baseline = boardState(["alpha"], true, T0, null);
    assert.deepEqual(planBaselineUpdate(current, baseline), {
      kind: "adopt",
      baseline: { boardSlugs: ["alpha"], boardPresent: true, capturedAt: T0, flex: currentFlex, prices: priceState([]) },
    });
  });

  it("a baseline lacking flex data with no current flex compares without adopting", () => {
    const baseline = boardState(["alpha"], true, T0, null);
    const current = boardState(["alpha"], true, T1, null);
    assert.deepEqual(planBaselineUpdate(current, baseline), { kind: "compare", baseline });
  });

  it("a baseline lacking flex data does not adopt an unavailable flex capture", () => {
    const baseline = boardState(["alpha"], true, T0, null);
    const current = boardState(["alpha"], true, T1, flexState([], false));
    assert.deepEqual(planBaselineUpdate(current, baseline), { kind: "compare", baseline });
  });

  it("a baseline whose flex was unavailable adopts once flex becomes present", () => {
    const currentFlex = flexState(["alpha"]);
    const baseline = boardState(["alpha"], true, T0, flexState([], false));
    const current = boardState(["alpha"], true, T1, currentFlex);
    assert.deepEqual(planBaselineUpdate(current, baseline), {
      kind: "adopt",
      baseline: { boardSlugs: ["alpha"], boardPresent: true, capturedAt: T0, flex: currentFlex, prices: priceState([]) },
    });
  });

  it("a baseline that already has flex data never adopts", () => {
    const baseline = boardState(["alpha"], true, T0, flexState(["old"]));
    const current = boardState(["alpha"], true, T1, flexState(["new"]));
    assert.deepEqual(planBaselineUpdate(current, baseline), { kind: "compare", baseline });
  });

  it("a baseline lacking prices adopts the current prices silently and keeps the flex slot", () => {
    const currentPrices = priceState([priceEntry("alpha", 2, 8, null)]);
    const baselineFlex = flexState(["alpha"]);
    const baseline = boardState(["alpha"], true, T0, baselineFlex, null);
    const current = boardState(["alpha"], true, T1, baselineFlex, currentPrices);
    assert.deepEqual(planBaselineUpdate(current, baseline), {
      kind: "adopt",
      baseline: { boardSlugs: ["alpha"], boardPresent: true, capturedAt: T0, flex: baselineFlex, prices: currentPrices },
    });
  });

  it("a baseline lacking prices does not adopt an unavailable prices capture", () => {
    const baselineFlex = flexState(["alpha"]);
    const baseline = boardState(["alpha"], true, T0, baselineFlex, null);
    const current = boardState(["alpha"], true, T1, baselineFlex, priceState([], false));
    assert.deepEqual(planBaselineUpdate(current, baseline), { kind: "compare", baseline });
  });

  it("a baseline whose prices were unavailable adopts once prices become present", () => {
    const currentPrices = priceState([priceEntry("alpha", 2, 8, null)]);
    const baselineFlex = flexState(["alpha"]);
    const baseline = boardState(["alpha"], true, T0, baselineFlex, priceState([], false));
    const current = boardState(["alpha"], true, T1, baselineFlex, currentPrices);
    assert.deepEqual(planBaselineUpdate(current, baseline), {
      kind: "adopt",
      baseline: { boardSlugs: ["alpha"], boardPresent: true, capturedAt: T0, flex: baselineFlex, prices: currentPrices },
    });
  });

  it("a baseline that already has prices never re-adopts", () => {
    const baseline = boardState(["alpha"], true, T0, flexState([]), priceState([priceEntry("alpha", 2, 8, null)]));
    const current = boardState(["alpha"], true, T1, flexState([]), priceState([priceEntry("alpha", 3, 9, null)]));
    assert.deepEqual(planBaselineUpdate(current, baseline), { kind: "compare", baseline });
  });

  it("a baseline lacking both flex and prices adopts both slots in one step", () => {
    const currentFlex = flexState(["alpha"]);
    const currentPrices = priceState([priceEntry("alpha", 2, 8, null)]);
    const baseline = boardState(["alpha"], true, T0, null, null);
    const current = boardState(["alpha"], true, T1, currentFlex, currentPrices);
    assert.deepEqual(planBaselineUpdate(current, baseline), {
      kind: "adopt",
      baseline: { boardSlugs: ["alpha"], boardPresent: true, capturedAt: T0, flex: currentFlex, prices: currentPrices },
    });
  });

  it("a baseline lacking prices compares against a null current prices capture", () => {
    const baseline = boardState(["alpha"], true, T0, flexState([]), null);
    const current = boardState(["alpha"], true, T1, flexState([]), null);
    assert.deepEqual(planBaselineUpdate(current, baseline), { kind: "compare", baseline });
  });

  it("an unavailable board never triggers the flex adoption", () => {
    const baseline = boardState(["alpha"], true, T0, null);
    assert.deepEqual(planBaselineUpdate(boardState(["alpha"], false, T1, flexState(["alpha"])), baseline), {
      kind: "ignore",
    });
  });

  it("an unavailable board never triggers the prices adoption", () => {
    const baseline = boardState(["alpha"], true, T0, flexState([]), null);
    assert.deepEqual(
      planBaselineUpdate(boardState(["alpha"], false, T1, flexState([]), priceState([priceEntry("alpha", 2, 8, null)])), baseline),
      { kind: "ignore" },
    );
  });
});

describe("changesBaseline storage contract", () => {
  it("load on empty storage returns an empty baseline (board null)", async () => {
    const mgr = new ChangesBaselineManager(memoryStorage(null));
    assert.deepEqual(await mgr.load(), emptyChangesBaseline());
    assert.equal((await mgr.load()).board, null);
    assert.equal(CHANGES_BASELINE_VERSION, 3);
  });

  it("wrong versions are rejected wholesale -> empty baseline", async () => {
    for (const version of [0, 4]) {
      const stale = { version, board: boardState(["alpha"]) } as unknown as ChangesBaselineData;
      const mgr = new ChangesBaselineManager(memoryStorage(stale));
      assert.deepEqual(await mgr.load(), emptyChangesBaseline());
    }
  });

  it("a version-1 baseline migrates: board kept, flex and prices data lacking (null)", async () => {
    const v1 = {
      version: 1,
      board: { boardSlugs: ["alpha", "beta"], boardPresent: true, capturedAt: T0 },
    } as unknown as ChangesBaselineData;
    const mgr = new ChangesBaselineManager(memoryStorage(v1));
    const loaded = await mgr.load();
    assert.equal(loaded.version, 3);
    assert.deepEqual(loaded.board?.boardSlugs, ["alpha", "beta"]);
    assert.equal(loaded.board?.boardPresent, true);
    assert.equal(loaded.board?.capturedAt, T0);
    assert.equal(loaded.board?.flex, null);
    assert.equal(loaded.board?.prices, null);
  });

  it("a version-2 baseline migrates: board and flex slots kept, prices data lacking (null)", async () => {
    const v2 = {
      version: 2,
      board: {
        boardSlugs: ["alpha", "beta"],
        boardPresent: true,
        capturedAt: T0,
        flex: { flexSlugs: ["alpha"], flexPresent: true },
      },
    } as unknown as ChangesBaselineData;
    const mgr = new ChangesBaselineManager(memoryStorage(v2));
    const loaded = await mgr.load();
    assert.equal(loaded.version, 3);
    assert.deepEqual(loaded.board?.boardSlugs, ["alpha", "beta"]);
    assert.deepEqual(loaded.board?.flex, { flexSlugs: ["alpha"], flexPresent: true });
    assert.equal(loaded.board?.prices, null);
  });

  it("read failure returns an empty baseline without throwing", async () => {
    const bad = {
      async read(): Promise<ChangesBaselineData | null> {
        throw new Error("Unexpected token { in JSON");
      },
      async write(): Promise<void> {},
    };
    const mgr = new ChangesBaselineManager(bad);
    assert.deepEqual(await mgr.load(), emptyChangesBaseline());
  });

  it("shape-corrupt board slot normalizes to null board", async () => {
    const corrupt = {
      version: CHANGES_BASELINE_VERSION,
      board: { boardSlugs: "alpha", boardPresent: "yes", capturedAt: 42 },
    } as unknown as ChangesBaselineData;
    const mgr = new ChangesBaselineManager(memoryStorage(corrupt));
    assert.equal((await mgr.load()).board, null);
  });

  it("shape-corrupt flex slot normalizes to lacking (null) without losing the board", async () => {
    const corrupt = {
      version: CHANGES_BASELINE_VERSION,
      board: { boardSlugs: ["alpha"], boardPresent: true, capturedAt: T0, flex: { flexSlugs: "alpha", flexPresent: "yes" } },
    } as unknown as ChangesBaselineData;
    const mgr = new ChangesBaselineManager(memoryStorage(corrupt));
    const loaded = await mgr.load();
    assert.deepEqual(loaded.board?.boardSlugs, ["alpha"]);
    assert.equal(loaded.board?.flex, null);
  });

  it("shape-corrupt prices slot normalizes to lacking (null) without losing board or flex", async () => {
    const corrupt = {
      version: CHANGES_BASELINE_VERSION,
      board: {
        boardSlugs: ["alpha"],
        boardPresent: true,
        capturedAt: T0,
        flex: { flexSlugs: ["alpha"], flexPresent: true },
        prices: { prices: "alpha", pricesPresent: "yes" },
      },
    } as unknown as ChangesBaselineData;
    const mgr = new ChangesBaselineManager(memoryStorage(corrupt));
    const loaded = await mgr.load();
    assert.deepEqual(loaded.board?.boardSlugs, ["alpha"]);
    assert.deepEqual(loaded.board?.flex, { flexSlugs: ["alpha"], flexPresent: true });
    assert.equal(loaded.board?.prices, null);
  });

  it("save round-trips and normalizes slug lists on both slots", async () => {
    const storage = memoryStorage();
    const mgr = new ChangesBaselineManager(storage);
    await mgr.save(captureBoardState([makeRow("alpha"), makeRow("beta")], true, T0, flexState(["alpha", "beta"]), null));
    const loaded = await mgr.load();
    assert.deepEqual(loaded.board?.boardSlugs, ["alpha", "beta"]);
    assert.deepEqual(loaded.board?.flex, { flexSlugs: ["alpha", "beta"], flexPresent: true });
    await mgr.save({
      boardSlugs: [" gamma ", "gamma", ""],
      boardPresent: true,
      capturedAt: T1,
      flex: flexState([" gamma ", "gamma", ""], false),
      prices: null,
    });
    const next = await mgr.load();
    assert.deepEqual(next.board?.boardSlugs, ["gamma"]);
    assert.deepEqual(next.board?.flex, { flexSlugs: ["gamma"], flexPresent: false });
    await mgr.save({ boardSlugs: ["gamma"], boardPresent: true, capturedAt: T1, flex: null, prices: null });
    const last = await mgr.load();
    assert.equal(last.board?.flex, null);
    assert.equal(last.board?.prices, null);
  });

  it("save round-trips and normalizes the prices slot", async () => {
    const storage = memoryStorage();
    const mgr = new ChangesBaselineManager(storage);
    await mgr.save(
      captureBoardState(
        [makeRow("alpha")],
        true,
        T0,
        null,
        priceState(
          [priceEntry("alpha", 1.0000000004, 8.5, null), priceEntry("alpha-flex", 1.3, 5.2, 0.4), priceEntry("alpha", 9, 9, 9)],
          false,
        ),
      ),
    );
    const loaded = await mgr.load();
    assert.deepEqual(loaded.board?.prices, {
      prices: [priceEntry("alpha", 1, 8.5, null), priceEntry("alpha-flex", 1.3, 5.2, 0.4)],
      pricesPresent: false,
    });
    await mgr.save({ boardSlugs: ["alpha"], boardPresent: true, capturedAt: T0, flex: null, prices: null });
    assert.equal((await mgr.load()).board?.prices, null);
  });

  it("first run stores the baseline silently and shows no changes", async () => {
    const mgr = new ChangesBaselineManager(memoryStorage());
    const first = await mgr.load();
    assert.equal(first.board, null);
    const current = captureBoardState([makeRow("alpha"), makeRow("beta")], true, T0, flexState(["alpha"]), priceState([]));
    await mgr.save(current);
    const baseline = (await mgr.load()).board!;
    assert.equal(
      changesSection(captureBoardState([makeRow("alpha"), makeRow("beta")], true, T1, flexState(["alpha"]), priceState([])), baseline),
      null,
    );
  });

  it("acknowledging replaces the whole baseline and the section disappears", async () => {
    const mgr = new ChangesBaselineManager(memoryStorage());
    await mgr.save(captureBoardState([makeRow("alpha"), makeRow("beta")], true, T0, flexState(["alpha"]), priceState([])));
    const baseline = (await mgr.load()).board!;
    const drifted = captureBoardState([makeRow("alpha")], true, T1, flexState(["alpha"]), priceState([]));
    assert.deepEqual(changesSection(drifted, baseline), expectedSection(T0, [], ["beta"], [], [], false));
    await mgr.save(drifted);
    const acknowledged = (await mgr.load()).board!;
    assert.deepEqual(acknowledged.boardSlugs, ["alpha"]);
    assert.equal(acknowledged.capturedAt, T1);
    assert.equal(changesSection(drifted, acknowledged), null);
  });

  it("an old baseline without flex data adopts current membership end-to-end and shows no bogus flex changes", async () => {
    const storage = memoryStorage({
      version: 1,
      board: { boardSlugs: ["alpha", "beta"], boardPresent: true, capturedAt: T0 },
    } as unknown as ChangesBaselineData);
    const mgr = new ChangesBaselineManager(storage);
    const baseline = (await mgr.load()).board!;
    assert.equal(baseline.flex, null);
    const current = captureBoardState([makeRow("alpha")], true, T1, flexState(["alpha"]), priceState([]));
    const plan = planBaselineUpdate(current, baseline);
    assert.equal(plan.kind, "adopt");
    await mgr.save(plan.kind === "adopt" ? plan.baseline : baseline);
    const adopted = (await mgr.load()).board!;
    assert.deepEqual(adopted.boardSlugs, ["alpha", "beta"]);
    assert.deepEqual(adopted.flex, { flexSlugs: ["alpha"], flexPresent: true });
    assert.deepEqual(changesSection(current, adopted), expectedSection(T0, [], ["beta"], [], [], false));
  });

  it("a v2 baseline adopts prices end-to-end and reports no bogus price changes", async () => {
    const storage = memoryStorage({
      version: 2,
      board: {
        boardSlugs: ["alpha", "beta"],
        boardPresent: true,
        capturedAt: T0,
        flex: { flexSlugs: ["alpha"], flexPresent: true },
      },
    } as unknown as ChangesBaselineData);
    const mgr = new ChangesBaselineManager(storage);
    const baseline = (await mgr.load()).board!;
    assert.equal(baseline.prices, null);
    const current = captureBoardState(
      [makeRow("alpha")],
      true,
      T1,
      flexState(["alpha"]),
      priceState([priceEntry("alpha", 2, 8, null), priceEntry("beta", 3, 9, null)]),
    );
    const plan = planBaselineUpdate(current, baseline);
    assert.equal(plan.kind, "adopt");
    await mgr.save(plan.kind === "adopt" ? plan.baseline : baseline);
    const adopted = (await mgr.load()).board!;
    assert.deepEqual(adopted.prices, { prices: [priceEntry("alpha", 2, 8, null), priceEntry("beta", 3, 9, null)], pricesPresent: true });
    assert.deepEqual(changesSection(current, adopted), expectedSection(T0, [], ["beta"], [], [], false));
  });

  it("after price adoption a real price change is reported against the adopted baseline", async () => {
    const storage = memoryStorage({
      version: 2,
      board: { boardSlugs: ["alpha"], boardPresent: true, capturedAt: T0, flex: null },
    } as unknown as ChangesBaselineData);
    const mgr = new ChangesBaselineManager(storage);
    const baseline = (await mgr.load()).board!;
    const first = captureBoardState([makeRow("alpha")], true, T1, flexState([]), priceState([priceEntry("alpha", 2, 8, null)]));
    const plan = planBaselineUpdate(first, baseline);
    assert.equal(plan.kind, "adopt");
    await mgr.save(plan.kind === "adopt" ? plan.baseline : baseline);
    const adopted = (await mgr.load()).board!;
    const repriced = captureBoardState(
      [makeRow("alpha")],
      true,
      T1,
      flexState([]),
      priceState([priceEntry("alpha", 2.5, 8, null)]),
    );
    assert.deepEqual(changesSection(repriced, adopted), expectedSection(T0, [], [], [], [], false, [
      { slug: "alpha", baseSlug: "alpha", diffs: [{ field: "input", before: 2, after: 2.5 }] },
    ]));
    const acknowledged = captureBoardState([makeRow("alpha")], true, T1, flexState([]), priceState([priceEntry("alpha", 2.5, 8, null)]));
    await mgr.save(acknowledged);
    const afterAck = (await mgr.load()).board!;
    assert.equal(changesSection(repriced, afterAck), null);
  });
});

describe("changes — changesCount", () => {
  function driftRow(slug: string): DriftRow {
    return { slug, displayName: slug, rightNowMwh: 1.2, typicalMwh: 1, driftPct: 20, capturedAt: T1 };
  }

  function sectionWithEveryGroup(): ChangesListSection {
    const baseline = boardState(["alpha", "gone"], true, T0, flexState(["old"]), priceState([priceEntry("alpha", 2, 8, null)]));
    const current = captureBoardState(
      [makeRow("alpha"), makeRow("beta")],
      true,
      T1,
      flexState(["alpha"]),
      priceState([priceEntry("alpha", 2.5, 9, null)]),
    );
    const section = changesSection(current, baseline);
    if (!section || section.kind !== "changes") throw new Error("expected a changes section");
    return section;
  }

  it("counts every baseline group plus drift rows, one change per price model", () => {
    const section = sectionWithEveryGroup();
    assert.deepEqual(section.added, ["beta"]);
    assert.deepEqual(section.removed, ["gone"]);
    assert.deepEqual(section.flexJoined, ["alpha"]);
    assert.deepEqual(section.flexLeft, ["old"]);
    assert.equal(section.priceChanges.length, 1);
    assert.equal(section.priceChanges[0]!.diffs.length, 2);
    assert.equal(changesCount(section, []), 5);
    assert.equal(changesCount(section, [driftRow("gamma")]), 6);
    assert.equal(changesCount(section, [driftRow("gamma"), driftRow("delta")]), 7);
  });

  it("counts only drift rows when there is no baseline section (drift-only)", () => {
    assert.equal(changesCount(null, [driftRow("gamma"), driftRow("delta")]), 2);
    assert.equal(changesCount(null), 0);
  });

  it("does not count an unavailable section; unavailable lines never count", () => {
    assert.equal(changesCount({ kind: "unavailable" }, [driftRow("gamma")]), 1);
    assert.equal(changesCount({ kind: "unavailable" }, []), 0);
  });

  it("counts zero for a section with only quiet unavailable lines and no drift", () => {
    const baseline = boardState(["alpha"], true, T0, flexState(["alpha"]), priceState([priceEntry("alpha", 2, 8, null)]));
    const current = captureBoardState([makeRow("alpha")], true, T1, flexState(["alpha"], false), priceState([priceEntry("alpha", 2, 8, null)]));
    const section = changesSection(current, baseline);
    if (!section || section.kind !== "changes") throw new Error("expected a changes section");
    assert.equal(section.flexUnavailable, true);
    assert.equal(changesCount(section, []), 0);
  });

  it("counts zero when nothing changed and drift is empty", () => {
    const baseline = boardState(["alpha", "beta"], true, T0, flexState(["alpha"]), priceState([priceEntry("alpha", 2, 8, null)]));
    const current = captureBoardState([makeRow("alpha"), makeRow("beta")], true, T1, flexState(["alpha"]), priceState([priceEntry("alpha", 2, 8, null)]));
    assert.equal(changesCount(changesSection(current, baseline), [driftRow("gamma")]), 1);
    assert.equal(changesCount(changesSection(current, baseline), []), 0);
  });
});

describe("changes — package.json manifest contract", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
  const ctxMenus: Array<{ command: string; when: string; group?: string }> = pkg.contributes.menus["view/item/context"];

  it("declares neuraldash.changes.enabled as boolean defaulting to true", () => {
    const prop = pkg.contributes.configuration.properties["neuraldash.changes.enabled"];
    assert.equal(prop.type, "boolean");
    assert.equal(prop.default, true);
  });

  it("declares the markAllSeen command with an activation event", () => {
    assert.ok(pkg.contributes.commands.some((c: { command: string }) => c.command === "neuraldash.markAllSeen"));
    assert.ok(pkg.activationEvents.includes("onCommand:neuraldash.markAllSeen"));
  });

  it("shows markAllSeen on the changes section header only, outside the inline groups", () => {
    const entries = ctxMenus.filter((m) => m.command === "neuraldash.markAllSeen");
    assert.equal(entries.length, 1);
    assert.ok(!(entries[0]!.group ?? "").startsWith("inline"));
    assert.match(entries[0]!.when, /viewItem == changes\.section/);
  });
});
