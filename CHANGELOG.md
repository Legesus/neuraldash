# Changelog

All notable changes to NeuralDash are documented here.

## 0.8.0 — 2026-12-29

- **Neuralwatt evals** — tooltips show Neuralwatt's published accuracy for GPQA Diamond (one pass), tau2-bench airline, and BBEH Mini, with the 95% range and test period, read from `https://portal.neuralwatt.com/energy-pricing?view=performance` (`&benchmark=gpqa_standalone`, `tau2`, `bbeh_mini`) at most once a day. A variant without its own result shows its base model's, marked "Measured on"; Flex rows show their base model's evals, labelled as such. Evals do not affect ranking.
- **Fix:** Drift now uses Neuralwatt's published "vs 7-day" percentage. It used to divide right-now energy (all request sizes) by typical energy (typical size only), which flagged some models wrongly.

## 0.7.6 — 2026-12-29

- **Fix:** request-size bands (in tooltips and `neuraldash.preferredBand`) now come from the documented JSON at `https://portal.neuralwatt.com/api/energy-pricing/matrix`, joined on model ID and fetched at most hourly. The pricing page's grid changed layout, which left most models without bands and gave one model its Speed lane's figures. Sizes Neuralwatt has not published stay unknown, and the tooltip names the endpoint and its age.
- **Tooltip:** prompt sizes are now a table of every size a model is used at, smallest to largest, instead of the top three with "+N more".

## 0.7.5 — 2026-12-12

What Changed, pinning, and capability badges:

- **Changes section** — "Changes since <time>" lists models Added to or Removed from the board, models that Joined or Left Flex, and price changes from `https://api.neuralwatt.com/v1/models`, diffed against an acknowledged baseline kept in extension storage. `NeuralDash: Mark all as seen` (section context menu) resets the baseline. Toggle with `neuraldash.changes.enabled`.
- **Drift** — your `myModel` and pinned models flag when right-now energy differs from 7-day typical by more than `neuraldash.changes.driftThresholdPct` (default 25%). Drift clears itself when energy returns within the threshold.
- **Activity-bar badge** — the NeuralDash icon shows the same count as the Changes section header.
- **Opt-in pop-ups** — `neuraldash.changes.notify` (off by default) shows at most one pop-up per poll about watched models, with Show and Mute for today.
- **Pinned models** — `Pin Model` / `Unpin Model` float models to the top of the Energy Board (`neuraldash.pinnedModels`).
- **Capability badges** — vision/tools/json/audio, context window, and effort badges in row descriptions and tooltips (`neuraldash.showCapabilityBadges`).
- **Copy Slug** row action.
- **Fix:** performance metrics from `https://portal.neuralwatt.com/energy-pricing?view=performance` parse again now that the page groups thousands (`1,013 tok/s`); previously the whole perf view failed to parse.

## 0.7.1 — 2026-11-13

README & registry presentation update:

- **Redesigned README** — centered hero icon & title, Open VSX / GitHub Release / MIT badges, `[!NOTE]` unofficial callout, emoji feature summary, table of contents, installation instructions, and live sidebar/48h-trend preview screenshot (`docs/preview.png`).

## 0.7.0 — 2026-11-13

Live throughput, TTFT, cache hit %, and 3-mode sorting on the Energy Board:

- **Performance metrics (`?view=performance`)** — parses per-model first-token latency (p50/p95), throughput (p50/p95 tok/s), 7d cache hit %, and Flex-tier dispatch wait (p50/p95) from `https://portal.neuralwatt.com/energy-pricing?view=performance`. Missing values render as `—`; Flex rows never fabricate throughput.
- **3-mode sort (`NeuralDash: Set Sort Order`)** — replaces the old sort commands with a QuickPick + board toolbar button for **Bang for Buck** (`throughput p50 ÷ energy`, default), **Fastest** (`throughput p50` desc, `TTFT p50` asc), and **Lowest Price** (`energy` asc, cost tiebreak), persisted in `globalState`.
- **Mode-aware TreeView & tooltips** — TreeView row descriptions lead with the active mode's primary metric; hover tooltips show the TTFT fast/mid/slow dot (`<300ms` green, `<1000ms` yellow, else orange), throughput `p50 · p95`, cache hit %, Bang for Buck ratio, and the active-mode `#1` badge (`Top Efficiency` / `Speed Leader` / `Lowest Cost`).
- **48h Trend Telemetry Bento & indicator tags** — sidebar 48h Trend view renders a compact KPI grid with average-relative color coding (energy & throughput) and right-side value indicator tags on the SVG charts.
- **Flex tier sorting, compact hover & 48h Trend** — Flex rows follow the active sort mode, match the compact hover table layout, and open in the 48h Trend view with energy and chart bounds scaled by the published `flex_discount_multiplier`.
- **Tracking alias resolution** — parses `data-family-pointers` alias links from `?view=performance` so tracking-alias Flex rows resolve to their linked backend model's energy, 48h chart, and performance metrics, showing `<alias> → <backend-slug>` in the 48h Trend header.
- **Status bar** — shows `neuraldash.myModel` when configured, or pins the `#1` model under the active sort mode as `⚡ <model> · <p50> tok/s · <energy> (<mode>)`.

