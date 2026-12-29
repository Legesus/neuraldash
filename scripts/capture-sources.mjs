#!/usr/bin/env node
// Capture the live sources the board's display names come from, and show how
// each board row resolves through the display-name ladder.
// Usage: npm run compile && node scripts/capture-sources.mjs [id-substring]
// Raw bodies land in .scratch/sources/ (gitignored) for fixture work.
import * as fs from "fs";
import * as path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const outDir = path.join(root, "out", "src");
if (!fs.existsSync(outDir)) {
  console.error("Missing out/src: run `npm run compile` first.");
  process.exit(1);
}

const { NEURALWATT_URL } = require(path.join(outDir, "providers", "neuralwattProvider.js"));
const { NEURALWATT_MODELS_URL, NEURALWATT_MODELS_PAGE_URL, NEURALWATT_ENERGY_MATRIX_URL } = require(path.join(outDir, "providers", "neuralwattModelsProvider.js"));
const { MODELS_DEV_API_URL } = require(path.join(outDir, "providers", "modelsDevProvider.js"));
const { parseSnapshot } = require(path.join(outDir, "core", "parse.js"));
const { parseNeuralwattModels } = require(path.join(outDir, "core", "flexCatalog.js"));
const { parseFlexCatalogCards } = require(path.join(outDir, "core", "flexCatalogCards.js"));
const { transformModelsDevRegistry } = require(path.join(outDir, "core", "registryTransform.js"));
const { buildDisplayNameMap, applyDisplayNames } = require(path.join(outDir, "core", "displayNames.js"));

const saveDir = path.join(root, ".scratch", "sources");
fs.mkdirSync(saveDir, { recursive: true });

async function capture(url, file) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  const body = await res.text();
  fs.writeFileSync(path.join(saveDir, file), body);
  return body;
}

const [boardHtml, v1Raw, cardsHtml, modelsDevRaw] = await Promise.all([
  capture(NEURALWATT_URL, "board.html"),
  capture(NEURALWATT_MODELS_URL, "v1-models.json"),
  capture(NEURALWATT_MODELS_PAGE_URL, "models-page.html"),
  capture(MODELS_DEV_API_URL, "models-dev-api.json"),
  capture(NEURALWATT_ENERGY_MATRIX_URL, "energy-matrix.json"),
]);

const fetchedAt = new Date().toISOString();
const snapshot = parseSnapshot(boardHtml, NEURALWATT_URL, fetchedAt);
const v1 = parseNeuralwattModels(JSON.parse(v1Raw));
const cards = parseFlexCatalogCards(cardsHtml);
const registry = transformModelsDevRegistry(JSON.parse(modelsDevRaw), fetchedAt);

const v1Name = (id) => v1?.data?.find((e) => e.id === id)?.metadata?.display_name ?? null;
const registryName = (id) => registry?.models?.[id]?.name ?? null;
const cardName = (id) => {
  const card = cards?.cards?.find((c) => Array.isArray(c.ids) && c.ids.includes(id));
  return card ? (card.name ?? card.family ?? null) : null;
};

const filter = process.argv[2]?.toLowerCase() ?? "";
const rows = snapshot.quotes.filter((q) => q.slug.toLowerCase().includes(filter));
const displayed = applyDisplayNames(rows.map((quote) => ({ quote })), buildDisplayNameMap(v1, registry, cards));

const show = (x) => (x == null ? "-" : JSON.stringify(x));
console.log(`fetched ${fetchedAt}; raw bodies in ${path.relative(root, saveDir)}`);
console.log(`board rows: ${snapshot.quotes.length}, matching: ${rows.length}\n`);
rows.forEach((q, i) => {
  console.log(q.slug);
  console.log(`  board title : ${show(q.displayName)}`);
  console.log(`  rung 1 v1   : ${show(v1Name(q.slug))}`);
  console.log(`  rung 2 reg  : ${show(registryName(q.slug))}`);
  console.log(`  rung 3 card : ${show(cardName(q.slug))}`);
  console.log(`  displayed   : ${show(displayed[i].quote.displayName)}`);
});
