import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { energyMatrixDue, isEnergyMatrixDoc, parseEnergyMatrix, withMatrixBands } from "../src/core/energyMatrix";
import type { BandKey, ModelQuote, Snapshot } from "../src/core/types";

const FETCHED_AT = "2026-12-29T01:20:00.000Z";
const URL = "https://example.test/matrix";

function sample(): Record<string, unknown> {
  const file = path.resolve(__dirname, "..", "..", "test", "fixtures", "energy-matrix-sample.json");
  return JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
}

function quote(slug: string, displayName = slug): ModelQuote {
  return {
    displayName,
    slug,
    isPreview: false,
    contextBand: null,
    cachePct: null,
    rightNowMwh: null,
    typicalMwh: 5,
    trend: null,
    bands: [{ band: "0-256", mwh: 999, sharePct: 100 }],
    capturedAt: FETCHED_AT,
  };
}

function snapshot(...quotes: ModelQuote[]): Snapshot {
  return { quotes, fetchedAt: FETCHED_AT, sourceUrl: "https://example.test/board" };
}

function band(q: ModelQuote, key: BandKey) {
  return q.bands.find((b) => b.band === key)!;
}

describe("energy matrix bands", () => {
  it("gives the standard model and its Speed lane their own bands", () => {
    const doc = parseEnergyMatrix(sample(), URL, FETCHED_AT);
    const { quotes } = withMatrixBands(
      snapshot(quote("deepseek-v4.1-flash", "DeepSeek V4.1 Flash"), quote("deepseek-v4.1-flash-speed", "DeepSeek V4.1 Flash")),
      doc,
    );
    assert.equal(band(quotes[0], "0-256").mwh!.toFixed(2), "1.10");
    assert.equal(band(quotes[1], "0-256").mwh!.toFixed(2), "36.11");
    assert.equal(band(quotes[0], "256k-1M").mwh!.toFixed(2), "447.93");
  });

  it("reports each band's share of the model's requests", () => {
    const { quotes } = withMatrixBands(snapshot(quote("bison-1")), parseEnergyMatrix(sample(), URL, FETCHED_AT));
    assert.equal(band(quotes[0], "0-256").sharePct!.toFixed(1), "50.5");
    assert.equal(band(quotes[0], "1k-4k").sharePct!.toFixed(1), "38.0");
  });

  it("keeps an unpublished band unknown, never zero", () => {
    const { quotes } = withMatrixBands(snapshot(quote("bison-1")), parseEnergyMatrix(sample(), URL, FETCHED_AT));
    assert.equal(band(quotes[0], "256k-1M").mwh, null);
  });

  it("matches buckets by label, not by position", () => {
    const json = sample();
    for (const m of json.models as Array<{ buckets: unknown[] }>) m.buckets.reverse();
    const { quotes } = withMatrixBands(snapshot(quote("bison-1")), parseEnergyMatrix(json, URL, FETCHED_AT));
    assert.equal(band(quotes[0], "0-256").mwh!.toFixed(2), "3.02");
  });

  it("clears stale scraped bands when the model or the whole matrix is missing", () => {
    const missingModel = withMatrixBands(snapshot(quote("not-published")), parseEnergyMatrix(sample(), URL, FETCHED_AT));
    const missingDoc = withMatrixBands(snapshot(quote("bison-1")), null);
    for (const q of [missingModel.quotes[0], missingDoc.quotes[0]]) {
      assert.equal(q.bands.length, 7);
      assert.ok(q.bands.every((b) => b.mwh === null && b.sharePct === null));
      assert.equal(q.bandsSource, null);
    }
  });

  it("stamps joined quotes with the matrix endpoint and fetch time and leaves the input snapshot alone", () => {
    const input = snapshot(quote("bison-1"));
    const { quotes } = withMatrixBands(input, parseEnergyMatrix(sample(), URL, FETCHED_AT));
    assert.deepEqual(quotes[0].bandsSource, { url: URL, fetchedAt: FETCHED_AT });
    assert.equal(input.quotes[0].bands[0].mwh, 999);
  });

  it("rejects a schema version, unit, or shape it does not understand", () => {
    const measurement = sample().measurement as Record<string, unknown>;
    assert.equal(parseEnergyMatrix({ ...sample(), schema_version: 3 }, URL, FETCHED_AT), null);
    assert.equal(parseEnergyMatrix({ ...sample(), measurement: { ...measurement, unit: "J_per_request" } }, URL, FETCHED_AT), null);
    assert.equal(parseEnergyMatrix({ ...sample(), models: [] }, URL, FETCHED_AT), null);
    assert.equal(parseEnergyMatrix(null, URL, FETCHED_AT), null);
  });

  it("survives a round trip through persisted state", () => {
    const doc = parseEnergyMatrix(sample(), URL, FETCHED_AT);
    assert.ok(isEnergyMatrixDoc(JSON.parse(JSON.stringify(doc))));
    assert.ok(!isEnergyMatrixDoc(null));
    assert.ok(!isEnergyMatrixDoc({ ...doc, models: [{ id: "bison-1", bands: [null] }] }));
    assert.ok(!isEnergyMatrixDoc({ source: { url: URL, fetchedAt: FETCHED_AT }, models: [{ id: "bison-1" }] }));
  });

  it("is due when absent and then at most hourly", () => {
    const doc = parseEnergyMatrix(sample(), URL, FETCHED_AT);
    assert.equal(energyMatrixDue(null, new Date(FETCHED_AT)), true);
    assert.equal(energyMatrixDue(doc, new Date("2026-12-29T02:19:00.000Z")), false);
    assert.equal(energyMatrixDue(doc, new Date("2026-12-29T02:20:00.000Z")), true);
  });
});