## 0.6.0 — 2026-11-08

Thinking effort on hover cards, and a board fix for sub-milliwatt models:

- **Thinking line** — model and Flex hover cards state whether thinking is available, whether it is always on, on by default or off by default, the default effort, and the supported effort levels exactly as published. Read from `https://api.neuralwatt.com/v1/models` (`metadata.capabilities.reasoning`, `metadata.reasoning`), the document NeuralDash already fetches for Flex pricing, so there is no new request or setting. Flex rows use their own catalog entry, then their base model's. Models the catalog does not list show no line. `NeuralDash: Debug Tooltip` shows the same line.
- **Same-weights note** — a lane with thinking off (e.g. a fast lane) also shows the thinking of catalog entries that share its `metadata.huggingface_id`, when they agree: `Thinking · not available · same weights: on by default (high)`.
- **μWh energy** — `https://portal.neuralwatt.com/energy-pricing?view=energy` publishes very low-energy rows (an embedding model) in μWh, which NeuralDash did not parse, so those rows showed no energy. They now parse and rank, and values below 1 mWh display as μWh everywhere, with one unit per range.
- **No energy data section** — rows the board publishes no energy for move out of the ranked list into a collapsed section at the bottom.
- The Flex hover card is now built by a pure core function, tested the same way as the model card.

## 0.5.1 — 2026-11-07

Fixes for the redesigned Neuralwatt portal:

- **Board restored** — `/energy-pricing` now opens on a performance view by default, which left the board with no energy values. NeuralDash now fetches `https://portal.neuralwatt.com/energy-pricing?view=energy` explicitly.
- **/models card prices** — the portal's price footer changed to `$X in / $Y out per 1M tokens` with a separate cached-input row. The card parser (`https://portal.neuralwatt.com/models`) reads both the new and old layouts, so the Flex price fallback works again.

## 0.5.0 — 2026-10-29

Benchmarks, a sidebar chart, and redesigned hover cards:

