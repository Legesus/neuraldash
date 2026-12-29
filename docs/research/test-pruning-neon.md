# Test Pruning: Independent Primary-Source Research

Legend: `[V]` verified via primary-source lookup in this session; `[B]` from prior knowledge / memory.

---

## 1. Test Smells Catalogues (Primary Foundations)

### van Deursen, Moonen, van den Bergh & Kok (2001) — *Refactoring Test Code*
Source: https://homepages.cwi.nl/~arie/papers/xp2001.pdf (XP 2001) `[V]`

- Introduced **test smells** as the test-code counterpart to Martin Fowler's production code smells, establishing that test code has distinct smells and requires test-specific refactorings `[V]`.
- Smells directly relevant to pruning low-value, redundant, or implementation-coupled tests:
  - **Sensitive Equality**: asserting on brittle string representations (`toString()` or exact formatting) that break on non-functional formatting changes `[V]`.
  - **Duplicate Assert** and **Test Code Duplication**: repeating identical assertions within a test or copy-pasting setup/assertion blocks across tests `[V]`.
  - **Eager Test** and **Lazy Test**: tests checking multiple unrelated behaviors in one method, or multiple test methods hitting the same fixture/target without distinct behavioral value `[V]`.
  - **General Fixture**: broad `setUp()` fixtures that build state used by only a fraction of tests `[V]`.
  - **Conditional Test Logic**: `if`/loop control flow inside tests that can silently skip assertions `[V]`.
  - **Mystery Guest**: hidden external dependencies (files, DB, network) not visible in the test `[V]`.
  - **Redundant Print / Ignored Test**: leftover debug prints, commented-out tests, or permanently ignored tests `[V]`.

### Gerard Meszaros (2007) — *xUnit Test Patterns: Refactoring Test Code*
Source: http://xunitpatterns.com/Fragile%20Test.html and http://xunitpatterns.com/Overspecified%20Software.html `[V]`

- **Fragile Test**: a test that fails to compile, run, or pass even though the System Under Test's (SUT) observable behavior has not broken—triggered instead by internal refactoring, unrelated schema changes, or strict mock expectations `[V]`.
- **Overspecified Software** (also called **Overcoupled Test**): a primary root cause of Fragile Tests where a test locks down *how* the SUT achieves a result (internal call order, exact mock arguments, private state) rather than *what* observable output or state change it produces `[V]`.
- **Remediation**: test observable behavior/state instead of internal structure, and loosen mock/interaction expectations unless collaboration order is an explicit contract `[V]`.

---

## 2. Empirical Research on Test Deletion & Obsolete Tests

### Jha et al. — *DelTest* (IEEE/ACM MSR)
Source: https://www.computer.org/csdl/proceedings-article/msr/ (DelTest empirical study of 24,431 manually confirmed deleted tests across ~450,000 commits) `[V]`

- **Why tests are deleted in practice**:
  - **Obsolete tests (~91.4%)**: tests invalidated because production code or features were modified, replaced, or removed `[V]`.
  - **Redundant tests (~7%)**: passing tests removed because their behavior was already covered elsewhere `[V]`.
  - **Failing tests (~1.6%)**: tests deleted while failing (e.g., flaky or abandoned features) `[V]`.
- **Granularity**: test deletion in real repositories is typically small and incremental (1–2 tests per commit), though ~83.2% of deleted tests are removed together with their entire test class `[V]`.

### Hao, Lan, Zhang, Guo & Zhang — *Is This a Bug or an Obsolete Test?* (ECOOP)
Source: ECOOP proceedings (Hao et al.) `[V]`

- Highlights the core risk during software evolution: distinguishing whether a failing regression test indicates a **real production bug** or an **obsolete test** whose assumptions no longer match the evolved system `[V]`. Any pruning workflow must therefore verify *why* a test exists (real caller/upstream contract vs. obsolete assumption) before deleting it.

---

## 3. Node.js Built-In Test Runner (`node:test`)

Sources: https://nodejs.org/api/test.html and https://nodejs.org/api/cli.html `[V]`

### Code Coverage Defaults (`--experimental-test-coverage` & `--test-coverage-exclude`)
- **Test files ARE excluded from coverage by default.** Exact sentence from Node.js official docs (`doc/api/cli.md` / `doc/api/test.md`, `--test-coverage-exclude` added in **Node.js v22.5.0**):
  > "By default all the matching test files are excluded from the coverage report. Exclusions can be overridden by using the `--test-coverage-exclude` flag." `[V]`
