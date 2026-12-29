# NeuralDash — Project Agent Instructions

NeuralDash is a VS Code extension (publisher `Legesus`) that renders Neuralwatt's live energy-per-request board as a TreeView, ranks models by value (benchmark score ÷ mWh), shows Flex-tier rows, and opens a 48h-trend webview chart. TypeScript, zero runtime deps beyond `node-html-parser`, distributed via GitHub Releases and Open VSX.

## No hardcoded data — absolute rule

This extension **cannot ship hardcoded Neuralwatt domain data. Ever.** That means no literals in source for:

- model identifiers or slugs (`kimi`, `glm-…`, `qwen`, `deepseek`, …)
- vendor or model display names
- prices, flex discounts, or the flex multiplier (`0.65` or any other number)
- energy values, latencies, or any other measurements
- flex membership lists or tier structure

Everything above is **enumerated from fetched documents at runtime** (`/v1/models` JSON, the energy matrix JSON, the energy-pricing board, the perf view, the `/models` portal cards). If a change seems to require a literal, the correct fix is to derive it from a fetched source or add a new fetched source — never to add a constant, and never to add an exception to the invariant test. Display literals that are UI chrome (column headers, command titles, unit suffixes like `mWh`) are fine; anything that states a *fact about Neuralwatt's catalog* is not.

`test/grepInvariant.test.ts` enforces this on the flex pipeline sources and is blocking. Extending its coverage is welcome; weakening it is forbidden. The pre-existing baked table in `src/core/registry.ts` is documented out-of-scope legacy — do not follow it as a pattern, and do not add to it.

## Commands

- `npm test` is the gate (plain `node:test`, no VS Code host); CI runs it on every push.
- Run `npm run lint` for lint checks; see [CODING_STANDARDS.md](CODING_STANDARDS.md) for coding guidance.
- Compile with `npm run compile`, which uses the repo's pinned TypeScript; a global `tsc` may be a different major version.
- Data or display bug: `npm run compile && node scripts/capture-sources.mjs [id]` saves the live sources to `.scratch/sources/` and prints each board row's name at every rung of the `displayNames.ts` ladder.

## Architecture

- `src/extension.ts` — activation entry point
- `src/controller.ts` — orchestration (polling, sorting, status bar)
- `src/providers/` — data sources (Neuralwatt HTML board, performance view and eval pages, energy matrix JSON, `/v1/models` JSON catalog, registry, Epoch scores)
- `src/ui/` — tree views and presentation
- `src/core/` — **pure, VS-Code-free logic** (everything testable under plain node). Keep `vscode` imports out of `core/`; UI concerns stay above it.
  - `parse.ts` board HTML parsing · `energyMatrix.ts` request-size bands · `evals.ts` Neuralwatt evals · `energy.ts` units/derivation · `ranking.ts` value = score ÷ mWh
  - `flex*.ts` the Flex catalog pipeline (membership, pricing, cards, cache, diagnostics)
  - `registry*.ts` models-registry transform + cache · `scores.ts` benchmark scores · `displayNames.ts` · `sparkline*`/`chartPanel.ts` 48h chart
- `test/grepInvariant.test.ts` — see Blocking invariants below
- `data/scores.json` ships **empty by design** (`{"scores": {}}`); rows show "no benchmark" until a licensed score source lands. This covers the bundled file only, not scores fetched live. Users can override via `neuraldash.scoresOverridePath`.
- `*.vsix` at the repo root are local build artifacts (gitignored). Never commit or publish test builds.

## Data-source truth rules — read before touching anything data-related

The board (right-now, 7-day typical, 48h trend) is scraped from Neuralwatt's **energy-pricing HTML page**; those figures have no JSON API. Request-size bands come from the **energy matrix JSON**, `https://portal.neuralwatt.com/api/energy-pricing/matrix` (keyless; documented at `https://docs.neuralwatt.com/energy-methodology`). These rules exist because each one was violated or nearly violated once:

1. **Never parse `?view=performance` as the board.** In the performance view `td[1]` is latency, not energy — it silently corrupts every value. Board rows come from the energy view only.
2. **Flex membership source ranking:** per-ID `data-perf-lane` flex tags in the perf view (authoritative) > `/v1/models` exact `-flex` pricing > `/models` family badges (over-includes fast variants — never use alone).
3. **`/v1/models`** is the anonymous keyless OpenAI-style JSON catalog — exact flex pricing and `flex_discount_multiplier` come from there. It is not the board.
4. **Never treat models.dev as flex ground truth** — it is structurally stale for this data.
5. **No HTTP validators** (ETag/If-Modified-Since). Change detection is SHA-256 over the raw body; keep it that way.
6. **Energy matrix** (`src/core/energyMatrix.ts`): join on model `id`, never on name or position. A Speed lane has its own `id` and shares its model's display name. `null` means unknown, never zero. The parser accepts only the `schema_version` it was written for. Fetch at most hourly: the source recomputes about once an hour, and `robots.txt` disallows `/api/` to crawlers. Never scrape the page's size grid as a fallback.
7. **Neuralwatt evals** (`src/core/evals.ts`) are published by Neuralwatt on the performance view and shown with credit, test period, and 95% range. They are display only: never feed them into ranking or `scores.json`. Join on the exact model ID first. A variant without its own result borrows its base model's per suite, always labelled "Measured on": the base slug must be a hyphen-bounded prefix, and the catalog must give both the same `metadata.model_id`, or not list the variant at all. A name prefix alone is not enough, because distinct models share prefixes. Flex rows show the base model's evals labelled as such. A page whose active suite is not the requested one is rejected. Fetch each suite at most once a day.
8. **Provenance is a feature:** every displayed number must stay traceable to an endpoint + fetch time (tooltip Source lines, `neuraldash.debugFlex` evidence dump). Name exact endpoints in commits/PRs that change displayed data.

