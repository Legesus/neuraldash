# Research: pruning a test suite

Status: research notes for a future `prune-tests` skill. Read-only investigation; no tests or source were changed.
Location follows the repo convention for research notes (`docs/research/`, alongside `lint-and-hooks.md` and `feature-ideas.md`).

**Verification key.** [V] means the quoted text was checked against the live page on 2026-12-12 with an exact-phrase probe. [B] means the claim comes from a book or paper by the author and was cited from its published edition but **not re-fetched in this session**. Before anyone quotes a [B] item verbatim in the skill, re-check it.

## 1. Criteria for test value and deletion

### Kent Beck: Test Desiderata [V]
Source: https://testdesiderata.com/ (Beck's own site, linked from https://kentbeck.github.io/TestDesiderata/).
These are the properties as he states them:
- "Isolated — tests should return the same results regardless of the order in which they are run."
- "Composable — I should be able to test different dimensions of variability separately and combine the results."
- "Deterministic — if nothing changes, the test result shouldn't change."
- "Structure-insensitive — tests should not change their result if the structure of the code changes."
- "Specific — if a test fails, the cause of the failure should be obvious."
- "Predictive — if the tests all pass, then the code under test should be suitable for production."
- "Inspiring — passing the tests should inspire confidence"

The page also lists Fast, Writable, Readable, Behavioral and Automated. It says the properties trade off against each other ("Some properties support each other…"). That makes them a scoring lens, not a pass/fail gate.

### Software Engineering at Google, ch. 12 "Unit Testing" [V]
Source: https://abseil.io/resources/swe-book/html/ch12.html
- Definition: "a brittle test is one that fails in the face of an unrelated change to production code that does not introduce any real bugs" (section "Preventing Brittle Tests").
- Section headings that serve as rules: "Strive for Unchanging Tests", "Test via Public APIs", "Test State, Not Interactions", and "DAMP" over DRY for test code.
- The implication for pruning: a test that has to be edited during pure refactors is a cost signal. Rewrite it against the public API, or delete it if another test already covers that behavior through the API.

### Google Testing Blog: "Change-Detector Tests Considered Harmful" (2015) [V: page fetched]
Source: https://testing.googleblog.com/2015/01/testing-on-toilet-change-detector-tests.html
The post covers tests that merely mirror the implementation, such as asserting on the exact calls made. They fail on any change and catch no bugs, and the post recommends deleting them. This is the canonical "implementation-coupled" deletion case.

### Ham Vocke / Martin Fowler: "The Practical Test Pyramid" [V: passage retrieved]
Source: https://martinfowler.com/articles/practical-test-pyramid.html, section on avoiding test duplication:
> "If you have tested all conditions confidently on a lower-level test, there's no need to keep a higher-level test in your test suite. It just doesn't add more confidence that everything's working. Having redundant tests will become annoying in your daily work. Your test suite will be slower and you need to change more tests when you change the behaviour of your code."

This is a direct primary licence to delete cross-level duplicates. Its companion rule is to push a failing higher-level test down to a lower-level test.

### Vladimir Khorikov: *Unit Testing Principles, Practices, and Patterns* (Manning, 2020) [B]
Source: https://www.manning.com/books/unit-testing (ch. 4)
- The four pillars of a good test are protection against regressions, resistance to refactoring, fast feedback and maintainability. A test's value is roughly the *product* of the four, so a test scoring ~0 on any one pillar is worth ~0.
- Resistance to refactoring is framed as avoiding false positives. Khorikov argues this pillar is effectively non-negotiable, which means tests coupled to implementation should be rewritten or removed.
- Ch. 2/5: he distinguishes the observable behavior of an API from implementation details, and treats mocks of intra-system communication as brittle. Mocks belong only on unmanaged out-of-process dependencies. This matches `mocking.md` in the user's tdd skill.
- The trivial-code quadrant (low complexity, few collaborators) is code that "shouldn't be tested at all".

### Mark Seemann and J.B. Rainsberger [B, not fetched]
- Seemann's blog (https://blog.ploeh.dk) repeatedly treats tests as code with a maintenance cost and argues that test code deserves the same refactoring discipline. Cite a specific post only after fetching it.
- Rainsberger's "Integrated Tests Are A Scam" (https://blog.thecodewhisperer.com/permalink/integrated-tests-are-a-scam) argues against piling on slow, combinatorial integrated tests to cover what focused tests plus contract tests already cover. This is relevant to merging overlapping integration-style tests. Fetch before quoting.

## 2. Mechanical signals

