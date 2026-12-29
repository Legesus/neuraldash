#!/usr/bin/env node
// Render docs/preview.png from live Neuralwatt sources through the compiled
// frontend builders, so the README screenshot tracks the shipped UI.
// Usage: npm run compile && node scripts/render-preview.mjs
import * as fs from "fs";
import * as path from "path";
import { spawnSync } from "child_process";
import { createRequire } from "module";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const out = (p) => require(path.join(root, "out", "src", p));
if (!fs.existsSync(path.join(root, "out", "src"))) {
  console.error("Missing out/src: run `npm run compile` first.");
  process.exit(1);
}

const { NEURALWATT_URL } = out("providers/neuralwattProvider.js");
const { NEURALWATT_MODELS_URL, NEURALWATT_PERF_URL } = out("providers/neuralwattModelsProvider.js");
const { parseSnapshot } = out("core/parse.js");
const { parsePerfMetrics } = out("core/perfMetrics.js");
const { parseNeuralwattModels } = out("core/flexCatalog.js");
const { buildCapabilityMap, capabilityBadgesSuffix } = out("core/capabilities.js");
const { rankQuotes, sortValued, energySortKey, topRankedSlug } = out("core/ranking.js");
const { computeSeverityScale, basisToSvgUri } = out("core/color.js");
const { modelRowDescription } = out("core/rowView.js");
const { buildModelChartHtml } = out("core/chartPanel.js");
const { captureBoardState, changesSection, changesCount } = out("core/changes.js");
const { applyDisplayNames, buildDisplayNameMap } = out("core/displayNames.js");
const { computeDrift, formatDriftPct, DEFAULT_DRIFT_THRESHOLD_PCT } = out("core/drift.js");

const TARIFF = 10;
const ORDER = "bangForBuck";
const ROWS = 6;

async function get(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.text();
}

const [boardHtml, perfHtml, v1Raw] = await Promise.all([
  get(NEURALWATT_URL),
  get(NEURALWATT_PERF_URL),
  get(NEURALWATT_MODELS_URL),
]);
const fetchedAt = new Date().toISOString();
const snapshot = parseSnapshot(boardHtml, NEURALWATT_URL, fetchedAt);
const perfDoc = parsePerfMetrics(perfHtml);
const catalog = parseNeuralwattModels(JSON.parse(v1Raw));
const caps = buildCapabilityMap(catalog);
const names = buildDisplayNameMap(catalog, null, null);

const valued = sortValued(applyDisplayNames(rankQuotes(snapshot.quotes, null, TARIFF, "typical", perfDoc), names), ORDER);
const scale = computeSeverityScale(valued.map((v) => energySortKey(v)));
const bestSlug = topRankedSlug(valued, ORDER);
const shown = valued.slice(0, ROWS);
const pinned = shown[0];
const MIN_TREND_POINTS = 24;
const charted = shown.find((v) => (v.quote.sparkline?.points.length ?? 0) >= MIN_TREND_POINTS) ?? pinned;
const newest = valued[valued.length - 1];

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const iconSrc = (svg) => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
const dot = (v) => `<img class="sb-icon" src="${iconSrc(basisToSvgUri(energySortKey(v), scale, v.quote.slug === bestSlug ? "star" : "zap"))}">`;
const desc = (v) =>
  modelRowDescription(v.descriptionMwh, v.costPer1kUsd, v.quote.sparkline, v.quote.trend, {
    sortOrder: ORDER,
    perf: v.perf,
    bangForBuck: v.bangForBuck,
    badges: capabilityBadgesSuffix(caps.get(v.quote.slug) ?? null),
  });

const baseline = captureBoardState(valued.filter((v) => v !== newest).map((v) => v.quote), true, fetchedAt, null, null);
const current = captureBoardState(valued.map((v) => v.quote), true, fetchedAt, null, null);
const section = changesSection(current, baseline);
const watched = shown.slice(0, 3).map((v) => v.quote.slug);
const drift = computeDrift(snapshot.quotes, watched, DEFAULT_DRIFT_THRESHOLD_PCT);
const count = changesCount(section, drift);
const nameOf = new Map(valued.map((v) => [v.quote.slug, v.quote.displayName]));