- **Core modules and `node_modules/` are also excluded by default.** Exact sentence from `nodejs.org/api/test.html`:
  > "Node.js core modules and files within `node_modules/` directories are, by default, not included in the coverage report." `[V]`
- **Important nuance when overriding**: Passing `--test-coverage-exclude` (or `coverageExcludeGlobs` in `run()`) **overrides** the default exclusion list `[V]`. If both `--test-coverage-include` and `--test-coverage-exclude` are supplied, a file must match the include glob AND not match the exclude glob `[V]`.
- **Inline exclusions**: `/* node:coverage disable */` / `/* node:coverage enable */` and `/* node:coverage ignore next */` exclude specific blocks or lines `[V]`.

### Filtering, Skipping, and TODOs
- **`--test-name-pattern`**: executes only tests whose names match a JS regular expression (supports regex literals with flags like `/pattern/i` and can be passed multiple times). If a parent test does not match, its subtests will not run even if they match `[V]`.
- **`test.skip` / `{ skip: true }`**: replaces the test body with a no-op; reported as skipped and passes without executing. Calling `t.skip()` inside the test allows partial execution before skipping. Precedence: `skip` wins over `todo` and `expectFailure` `[V]`.
- **`test.todo` / `{ todo: true }`**: **executes** the test body, marks it as TODO in output, and **does not affect the process exit code** even if it fails. Precedence: `todo` wins over `expectFailure`, while `skip` wins over `todo` `[V]`.

---

## 4. TypeScript: Type Assertions and `JSON.parse`

Source: https://www.typescriptlang.org/docs/handbook/2/everyday-types.html#type-assertions `[V]`

- **Type assertions (`as T`) are compile-time only**: the TypeScript compiler erases them completely at build time; they perform **zero runtime validation or coercion** `[V]`.
- **`JSON.parse()` returns `any`**: TypeScript cannot statically know the shape of parsed JSON, so `JSON.parse()` is typed as returning `any`, which disables type checking `[V]`.
- **Implication for test pruning**:
  - For **internal** functions whose callers are all type-checked TypeScript code, tests passing impossible types via `as any` / `as unknown as T` test inputs no real caller can produce.
  - For **external/trust-boundary** parsers (e.g., `JSON.parse(...) as MyType`, scraped HTML, HTTP responses, user config files), `as` provides **no runtime safety** `[V]`. Tests exercising malformed, missing, or unexpected shapes at those boundaries protect against real runtime inputs and must **not** be pruned as "impossible under TypeScript types".

---

## 5. Knip: Unused Files, Exports, and Test Fixtures

Sources: https://knip.dev/overview/configuration and https://knip.dev/features/production-mode `[V]`

- **Graph from entry points**: Knip traces imports starting from entry files (including test files recognized by built-in plugins or declared in `entry`). Files never reached from any entry point—such as orphaned test fixtures or unused helper modules—are reported as **unused files**, and unimported helper/factory exports are reported as **unused exports** `[V]`.
- **Default vs. Production Mode**:
  - Default `knip` analyzes **both** production and test files (including test fixtures and devDependencies) `[V]`. Running default `knip` *after* deleting tests immediately catches orphaned test fixtures, helpers, and test-only exports.
  - `knip --production` drops test files, devDependencies, and test-only fixtures from the graph `[V]`—useful to detect production exports that were *only* imported by tests (a strong signal of implementation-coupled tests or dead production code).
- **`ignoreFiles`**: stops Knip from flagging static fixture directories as unused files while still allowing export checks where applicable `[V]`.

---

## Review of the revised plan

### 1. Agreement, Contradiction, and Additions

**Open dispute settled — does `node --test --experimental-test-coverage` exclude test files by default?**
**Yes.** `docs/research/test-pruning.md` (§2, "Node built-in coverage") is **correct**. The official Node.js documentation (`doc/api/cli.md` / `doc/api/test.md`, `--test-coverage-exclude` added in Node.js v22.5.0) states verbatim:
> "By default all the matching test files are excluded from the coverage report. Exclusions can be overridden by using the `--test-coverage-exclude` flag." `[V]`

And `nodejs.org/api/test.html` adds:
> "Node.js core modules and files within `node_modules/` directories are, by default, not included in the coverage report." `[V]`

