import { parse } from "node-html-parser";
import type { HTMLElement } from "node-html-parser";
import type { DocumentSource, ModelEval, Snapshot } from "./types";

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

export function withEvals(snapshot: Snapshot, suites: readonly EvalSuite[]): Snapshot {
  const evalsFor = (slug: string): ModelEval[] =>
    suites.flatMap((suite) =>
      suite.results
        .filter((r) => r.modelId === slug)
        .map(({ accuracyPct, ci95, period }) => ({ suite: suite.label, accuracyPct, ci95, period, source: suite.source })),
    );
  return { ...snapshot, quotes: snapshot.quotes.map((quote) => ({ ...quote, evals: evalsFor(quote.slug) })) };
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
