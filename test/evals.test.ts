import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { evalRetryAllowed, evalSuiteDue, isEvalSuiteList, parseEvalSuite, withEvals } from "../src/core/evals";
import { parseNeuralwattModels } from "../src/core/flexCatalog";
import type { NeuralwattModelsDoc } from "../src/core/flexCatalog";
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

function catalogOf(models: Record<string, string>): NeuralwattModelsDoc {
  return parseNeuralwattModels({ object: "list", data: Object.entries(models).map(([id, model_id]) => ({ id, metadata: { model_id } })) })!;
}

describe("Neuralwatt evals", () => {
  it("gives a model its result from every suite that tested it", () => {
    const { quotes } = withEvals(snapshot("deepseek-v4.1-flash"), suites(), null);
    assert.deepEqual(
      quotes[0].evals!.map((e) => [e.suite, e.accuracyPct]),
      [["GPQA Diamond (one pass)", 92.4], ["tau2-bench airline", 78]],
    );
  });

  it("carries the confidence range, test period, and source", () => {
    const { quotes } = withEvals(snapshot("glm-5.3"), suites(), null);
    assert.deepEqual(quotes[0].evals, [
      {
        suite: "tau2-bench airline",
        accuracyPct: 80.7,
        ci95: { low: 70.7, high: 90 },
        period: "Week of 2026-12-21",
        measuredOn: null,
        source: { url: TAU2_URL, fetchedAt: FETCHED_AT },
      },
    ]);
  });

  it("falls back per suite to the base model when the catalog says a variant runs the same model", () => {
    const catalog = catalogOf({ "deepseek-v4.1-flash": "org/flash", "deepseek-v4.1-flash-speed": "org/flash" });
    const { quotes } = withEvals(snapshot("deepseek-v4.1-flash", "deepseek-v4.1-flash-speed"), suites(), catalog);
    assert.deepEqual(quotes[0].evals!.map((e) => e.measuredOn), [null, null]);
    assert.deepEqual(quotes[1].evals!.map((e) => [e.accuracyPct, e.measuredOn]), [[92.4, "deepseek-v4.1-flash"], [78, "deepseek-v4.1-flash"]]);
  });

  it("prefers a variant's own result over the base model's", () => {
    const catalog = catalogOf({ "qwen4-35b": "org/q", "qwen4-35b-fast": "org/q" });
    const { quotes } = withEvals(snapshot("qwen4-35b", "qwen4-35b-fast"), suites(), catalog);
    assert.deepEqual(quotes[1].evals!.map((e) => [e.suite, e.measuredOn]), [["tau2-bench airline", null]]);
  });

  it("falls back by name for a variant the catalog does not list", () => {
    const { quotes } = withEvals(snapshot("glm-5.3", "glm-5.3-eco-preview"), suites(), catalogOf({ "glm-5.3": "org/glm" }));
    assert.deepEqual(quotes[1].evals!.map((e) => [e.accuracyPct, e.measuredOn]), [[80.7, "glm-5.3"]]);
  });

  it("never borrows from a different model that shares a name prefix", () => {
    const listed = catalogOf({ "glm-5.3": "org/glm", "glm-5.3-flash": "org/glm-flash" });
    assert.deepEqual(withEvals(snapshot("glm-5.3", "glm-5.3-flash"), suites(), listed).quotes[1].evals, []);
    assert.deepEqual(withEvals(snapshot("glm-5.3", "glm-5.31"), suites(), catalogOf({})).quotes[1].evals, []);
  });

  it("does not guess at variants before the catalog has loaded", () => {
    assert.deepEqual(withEvals(snapshot("glm-5.3", "glm-5.3-flash"), suites(), null).quotes[1].evals, []);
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
