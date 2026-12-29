import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  DEFAULT_DRIFT_THRESHOLD_PCT,
  collectWatchedSlugs,
  computeDrift,
  formatDriftPct,
  normalizeDriftThresholdPct,
} from "../src/core/drift";
import type { DriftRow } from "../src/core/drift";

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const T0 = "2026-01-01T00:00:00.000Z";

function quote(
  slug: string,
  rightNowMwh: number | null,
  typicalMwh: number | null,
  displayName = slug,
  capturedAt = T0,
) {
  return { slug, displayName, rightNowMwh, typicalMwh, capturedAt };
}

function slugs(rows: readonly DriftRow[]): string[] {
  return rows.map((row) => row.slug);
}

describe("drift — computeDrift", () => {
  it("reports an above-threshold rise with a positive signed percentage", () => {
    const rows = computeDrift([quote("a", 131, 100)], ["a"], 25);
    assert.deepEqual(slugs(rows), ["a"]);
    assert.equal(rows[0]!.driftPct, 31);
    assert.equal(rows[0]!.rightNowMwh, 131);
    assert.equal(rows[0]!.typicalMwh, 100);
  });

  it("reports a below-threshold drop with a negative signed percentage", () => {
    const rows = computeDrift([quote("a", 72, 100)], ["a"], 25);
    assert.deepEqual(slugs(rows), ["a"]);
    assert.ok(Math.abs(rows[0]!.driftPct + 28) < 1e-9);
    assert.equal(formatDriftPct(rows[0]!.driftPct), "\u221228%");
  });

  it("a value exactly at the threshold is not drift", () => {
    assert.deepEqual(computeDrift([quote("a", 125, 100)], ["a"], 25), []);
    assert.deepEqual(computeDrift([quote("a", 75, 100)], ["a"], 25), []);
  });

  it("a value just above the threshold drifts, just below does not", () => {
    assert.equal(computeDrift([quote("a", 125.1, 100)], ["a"], 25).length, 1);
    assert.deepEqual(computeDrift([quote("a", 124.9, 100)], ["a"], 25), []);
  });

  it("models with missing right-now or typical energy are skipped", () => {
    assert.deepEqual(computeDrift([quote("a", null, 100)], ["a"], 25), []);
    assert.deepEqual(computeDrift([quote("a", 200, null)], ["a"], 25), []);
    assert.deepEqual(computeDrift([quote("a", null, null)], ["a"], 25), []);
  });

  it("non-finite energies are skipped", () => {
    assert.deepEqual(computeDrift([quote("a", Number.NaN, 100)], ["a"], 25), []);
    assert.deepEqual(computeDrift([quote("a", 200, Number.POSITIVE_INFINITY)], ["a"], 25), []);
  });

  it("a zero or negative typical energy is skipped", () => {
    assert.deepEqual(computeDrift([quote("a", 200, 0)], ["a"], 25), []);
    assert.deepEqual(computeDrift([quote("a", 200, -100)], ["a"], 25), []);
  });

  it("non-watched models are ignored even when they drift", () => {
    const quotes = [quote("watched", 200, 100), quote("other", 10, 100)];
    const rows = computeDrift(quotes, ["watched"], 25);
    assert.deepEqual(slugs(rows), ["watched"]);
  });

  it("duplicate watched slugs and duplicate quotes produce one row", () => {
    const rows = computeDrift([quote("a", 200, 100), quote("a", 200, 100)], ["a", "a"], 25);
    assert.deepEqual(slugs(rows), ["a"]);
  });

  it("rows sort deterministically by slug", () => {
    const quotes = [quote("zeta", 200, 100), quote("alpha", 200, 100)];
    assert.deepEqual(slugs(computeDrift(quotes, ["zeta", "alpha"], 25)), ["alpha", "zeta"]);
  });

  it("carries displayName and capturedAt from the quote", () => {
    const rows = computeDrift([quote("a", 200, 100, "Model A", "2026-02-02T00:00:00.000Z")], ["a"], 25);
    assert.equal(rows[0]!.displayName, "Model A");
    assert.equal(rows[0]!.capturedAt, "2026-02-02T00:00:00.000Z");
  });

  it("an empty watched list produces nothing", () => {
    assert.deepEqual(computeDrift([quote("a", 200, 100)], [], 25), []);
  });

  it("both directions drift at once", () => {
    const quotes = [quote("up", 200, 100), quote("down", 50, 100)];
    const rows = computeDrift(quotes, ["up", "down"], 25);
    assert.deepEqual(slugs(rows), ["down", "up"]);
    assert.equal(rows[0]!.driftPct, -50);
    assert.equal(rows[1]!.driftPct, 100);
  });

  it("watched slug matching is exact, not a prefix match", () => {
    assert.deepEqual(computeDrift([quote("ab", 200, 100)], ["a"], 25), []);
  });
});