## Blocking invariants

`test/grepInvariant.test.ts` is the enforcement arm of the no-hardcoding rule above: it fails the suite on model-identifier literals (`kimi|glm-|qwen|deepseek|gemma`) or numeric multiplier literals (e.g. `0.65`) in the flex pipeline sources. If this test goes red, the fix is to derive the value from the fetched source — never a constant, never a test exception.

## Git, PII hooks, and identity

- `core.hooksPath` points at `.githooks/`: pre-commit / commit-msg / pre-push scan for PII and identity literals (`pii-patterns.txt`). **Never commit with `--no-verify`** (a PreToolUse guard denies it anyway).
- The author runs commits in parallel with agent pipelines. Before declaring a suite red or a state broken: `git status` + `git log`, re-run tests, attribute changes before reacting. Never touch uncommitted WIP that isn't yours.

## Packaging & publishing

- vsce gotchas hit here: README images require the `repository` field; CHANGELOG gets lowercased in the package; LICENSE is renamed `LICENSE.txt` inside the VSIX; untracked dot-dirs get swept into the package — keep `.vscodeignore` current.
- Publishing flow: bump version → update docs (README features/config/commands, CHANGELOG, `docs/preview.png`) → `npm run package` → GitHub Release → Open VSX (web dialog or `ovsx`). The Marketplace listing is blocked on Microsoft's "suspicious content" flag (manual review; contact under "After a flag" below) — do not retry rapid re-uploads.
- `docs/preview.png` is generated: `npm run preview` renders live sources through the compiled frontend builders (`scripts/render-preview.mjs`). When a release changes the sidebar's look, mirror the new rows or labels from `src/ui/treeProvider.ts` in that script.

### Marketplace scanner hygiene

The Marketplace runs an automated malware scan on every upload, and false positives come from code that *looks like* malware. Each change must keep the package boring to that scanner:

- **No obfuscation or minification.** Ship readable `tsc` output only. Never add a bundler/minifier step without a deliberate decision.
- **No dynamic code:** no `eval`, `new Function`, `vm`, `child_process`, or runtime `require` of computed paths.
- **No needless base64.** Encode SVG data URIs with `encodeURIComponent`. Base64 is allowed only for binary PNG payloads that require it.
- **Network calls stay fixed and readable:** use public HTTPS endpoint constants named in source. Never build URLs from fetched content, download executables or archives to run, or write outside extension storage.
- **Minimal dependencies.** Every runtime dependency gets scanned. Add one only when it's needed, keep it current, and prune unused ones (`npm ls --omit=dev`).
- **Inspect the VSIX before upload:** `npx vsce ls` must list only `out/`, `media/`, the manifest, docs, and runtime `node_modules`, with no secrets, scratch files, or dot-dirs. Use the latest `vsce`, which also scans for secrets.
- **Unofficial branding.** The README and description must say the extension is not affiliated with Neuralwatt, and must not use the Neuralwatt logo as the icon.
- **After a flag:** do not re-upload repeatedly. Email VSMarketplace@microsoft.com with the publisher, extension ID, repo link, and a plain list of what the extension fetches and why, then wait for the human review.

## Platform quirks

**Windows / Git Bash**

- `grep` is ugrep: no lookaheads, and leading-`/` patterns parse as options. `|| fallback` can fire on syntax errors, not just no-match — check exit codes.
- Node scripts resolve `/tmp` to `C:\tmp`; use absolute `os.tmpdir()`-based paths.

**VS Code UI**

- TreeItem hover images never render in any data-URI form — data belongs in a webview panel (see `chartPanel.ts`).
- There are **two tooltip assembly paths** (model rows and flex rows). Any hover/markdown change must be applied to both.
- Trusted-tooltip markdown must HTML-escape `& < >`; `span style` regexes need the trailing semicolon; force-encode `(` `)` as `%28`/`%29` in data URIs.

## Agent skills

### Issue tracker

Issues and specs live as local markdown files under `.scratch/<feature>/`. See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