One caveat to add: passing `--test-coverage-exclude` **overrides** the default exclusion list rather than appending to it, so any custom `--test-coverage-exclude` invocation must still exclude test files if you want them omitted.

**Where independent findings agree:**
- **Implementation-coupled / brittle tests**: aligns with Meszaros's *Fragile Test* and *Overspecified Software* (2007) and van Deursen et al.'s *Sensitive Equality* (2001).
- **TypeScript validation gate**: aligns with the TypeScript Handbook—`as T` is erased at compile time with zero runtime validation, and `JSON.parse()` returns `any`.
- **Knip for orphaned fixtures and seam drift**: default `knip` catches orphaned test fixtures/helpers after deletion; `knip --production` drops tests and surfaces production exports used *only* by tests (directly feeding the seam-drift reachability check).
- **Small batches & archaeology**: aligns with DelTest (Jha et al.: real deletions are 1–2 tests per commit, ~91.4% obsolete vs ~7% redundant) and Hao et al. (distinguishing real bugs from obsolete tests requires understanding why the test was written).

**What independent findings add:**
- **Skipped/TODO tests (`test.skip` / `test.todo`)**: van Deursen's *Ignored Test* smell is absent from Step 3(a). Note that `test.todo` still executes but ignores failures in the exit code, while `test.skip` is a no-op.
- **`--test-name-pattern` parent-matching gotcha**: in `node:test`, if a parent `describe`/`test` does not match `--test-name-pattern`, its subtests will not run even if their names match. Step 3(c) should account for this.
- **Seam drift in Step 4**: §3 defines the *retarget* action (move behavior to the pipeline entry seam, delete gated-off cases, un-export the internal symbol), but Step 4 does not carry that rule into its classification verdicts.

---

### 2. Remaining Gaps and Risks in the 7 Steps