### Mutation testing: Stryker [V]
Source: https://stryker-mutator.io/docs/mutation-testing-elements/mutant-states-and-metrics/
- "**Survived** When all tests passed while this mutant was active, the mutant survived."
- A no-coverage state: "The mutant isn't covered by one of your tests and survived as a result."
- "Timeout" and "Compile error" states exist. Compile-error mutants are "not represented in your mutation score". This describes mutants that fail to compile, not test inputs TypeScript rejects; it is no evidence for deleting type-impossible input tests.
- How to use it for pruning: the docs define survivors as a sign of *missing* tests. They do **not** provide a "redundant test" metric. To find a test that kills nothing unique, remove it (or exclude it) and re-run on the affected file. If the killed set is unchanged, that test adds no mutation-detected protection. This is an inference from the state definitions, not a documented Stryker feature. StrykerJS supports the `node:test` runner only through a command runner (unverified for this repo; check https://stryker-mutator.io/docs/stryker-js/ before relying on it).

### Coverage-based test-suite reduction [B]
- Rothermel, Harrold, Ostrin & Hong, "An Empirical Study of the Effects of Minimization on the Fault Detection Capabilities of Test Suites", ICSM 1998 (https://doi.org/10.1109/ICSM.1998.738487). They found that coverage-preserving minimization can **substantially reduce fault-detection ability**. This contrasts with Wong et al. (1995), who reported small loss.
- Harrold, Gupta & Soffa, "A methodology for controlling the size of a test suite", ACM TOSEM 2(3), 1993 (https://doi.org/10.1145/152388.152391). This is the classic heuristic for selecting a representative subset that preserves requirement coverage.
- **Takeaway:** "this test covers no unique lines" is necessary but *not sufficient* evidence for deletion. Coverage-equal tests often differ in the values they assert on.

### Node built-in coverage [V]
Source: https://nodejs.org/api/test.html §"Collecting code coverage" (Node v26.15.0 docs)
- The feature is still "Stability: 1 - Experimental" and is enabled with `--experimental-test-coverage`. The docs state that `--test-coverage-include` / `--test-coverage-exclude` exist and that test files are excluded by default. An `lcov` reporter exists: `node --test --experimental-test-coverage --test-reporter=lcov --test-reporter-destination=lcov.info`.
- `/* node:coverage disable */ … /* node:coverage enable */` comments exist. The skill should not add these to hide code.
- For per-test unique coverage, run one test file (or `--test-name-pattern`) at a time and diff the lcov output. Node has no built-in per-test coverage attribution (inferred from the docs, which describe only an aggregate report).

### Flaky tests [B]
- Luo, Hariri, Eloussi & Marinov, "An Empirical Analysis of Flaky Tests", FSE 2014 (https://doi.org/10.1145/2635868.2635920). Top root causes: async wait, concurrency, test-order dependency.
- A flaky test violates Beck's *Deterministic* desideratum. The fix is usually to repair it, not delete it. Delete it only if it is also a duplicate.

## 3. Improbable cases: keep or delete

- **Keep at boundaries.** In `mocking.md` the user's skill already says system boundaries are external APIs, the filesystem and time. In this repo, the boundaries are the scraped HTML board, `/v1/models` JSON, `/models` cards and the on-disk caches (AGENTS.md, "Data-source truth rules"). Malformed, empty, stale-schema and corrupt-cache inputs are *probable* at those boundaries even when they look odd. Khorikov's out-of-process dependency framing [B] and SWE@Google's "test via public APIs" [V] both point to testing at the boundary entry point.
- **Delete inside typed code.** If an input is unrepresentable under the TS type at a non-boundary function (e.g. `null` passed where the signature forbids it and every caller is typed), the test guards a state the compiler already forbids. Exception: a value that *crossed a boundary untyped* (JSON.parse output, old-cache JSON) is not protected by the type. `src/core/types.ts:50-52` documents exactly this case: `sparkline?` is optional because old-cache JSON lacks it.
- **Validation gate (review round 1).** `JSON.parse` and `as` casts launder untyped data into typed `src/core/*` signatures. An input counts as type-impossible only after confirming that the boundary that feeds the function *validates* that invariant at runtime; if no runtime check exists, the test guards a live boundary and stays.
- **Seam drift (user observation).** Early tests target modules while they are still exposed. As the pipeline grows, an upstream gate (parser, validator, normaliser) starts filtering inputs, and the early test keeps exercising inputs the pipeline can no longer deliver, at a seam nobody calls from outside. Signals, all three needed:
  1. *Reachability:* the tested symbol's only non-test callers are pipeline-internal (CodeGraph callers; knip flags an export used only by tests).
  2. *Gate:* every such caller passes the input through a runtime check that excludes the test's input (same validation gate as above).
  3. *Order:* the test's introducing commit predates the gate's commit (`git log -S` on both), which confirms drift, not deliberate defence in depth.

  Action: prefer **retarget** over delete. Move the behaviour the test describes to the pipeline's entry seam, and delete only the cases the gate makes unreachable. Then un-export the internal symbol so the suite can no longer bind to it. The gate itself must keep its own tests; drift moves protection to the gate, it never removes it. This refines Vocke's "keep the lower-level test": that rule applies when both levels see the same reachable conditions, not when the lower level tests conditions the higher level has gated off.
- **Keep past regressions.** A test written for a real bug is protection against regressions in Khorikov's first pillar [B]. Find it with git archaeology (§4) before judging it improbable.
- **Keep invariant guards.** `test/grepInvariant.test.ts` is blocking by project rule (AGENTS.md "Blocking invariants"), and weakening it is forbidden. Any prune skill must exclude this class by name.

## 4. Safety process

- **Archaeology** (git docs: https://git-scm.com/docs/git-log, https://git-scm.com/docs/git-blame):
  - `git log -S'<literal from the test>' -- test/` finds the commit that introduced it. That commit's message or linked issue says why the test exists.
  - `git log -L :<testName>:test/x.test.ts` traces a single function's history.
  - `git blame -w -C` finds lines moved between files.
  - Blind spot: a fix squashed into a feature commit hides regression intent. An empty history is not evidence a test is safe to delete.
- **Small batches.** Remove one concern's candidates per commit, keep `npm test` green, and put the evidence in the message. This follows AGENTS.md: the author runs work in parallel, so `git status` and `git log` come first.
- **Merge before delete.** When several tests assert the same behavior on minor input variants, prefer a single table-driven test. This keeps the values and loses the boilerplate (DAMP caution in SWE@Google ch. 12 [V]: do not over-DRY until intent is lost).

## 5. Fit with the user's existing skills

- **Agrees:** tdd/SKILL.md's "Implementation-coupled" anti-pattern ("breaks when you refactor but behavior hasn't changed") is Beck's *Structure-insensitive*, SWE@Google's *brittle test* and Google's *change-detector* test. The "Tautological" anti-pattern maps to tests that can never fail. Under mutation testing they kill nothing. Treat both as prime deletion or rewrite candidates.
- **Agrees:** mocking.md's "mock at system boundaries only" matches Khorikov [B] and SWE@Google "Test State, Not Interactions" [V]. Tests asserting on call counts or order (tests.md red flags) are candidates.
- **Tension:** tests.md's "One logical assertion per test" can multiply near-duplicate tests. A prune pass that merges them into table-driven cases should keep one *logical* behavior per case, which keeps the rule intact.
- **Tension:** the tdd skill's "Test only at pre-agreed seams" suggests that prune-tests should also ask the user to confirm the seams, then flag tests sitting off-seam. This is consistent, but it adds a user checkpoint.
- **Form:** writing-for-agents/SKILL.md requires steps with **checkable, exhaustive completion criteria**, a front-loaded description with one trigger per branch, and disclosure of reference material (the criteria catalogue) behind a pointer. The citations in this file belong in a disclosed reference file, not in SKILL.md.

## Implications for a prune-tests skill

Candidate steps, each with a completion criterion (merged plan, round 2: own research + Neon review in `test-pruning-neon.md`):

1. **Baseline.** Run `git status`, `git log -5`, `npm test`, and a `src/core` coverage snapshot (`node --test --experimental-test-coverage`; test files are excluded by default, Node v22.5.0+, and a custom `--test-coverage-exclude` replaces that default rather than adding to it). Done when the suite is green and the test count and coverage are recorded. Stop if the suite is red or WIP you don't own is present.
2. **Fence off the protected set.** Fence whole files that are pure invariants (e.g. `grepInvariant.test.ts`); in mixed files, fence individual tests: boundary-parsing tests (HTML board, `/v1/models`, cards, caches) and regression tests. Done when every test is protected or candidate.
3. **Triage by smell, then dig only on flagged tests.**
   - (a) Smell pass over every candidate: implementation-coupled, tautological, interaction or call-order assertions, private-symbol imports, duplicate of another test, input the types rule out, ignored tests (`test.skip`, `test.todo`), seam drift. Run `knip --production` once to list production exports used only by tests; it misses exports with any production importer, so confirm pipeline-internal reachability with CodeGraph callers.
   - (b) Flagged tests only: archaeology (`git log -S`, `git log -L`; an empty history is not evidence), the validation gate for type-impossible claims, and all three seam-drift signals (§3).
   - (c) Flagged duplicates only: a coverage check, one file or `--test-name-pattern` at a time. Confirm the runner executed at least one test, because a non-matching parent silently skips its subtests. Skip mutation testing unless Stryker is already configured.

   Done when every flagged test has its evidence recorded.
4. **Classify** each candidate as delete, merge (table-drive), retarget, rewrite (move to the public API) or keep, with the rule that decides it:
   - *Delete*: an unrepresentable input in typed code with no boundary crossing and a confirmed runtime check at the boundary. Or the test is fully subsumed by another test that asserts the same values (not merely the same lines, per Rothermel 1998); when two tests see the same reachable inputs, keep the lower-level, more specific one (Vocke). Or it is a change-detector test with no behavioral assertion. Or it is an abandoned `test.skip`/`test.todo` whose behaviour no longer exists.
   - *Retarget* (seam drift, all three signals): move the behaviour to the pipeline's entry seam, delete only the gated-off cases, un-export the internal symbol. The gate keeps its own tests.
   - *Keep*: the input can arrive across a boundary (network, disk, cache, user settings). Or the introducing commit is a bug fix. Or the test is an invariant.
   - When unsure, keep it and note the doubt.
5. **Present the plan** to the user as a table of test, verdict, evidence and source rule. Wait for approval, because deletion is a hard-to-reverse change to the shared suite.
6. **Apply in small batches.** One concern per commit (DelTest: real deletions are 1-2 tests per commit), with `npm run compile`, `npm test`, `npm run lint`, `npm run typecheck` and `npm run knip` (orphaned fixtures and helpers) all green after each, and the evidence in the commit message (written via `-F` file per the user's CLAUDE.md). Done when every approved row is applied or explicitly skipped.
7. **Report.** Before and after test counts, the coverage delta against the step 1 snapshot (should be about zero on `src/core`), and the list of kept-but-doubtful tests.

Criteria to disclose in a reference file: Beck desiderata, SWE@Google brittle/public-API/state-not-interactions, Vocke's "no need to keep a higher-level test", Khorikov's four pillars (re-verify), Meszaros Fragile Test / Overspecified Software, van Deursen smells (Sensitive Equality, Ignored Test), the seam-drift signals, and the Rothermel caveat that coverage equivalence ≠ fault-detection equivalence.

## Scorecard (measuring a prune)

Design rule: **hard gates plus a dashboard, never one composite score.** A single number invites gaming the metric (Goodhart), and Rothermel 1998 shows coverage parity does not prove fault-detection parity, so the protection side is a pass/fail gate, not a quantity to trade against savings.

Step 1 captures every metric below as the **baseline**; step 7 fills in **after** and the delta. Write both to `.scratch/prune-tests/scorecard-<YYYY-MM-DD>.json` (one file per run, so runs can be compared over time) and render it as a table in the report.

**A. Protection gates (must all pass, or the prune is rolled back)**

| Metric | How measured | Pass rule |
|---|---|---|
| Line + branch coverage of non-test source | `node --test --experimental-test-coverage`, per file (`--test-reporter=lcov` for machine-readable diffing) | No file drops. Exceptions: a **retarget** (coverage moves to the entry seam), or a **type-impossible / unreachable-branch delete** whose uncovered lines are named and confirmed unreachable by the validation gate. Never for a duplicate deletion: a true duplicate cannot drop coverage |
| Protected tests | Count of tests fenced in step 2 | Unchanged |
| Quality gates | `compile`, `test`, `lint`, `typecheck`, `knip` | All green |
| Stability | The 3 timing runs in B | 3/3 green (a free flakiness check) |
| Mutation score (only if Stryker is configured) | Stryker on files touched by deletions | Not lower |

**B. Efficiency (the win being bought)**

| Metric | How measured |
|---|---|
| Test count | `node --test` summary (`tests`) |
| Test source lines | Non-blank lines under the test directory |
| Suite wall time | Median `duration_ms` of 3 runs |
| Skipped / to-do tests | `node --test` summary (`skipped`, `todo`) |
| Test-only exports | `knip --production --include exports,types --reporter json --no-exit-code` count (seam-drift residue) |

**C. Suite health (smells remaining)**

Count of flagged tests per smell category from step 3(a), before and after: implementation-coupled, tautological, interaction or call-order, duplicate, type-impossible input, ignored, seam drift.

**D. Process quality (is the method trustworthy)**

| Metric | Meaning |
|---|---|
| Verdict mix | Delete / merge / retarget / rewrite / keep / keep-doubtful counts |
| Approval rate | Rows the user approved ÷ rows proposed (low means the evidence is weak) |
| Escapes | Pruned tests restored later, counted on the next run from `git log` (the only direct measure of a wrong deletion) |
