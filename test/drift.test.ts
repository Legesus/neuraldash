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
import type { TrendInfo } from "../src/core/types";

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const T0 = "2026-01-01T00:00:00.000Z";

function quote(
  slug: string,
  signedPct: number | null,
  displayName = slug,
  capturedAt = T0,
) {
  const trend: TrendInfo | null =
    signedPct == null ? null : { pct: Math.abs(signedPct), direction: signedPct < 0 ? "below" : "above" };
  return { slug, displayName, rightNowMwh: 162.14, typicalMwh: 97.08, trend, capturedAt };
}

function slugs(rows: readonly DriftRow[]): string[] {
  return rows.map((row) => row.slug);
}

describe("drift — computeDrift", () => {
  it("reports an above-threshold rise with a positive signed percentage", () => {
    const rows = computeDrift([quote("a", 31)], ["a"], 25);
    assert.deepEqual(slugs(rows), ["a"]);
    assert.equal(rows[0]!.driftPct, 31);
    assert.equal(rows[0]!.rightNowMwh, 162.14);
    assert.equal(rows[0]!.typicalMwh, 97.08);
  });

  it("reports a below-threshold drop with a negative signed percentage", () => {
    const rows = computeDrift([quote("a", -28)], ["a"], 25);
    assert.deepEqual(slugs(rows), ["a"]);
    assert.ok(Math.abs(rows[0]!.driftPct + 28) < 1e-9);
    assert.equal(formatDriftPct(rows[0]!.driftPct), "\u221228%");
  });

  it("a value exactly at the threshold is not drift", () => {
    assert.deepEqual(computeDrift([quote("a", 25)], ["a"], 25), []);
    assert.deepEqual(computeDrift([quote("a", -25)], ["a"], 25), []);
  });

  it("a value just above the threshold drifts, just below does not", () => {
    assert.equal(computeDrift([quote("a", 25.1)], ["a"], 25).length, 1);
    assert.deepEqual(computeDrift([quote("a", 24.9)], ["a"], 25), []);
  });

  it("uses the published percentage, not right-now divided by typical", () => {
    assert.deepEqual(computeDrift([quote("a", 9)], ["a"], 25), []);
    assert.equal(computeDrift([quote("a", -94)], ["a"], 25)[0]!.driftPct, -94);
  });

  it("models without a usable published trend are skipped", () => {
    assert.deepEqual(computeDrift([quote("a", null)], ["a"], 25), []);
    assert.deepEqual(computeDrift([quote("a", Number.NaN)], ["a"], 25), []);
  });

  it("a trend published as in line never drifts", () => {
    const inline = { ...quote("a", null), trend: { pct: 3, direction: "inline" as const } };
    assert.deepEqual(computeDrift([inline], ["a"], 0), []);
  });

  it("missing energies do not hide a published trend", () => {
    const rows = computeDrift([{ ...quote("a", 40), rightNowMwh: null, typicalMwh: null }], ["a"], 25);
    assert.equal(rows[0]!.driftPct, 40);
  });

  it("non-watched models are ignored even when they drift", () => {
    const quotes = [quote("watched", 100), quote("other", -90)];
    const rows = computeDrift(quotes, ["watched"], 25);
    assert.deepEqual(slugs(rows), ["watched"]);
  });

  it("duplicate watched slugs and duplicate quotes produce one row", () => {
    const rows = computeDrift([quote("a", 100), quote("a", 100)], ["a", "a"], 25);
    assert.deepEqual(slugs(rows), ["a"]);
  });

  it("rows sort deterministically by slug", () => {
    const quotes = [quote("zeta", 100), quote("alpha", 100)];
    assert.deepEqual(slugs(computeDrift(quotes, ["zeta", "alpha"], 25)), ["alpha", "zeta"]);
  });

  it("carries displayName and capturedAt from the quote", () => {
    const rows = computeDrift([quote("a", 100, "Model A", "2026-02-02T00:00:00.000Z")], ["a"], 25);
    assert.equal(rows[0]!.displayName, "Model A");
    assert.equal(rows[0]!.capturedAt, "2026-02-02T00:00:00.000Z");
  });

  it("an empty watched list produces nothing", () => {
    assert.deepEqual(computeDrift([quote("a", 100)], [], 25), []);
  });

  it("both directions drift at once", () => {
    const quotes = [quote("up", 100), quote("down", -50)];
    const rows = computeDrift(quotes, ["up", "down"], 25);
    assert.deepEqual(slugs(rows), ["down", "up"]);
    assert.equal(rows[0]!.driftPct, -50);
    assert.equal(rows[1]!.driftPct, 100);
  });

  it("watched slug matching is exact, not a prefix match", () => {
    assert.deepEqual(computeDrift([quote("ab", 100)], ["a"], 25), []);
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
    assert.equal(computeDrift([quote("a", 0.5)], ["a"], 0).length, 1);
    assert.deepEqual(computeDrift([quote("a", 0)], ["a"], 0), []);
  });

  it("a custom positive threshold is preserved and used", () => {
    assert.equal(normalizeDriftThresholdPct(50), 50);
    assert.deepEqual(computeDrift([quote("a", 50)], ["a"], 50), []);
    assert.equal(computeDrift([quote("a", 60)], ["a"], 50).length, 1);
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