1. **Step 1 lacks a coverage baseline**: Step 7 requires reporting "the coverage delta (should be about zero on `src/core`)", but Step 1 only records the test count, not baseline `src/core` coverage.
2. **Step 2 upfront per-test tagging overhead**: Tagging every individual test (~490 tests) before triage is heavy for an agent context. Allowing file-level fencing for pure invariant files (e.g., `grepInvariant.test.ts`) and per-test fencing for mixed files avoids busywork while preserving safety.
3. **Step 3(a) misses `test.skip` / `test.todo` and `knip --production`**: Adding ignored/todo tests to the smell pass and using `knip --production` to mechanically surface test-only exports strengthens seam-drift detection.
4. **Step 3(c) `--test-name-pattern` trap**: Running a single nested test with `--test-name-pattern` can silently execute 0 tests if the parent name does not match, producing a false "0 unique coverage" reading. Always verify the runner executed ≥1 test.
5. **Step 4 omits the seam-drift verdict**: Seam drift is flagged in Step 3(a) and defined in §3, but Step 4's rules do not specify *retarget* (move to entry seam, delete gated-off cases, un-export internal symbol).
6. **Step 6 compile check**: `npm run compile` (repo's pinned TypeScript build per `AGENTS.md`) should be included alongside `npm test`, `lint`, `typecheck`, and `knip` if `npm test` does not invoke it.

---

### 3. Proposed Final Version of the 7 Steps

*(Edits only where I disagree or close a gap; unchanged parts kept intact.)*

1. **Baseline.** Run `git status`, `git log -5`, `npm test`, and a baseline `node --test --experimental-test-coverage` run to record `src/core` coverage. Done when the suite is green and you have recorded both the test count and baseline `src/core` coverage. Stop if the suite is red or WIP you don't own is present.
2. **Fence off the protected set.** Fence invariant/guard files (e.g. `grepInvariant.test.ts`) at file level and tag individual tests in remaining files as protected if they are boundary-parsing tests (HTML board, `/v1/models`, cards, caches) or regression tests. Done when protected tests are separated from candidates.
3. **Triage by smell, then dig only on flagged tests.**
   - (a) Smell pass over candidates (plus `npx knip --production` to surface test-only exports): implementation-coupled, tautological, interaction or call-order assertions, private-symbol imports, `test.skip`/`test.todo`, duplicate of another test, input the types rule out, seam drift (tests a symbol whose only non-test callers are pipeline-internal).
   - (b) For flagged tests only: archaeology (`git log -S`, `git log -L`), and for type-impossible claims the validation gate in §3.
   - (c) For flagged duplicates only: a coverage check (`--experimental-test-coverage`, one file or `--test-name-pattern` at a time — when using `--test-name-pattern`, match parent and child names and verify ≥1 test actually ran; remember `--test-coverage-exclude` overrides defaults). Skip mutation testing unless Stryker is already configured.

   Done when every flagged test has its evidence recorded.
4. **Classify** each candidate as delete, merge (table-drive), rewrite/retarget (move to public API or pipeline entry seam), or keep, with the rule that decides it:
   - *Delete*: an unrepresentable input in typed code with no boundary crossing and a confirmed runtime check at the boundary. Or the test is fully subsumed by another test that asserts the same values (not merely the same lines, per Rothermel 1998); when two tests overlap, keep the lower-level, more specific one (Vocke). Or it is a change-detector test with no behavioral assertion, or an abandoned `test.skip`/`test.todo` with no active contract.
   - *Rewrite / Retarget*: for seam drift (all 3 signals in §3 met), move the behavior to the pipeline's entry seam, delete only the gated-off cases, and un-export the internal symbol. For brittle implementation-coupled tests that still guard real behavior, rewrite against the public API.
   - *Keep*: the input can arrive across a boundary (network, disk, cache, user settings). Or the introducing commit is a bug fix. Or the test is an invariant.
   - When unsure, keep it and note the doubt.
5. **Present the plan** to the user as a table of test, verdict, evidence and source rule. Wait for approval, because deletion is a hard-to-reverse change to the shared suite.
6. **Apply in small batches.** One concern per commit, with `npm run compile`, `npm test`, `npm run lint`, `npm run typecheck`, and `npm run knip` (default mode, to catch orphaned fixtures and helpers) all green after each, and the evidence in the commit message (written via `-F` file per the user's CLAUDE.md). Done when every approved row is applied or explicitly skipped.
7. **Report.** Give before and after test counts, the `src/core` coverage delta against the Step 1 baseline (should be about zero), and the list of kept-but-doubtful tests.


---

## Round 3 verdict

AGREE

Nits (acceptable either way):
- **Signal 1 (`knip --production` scope):** In §3 (line 80) and Step 3(a) (line 113), `knip --production` only flags exports with *zero* production importers; if an internal symbol is imported by another production file inside the pipeline, CodeGraph callers (not `knip --production`) is what confirms all non-test callers are pipeline-internal.
- **Signal 3 (commit order) calibration:** Requiring all three signals is well-calibrated for a conservative pruning skill—it is not too loose (retargeting preserves behavior at the entry seam and keeps gate tests), and while squashed commits can make Signal 3 slightly strict, erring toward keeping deliberate defense-in-depth tests fits the "when unsure, keep" rule.
- **`test.skip`/`test.todo` in Step 4:** Step 3(a) flags ignored tests, so optionally mentioning abandoned `test.skip`/`test.todo` in Step 4's *Delete* bullet (or as a repair/delete choice) would close the loop.


---

## Round 4 verdict

DISAGREE

Verification notes for this round:
- `node --test --experimental-test-coverage` summary and table format (`tests`, `pass`, `fail`, `cancelled`, `skipped`, `todo`, `duration_ms`; per-file `line %`, `branch %`, `funcs %`, `uncovered lines`): `[V]` (nodejs.org).
- `knip --production` with `--reporter json` and `--include exports,types`: `[V]` (knip.dev).
- Rothermel, Harrold, Ostrin & Hong (ICSM 1998) — coverage-preserving minimization can substantially reduce fault-detection capability: `[V]`.
- Goodhart's Law (Goodhart 1975 / Strathern 1997 framing: "when a measure becomes a target, it ceases to be a good measure"): `[B]`.

### Blocking objections

1. **Line 139 (`docs/research/test-pruning.md:139`):**
   - **Exact line:** `| Line + branch coverage of non-test source | \`node --test --experimental-test-coverage\`, per file | No file drops; a drop is allowed only when its row cites the retarget or delete that moved that coverage |`
   - **Problem:** Allowing a coverage drop whenever a row cites "the delete" is circular and gameable—any deletion that drops coverage can cite itself, and a *delete* does not move coverage. In particular, if deleting a claimed duplicate or change-detector test drops line or branch coverage, that is a failed gate (the test was exercising unique code), not an allowed exception.
   - **Replacement wording:** `| Line + branch coverage of non-test source | \`node --test --experimental-test-coverage\`, per file (use \`--test-reporter=lcov\` for machine-readable diffing) | No file drops; an exception is allowed only for a **retarget** (coverage moves to the entry seam) or a **type-impossible / unreachable-branch delete** (uncovered lines named and confirmed unreachable by the validation gate), never for a duplicate deletion |`

2. **Line 151 (`docs/research/test-pruning.md:151`):**
   - **Exact line:** `| Coverage density | Covered source lines per 100 test lines |`
   - **Problem:** Two issues: (a) **Not directly measurable with the named coverage command** — `node --test --experimental-test-coverage`'s default output reports `line %`, `branch %`, `funcs %`, and `uncovered lines`, not an integer count of covered source lines `[V]` (obtaining it requires parsing `--test-reporter=lcov` `LH:` records); (b) **Redundant and Goodhart-prone** — when Gate A holds covered source lines flat, `covered_lines / test_lines` is just the inverse of `Test source lines` (line 149) and rewards golfing test code (violating SWE@Google's DAMP rule).
   - **Replacement wording:** Remove line 151 (replace it with nothing, or replace it with `| Skipped / TODO tests | \`node --test\` summary (\`skipped\`, \`todo\`) |` which is directly emitted by `node --test` `[V]`).

### Non-blocking notes (for context)

- **No composite score:** Agree. Goodhart's Law `[B]` and Rothermel et al. (1998) `[V]` both support hard protection gates plus a multi-metric dashboard over a single headline number.
- **`knip --production` count (line 152):** Passing `--include exports,types --reporter json --no-exit-code` `[V]` isolates test-only exports cleanly without mixing in unused files/dependencies or failing the command on non-zero exit.
- **Flakiness & timing noise (line 150):** Median `duration_ms` of 3 runs is the right way to dampen run-to-run noise; requiring all 3 runs to pass (`fail: 0` across all 3) also gives a free flakiness check. Assertion count is not worth measuring (not exposed by `node:test` and easily gamed).


---

## Round 5 verdict

AGREE


---

## Round 6 verdict

DISAGREE

### Blocking objections

1. **File:** `~\.claude\skills\prune-tests\SCORECARD.md`, **line 47**
   - **Exact line:** `- **Call:** "worth pruning" when flagged tests or test-only exports are non-trivial; otherwise stop here and save the baseline as the record.`
   - **Problem:** `"non-trivial"` is vague and uncheckable on a branch that terminates the run (`SKILL.md:24`). Per `writing-for-agents/SKILL.md` ("Steps and completion criteria"), an uncheckable bound invites inconsistent branching or premature stops across runs.
   - **Replacement wording:** `- **Call:** "stop" if any baseline gate fails, or if flagged tests = 0 and test-only exports = 0 (save the baseline as the record and end the run); otherwise "worth pruning".`

### Non-blocking notes

- **Baseline readout & `flaggedPer100`:** Sound overall. `flaggedPer100` does not violate the no-composite-score rule because protection gates remain separate and pass/fail, and the readout reports per-smell counts alongside the rate. (Minor nit: `baseline.flaggedPer100` in the JSON template is derived from `smells` and `efficiency.tests.before`, so keeping it is optional.)
- **Round-5 faithfulness:** All 7 steps, the protection gates, coverage exception rules, smell catalogue, seam-drift signals, and scorecard groups A–D are faithfully implemented with nothing dropped or distorted.
- **Agent-writing quality:** Strong progressive disclosure (`SKILL.md` is 41 lines, reference and scorecard cleanly behind pointers) and checkable `Done when` criteria on steps 1–4, 6–7. (Minor nit: `SKILL.md:37` could add `Done when the user approves the table.` for consistency with the other steps.)


---

## Round 7 verdict

AGREE


---

## Round 8 verdict

AGREE

All seven pinned definitions are checkable, self-consistent across `SKILL.md`, `REFERENCE.md`, and `SCORECARD.md`, and no remaining wording creates a divergent decision on fencing, flagging, verdicts, commits, or gates.

Optional nit:
- `SCORECARD.md:74` ("Report (step 7)") lists the per-group tables and `keep-doubtful` tests, while `SCORECARD.md:36` also requires reporting each rejected row with the user's reason; echoing "and any rejected rows with their reasons" on line 74 would keep the report checklist in one place.
