import { parse, HTMLElement } from "node-html-parser";
import { ModelQuote, Snapshot, ParseError, TrendInfo, Sparkline48h, SparklineDirection, SparklinePoint } from "./types";
import { isContextBandText } from "./cardFormat";
import { toSlug } from "./registry";
import { normalizeMwh } from "./energy";
import { unknownBands } from "./energyMatrix";

/*
 * Parser probes tables by thead content, not class hashes.
 * Board: thead contains "48h trend" and "Right now"
 * Every cell null-safe; 0 tables/0 rows -> ParseError.
 */

function cleanText(el: HTMLElement | null | undefined): string {
  if (!el) return "";
  return el.text.trim();
}

function findBoardTable(root: HTMLElement): HTMLElement | null {
  const tables = root.querySelectorAll("table");
  for (const table of tables) {
    const header = table.querySelector("thead") ?? table.querySelector("tr");
    const headerText = header ? header.text.toLowerCase() : "";
    if (headerText.includes("48h trend") || (headerText.includes("right now") && headerText.includes("7-day"))) return table;
  }
  return null;
}

function parseTrend(ariaLabel: string | null | undefined): TrendInfo | null {
  if (!ariaLabel) return null;
  const m = ariaLabel.match(/(\d+)%\s*(in line|above|below)/i);
  if (!m) return null;
  const pct = parseInt(m[1], 10);
  const dirRaw = m[2].toLowerCase();
  let direction: TrendInfo["direction"];
  if (dirRaw.includes("in line")) direction = "inline";
  else if (dirRaw.includes("above")) direction = "above";
  else if (dirRaw.includes("below")) direction = "below";
  else return null;
  return { pct, direction };
}

function parseCachePct(tdText: string): number | null {
  const m = tdText.match(/(\d+)%\s*cache/i);
  return m ? parseInt(m[1], 10) : null;
}

function parseContextBand(tdTextSmall: string | null): string | null {
  if (!tdTextSmall) return null;
  const t = tdTextSmall.trim();
  if (!t) return null;
  // context band looks like "16k–64k" or "1k–4k" — just return first token before any span
  // The div.text-[10px] contains e.g. "16k–64k · 88% cache" — first part is the band
  // We normalize dashes
  const band = t
    .split("·")
    .map((segment) => segment.trim().split(/\s+/)[0] ?? "")
    .find((token) => isContextBandText(token));
  if (!band) return null;
  return band.replace(/–/g, "-").replace(/—/g, "-");
}

function isPreviewCell(cell: HTMLElement): boolean {
  // Prefer the semantic title: anchor whose title contains "is in preview"
  const anchors = cell.querySelectorAll("a[title]");
  for (const a of anchors) {
    const t = a.getAttribute("title") ?? "";
    if (t.toLowerCase().includes("is in preview")) return true;
  }
  // Fallback: class hash probe
  return !!cell.querySelector("a[class*='bg-amber']") || cell.innerHTML.includes("bg-amber");
}