const row = (cls, icon, label, description = "") =>
  `<div class="sb-row ${cls}">${icon}<span class="sb-label">${esc(label)}</span><span class="sb-desc">${esc(description)}</span></div>`;
const codicon = (glyph) => `<span class="ico">${glyph}</span>`;

const changeRows = [];
if (section && section.kind === "changes") {
  const since = new Date(baseline.capturedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  changeRows.push(row("sb-head", codicon('<svg viewBox="0 0 16 16" width="14" height="14"><path fill="none" stroke="#cccccc" stroke-width="1.2" d="M8 2a4 4 0 0 0-4 4v3l-1.5 2.5h11L12 9V6a4 4 0 0 0-4-4zM6.5 13.5a1.5 1.5 0 0 0 3 0"/></svg>'), `Changes since ${since} (${count})`));
  if (section.added.length) {
    changeRows.push(row("sb-l1", codicon("▾"), `Added (${section.added.length})`));
    for (const slug of section.added) changeRows.push(row("sb-l2", codicon("+"), nameOf.get(slug) ?? slug));
  }
  if (drift.length) {
    changeRows.push(row("sb-l1", codicon("▾"), `Drift (${drift.length})`));
    for (const d of drift) changeRows.push(row("sb-l2", codicon("∿"), nameOf.get(d.slug) ?? d.displayName, formatDriftPct(d.driftPct)));
  }
}

const boardRows = shown
  .map((v, i) => row(i === 0 ? "sb-sel" : "", dot(v), v.quote.displayName, desc(v)))
  .join("");

const chartHtml = buildModelChartHtml(charted, {
  fetchedAt,
  tariff: TARIFF,
  sourceUrl: NEURALWATT_URL,
  compact: true,
  flex: null,
  linkedSlug: null,
});
const chartBody = chartHtml.slice(chartHtml.indexOf("<body"), chartHtml.lastIndexOf("</body>") + 7).replace(/^<body[^>]*>/, "").replace(/<\/body>$/, "");
const chartStyle = (chartHtml.match(/<style>([\s\S]*?)<\/style>/) ?? ["", ""])[1];
const pd = pinned.perf;
const status = `${pinned.quote.displayName} · ${pd?.throughputToks ? Math.round(pd.throughputToks.p50) : "—"} tok/s · ${esc(modelRowDescription(pinned.descriptionMwh, null, null, null, { sortOrder: "lowestPrice" }).split(" · ")[0])} (Bang for Buck)`;

const page = `<!doctype html><html><head><meta charset="utf-8"><style>
:root{--vscode-font-family:"Segoe UI",system-ui,sans-serif;--vscode-editor-background:#1f1f1f;--vscode-foreground:#cccccc;--vscode-descriptionForeground:#9d9d9d;--vscode-editorWidget-border:#454545}
html,body{margin:0!important;padding:0!important;background:transparent!important}
body{font-family:var(--vscode-font-family);color:#ccc}
.frame{width:600px;display:flex;border:1px solid #2b2b2b;border-radius:8px;overflow:hidden;background:#181818}
.act{width:44px;background:#181818;border-right:1px solid #2b2b2b;display:flex;justify-content:center;align-items:flex-start;padding-top:12px}
.sb-bolt{position:relative;display:inline-block;font-size:20px;line-height:24px;color:#fff}.sb-badge{position:absolute;right:-10px;top:12px;line-height:14px;background:#0078d4;color:#fff;font-size:10px;border-radius:8px;padding:0 5px;font-weight:600}
.side{flex:1;min-width:0}
.title{display:flex;justify-content:space-between;padding:10px 14px;font-size:12px;font-weight:600}
.sec{padding:4px 10px;font-size:12px;font-weight:600;background:#1f1f1f;border-top:1px solid #2b2b2b}
.sb-row{display:flex;align-items:center;gap:6px;padding:0 10px;height:22px;font-size:13px;white-space:nowrap;overflow:hidden}
.sb-row.sb-sel{background:#04395e}.sb-row.sb-l1{padding-left:26px}.sb-row.sb-l2{padding-left:44px}
.sb-label{flex:none}.sb-icon{width:16px;height:16px;flex:none}.dot{width:8px;height:8px;border-radius:50%;flex:none}.ico{width:14px;text-align:center;color:#ccc;flex:none;font-size:12px}
.sb-desc{color:#9d9d9d;font-size:12px;overflow:hidden;text-overflow:ellipsis}
.chart{background:#1f1f1f;padding:8px 12px}
.status{background:#0078d4;color:#fff;font-size:12px;padding:4px 10px;display:flex;justify-content:space-between}
${chartStyle}
</style></head><body><div class="frame"><div class="act"><span class="sb-bolt"><svg viewBox="0 0 16 16" width="24" height="24"><path fill="#ffffff" d="M9.5 1 3.5 9.2h3.4L6 15l6.5-8.2H9.1L9.5 1z"/></svg>${count ? `<span class="sb-badge">${count}</span>` : ""}</span></div>
<div class="side"><div class="title"><span>NeuralDash</span><span>···</span></div>
<div class="sec">▾ Energy Board (Bang for Buck)</div>${changeRows.join("")}${boardRows}
<div class="sec">▾ 48h Trend <span style="font-weight:400;text-transform:none;color:#9d9d9d">${esc(charted.quote.displayName)}</span></div>
<div class="chart">${chartBody}</div>
<div class="status"><span><svg viewBox="0 0 16 16" width="12" height="12" style="vertical-align:-1px"><path fill="#ffffff" d="M9.5 1 3.5 9.2h3.4L6 15l6.5-8.2H9.1L9.5 1z"/></svg> ${esc(status)}</span><span>NeuralDash</span></div></div></div></body></html>`;

const htmlPath = path.join(root, ".scratch", "preview.html");
fs.mkdirSync(path.dirname(htmlPath), { recursive: true });
const measureScript = `<script>
const frame = document.querySelector(".frame").getBoundingClientRect();
document.documentElement.dataset.frameSize = Math.ceil(frame.right) + "," + Math.ceil(frame.bottom);
</script>`;
fs.writeFileSync(htmlPath, page + measureScript);

const browsers = [
  process.env.PREVIEW_BROWSER,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].filter((b) => b && fs.existsSync(b));
if (!browsers.length) {
  console.error(`No Chromium browser found; open ${htmlPath} and screenshot it, or set PREVIEW_BROWSER.`);
  process.exit(1);
}
const pngPath = path.join(root, "docs", "preview.png");
const browserArgs = [
  "--headless=new",
  "--disable-gpu",
  "--hide-scrollbars",
  "--no-first-run",
  `--user-data-dir=${path.join(root, ".scratch", "preview-profile")}`,
  "--force-device-scale-factor=2",
  "--default-background-color=00000000",
];
const pageUrl = `file:///${htmlPath.replace(/\\/g, "/")}`;
const measured = spawnSync(browsers[0], [...browserArgs, "--window-size=648,1400", "--dump-dom", pageUrl], { encoding: "utf8", timeout: 60000 });
const size = measured.stdout?.match(/data-frame-size="(\d+),(\d+)"/);
if (!size) {
  console.error("Could not measure the preview frame.");
  process.exit(1);
}
const shot = spawnSync(browsers[0], [
  ...browserArgs,
  `--window-size=${size[1]},${size[2]}`,
  `--screenshot=${pngPath}`,
  pageUrl,
], { stdio: "inherit", timeout: 60000 });
if (shot.status !== 0) process.exit(shot.status ?? 1);
console.log(`board ${snapshot.quotes.length} rows · pinned ${pinned.quote.slug} · changes ${count} · ${path.relative(root, pngPath)}`);
