import { BAND_KEYS } from "./types";
import type { BandEnergy, BandKey, DocumentSource, Snapshot } from "./types";

const SUPPORTED_SCHEMA_VERSION = 2;
const SUPPORTED_UNIT = "Wh_per_request";
const MWH_PER_WH = 1000;
const REFRESH_INTERVAL_MS = 60 * 60 * 1000;

export interface EnergyMatrixModel {
  id: string;
  bands: BandEnergy[];
}

export interface EnergyMatrixDoc {
  source: DocumentSource;
  models: EnergyMatrixModel[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function nonNegative(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function bandKeyFromLabel(label: unknown): BandKey | null {
  if (typeof label !== "string") return null;
  const normalized = label.replace(/\u2013/g, "-");
  return BAND_KEYS.find((key) => key === normalized) ?? null;
}

export function unknownBands(): BandEnergy[] {
  return BAND_KEYS.map((band) => ({ band, mwh: null, sharePct: null }));
}

function parseModel(raw: unknown): EnergyMatrixModel | null {
  if (!isRecord(raw) || typeof raw.id !== "string" || !raw.id || !Array.isArray(raw.buckets)) return null;
  const totalRequests = nonNegative(raw.requests);
  const bands = unknownBands();
  for (const bucket of raw.buckets) {
    if (!isRecord(bucket)) continue;
    const key = bandKeyFromLabel(bucket.label);
    const target = bands.find((b) => b.band === key);
    if (!target) continue;
    const wattHours = nonNegative(bucket.wh_per_request);
    const requests = nonNegative(bucket.requests);
    target.mwh = wattHours === null ? null : wattHours * MWH_PER_WH;
    target.sharePct = requests === null || !totalRequests ? null : (requests / totalRequests) * 100;
  }
  return { id: raw.id, bands };
}

export function parseEnergyMatrix(json: unknown, url: string, fetchedAt: string): EnergyMatrixDoc | null {
  if (!isRecord(json) || json.schema_version !== SUPPORTED_SCHEMA_VERSION) return null;
  if (!isRecord(json.measurement) || json.measurement.unit !== SUPPORTED_UNIT) return null;
  if (!Array.isArray(json.models)) return null;
  const models = json.models.map(parseModel).filter((m): m is EnergyMatrixModel => m !== null);
  return models.length > 0 ? { source: { url, fetchedAt }, models } : null;
}

export function withMatrixBands(snapshot: Snapshot, doc: EnergyMatrixDoc | null): Snapshot {
  const bandsById = new Map(doc?.models.map((m) => [m.id, m.bands]));
  return {
    ...snapshot,
    quotes: snapshot.quotes.map((quote) => {
      const bands = bandsById.get(quote.slug);
      return { ...quote, bands: bands ?? unknownBands(), bandsSource: bands && doc ? doc.source : null };
    }),
  };
}

export function energyMatrixDue(doc: EnergyMatrixDoc | null, now: Date): boolean {
  if (!doc) return true;
  const age = now.getTime() - Date.parse(doc.source.fetchedAt);
  return !(age >= 0 && age < REFRESH_INTERVAL_MS);
}

function isBandEnergy(value: unknown): value is BandEnergy {
  if (!isRecord(value) || !BAND_KEYS.some((key) => key === value.band)) return false;
  return [value.mwh, value.sharePct].every((n) => n === null || nonNegative(n) !== null);
}

export function isEnergyMatrixDoc(value: unknown): value is EnergyMatrixDoc {
  if (!isRecord(value) || !isRecord(value.source) || !Array.isArray(value.models)) return false;
  if (typeof value.source.url !== "string" || typeof value.source.fetchedAt !== "string") return false;
  return value.models.every((m) => isRecord(m) && typeof m.id === "string" && Array.isArray(m.bands) && m.bands.every(isBandEnergy));
}