function extractSparkline(td: HTMLElement): Sparkline48h | null {
  const svg = td.querySelector("svg");
  if (!svg) return null;
  const polyline = svg.querySelector("polyline[points]");
  if (!polyline) return null;
  const rawPoints = polyline.getAttribute("points") ?? "";
  const points: SparklinePoint[] = [];
  for (const token of rawPoints.split(/\s+/)) {
    if (!token) continue; // trailing space in fixture yields an empty token
    const m = token.match(/^(-?[\d.]+),(-?[\d.]+)$/);
    if (!m) continue; // garbage tokens skipped
    const x = parseFloat(m[1]);
    const y = parseFloat(m[2]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    points.push({ x, y });
  }
  if (points.length < 2) return null;

  let refY: number | null = null;
  const line = svg.querySelector("line");
  if (line) {
    const y1 = parseFloat(line.getAttribute("y1") ?? "");
    if (Number.isFinite(y1)) refY = y1;
  }

  const svgClass = svg.getAttribute("class") ?? "";
  let direction: SparklineDirection = "neutral";
  if (/\b(text-emerald-500|nw-spark-cheaper)\b/.test(svgClass)) direction = "below";
  else if (/\b(text-rose-500|nw-spark-pricier)\b/.test(svgClass)) direction = "above";

  let maxMwh: number | null = null;
  let minMwh: number | null = null;
  const labelDiv = td.querySelector("div.flex.flex-col");
  if (labelDiv) {
    const spans = labelDiv.querySelectorAll("span");
    if (spans.length >= 2) {
      // Top span = max, bottom span = min; BOTH required else both stay null.
      maxMwh = normalizeMwh(cleanText(spans[0]));
      minMwh = normalizeMwh(cleanText(spans[1]));
    }
  }

  return { points, refY, direction, maxMwh, minMwh };
}

function familyHeaderName(row: HTMLElement): string | null {
  const cell = row.querySelector("td[colspan]");
  const nameEl = cell?.querySelector("span.font-semibold") ?? cell?.querySelector("span");
  const name = nameEl ? cleanText(nameEl) : "";
  return name || null;
}

interface FamilyRowIdentity {
  displayName: string;
  slug: string;
  isModel: boolean;
}

function familyRowIdentity(firstCell: HTMLElement, family: string, familyModelIndex: number): FamilyRowIdentity | null {
  const nameDiv = firstCell.querySelector("div.font-medium");
  if (!nameDiv) return null;
  const link = nameDiv.querySelector("a");
  const linkText = link ? cleanText(link).replace(/^↳\s*/, "") : "";
  const titleSlug = nameDiv.getAttribute("title")?.trim();
  if (titleSlug) {
    const displayName = familyModelIndex === 0 || !linkText ? family : `${family} ${linkText}`;
    return { displayName, slug: titleSlug, isModel: true };
  }
  if (!linkText) return null;
  const tag = firstCell.querySelector(".nw-tag");
  const tagText = tag ? cleanText(tag) : "";
  return { displayName: `${family} · ${tagText || linkText}`, slug: linkText, isModel: false };
}

function extractBoardRows(board: HTMLElement): Map<string, Partial<ModelQuote>> {
  const tbody = board.querySelector("tbody");
  const container = tbody ?? board;
  let rows = container.querySelectorAll("tr");
  // If theadless fallback: first row was header, so drop it if we fell back via tr detection
  const thead = board.querySelector("thead");
  if (!thead && rows.length > 0) {
    // first row looked like header -> drop it
    const firstText = rows[0].text.toLowerCase();
    if (firstText.includes("model") && firstText.includes("right now")) {
      rows = rows.slice(1) as unknown as HTMLElement[];
    }
  } else if (thead) {
    // normal: tbody rows exclude thead; but query on tbody already excludes it.
    // If we queried board directly (no tbody), first row is header - but we used tbody so it's fine.
  }

  const map = new Map<string, Partial<ModelQuote>>();

  let family: string | null = null;
  let familyModelIndex = 0;

  for (const row of rows) {
    const cells = row.querySelectorAll("td");
    if (cells.length < 2) {
      const header = familyHeaderName(row);
      if (header) {
        family = header;
        familyModelIndex = 0;
      }
      continue;
    }
    // name = td[0] div.font-medium[title] @title else text
    const firstCell = cells[0];
    const identity = family ? familyRowIdentity(firstCell, family, familyModelIndex) : null;
    let displayName = "";
    let explicitSlug: string | null = null;
    if (identity) {
      displayName = identity.displayName;
      explicitSlug = identity.slug;
      if (identity.isModel) familyModelIndex++;
    } else {
      const nameEl = firstCell.querySelector("div.font-medium[title]") ?? firstCell.querySelector("div[title]");
      if (nameEl) {
        const titleAttr = nameEl.getAttribute("title");
        displayName = (titleAttr ?? cleanText(nameEl)).trim();
      } else {
        // fallback: first div text
        const fallback = firstCell.querySelector("div");
        displayName = cleanText(fallback ?? firstCell);
      }
    }
    if (!displayName) continue;

    const isPreview = isPreviewCell(firstCell);

    // contextBand + cachePct
    // context band is in div.text-[10px].font-mono-data
    let contextBand: string | null = null;
    let cachePct: number | null = null;
    const smallDiv = firstCell.querySelector("div.text-\\[10px\\]") ?? firstCell.querySelector("div.font-mono-data");
    if (smallDiv) {
      contextBand = parseContextBand(cleanText(smallDiv));
      cachePct = parseCachePct(cleanText(smallDiv));
    } else {
      // fallback: parse from cell text directly
      const cellText = cleanText(firstCell);
      cachePct = parseCachePct(cellText);
      // try to find band pattern like "16k–64k"
      const bandM = cellText.match(/(\d+k?[–-]\d+k?)/);
      if (bandM) contextBand = bandM[1].replace(/\u2013/g, "-").replace(/\u2014/g, "-");
    }

    // rightNow = td[1] span.num  ; typical = td[2] span.num
    let rightNowMwh: number | null = null;
    let typicalMwh: number | null = null;
    if (cells.length >= 2) {
      const rnSpan = cells[1].querySelector("span.num") ?? cells[1].querySelector("span");
      const rnText = rnSpan ? cleanText(rnSpan) : cleanText(cells[1]);
      rightNowMwh = normalizeMwh(rnText);
    }
    if (cells.length >= 3) {
      const typSpan = cells[2].querySelector("span.num") ?? cells[2].querySelector("span");
      const typText = typSpan ? cleanText(typSpan) : cleanText(cells[2]);
      typicalMwh = normalizeMwh(typText);
    }

    // trend = td[3] div[role=img] @aria-label
    let trend: TrendInfo | null = null;
    if (cells.length >= 4) {
      const trendDiv = cells[3].querySelector("div[role='img']") ?? cells[3].querySelector("div[aria-label]") ?? cells[3].querySelector("[aria-label]");
      const aria = trendDiv?.getAttribute("aria-label") ?? null;
      trend = parseTrend(aria ?? undefined);
      if (!trend) {
        // fallback: parse from cell text if aria missing
        const tText = cleanText(cells[3]);
        const m = tText.match(/(\d+)%\s*(in line|above|below)/i);
        if (m) {
          const dirRaw = m[2].toLowerCase();
          const dir = dirRaw.includes("in line") ? "inline" : dirRaw.includes("above") ? "above" : "below";
          trend = { pct: parseInt(m[1], 10), direction: dir as TrendInfo["direction"] };
        }
      }
    }

    const slug = explicitSlug ?? toSlug(displayName);

    let sparkline: Sparkline48h | null = null;
    if (cells.length >= 5) sparkline = extractSparkline(cells[4]);

    map.set(slug, {
      displayName,
      slug,
      family,
      isPreview,
      contextBand,
      cachePct,
      rightNowMwh,
      typicalMwh,
      trend,
      sparkline,
    });
  }

  return map;
}

export function parseSnapshot(html: string, sourceUrl: string, fetchedAt?: string): Snapshot {
  const root = parse(html);

  const board = findBoardTable(root);
  if (!board) {
    throw new ParseError("Could not find the board table");
  }

  const boardMap = extractBoardRows(board);

  if (boardMap.size === 0) {
    throw new ParseError("No model rows found in board table");
  }

  const quotes: ModelQuote[] = [];
  const at = fetchedAt ?? new Date().toISOString();

  for (const [slug, partial] of boardMap) {
    const quote: ModelQuote = {
      displayName: partial.displayName!,
      slug,
      isPreview: partial.isPreview ?? false,
      contextBand: partial.contextBand ?? null,
      cachePct: partial.cachePct ?? null,
      rightNowMwh: partial.rightNowMwh ?? null,
      typicalMwh: partial.typicalMwh ?? null,
      trend: partial.trend ?? null,
      sparkline: partial.sparkline ?? null,
      family: partial.family ?? null,
      bands: unknownBands(),
      capturedAt: at,
    };
    quotes.push(quote);
  }

  quotes.sort((a, b) => a.displayName.localeCompare(b.displayName));

  return {
    quotes,
    fetchedAt: at,
    sourceUrl,
  };
}
