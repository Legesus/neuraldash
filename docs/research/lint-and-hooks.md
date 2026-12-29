# Linting and Hooks Research

Research date: 2026-12-10. This report reflects the checked-out worktree, which already has uncommitted edits in `package.json`, `tsconfig.json`, `.vscodeignore`, and `.github/workflows/test.yml`, among other files. Those edits were not changed. TypeScript measurements use the checked-out TypeScript 5.9.3 and current worktree sources.

## Summary recommendation

| Tool/check | What it enforces | NeuralDash rule encoded | Cost | Recommend |
|---|---|---|---|---|
| ESLint flat config + typescript-eslint | Syntax and project-specific restrictions; typed async safety | `core/` cannot import `vscode`; ban `eval`, `new Function`, `vm`, and `child_process`; catch floating polling promises | One dev dependency family plus config; typed checks ask TS for project type information | **Yes**; strongest fit and clearest project-specific policy |
| Biome 2.6.10 | Lint and format JS/TS plus several data formats | Helpful general correctness and formatting; restrictions possible but less direct fit for custom exceptions and typed ESLint rule ecosystem | One tool; adopting formatter can rewrite many files | No as primary linter; reconsider if a formatter is later desired. [Biome coverage](https://biomejs.dev/) |
| Oxlint 1.97.0 | Fast JS/TS lint with large ESLint-compatible rule set and type-aware mode | Most restrictions and `no-floating-promises` can be represented | Fast, but type-aware backend and ESLint rule compatibility add another moving part | No for first adoption; viable alternative if lint speed becomes a measured problem. [Oxlint rules](https://oxc.rs/docs/guide/usage/linter/rules), [type-aware mode](https://oxc.rs/docs/guide/usage/linter/type-aware) |
| TypeScript compiler | Type checks and compiler strictness | `core/` constraints are not compiler rules; catches nullability/override/index issues | Already installed and already run by `npm test` | **Yes**; add `noImplicitOverride` immediately; stage other flags |
| Existing `test/grepInvariant.test.ts` | Checks forbidden Neuralwatt catalog literals in flex pipeline | No hardcoded catalog data | Already part of `npm test` | **Keep blocking**; do not replace with a general linter |
| Knip 6.54.0 | Finds unused files, exports, dependencies, and types | Supports small dependency surface and source hygiene | Periodic review needed for extension manifest / test conventions | **Yes, advisory first**; `package.json` `main` is recognized as an entry point. [Entry discovery](https://knip.dev/explanations/entry-files) |
| `npm ls --omit=dev` | Reports installed production dependency tree and invalid/missing packages | Minimal runtime dependency policy | Cheap; verifies install tree, not whether each dependency is used | **Yes in CI/package review**; existing runtime dependency is `node-html-parser` |
| `npx vsce ls` | Shows extension files selected for packaging | Marketplace scanner hygiene and `.vscodeignore` intent | Cheap package-content check; pin `@vscode/vsce` before depending on repeatable CLI behavior | **Yes in CI**; validate against the intended allowlist. [VS Code publishing docs](https://code.visualstudio.com/api/working-with-extensions/publishing-extension) |
| Prettier 3.10.2 | Deterministic formatting | No specific hard rule, improves diff consistency | Repo-wide reformat churn and future formatting gate | No now; defer until current WIP is settled, then opt in incrementally. [Prettier vs linters](https://prettier.io/docs/comparison.html) |
| Git hooks under `.githooks/` | Local pre-commit/pre-push checks | Preserve existing PII protections and optionally add quick lint | No hook framework needed; hook scripts already own lifecycle | **Yes, carefully**; do not slow PII scanning or run the full test suite on each commit |
| Agent PostToolUse hook | Feedback after an edit tool writes a file | Optional quick local lint feedback | Runs repeatedly and cannot replace CI or pre-commit; current configured hook is ZCode PreToolUse for commit/PII only | No for `tsc`; optional targeted ESLint later |

### Tool versions checked

Latest package versions shown by npm during this research: ESLint 10.16.0, `@eslint/js` 10.0.1, `typescript-eslint` 8.75.0, Biome 2.6.10, Oxlint 1.97.0, Knip 6.54.0, and Prettier 3.10.2. This repo currently pins TypeScript with range `^5.9.3`; the installed compiler reports 5.9.3. The current `typescript-eslint` support matrix includes ESLint 10 and TypeScript `<6.1.0`. ESLint 10 requires Node `^20.19.0`, `^22.13.0`, or `>=24`; the existing CI selects Node 22, so confirm its resolved minor is at least 22.13 before pinning ESLint 10. [ESLint npm](https://www.npmjs.com/package/eslint), [`@eslint/js` npm](https://www.npmjs.com/package/%40eslint/js), [typescript-eslint dependency versions](https://typescript-eslint.io/users/dependency-versions/), [typescript-eslint npm](https://www.npmjs.com/package/typescript-eslint), [Biome npm](https://www.npmjs.com/package/%40biomejs/biome), [Oxlint npm](https://www.npmjs.com/package/oxlint), [Knip npm](https://www.npmjs.com/package/knip), [Prettier npm](https://www.npmjs.com/package/prettier).

ESLint flat config is now the standard config shape and supports per-file rules. typescript-eslint's flat-config quickstart supports the same configuration form. [ESLint flat config](https://eslint.org/docs/latest/use/configure/configuration-files), [typescript-eslint quickstart](https://typescript-eslint.io/docs/).

## 1. TypeScript linting

### Recommendation: ESLint flat config + typescript-eslint

Use a root `eslint.config.mjs` and keep lint scope explicit: `src/**/*.ts`, `test/**/*.ts`, plus narrowly listed project scripts when useful. Start from `@eslint/js` recommended and `typescript-eslint` recommended. Do not automatically adopt broad style presets: this repo has no lint baseline yet and the goal is project-specific safety with small rollout diffs.

Start with these rules:

```js
// Illustrative rule fragments; adapt to the installed flat-config API.
{
  files: ["src/core/**/*.ts"],
  rules: {
    "no-restricted-imports": ["error", {
      paths: [{ name: "vscode", message: "Keep core free of VS Code APIs." }],
      patterns: [{ group: ["vscode/*"] }]
    }]
  }
}
```

`no-restricted-imports` covers static imports/exports and TypeScript `import = require()`; it does not cover dynamic imports. Configure project-wide restrictions for both `child_process` and `node:child_process`, and `vm` and `node:vm`; use `no-restricted-modules` for CommonJS `require`. Core ESLint has no computed-`require` rule, so use `no-restricted-syntax` with selectors for non-literal `require(...)` paths and dynamic import of those four restricted module names. [ESLint `no-restricted-imports`](https://eslint.org/docs/latest/rules/no-restricted-imports), [ESLint rules](https://eslint.org/docs/latest/rules/).

Enable core `no-eval`, `no-new-func`, and `no-implied-eval`. `no-restricted-syntax` can close gaps for `ImportExpression` when the source is computed and other patterns the core rules do not cover. These rules are AST-based and do not need TypeScript type information. `child_process` / `vm` module restrictions and computed require checks are also untyped. ESLint core rules documentation lists the rules and their supported syntax. [ESLint rules](https://eslint.org/docs/latest/rules/).

Use `no-floating-promises` for async polling and timer callbacks. This is a typed rule: enable `parserOptions.projectService: true` and use the existing `tsconfig.json`; the rule checks that promise-returning calls are awaited, returned, explicitly voided, or otherwise handled. Consider `no-misused-promises` too, especially for callbacks passed to APIs typed as synchronous. [typescript-eslint `no-floating-promises`](https://typescript-eslint.io/rules/no-floating-promises/), [typed linting setup](https://typescript-eslint.io/linting/typed-linting/), [project service](https://typescript-eslint.io/packages/parser/).

An illustrative flat-config skeleton:

```js
import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["out/**", "node_modules/**", ".scratch/**"] },
  {
    files: ["src/**/*.ts", "test/**/*.ts"],
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    languageOptions: {
      parserOptions: { projectService: true }
    },
    rules: {
      "no-eval": "error",
      "no-new-func": "error",
      "no-implied-eval": "error",
      "no-restricted-modules": ["error", "child_process", "node:child_process", "vm", "node:vm"],
      "no-restricted-imports": ["error", {
        paths: ["child_process", "node:child_process", "vm", "node:vm"]
      }],
      "no-restricted-syntax": ["error", {
        selector: "CallExpression[callee.name='require'][arguments.0.type!='Literal']",
        message: "Use only literal runtime module paths."
      }, {
        selector: "ImportExpression[source.value=/^(node:)?(child_process|vm)$/]",
        message: "Do not load child_process or vm dynamically."
      }],
      "@typescript-eslint/no-floating-promises": "error"
    }
  },
  {
    files: ["src/core/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        paths: [{ name: "vscode", message: "Keep core free of VS Code APIs." }],
        patterns: [{ group: ["vscode/*"] }]
      }]
    }
  }
);
```

Treat this as the policy shape, not a ready-to-copy config: verify rule ownership and option schemas against the chosen versions during implementation. ESLint's core restriction rules can catch import forms, but the static no-hardcoded-data invariant is semantic/project-specific: keep `grepInvariant.test.ts` blocking, and expand its source coverage only when the flex pipeline changes. Linting cannot safely infer whether arbitrary numbers or names are live Neuralwatt facts.

### Typed vs untyped rules and cost

Untyped lint runs parse and inspect syntax without constructing project type information. Use it for banned imports/modules, `eval`/`Function`, simple correctness rules, and ordinary style rules. Typed rules such as `@typescript-eslint/no-floating-promises`, `no-misused-promises`, `await-thenable`, and `no-unsafe-*` need type information and can surface type-sensitive issues a syntax-only linter cannot.

`parserOptions.projectService: true` asks TypeScript to build type information. typescript-eslint recommends project service because it uses the same project service and `tsconfig.json` view as the editor; the tradeoff is an additional TypeScript program build and memory/time cost on lint. Here `npm test` already runs `tsc`, so typed ESLint may overlap compiler work. Measure CI and local duration before adding more typed rules. Keep `no-floating-promises` as the first typed rule because the controller's asynchronous polling behavior makes missed rejections consequential. [Typed linting performance note](https://typescript-eslint.io/linting/typed-linting/), [project service guidance](https://typescript-eslint.io/troubleshooting/typed-linting/).

### Alternatives

**Biome:** a single Rust-based formatter/linter with broad TS support and a recommended preset. It is attractive if the project also wants consistent formatting. Its rule surface differs from ESLint; verify that project-specific restrictions and typed promise checks are represented before selecting it as the only linter. [Biome linter configuration](https://biomejs.dev/reference/configuration/), [Biome rules](https://biomejs.dev/linter/rules/).

**Oxlint:** much faster than ESLint and includes built-in ESLint/TypeScript-derived rules. Its current rule catalog includes `typescript/no-floating-promises`; type-aware mode requires a TypeScript-aware backend (`tsgolint` or `tsrs`) and is still a distinct execution path to maintain. It is a reasonable future replacement if measured lint time warrants it, but ESLint provides the more familiar custom policy surface for a first pass. [Oxlint rule catalog](https://oxc.rs/docs/guide/usage/linter/rules), [type-aware implementation](https://oxc.rs/docs/guide/usage/linter/type-aware), [Oxlint configuration](https://oxc.rs/docs/guide/usage/linter/config).

## 2. TypeScript strictness flags

Measured with `npx tsc --noEmit -p . --pretty false --<flag>` using installed TypeScript 5.9.3. Baseline: 0 diagnostics. The table reports additional diagnostics with each flag independently enabled; counts are from the current uncommitted worktree and will change as source changes.

| Flag | New diagnostics | Recommendation |
|---|---:|---|
| `noImplicitOverride` | 0 | Enable now. Low-risk guard for subclass overrides. |
| `useUnknownInCatchVariables` | 0 | Already implied by current `strict: true`; explicit setting is redundant. |
| `noImplicitReturns` | 0 | Enable if desired; catches non-exhaustive return paths, with zero current repair work. |
| `noFallthroughCasesInSwitch` | 0 | Enable; cheap switch safety check. |
| `noUncheckedIndexedAccess` | 136 | Defer, then fix in focused modules. It exposes unchecked array/map/index assumptions but is a broad change. |
| `exactOptionalPropertyTypes` | 19 | Defer to a small cleanup; clarifies omitted vs explicitly `undefined`, with 19 assignments/call shapes to resolve. |
| `noPropertyAccessFromIndexSignature` | 26 | Optional preference; mostly forces bracket access for intentionally open records, so lower value than the nullability flags. |
| `noUnusedLocals` | 8 | Prefer ESLint's unused checks or clean the known set separately; compiler flag may create overlap. |
| `noUnusedParameters` | 2 | Same; clean if useful, but linter can handle unused arguments with less compiler coupling. |

The zero-count rows above were still run individually. TypeScript's TSConfig reference explains that `noUncheckedIndexedAccess` adds `undefined` for undeclared index-signature properties, `exactOptionalPropertyTypes` distinguishes an absent optional property from a present property set to `undefined`, and `noImplicitOverride` requires explicit override markers. [TSConfig reference](https://www.typescriptlang.org/tsconfig/).

Current `strict: true` already enables `useUnknownInCatchVariables`; `noImplicitOverride`, `noImplicitReturns`, `noFallthroughCasesInSwitch`, and the index/optional flags are separate switches. [TypeScript strict option](https://www.typescriptlang.org/tsconfig/strict.html), [TSConfig reference](https://www.typescriptlang.org/tsconfig/).

## 3. Dead-code and dependency checks

**Knip** is the best fit for a periodic dead-code/dependency audit. Its entry discovery reads `package.json` `main`, so `./out/src/extension.js` seeds the runtime graph; it also reads package scripts and configuration. Configure/test its understanding of `src/extension.ts` as the source corresponding to compiled `main`, include `test/**/*.ts` as test entries, and include scripts intentionally run by CI. Start with report-only review; exported VS Code activation functions and manifest commands can be externally referenced and should not be deleted on a false positive. [Knip entry files](https://knip.dev/explanations/entry-files), [Knip configuration](https://knip.dev/reference/configuration), [Knip script parser](https://knip.dev/features/script-parser).

`depcheck` is less compelling as a second scanner: package manifest entries are the dependency surface, but static scanners can miss dependencies used indirectly by VS Code manifests, scripts, test setup, or packaging. Avoid running both Knip and depcheck as blocking gates until they prove complementary. Knip's source graph and dependency report is enough to start.

`npm ls --omit=dev` is a useful small check after `npm ci`: it shows the production dependency tree and errors for invalid/missing installed packages. It does not prove that a declared dependency is actually used. Keep it separate from dead-code analysis and run it before a release/package step; runtime dependency policy still requires review of every new production dependency. [npm `ls`](https://docs.npmjs.com/cli/v11/commands/npm-ls/).

## 4. Formatting

Do not add a formatter in the same rollout as lint rules. The repo has no configured formatter, and a repo-wide Prettier or Biome format would touch existing source and tests broadly. The current worktree has many uncommitted source changes; mass formatting would mix changes into that WIP and make attribution/review harder.

If formatting is later wanted, choose Prettier as a dedicated formatter and add a checked-in config, `format:check`, and editor guidance. Prettier intentionally owns formatting while ESLint owns bug/policy rules. Biome is a valid one-tool format/lint alternative, but switching would tie formatting and lint selection together. First format only new or deliberately edited files, then consider a standalone cleanup commit after the current WIP is integrated. [Prettier comparison](https://prettier.io/docs/comparison.html), [Prettier docs](https://prettier.io/docs/), [Biome](https://biomejs.dev/).

## 5. Git hooks

The existing `core.hooksPath=.githooks` setup already owns `pre-commit`, `commit-msg`, and `pre-push`; no Husky or Lefthook is needed. Git invokes these hooks from the worktree root, and a nonzero `pre-commit` status aborts the commit. Keep PII scanning and identity checks first, fail-closed behavior intact, and never replace the current hook scripts with a framework wrapper. [Git hooks manual](https://git-scm.com/docs/githooks).

Suggested integration:

1. Preserve current staged-diff PII and identity scans in `.githooks/pre-commit` exactly as they are.
2. Add an optional fast syntax-lint step after PII checks, restricted to staged `.ts` paths when any exist. Avoid grep-based file discovery: use `git diff --cached --name-only -z --diff-filter=ACMR -- '*.ts'` and a small Node helper or NUL-safe tool; Git Bash's `grep` is ugrep in this environment. Avoid shell word splitting over filenames.
3. A staged-path lint command reads working-tree file contents, which may differ from staged blobs when the user has unstaged edits to the same file. For exact staged-content checking, either use a tested temporary-index/materialization helper or omit pre-commit lint and rely on CI. Do not introduce a fragile custom index checkout just to save seconds.
4. Run full `npm test` in CI. If local pre-push checks are desired later, run `npm test` once there rather than duplicating `tsc` in both hooks; benchmark it first and allow the existing commit/push workflow to remain usable.

Avoid auto-fix in hooks. Auto-fix can modify unstaged files or alter staged state. Do not invoke `grep` for staged file listing; NUL-delimited Git output avoids path splitting and ugrep differences. Do not use `--no-verify`; existing policy denies bypasses.

## 6. Claude Code / agent hooks

The current `.zcode/config.json` wires `.githooks/zcode-pretooluse.mjs` to `PreToolUse` Bash calls. That script specifically checks commit commands and scans the impending commit diff for PII; it is neither a Claude Code `PostToolUse` hook nor a lint hook. Keep its scope and PII behavior separate.

Claude Code supports `PostToolUse` hooks and can match file-edit tool events. However, running `tsc` after every file edit is a poor fit: TypeScript checks the whole configured project, so multi-file changes repeatedly rebuild the same program and intermediate edits commonly fail. It also cannot replace CI. If agents repeatedly miss simple constraints, an optional targeted ESLint PostToolUse hook can lint only a completed `.ts` file and report output as feedback; treat it as advisory, add timeout and matcher filters, and do not run auto-fixes. Start with no lint agent hook until actual repeated misses justify the maintenance. [Claude Code hooks](https://code.claude.com/docs/en/hooks), [PostToolUse event](https://code.claude.com/docs/en/hooks#posttooluse).

## 7. CI additions

Current workflow already runs `npm ci` and `npm test` on push, pull request, and manual dispatch; `npm test` compiles with the pinned compiler then runs `node:test`.

Recommended after ESLint is established:

```yaml
- run: npm run lint
- run: npm test
- run: npm ls --omit=dev
- run: npx vsce ls
```

Add `lint` to `package.json` and pin tool versions in the lockfile. A separate `typecheck` script (`tsc --noEmit -p .`) is useful for developer clarity, but CI need not run both it and `npm test`, since `npm test` already compiles. `npx vsce ls` should be followed by an allowlist assertion or a reviewed snapshot: the project instructions require package contents limited to intended runtime output/assets, manifest/docs, and runtime dependencies, with scratch files, `.github`, `.githooks`, `.zcode`, and local artifacts excluded. Use a pinned `@vscode/vsce` dev dependency to avoid `npx` silently selecting a moving version. Official VS Code docs define `vsce` as the extension package/publish CLI. [VS Code publishing](https://code.visualstudio.com/api/working-with-extensions/publishing-extension), [GitHub Actions Node setup](https://github.com/actions/setup-node).

`npm ls --omit=dev` checks the installed production tree but does not assert the packed VSIX contents; `vsce ls` covers the package file selection. Keep both only if each is useful: a package-content check is higher value for Marketplace hygiene.

## 8. `CODING_STANDARDS.md` outline

The repo's code-review skill reads this exact root filename. Keep it concise and put human judgment rules there; duplicate mechanically enforced rules only as a pointer to their source of truth.

Suggested outline:

1. **Purpose and scope** — TypeScript VS Code extension; name `src/core/` as pure, VS Code-free logic.
2. **Data provenance and domain invariants** — no hardcoded Neuralwatt catalog facts; source ranking and endpoint truth rules; preserve traceability in displayed data; link to `AGENTS.md` and `test/grepInvariant.test.ts`.
3. **Architecture boundaries** — extension/controller/provider/UI/core responsibilities; keep `vscode` imports out of `core/`.
4. **Async behavior** — polling lifecycle, cancellation/disposal, errors, timer callbacks, promises must be handled; link to `no-floating-promises` once lint is live.
5. **Security and packaging** — fixed HTTPS endpoints; no dynamic code or computed runtime module paths; minimal runtime deps; readable TypeScript output; no base64 except binary payloads; package allowlist.
6. **Presentation and UX constraints** — avoid redesign without request; tooltip parity between model/flex paths; trusted markdown escaping and data URI constraints.
7. **Testing expectations** — core logic stays VS-Code-free and testable under `node:test`; test data invariants remain blocking; tests required for behavioral changes as defined by project policy.
8. **Review judgment calls** — clarity over abstraction, preserve provenance, keep changes narrow, don't expand legacy registry hardcoding, avoid speculative dependencies, explain user-visible behavior.
9. **Mechanical checks index** — commands and mappings: `npm test`; `npm run lint`; `no-restricted-imports` for core; no-eval/new-func/no-implied-eval/restricted modules; typed `no-floating-promises`; Knip audit; `npm ls --omit=dev`; `npx vsce ls`.

Rules to leave mechanical: import boundaries, banned APIs/modules, floating promises, compiler flags, catalog-literal grep invariant, package allowlist. Rules needing judgment: correct source for a new displayed fact, data provenance interpretation, when an abstraction is worth it, whether UX changes respect existing product behavior, whether a flagged extension export is actually externally referenced.

## Proposed rollout order

Each stage can land independently after the current uncommitted work is committed or otherwise settled; no stage requires mass-editing existing source files.

1. Add root `CODING_STANDARDS.md` and link it to existing project instructions; documentation-only.
2. Add lint dependencies/config and lint script in an isolated change. Begin with source-boundary/dynamic-code bans; run lint without formatting or autofix. Fix only findings in files intentionally included in that change.
3. Enable untyped lint in CI. Keep `npm test` as the existing compile-and-test gate.
4. Enable typed `no-floating-promises` after checking lint duration and fixing async findings in focused commits. Don't add a per-edit TypeScript hook.
5. Add `noImplicitOverride`, `noImplicitReturns`, and `noFallthroughCasesInSwitch` to `tsconfig.json` in a dedicated config change; measurements show no current diagnostics.
6. Tackle `exactOptionalPropertyTypes` in a separate slice (19 diagnostics), then reassess `noUncheckedIndexedAccess` by module (136 diagnostics). Avoid combining them with unrelated feature work.
7. Add Knip as a report-only CI artifact or scheduled/manual command, review false positives, then decide whether it should block PRs.
8. Add the pinned `vsce ls` package allowlist check and `npm ls --omit=dev` after confirming packaged files and runtime dependency tree.
9. Consider staged-file lint in pre-commit only if developers need it; preserve PII hook semantics and prove behavior with staged/unstaged same-file cases first.
10. Decide on formatting separately. If adopted, do one explicit formatting-only commit after WIP settles; don't mix formatter churn into lint or feature changes.
