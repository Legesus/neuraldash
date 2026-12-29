import { parse } from "node-html-parser";
import type { HTMLElement } from "node-html-parser";
import type { NeuralwattModelsDoc } from "./flexCatalog";
import type { DocumentSource, ModelEval, ModelQuote, Snapshot } from "./types";

const REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;
const RETRY_INTERVAL_MS = 60 * 60 * 1000;

export interface EvalResult {
  modelId: string;
  accuracyPct: number;
  ci95: { low: number; high: number } | null;
  period: string | null;
}

export interface EvalSuite {
  label: string;
  source: DocumentSource;
  results: EvalResult[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isPercent(value: unknown): value is number {
  return typeof value === "number" && value >= 0 && value <= 100;
}

function textOf(el: HTMLElement | null): string {
  return el ? el.text.replace(/\s+/g, " ").trim() : "";
}

function parseResult(body: HTMLElement): EvalResult | null {
  const modelId = body.getAttribute("data-benchmark-model")?.trim();
  const accuracyText = textOf(body.querySelector('td[data-label="Accuracy"]'));
  const accuracy = accuracyText.match(/^(\d+(?:\.\d+)?)%/);
  if (!modelId || !accuracy || !isPercent(Number(accuracy[1]))) return null;
  const range = accuracyText.match(/95% CI (\d+(?:\.\d+)?)\s*[\u2013-]\s*(\d+(?:\.\d+)?)%/);
  const period = textOf(body.querySelector("td small"));
  return {
    modelId,
    accuracyPct: Number(accuracy[1]),
    ci95: range ? { low: Number(range[1]), high: Number(range[2]) } : null,
    period: /\d{4}-\d{2}-\d{2}/.test(period) ? period : null,
  };
}

export function parseEvalSuite(html: string, url: string, fetchedAt: string): EvalSuite | null {
  const root = parse(html);
  const activeSuite = root.querySelectorAll("[data-benchmark-suite]").find((el) => el.getAttribute("aria-current") === "page");
  const label = textOf(activeSuite ?? null);
  if (!activeSuite || !label) return null;
  if (activeSuite.getAttribute("data-benchmark-suite") !== new URL(url).searchParams.get("benchmark")) return null;
  const results = root
    .querySelectorAll("[data-benchmark-model]")
    .map(parseResult)
    .filter((r): r is EvalResult => r !== null);
  return results.length > 0 ? { label, source: { url, fetchedAt }, results } : null;
}

function catalogModelIds(catalog: NeuralwattModelsDoc): Map<string, string> {
  const modelIds = new Map<string, string>();
  for (const entry of catalog.data as readonly unknown[]) {
    if (!isRecord(entry) || typeof entry.id !== "string" || !isRecord(entry.metadata)) continue;
    if (typeof entry.metadata.model_id === "string") modelIds.set(entry.id, entry.metadata.model_id);
  }
  return modelIds;
}

function baseQuotes(slug: string, quotes: readonly ModelQuote[], modelIds: ReadonlyMap<string, string>): ModelQuote[] {
  const ownModelId = modelIds.get(slug);
  return quotes
    .filter((q) => slug.startsWith(`${q.slug}-`))
    .filter((q) => ownModelId === undefined || modelIds.get(q.slug) === ownModelId)
    .sort((a, b) => b.slug.length - a.slug.length);
}

export function withEvals(snapshot: Snapshot, suites: readonly EvalSuite[], catalog: NeuralwattModelsDoc | null): Snapshot {
  const modelIds = catalog ? catalogModelIds(catalog) : null;
  const evalsFor = (quote: ModelQuote): ModelEval[] => {
    const candidates = [quote, ...(modelIds ? baseQuotes(quote.slug, snapshot.quotes, modelIds) : [])];
    return suites.flatMap((suite) => {
      const tested = candidates.find((q) => suite.results.some((r) => r.modelId === q.slug));
      const result = suite.results.find((r) => r.modelId === tested?.slug);
      if (!tested || !result) return [];
      const { accuracyPct, ci95, period } = result;
      return [{ suite: suite.label, accuracyPct, ci95, period, measuredOn: tested === quote ? null : tested.displayName, source: suite.source }];
    });
  };
  return { ...snapshot, quotes: snapshot.quotes.map((quote) => ({ ...quote, evals: evalsFor(quote) })) };
}

export function evalSuiteDue(suites: readonly EvalSuite[], url: string, now: Date): boolean {
  const suite = suites.find((s) => s.source.url === url);
  if (!suite) return true;
  const age = now.getTime() - Date.parse(suite.source.fetchedAt);
  return !(age >= 0 && age < REFRESH_INTERVAL_MS);
}

export function evalRetryAllowed(lastAttemptMs: number | undefined, now: Date): boolean {
  if (lastAttemptMs === undefined) return true;
  const age = now.getTime() - lastAttemptMs;
  return !(age >= 0 && age < RETRY_INTERVAL_MS);
}

function isEvalResult(value: unknown): value is EvalResult {
  if (!isRecord(value) || typeof value.modelId !== "string" || !isPercent(value.accuracyPct)) return false;
  if (value.period !== null && typeof value.period !== "string") return false;
  return value.ci95 === null || (isRecord(value.ci95) && isPercent(value.ci95.low) && isPercent(value.ci95.high));
}

export function isEvalSuiteList(value: unknown): value is EvalSuite[] {
  return (
    Array.isArray(value) &&
    value.every(
      (s) =>
        isRecord(s) &&
        typeof s.label === "string" &&
        isRecord(s.source) &&
        typeof s.source.url === "string" &&
        typeof s.source.fetchedAt === "string" &&
        Array.isArray(s.results) &&
        s.results.every(isEvalResult),
    )
  );
}
