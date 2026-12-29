import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { evalRetryAllowed, evalSuiteDue, isEvalSuiteList, parseEvalSuite, withEvals } from "../src/core/evals";
import type { ModelQuote, Snapshot } from "../src/core/types";

const FETCHED_AT = "2026-12-29T01:20:00.000Z";
const GPQA_URL = "https://example.test/board?view=performance&benchmark=gpqa_standalone";
const TAU2_URL = "https://example.test/board?view=performance&benchmark=tau2";

function fixture(name: string): string {
  return fs.readFileSync(path.resolve(__dirname, "..", "..", "test", "fixtures", name), "utf8");
}

function suites() {
  return [parseEvalSuite(fixture("evals-gpqa.html"), GPQA_URL, FETCHED_AT)!, parseEvalSuite(fixture("evals-tau2.html"), TAU2_URL, FETCHED_AT)!];
}

function snapshot(...slugs: string[]): Snapshot {
  const quotes = slugs.map(
    (slug): ModelQuote => ({
      displayName: slug,
      slug,
      isPreview: false,
      contextBand: null,
      cachePct: null,
      rightNowMwh: null,
      typicalMwh: 5,
      trend: null,
      bands: [],
      capturedAt: FETCHED_AT,
    }),
  );
  return { quotes, fetchedAt: FETCHED_AT, sourceUrl: "https://example.test/board" };
}

describe("Neuralwatt evals", () => {
  it("gives a model its result from every suite that tested it", () => {
    const { quotes } = withEvals(snapshot("deepseek-v4.1-flash"), suites());
    assert.deepEqual(
      quotes[0].evals!.map((e) => [e.suite, e.accuracyPct]),
      [["GPQA Diamond (one pass)", 92.4], ["tau2-bench airline", 78]],
    );
  });

  it("carries the confidence range, test period, and source", () => {
    const { quotes } = withEvals(snapshot("glm-5.3"), suites());
    assert.deepEqual(quotes[0].evals, [
      {
        suite: "tau2-bench airline",
        accuracyPct: 80.7,
        ci95: { low: 70.7, high: 90 },
        period: "Week of 2026-12-21",
        source: { url: TAU2_URL, fetchedAt: FETCHED_AT },
      },
    ]);
  });

  it("never lends a result to a different model id", () => {
    const { quotes } = withEvals(snapshot("deepseek-v4.1-flash-speed", "qwen4-35b"), suites());
    assert.deepEqual(quotes.map((q) => q.evals), [[], []]);
  });

  it("rejects a page showing a different suite than the one requested", () => {
    assert.equal(parseEvalSuite(fixture("evals-gpqa.html"), TAU2_URL, FETCHED_AT), null);
  });

  it("rejects a page without eval results", () => {
    assert.equal(parseEvalSuite("<html><body></body></html>", TAU2_URL, FETCHED_AT), null);
  });

  it("is due when never fetched and then once a day", () => {
    assert.equal(evalSuiteDue([], TAU2_URL, new Date(FETCHED_AT)), true);
    assert.equal(evalSuiteDue(suites(), TAU2_URL, new Date("2026-12-30T01:19:00.000Z")), false);
    assert.equal(evalSuiteDue(suites(), TAU2_URL, new Date("2026-12-30T01:20:00.000Z")), true);
  });

  it("spaces out retries after a failed attempt by an hour", () => {
    const attempted = Date.parse(FETCHED_AT);
    assert.equal(evalRetryAllowed(undefined, new Date(FETCHED_AT)), true);
    assert.equal(evalRetryAllowed(attempted, new Date("2026-12-29T02:19:00.000Z")), false);
    assert.equal(evalRetryAllowed(attempted, new Date("2026-12-29T02:20:00.000Z")), true);
  });

  it("accepts only well-formed persisted suites", () => {
    assert.ok(isEvalSuiteList(JSON.parse(JSON.stringify(suites()))));
    assert.ok(!isEvalSuiteList(null));
    assert.ok(!isEvalSuiteList([{ ...suites()[0], results: [null] }]));
  });
});