describe("drift — threshold normalization", () => {
  it("negative, NaN, infinite and non-number settings fall back to the default", () => {
    assert.equal(normalizeDriftThresholdPct(-1), DEFAULT_DRIFT_THRESHOLD_PCT);
    assert.equal(normalizeDriftThresholdPct(Number.NaN), DEFAULT_DRIFT_THRESHOLD_PCT);
    assert.equal(normalizeDriftThresholdPct(Number.POSITIVE_INFINITY), DEFAULT_DRIFT_THRESHOLD_PCT);
    assert.equal(normalizeDriftThresholdPct("50"), DEFAULT_DRIFT_THRESHOLD_PCT);
    assert.equal(normalizeDriftThresholdPct(null), DEFAULT_DRIFT_THRESHOLD_PCT);
    assert.equal(DEFAULT_DRIFT_THRESHOLD_PCT, 25);
  });

  it("zero is a valid threshold and flags any nonzero difference", () => {
    assert.equal(normalizeDriftThresholdPct(0), 0);
    assert.equal(computeDrift([quote("a", 100.5, 100)], ["a"], 0).length, 1);
    assert.deepEqual(computeDrift([quote("a", 100, 100)], ["a"], 0), []);
  });

  it("a custom positive threshold is preserved and used", () => {
    assert.equal(normalizeDriftThresholdPct(50), 50);
    assert.deepEqual(computeDrift([quote("a", 150, 100)], ["a"], 50), []);
    assert.equal(computeDrift([quote("a", 160, 100)], ["a"], 50).length, 1);
  });
});

describe("drift — watched slug collection", () => {
  it("collects myModel and pinned slugs, trimmed, deduped, empties dropped, order kept", () => {
    const watched = collectWatchedSlugs(" my-model ", ["  pinned-a", "my-model", "", "pinned-b  ", "pinned-a"]);
    assert.deepEqual(watched, ["my-model", "pinned-a", "pinned-b"]);
  });

  it("an empty myModel with no pins yields nothing", () => {
    assert.deepEqual(collectWatchedSlugs("", []), []);
  });
});

describe("drift — signed percentage formatting", () => {
  it("formats both signs with explicit + and minus characters", () => {
    assert.equal(formatDriftPct(31), "+31%");
    assert.equal(formatDriftPct(-28), "\u221228%");
  });

  it("rounds to whole percentages", () => {
    assert.equal(formatDriftPct(31.4), "+31%");
    assert.equal(formatDriftPct(-27.6), "\u221228%");
  });

  it("a rounded-zero drift renders without a sign", () => {
    assert.equal(formatDriftPct(0.4), "0%");
    assert.equal(formatDriftPct(-0.4), "0%");
  });
});

describe("drift — package.json manifest contract", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));

  it("declares neuraldash.changes.driftThresholdPct as a number defaulting to 25 with minimum 0", () => {
    const prop = pkg.contributes.configuration.properties["neuraldash.changes.driftThresholdPct"];
    assert.equal(prop.type, "number");
    assert.equal(prop.default, 25);
    assert.equal(prop.minimum, 0);
  });
});

describe("collectWatchedSlugs config robustness", () => {
  it("ignores a non-string myModel and non-string pinned entries", () => {
    assert.deepEqual(collectWatchedSlugs(null, ["a", 3, " b "]), ["a", "b"]);
  });
});
