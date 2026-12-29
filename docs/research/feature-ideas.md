# NeuralDash Feature Ideas — Research, Critical Review & Roadmap

> **Scope:** Grounded in NeuralDash `v0.7.2` (`engines.vscode: ^1.85.0`, Open VSX + GitHub Releases distribution, Microsoft Marketplace listing currently held by automated scanner review) and bound by [`AGENTS.md`](../../AGENTS.md): **zero hardcoded Neuralwatt catalog facts**, **per-number endpoint + timestamp provenance**, **Marketplace scanner hygiene** (no `eval`/`new Function`/`vm`/`child_process`, no minification, fixed HTTPS endpoints, extension-storage-only writes, minimal runtime deps), **VS-Code-free `src/core/`**, and **two tooltip assembly paths** (`rowView.ts` + `flexHover.ts`).

---

## Executive Summary Table

| # | Feature Idea | Origin | Verdict | Priority | User Value | Distinctiveness | Effort | Key Risk / Blocker | Depends On |
|---|---|---|---|---|---|---|---|---|---|
| 1 | **Snapshot Diff ("What Changed") + Opt-in Alerts** | Proposed #1 | **Build** | **Top 1** | High | Very High | M | Toast fatigue if alerts default on (must follow VS Code Notification UX) | `CacheManager` / `Controller` |
| 2 | **Local Long-Term History (7d / 30d Trends)** | Proposed #2 | **Build** | **Top 2** | High | Very High | M | Must write to `globalStorageUri` (never `globalState`); needs retention cap | Shares poll hook with #1 |
| 3 | **Workload Estimator (Selection/File → Per-Band Energy)** | Proposed #4 | **Build** | **Top 3** | Med–High | Very High | S–M | Must use zero-dep heuristic + band-straddle disclosure (no `tiktoken`/WASM) | Existing `energyMatrix.ts` bands |
| 4 | **"Use This Model" OpenAI-Compatible Config Snippet** | Smaller | **Build** | Quick Win | High | High | S | Never hardcode slugs/efforts; read verbatim from `/v1/models` + `FlexEntry` | `thinking.ts`, `flexCatalog.ts` |
| 5 | **Drop Redundant `onView`/`onCommand` `activationEvents`** | Smaller | **Build** | Housekeeping | Low (perf/clean) | N/A | XS | None (`engines.vscode` is `^1.85.0`; implicit since `1.74.0`) | None |
| 6 | **Flex Tradeoff Card & 48h Hold-Bars Chart** | **New #1** | **Build** | Quick Win | Med–High | Very High | S | `flexHoldBars` is already parsed in `perfMetrics.ts` but unused in `chartPanel.ts` | `perfMetrics.ts`, `chartPanel.ts` |
| 7 | **Capability & Context-Window Board Filter** | **New #2** | **Build** | Next Wave | Med–High | High | S–M | Keep filter state visible in `treeView.description` so hidden rows aren't confusing | `capabilities.ts`, `thinking.ts` |
| 8 | **Export Board (Markdown / CSV / JSON) w/ Provenance** | Smaller | **Build** | Quick Win | Medium | Medium | S | Output to clipboard or untitled editor (no arbitrary FS writes) | `tree.getBoardData()` |
| 9 | **Prompt-Size Energy Scaling Curve (7-Band Chart)** | **New #3** | **Build** | Next Wave | Medium | Very High | S–M | Visual density in narrow sidebar webview | `energyMatrix.ts` `bands[]`, `chartPanel.ts` |
| 10 | **Same-Weights Lane Arbitrage Card** | **New #4** | **Build** | Next Wave | Medium | Very High | S | Must only group when `metadata.huggingface_id` matches verbatim | `thinking.ts` grouping seam |
| 11 | **Side-by-Side Compare Webview** | Smaller | **Build** | Backlog | Medium | Medium | M | Second webview surface (`WebviewPanel`) to maintain alongside sidebar | `chartPanel.ts` `findChartTarget` |
| 12 | **`contributes.walkthroughs` Onboarding** | Smaller | **Build** | Backlog | Low–Med | Low | S | Needs theme-aware SVGs; low urgency for power-user audience | `package.json` only |
| 13 | **CO₂ Estimate (User-Supplied `gCO2/kWh` Setting)** | Smaller | **Demote** | Backlog | Low–Med | Low | S | Must default disabled (`0`/`null`) — hardcoding grid intensity violates `AGENTS.md`; touches **both** tooltip paths | `energy.ts`, `rowView.ts`, `flexHover.ts` |
| 14 | **Optional Account Quota & Usage Pane (`/v1/quota`)** | **New #5** | **Defer** | Phase 2 | High (for users) | High | M–L | Breaks keyless simplicity if not strictly opt-in; SecretStorage + new endpoints warrant post-Marketplace-unblock timing | `vscode.SecretStorage` |
| 15 | **Language Model Tool (`vscode.lm.registerTool`)** | Proposed #3a | **Defer** | Don't Build Now | Med–High | High | M | Requires `engines.vscode ^1.95.0`; **broken/unsupported in Cursor, Windsurf, VSCodium** (core Open VSX audience) | Engine bump / MCP alternative |
| 16 | **`@neuraldash` Chat Participant (`chatParticipants`)** | Proposed #3b | **Kill** | **Don't Build** | Low | Low | M | **Deprecated by VS Code** and unsupported in the Copilot harness | N/A |