- **Live benchmark scores** — rows are scored with the [Epoch Capabilities Index](https://epoch.ai/eci), read at most daily from Epoch AI's benchmark download (`https://epoch.ai/data/benchmark_data.zip`, `eci_scores.csv`, CC BY 4.0). Board models are matched by normalized slug, display name, then family; ambiguous or unknown models stay `no benchmark`, and fast/speed variants inherit their family score labelled `(family)`. Value ranking (score ÷ mWh) now works out of the box. Bundled and override scores still win per slug.
- **48h trend in the sidebar** — the chart moved from an editor tab to a `48h Trend` pane under the board. Clicking a model row (or the chart action / tooltip link) shows it there, and it re-renders on every board refresh. The chart is now an inline SVG with 7-day typical and 48h-average reference lines, hi/lo markers, per-point hover values and a low/median/high strip.
- **Redesigned model hover card** — headline energy with the board's trend badge, a compact energy table, a text sparkline linking to the chart, the top prompt-size bands ranked by traffic share, and an `Updated … · source` footer.
- **Flex card: Normal → Flex comparison** — per-token price table (input, output, cache read) and a charged-energy table (energy per request and cost per 1k requests), both computed from the `flex_discount_multiplier` in `https://api.neuralwatt.com/v1/models`, which per Neuralwatt's docs applies to token billing, pay-as-you-go energy and subscription allowance drawdown. Provenance collapsed to a single `Sources:` line; full detail stays in `NeuralDash: Debug Flex`.
- **Board markup fixes** — the energy board now groups models under family headers: rows are named from the header (`Kimi K3 Fast`, `DeepSeek V4 Flash · Speed lane`) and keyed by their real model id; the context band is read from any sub-line segment; 48h trend direction reads the new `nw-spark-cheaper` / `nw-spark-pricier` classes.
- Cost per 1k requests shows 2 decimals; flex token prices keep up to 4 so sub-cent prices don't round to zero.
- CI: gitleaks secret scan on push and pull requests.

## 0.4.17 — 2026-10-19

Board readability for brand-new and fast-lane models:

- **New models never render as raw slugs** — when a board entry is unknown to every fetched catalog (API display name, registry, `/models` cards), its slug is mechanically formatted for display (`clef-flash` → `Clef Flash`). No name table: real catalog names outrank the formatting the moment any document learns the id, and a scraped publisher title always wins.
- **Energy order follows the number shown** — the board sorted by 7-day typical energy while displaying live right-now energy, so fast/speed/flash lanes (whose live usage diverges hardest from typical) broke the cheapest→most-expensive trend. Energy ordering and severity colors now follow the displayed right-now value (typical as fallback); value ranking and best-value star stay on the typical basis so they don't reshuffle with intraday noise.
- Activity-bar title corrected to NeuralDash.

## 0.4.16 — 2026-09-18

Flex tiers now retrieve automatically from Neuralwatt's own catalog — zero hardcoded model data:

- **Live flex catalog** — flex membership, pricing, and preview status are enumerated on every board poll from `https://api.neuralwatt.com/v1/models` and the energy-pricing performance view (per-model flex lanes, preview chips). The old models.dev `-flex` slug heuristic is gone: retired models can no longer ghost in the section and newly flex-tagged models appear on the next fetch. models.dev remains as a metadata/pricing fallback only.
- **Per-row pricing provenance** — each flex row is priced by a labeled chain: exact `/v1/models` alias pricing → models.dev alias → standard × harvested flex multiplier (`0.65× derived`) → portal `/models` card prices (`portal-card`: input exact, output display-rounded) → "pricing TBD" with a stated reason. The multiplier itself is harvested from the documents, never a constant.
- **Preview models priced** — flex-capable preview models absent from the API (e.g. `deepseek-v4.1-flash`) show derived card pricing with an explicit provenance label instead of "pricing TBD".
- **Board display names restored** — Neuralwatt's board now ships raw model slugs in its HTML, so rows are joined against the fetched catalogs (API display name → registry → card) for proper names; slug-based actions (copy slug, chart, my-model) are unchanged.
- **`NeuralDash: Debug Flex`** — dumps the full per-row evidence chain (source documents, fetch times, prices, multiplier harvest) to an output channel.
- Consistent labels — every flex row carries the `(flex)` marker, sourced verbatim from Neuralwatt where available.
- A blocking test keeps model-name and multiplier literals out of the flex sources (`test/grepInvariant.test.ts`).

## 0.4.11 — 2026-09-07

Release hygiene:

- Added this `CHANGELOG.md`.
- README refreshed for the 0.4.x feature set (48h trend chart panel, tooltip actions, flex tiers).
- Design-scratch SVGs excluded from the packaged VSIX; local artifacts ignored.
- `NeuralDash: Debug Tooltip Markdown` hidden from the command palette (still callable by id for diagnostics).

## 0.4.10 — 2026-09-07

The 48h trend chart moved to a reliable surface:

- **`Open 48h chart`** — tooltip link + right-click command on model rows opens a chart panel (beside the editor) rendering the full 48h trend at 400×104, with right-now / typical / cost stats and trend coloring.
- TreeItem tooltips are now **text-only by design**: VS Code's hover renderer drops images (SVG blocked by policy; raster images silently dropped), so the dead image slot was removed in favor of the panel.
- Security hardening: the tooltip is *trusted* markdown, so model-derived fields (name, slug, context) are now HTML-escaped — a hostile model name can no longer inject markup into the hover. Command-link arguments force-encode parentheses so unusual slugs cannot break link destinations.

## 0.4.9 — 2026-09-04

- Fixed colored trend text: VS Code's hover sanitizer requires a trailing semicolon in `style` values (`color:#fb7185;`), otherwise the whole style is stripped and text renders uncolored.

## 0.4.8 — 2026-09-04

- Added the `NeuralDash: Debug Tooltip Markdown` diagnostic (output channel dump of the exact tooltip markdown — used to trace the hover-image investigation).

## 0.4.7 — 2026-09-04

- Tooltip chart switched from SVG to a **dependency-free PNG rasterizer** (`sparklinePng.ts`: 400×104 RGBA backing store, dotted reference line, trend-colored polyline, last-point dot — `node:zlib` only, no native modules). SVG retained as a fallback path for the chart panel.

## 0.4.6 — 2026-09-04

- Sticky tooltips + `Copy Slug` / `Open Pricing Page` footer extended to flex-tier rows (slugs from the models.dev registry).

## 0.4.5 — 2026-09-04

- **`Copy Slug`** button in model-row tooltips (copies the model slug, status-bar confirmation).
- **Sticky tooltips**: footer links flip VS Code's tree hover to interactive mode, so the tooltip can be moused into and read.

## 0.4.0 – 0.4.4 — 2026-09-04

- **48h trendline support**: the scraper now parses the live page's embedded 48h sparkline (polyline points, reference line, direction, min/max labels) into each model quote.
- Tooltip `48h trend` row: colored direction text + lo/hi range.
- Simplified row descriptions (value · cost · trend %; ranges live in the tooltip).
- Column widths, trend rows, and diagnostics iterated across 0.4.1–0.4.4.

## 0.3.0 — 2026-09-04

- Live `models.dev` registry fetch for flex-tier pricing (etag/304 support, cached stale-first, bundled fallback).
- README, packaging gate, release baseline.