---

## A. Primary-Source Technical Verification

### 1. VS Code Language Model Tool API & Chat Participant API
* **Language Model Tool API (`vscode.lm.registerTool` + `contributes.languageModelTools`):**
  * **Minimum VS Code version:** Finalized as stable in **VS Code 1.95** (October 2024; previously proposed in 1.93–1.94). Docs: [Language Model Tool API](https://code.visualstudio.com/api/extension-guides/ai/tools), [Contribution Points](https://code.visualstudio.com/api/references/contribution-points), [Activation Events (`onLanguageModelTool`)](https://code.visualstudio.com/api/references/activation-events).
  * **Impact on NeuralDash:** `package.json` currently targets `"engines": { "vscode": "^1.85.0" }` and `@types/vscode: ^1.85.0`. Adopting `contributes.languageModelTools` requires bumping `engines.vscode` to `^1.95.0` (dropping 1.85–1.94 hosts).
  * **Works without Copilot?** In vanilla VS Code, users can now attach Bring-Your-Own-Key (BYOK) / custom OpenAI-compatible or local Ollama models to VS Code's native Chat picker without a paid Copilot subscription, though the native chat harness still ships via Microsoft's VS Code Chat/Copilot UI.
  * **Fork / Open VSX compatibility (critical for NeuralDash):**
    * **Cursor** does *not* natively support `vscode.lm.registerTool`; it routes agent tools through **MCP** (`mcp.json`) or its proprietary `cursor.mcp.registerServer` API.
    * **Windsurf** uses its own Cascade runtime and MCP rather than Microsoft's `vscode.lm` tool loop.
    * **VSCodium** strips Microsoft's proprietary Copilot marketplace hooks; users typically run Cline, Roo Code, or Continue with MCP servers.
    * Because NeuralDash is currently distributed exclusively via **Open VSX** and **GitHub Releases** (while the Microsoft Marketplace listing awaits manual review), building a VS-Code-only `vscode.lm` tool misses a large share of NeuralDash's actual users.
* **Chat Participant API (`vscode.chat.createChatParticipant` + `contributes.chatParticipants`):**
  * **Minimum VS Code version:** Stable in **VS Code 1.90** (May/June 2024).
  * **Deprecation status:** **Officially deprecated** in VS Code ([Chat participants (deprecated)](https://code.visualstudio.com/api/extension-guides/ai/chat), [Chat extensibility](https://code.visualstudio.com/api/extension-guides/chat)) and not supported in the Copilot harness. VS Code explicitly directs new integrations to **MCP servers/tools**, **Extension Tools (`languageModelTools`)**, or **Skills / Agent Plugins**. **Do not build `@neuraldash` as a Chat Participant.**

### 2. Storage Guidance: `globalStorageUri` vs `Memento` (`globalState`)
* Per [VS Code Common Capabilities — Storage](https://code.visualstudio.com/api/extension-capabilities/common-capabilities):
  * **`context.globalState` (`Memento`)** writes to VS Code's shared global SQLite `ItemTable`, is loaded into memory on activation, and is intended **only for small key-value flags and preferences** (e.g., `neuraldash.sortOrder`, alert mute flags). Avoid large payloads or growing histories. *(Note: `src/controller.ts:31-32` currently stores `neuraldash.eciDoc` and `neuraldash.perfDoc` in `globalState` — acceptable at current KB scale, though `globalStorageUri` is cleaner for any growing dataset.)*
  * **`context.globalStorageUri`** provides a dedicated local directory for larger caches, JSON/NDJSON logs, and databases. The extension must ensure the directory exists (`mkdir(..., { recursive: true })`), which `createVsCodeStorage` in `src/core/cache.ts:75-101` already handles for `cache.json`, `registry-cache.json`, and `flex-catalog-cache.json`. All new history/diff persistence belongs here.

### 3. Implicit Activation Events, Walkthroughs & Notifications UX
* **Implicit activation events:** Introduced in **VS Code 1.74.0** ([Activation Events Reference](https://code.visualstudio.com/api/references/activation-events)). VS Code automatically activates extensions for declared `commands`, `views`, `languages`, `customEditors`, and `authentication`. Because NeuralDash already requires `^1.85.0`, all 13 `onView:*` and `onCommand:*` lines in `package.json:29-43` are redundant and can be removed.
* **Walkthroughs (`contributes.walkthroughs`):** Stable since **VS Code 1.62 / 1.63** ([VS Code 1.62 Release Notes](https://code.visualstudio.com/updates/v1_62), [Contribution Points](https://code.visualstudio.com/api/references/contribution-points), [Walkthroughs UX Guidelines](https://code.visualstudio.com/api/ux-guidelines/walkthroughs)). Declarative JSON in `package.json` with `completionEvents` (e.g., `onView:neuralwatt.board`, `onCommand:neuraldash.setMyModel`) and theme-aware SVGs — zero runtime code needed.
* **Notifications UX Guidelines:** Per [VS Code UX Guidelines — Notifications](https://code.visualstudio.com/api/ux-guidelines/notifications): minimize notifications, show at most one at a time, never repeat or spam on background polls, always offer a **"Do not show again"** / mute action, and prefer in-view UI (e.g., a TreeView section or view badge) over toast popups.

### 4. Tokenizers Without a New Runtime Dependency
* Exact BPE tokenization in Node/VS Code requires either a Rust/WASM binding (`@dqbd/tiktoken`) or multi-megabyte pure-JS BPE merge tables (`gpt-tokenizer`). Adding either violates `AGENTS.md` Marketplace scanner hygiene (**minimal runtime dependencies**, zero opaque binaries) — and would *still* be inaccurate because Neuralwatt serves heterogeneous open-weight model families (each with its own BPE/SentencePiece vocabulary, not OpenAI's `o200k_base`).
* **Implication:** A zero-dep workload estimator **must** use a transparent heuristic (e.g., `Math.ceil(chars / 4)` for English prose, adjusted to ~`chars / 3.2` for code/punctuation-heavy or non-ASCII text, or reporting a `[low, high]` token range). Crucially, Neuralwatt's energy grid (`BAND_KEYS` in `src/core/types.ts:116-124`) uses **4× logarithmic buckets** (`0-256`, `256-1k`, `1k-4k`, `4k-16k`, `16k-64k`, `64k-256k`, `256k-1M`). A ±25% heuristic error lands in the exact same bucket most of the time, and when near a bucket edge, the estimator can explicitly display **both adjacent bands** and label the result `Estimate (~N tokens)`.

### 5. Neuralwatt Public Site & Documented API Surface
* **Anonymous / keyless endpoints (no account required):**
  * `GET https://api.neuralwatt.com/v1/models` — catalog, capabilities, reasoning effort, token pricing, `flex_discount_multiplier` (already fetched by `NeuralwattModelsProvider`).
  * `GET https://portal.neuralwatt.com/api/energy-pricing/matrix` — per-band energy by model, request counts, cache-hit ratios, the pay-as-you-go rate, and token-price comparisons. Documented at [Energy Methodology](https://docs.neuralwatt.com/energy-methodology); found 2026-12-29 and used by `src/core/energyMatrix.ts`.
  * `GET https://portal.neuralwatt.com/changelog.rss` — the 50 latest changelog entries with categories (not used yet).
  * **No public unauthenticated JSON API** was found for the right-now board figures, 48h sparklines, or performance metrics. Scraping `portal.neuralwatt.com/energy-pricing?view=energy`, `?view=performance`, and `/models` remains required for anonymous board telemetry.
* **Authenticated endpoints** (documented via [docs.neuralwatt.com](https://docs.neuralwatt.com) and ecosystem integrations using `NEURALWATT_API_KEY`):
  * `POST https://api.neuralwatt.com/v1/chat/completions` — returns a top-level `energy` object (`energy_joules`, `energy_kwh`, `avg_power_watts`, `duration_seconds`, `attribution_method`, `attribution_ratio`) or an SSE `: energy {...}` comment before `[DONE]`.
  * `GET https://api.neuralwatt.com/v1/quota` — account balance, subscription kWh allowance, and rate limits.
  * `GET https://api.neuralwatt.com/v1/usage/energy?start_date=YYYY-MM-DD&end_date=YYYY-MM-DD` — account-level energy usage and carbon estimation rows.
* **Implication:** NeuralDash's core promise ("reads only public pages/catalog; sends no data; needs no account or API key") stays intact for all top-priority features. Authenticated quota/usage tracking is a viable *strictly opt-in* Phase 2 feature via `vscode.SecretStorage`.

### 6. Comparable Extensions & Competitive Distinctiveness
* **In-editor LLM cost trackers** (*Candela — LLM Cost Tracker* on Open VSX, *AI Token & Cost Tracker*, *totoboX*): track *post-hoc* token/dollar spend from user API keys and local budget caps. None show live market energy-per-request, prompt-size energy scaling, TTFT/throughput distributions, or Flex dispatch wait.
* **In-editor energy/carbon tools** (*CodeCarbon* on VS Marketplace): measure *local* CPU/GPU/RAM wattage via Python `codecarbon`, not hosted inference energy.
* **NeuralDash's moat:** It is the only keyless, **pre-flight live inference telemetry board** in the IDE combining physical energy-per-request, prompt-size curves, TTFT/tok/s, cache hit %, Flex dispatch wait, and catalog reasoning-effort metadata with strict per-number provenance. Features that deepen *pre-flight decision-making and longitudinal market tracking* compound this moat; generic chat wrappers do not.

---

## B. Critical Review of Proposed Ideas

### 1. Change Alerts + "What Changed" Diff
* **User Value:** High. Today `controller.ts` silently overwrites `cache.json` on each poll; users never notice when a model launches, drops off Flex, flips `#1` in Bang for Buck, or spikes +40% above its 7d typical energy.
* **Distinctiveness:** Very High — neither Neuralwatt's portal nor any competing IDE extension provides snapshot-to-snapshot market diffs.
* **Effort:** **M** — New pure core module `src/core/snapshotDiff.ts` + `test/snapshotDiff.test.ts`; small persistence file `last-diff.json` (or last-2-snapshots) via `createVsCodeStorage`; hook in `src/controller.ts:270-280` (right before `cache.saveSnapshot`) and `refreshFlexCatalog`; new collapsible `ChangesSectionItem` in `src/ui/treeProvider.ts`; opt-in alert settings in `package.json`.
* **AGENTS.md Risk:** Low. Diffs operate strictly on runtime-fetched `Snapshot` + `FlexEntry[]` + `SortOrder` (zero literals; add `src/core/snapshotDiff.ts` to `FLEX_SOURCES` in `test/grepInvariant.test.ts` if it touches flex slugs). Every diff item carries `fromFetchedAt → toFetchedAt` + endpoint URL.
* **Refinement / Guardrail:** Default to **silent TreeView "What Changed" section** (collapsed when empty, expanded with count badge when non-empty) and make toast notifications **opt-in** (`neuraldash.alerts.enabled: false` by default, or only for `myModel` drift > threshold with a per-model cooldown and `"Mute alerts"` button) to comply with [VS Code Notification UX](https://code.visualstudio.com/api/ux-guidelines/notifications).

### 2. Local Long-Term History (7d / 30d Trends)
* **User Value:** High. Neuralwatt's portal only exposes a 48-hour sparkline. Recording compact per-poll points locally lets users answer *"Did model X actually get more efficient this month?"* and see 7d/30d energy & throughput curves.
* **Distinctiveness:** Very High — creates durable local value that even the upstream website cannot offer.
* **Effort:** **M** — New pure core modules `src/core/historyStore.ts` (append + prune + downsample, schema-versioned) and `src/core/historyStats.ts` (`% change since <date>`); extend `src/core/chartSvg.ts` (parameterize `TREND_WINDOW_HOURS` so `buildTrendChartSvg` renders arbitrary time ranges, not just 48h) and `src/core/chartPanel.ts` + `src/ui/chartView.ts` (range switcher `48h | 7d | 30d`); hook append in `src/controller.ts`.
* **AGENTS.md Risk:** Low if done cleanly:
  * **Storage:** Write compact JSON/NDJSON to `context.globalStorageUri` (e.g., `history.json`, ~20–30 bytes per model per poll → 30 days at 20-min polls for 25 models ≈ 54k points ≈ ~1.5 MB raw, or ~250 KB if hourly-bucketed after 48h). **Never** store in `globalState`.
  * **Scanner hygiene:** Keep `chartPanel.ts` script-free (`CSP_META` stays `default-src 'none'; img-src data:; style-src 'unsafe-inline';`) by switching ranges via a view-title button / command (`neuraldash.setChartRange`) rather than adding inline webview JS!
* **Dependencies:** Naturally shares the post-fetch hook in `Controller.fetchAndRender` with Idea #1 (Snapshot Diff can read the previous entry straight from history).

### 3. Language Model Tool (`vscode.lm.registerTool`) and/or `@neuraldash` Chat Participant
* **Verdict:** **KILL `@neuraldash` Chat Participant**; **DEFER `vscode.lm.registerTool`**.
* **Why Kill Chat Participant:** Officially deprecated by VS Code ([docs](https://code.visualstudio.com/api/extension-guides/ai/chat)) and unsupported in the Copilot harness.
* **Why Defer `vscode.lm.registerTool`:**
  1. Requires bumping `engines.vscode` from `^1.85.0` → `^1.95.0`.
  2. Does **not** work in Cursor, Windsurf, or VSCodium — the primary Open VSX user base while NeuralDash's Microsoft Marketplace listing is held.
  3. Revisit only after Marketplace is unblocked, or ship a standalone, zero-VS-Code-coupling **MCP server** (reusing `src/core/` parsers/cache) that works across VS Code, Cursor, Windsurf, Claude Code, and Cline simultaneously.

### 4. Workload Estimator (Selection/File → Per-Band Energy & Cost)
* **User Value:** Medium–High. Directly answers *"I'm about to send this file/diff to an LLM — how much energy and money will each model use?"* using the exact 7-band energy table (`bands[]`) NeuralDash already reads in `src/core/energyMatrix.ts`.
* **Distinctiveness:** Very High — uniquely leverages Neuralwatt's prompt-size band telemetry.
* **Effort:** **S–M** — New pure core `src/core/estimator.ts` (zero-dep token heuristic returning `{ estimatedTokens, lowTokens, highTokens, primaryBand, adjacentBand }`, plus per-model energy/cost lookup for standard and Flex rows); command `neuraldash.estimateSelection` in `src/extension.ts` (editor context menu + command palette); output via QuickPick or lightweight `WebviewPanel` reusing `PANEL_CSS`.
* **AGENTS.md Risk:** Low, provided:
  * **Zero new runtime deps** (no `tiktoken`/`gpt-tokenizer`).
  * Output is prominently labeled **`Estimate (~N tokens · heuristic)`** with board `fetchedAt` + endpoint provenance.
  * For Flex rows, scale by the harvested `flexMultiplier` only when present (never a constant).

### Smaller Ideas — Rapid Review

| Idea | Verdict | Effort & Seams | Critique & `AGENTS.md` Notes |
|---|---|---|---|
| **"Use This Model" Config Snippet** | **Build (Quick Win)** | **S** — `src/core/snippet.ts`, `src/extension.ts`, `package.json` (`view/item/context`) | High practical utility. Generates OpenAI-compatible JSON/env/curl snippet with exact `model: slug`, valid `reasoning_effort` from `thinking.defaultEffort`/`efforts`, and `service_tier: "flex"` for Flex rows, pointing to `https://api.neuralwatt.com/v1` with `$NEURALWATT_API_KEY` placeholder. Zero hardcoding. |
| **Drop Redundant `activationEvents`** | **Build (Housekeeping)** | **XS** — `package.json:29-43` | 100% safe on `^1.85.0` (implicit since `1.74.0`). Reduces manifest noise and eliminates drift when adding commands. |
| **Export Board (MD / CSV / JSON)** | **Build (Quick Win)** | **S** — `src/core/export.ts`, `src/extension.ts`, `package.json` | Pure core serializer over `tree.getBoardData()` with provenance header/columns (`sourceUrl`, `fetchedAt`, `tariffPerKWh`, `sortOrder`). Copy to clipboard or open in an untitled editor (`vscode.workspace.openTextDocument`) — avoids arbitrary disk writes (scanner hygiene). |
| **Side-by-Side Compare Webview** | **Build (Backlog)** | **M** — `src/core/comparePanel.ts`, `src/extension.ts`, `package.json` | Useful for Standard vs Flex or 2–3 pinned models. Reuses `findChartTarget` (`chartPanel.ts:48`) and `PANEL_CSS`. Worth building once Quick Wins land, not before. |
| **`contributes.walkthroughs`** | **Build (Backlog)** | **S** — `package.json` + 2–3 SVGs in `media/` | Declarative, zero runtime code, works on `^1.85.0`. Nice polish when Marketplace re-opens, but low impact for existing Open VSX power users. |
| **CO₂ Estimate (`gCO2/kWh` setting)** | **Demote (Backlog)** | **S** — `src/core/energy.ts`, `rowView.ts`, `flexHover.ts`, `chartPanel.ts`, `package.json` | Must default to `0` / disabled (never hardcode a datacenter carbon factor — violates `AGENTS.md`). Remember **both** tooltip paths (`rowView.ts` + `flexHover.ts`) must be updated. Low distinctiveness vs CodeCarbon unless paired with Neuralwatt's own `/v1/usage/energy` carbon data later. |

---

## C. New Ideas (Grounded in Data Already Fetched)

Every idea below uses fields NeuralDash **already parses at runtime** (except #5, which uses verified authenticated Neuralwatt endpoints as a Phase 2 opt-in):

1. **Flex "Worth the Wait?" Tradeoff Card & 48h Hold-Bars Chart (Quick Win — Effort S)**
   * *Existing seam:* `src/core/perfMetrics.ts:126-143` already parses `flexHoldBars` (`bars: { x, height }[]`, `minLabel`, `maxLabel`) and `flexDispatchWaitMs` (`p50`/`p95`), and `flexCatalog.ts` already harvests `flexMultiplier`. Yet `src/core/chartPanel.ts` never renders `flexHoldBars`!
   * *Feature:* When a Flex row is opened in the `48h Trend` sidebar, render a **48h Dispatch Hold Bar Chart** (pure SVG in `chartSvg.ts`) and a single-line tradeoff KPI: *"Saves X% energy vs Standard · +Y ms p50 wait (p95 Z s)"*. Zero new fetches, zero hardcoding.
2. **Capability & Context-Window Filter (`NeuralDash: Filter Board`) (Effort S–M)**
   * *Existing seam:* `src/core/capabilities.ts` already parses `vision`, `tools`, `jsonMode`, `audioInput`, `maxModelLen`; `src/core/thinking.ts` parses `supported`/`efforts`.
   * *Feature:* Multi-select QuickPick filter (e.g., `tools`, `vision`, `thinking`, `≥128K ctx`, `Flex only`) stored in `BoardTreeProvider` with an active-filter indicator in `treeView.description` and a one-click `Clear Filter` toolbar button. Turns the board from a passive list into an interactive model selector.
3. **Prompt-Size Energy Scaling Curve ("Context Cliff" Chart) (Effort S–M)**
   * *Existing seam:* `src/core/parse.ts:351-394` already parses all 7 `BandEnergy` buckets (`0-256` through `256k-1M`) with `mwh` and `sharePct`.
   * *Feature:* Add a compact pure-SVG 7-band bar chart to the `48h Trend` webview (showing energy per band + traffic share % + `64k-256k ÷ 1k-4k` scaling factor). Immediately reveals which models stay flat on long agentic contexts vs spike steeply.
4. **Same-Weights Lane Arbitrage Card (Effort S)**
   * *Existing seam:* `src/core/thinking.ts:104-130` already groups `/v1/models` entries by `metadata.huggingface_id` to show same-weights thinking notes.
   * *Feature:* Generalize that grouping into a pure core `src/core/sameWeights.ts` helper that lists all live lanes sharing the same `huggingface_id` (standard, speed/fast, flex) side-by-side in the `48h Trend` view (energy, TTFT, tok/s, thinking state). Helps developers pick the optimal lane for the exact same underlying model weights.
5. **Optional Account Quota & Energy Usage Pane (`GET /v1/quota` & `GET /v1/usage/energy`) (Phase 2 — Effort M–L)**
   * *Verified endpoints:* `https://api.neuralwatt.com/v1/quota` and `https://api.neuralwatt.com/v1/usage/energy` ([docs.neuralwatt.com](https://docs.neuralwatt.com)).
   * *Feature:* Strictly **opt-in** via a `NeuralDash: Connect API Key` command storing the key in `vscode.SecretStorage` (never `settings.json`). Adds a collapsed `My Usage` section showing remaining subscription kWh allowance and 7d personal energy/carbon totals. Defer until Microsoft Marketplace review clears to keep the scanner footprint minimal.

---

## D. Final Re-Ranked Roadmap

### Top 3 to Build First (Spec Sketches)

#### 1. Snapshot Diff ("What Changed" Section + Opt-In Alerts)
* **User story:** As a developer picking models on NeuralDash, I want to see what changed since the previous board refresh (new/removed models, Flex membership changes, `#1` rank shifts, or `myModel` energy drifting > X% from its 7d typical) without having to memorize the previous board.
* **Data source / endpoint:** Derived purely from consecutive fetches of `https://portal.neuralwatt.com/energy-pricing?view=energy`, `?view=performance`, and `https://api.neuralwatt.com/v1/models`; every diff item cites `prev.fetchedAt → next.fetchedAt` and the originating endpoint.
* **Core vs UI modules:** Pure `src/core/snapshotDiff.ts` (`diffSnapshots(prev, next, opts)` returning typed `BoardChange[]`, added to `FLEX_SOURCES` in `test/grepInvariant.test.ts`); `src/controller.ts` computes diff before `cache.saveSnapshot`; `src/ui/treeProvider.ts` renders a collapsible `ChangesSectionItem` at the top when non-empty; `src/ui/alerts.ts` emits at most one rate-limited toast with a `"Mute alerts"` action when opted in.
* **Tests:** `test/snapshotDiff.test.ts` (added/removed model, Flex added/removed, rank `#1` flip per `SortOrder`, `myModel` drift threshold boundary, identical snapshots → empty diff, missing/null energy safety).
* **Storage & settings:** Persist last diff (`last-diff.json`) in `context.globalStorageUri` via `createVsCodeStorage`; settings `neuraldash.alerts.enabled` (boolean, default `false`), `neuraldash.alerts.driftThresholdPct` (number, default `25`), `neuraldash.alerts.showChangesSection` (boolean, default `true`).

#### 2. Local Long-Term History (7d / 30d Trends & Efficiency Delta)
* **User story:** As a regular NeuralDash user, I want to view 7-day and 30-day energy and throughput trends beyond the portal's 48-hour window and see whether a model has gotten more or less efficient since I started tracking it.
* **Data source / endpoint:** Compact samples appended on every successful `Snapshot` (`?view=energy`) and `PerfMetricsDoc` (`?view=performance`) refresh, tagged with `fetchedAt` and source URLs.
* **Core vs UI modules:** Pure `src/core/historyStore.ts` (schema-versioned append, hourly downsampling past 48h, 30-day pruning) and `src/core/historyStats.ts` (`computeEfficiencyDelta` returning `"N% lower since YYYY-MM-DD"`); generalize `src/core/chartSvg.ts` (`windowHours` parameter instead of fixed `TREND_WINDOW_HOURS = 48`) and `src/core/chartPanel.ts` (display selected range + delta badge, keeping CSP script-free); `src/ui/chartView.ts` + view-title command `neuraldash.setChartRange` (`48h` / `7d` / `30d`); `src/controller.ts` appends on successful poll.
* **Tests:** `test/historyStore.test.ts` (append, dedupe on unchanged `fetchedAt`, downsampling, 30d retention prune, corrupt-file recovery), `test/historyStats.test.ts` (delta math, insufficient-samples guard), plus extended `test/chartSvg.test.ts` for 7d/30d x-axis ticks.
* **Storage & settings:** `history.json` in `context.globalStorageUri` via `createVsCodeStorage` (never `globalState`); settings `neuraldash.historyRetentionDays` (number, default `30`, min `7`, max `90`), `neuraldash.chartRange` persisted in `globalState` (`48h` | `7d` | `30d`).

#### 3. Selection / File Workload Estimator (Per-Band Energy & Cost)
* **User story:** As a developer about to send a selected code block or open file to an LLM, I want a one-click estimate of its token count, matching prompt-size band, and estimated energy/cost across all live board and Flex models.
* **Data source / endpoint:** Reads the live `bands[]` from `https://portal.neuralwatt.com/api/energy-pricing/matrix` and `flexMultiplier` / token prices from `https://api.neuralwatt.com/v1/models` (zero new requests), citing each quote's `bandsSource`.
* **Core vs UI modules:** Pure `src/core/estimator.ts` (`estimateTokens(text)` zero-dep heuristic returning `{ tokens, low, high, primaryBand, adjacentBand }`, plus `estimateWorkload(text, valued, flexEntries, tariff)` ranking models by band energy/cost); `src/core/estimatorPanel.ts` (pure HTML builder reusing `PANEL_CSS` and `escapeHtml`, clearly badged `Estimate · heuristic`); `src/extension.ts` registers `neuraldash.estimateWorkload` on editor context menu and command palette.
* **Tests:** `test/estimator.test.ts` (empty text, short prose, code/punctuation density, non-ASCII text, exact band boundaries + straddle band reporting, missing-band fallback to `typicalMwh`, Flex multiplier scaling, `grepInvariant.test.ts` compliance).
* **Storage & settings:** No new storage or settings required (reuses `neuraldash.tariffPerKWh`).

### Fast-Follow Quick Wins (Ship Alongside Top 3)
1. **Drop redundant `activationEvents`** in `package.json` (XS).
2. **"Use This Model" OpenAI-compatible config snippet** (`src/core/snippet.ts`, S).
3. **Flex Tradeoff Card & 48h Hold-Bars Chart** in `chartPanel.ts` (S).
4. **Export Board as Markdown / CSV / JSON** with provenance (`src/core/export.ts`, S).

### Don't Build (and Why)
* **`@neuraldash` Chat Participant (`contributes.chatParticipants`):** Deprecated by VS Code and unsupported in the Copilot harness.
* **`vscode.lm.registerTool` right now:** Forces an `engines.vscode` bump (`^1.85.0` → `^1.95.0`) and does not work in Cursor, Windsurf, or VSCodium (NeuralDash's primary Open VSX audience while Microsoft Marketplace is held). Revisit as an editor-agnostic **MCP server** later if agent querying becomes a priority.
* **Bundled BPE/WASM tokenizers (`tiktoken`, `gpt-tokenizer`):** Bloats dependencies (violating Marketplace scanner hygiene) while still miscounting Neuralwatt's non-OpenAI open-weight models.
* **Hardcoded carbon intensity defaults:** Violates `AGENTS.md`'s zero-hardcoded-domain-facts rule; CO₂ display is only acceptable as a disabled-by-default, user-supplied `gCO2/kWh` setting.
