# Coding standards

NeuralDash is a TypeScript VS Code extension. Keep `src/core/` pure and free of VS Code dependencies so its logic stays testable under plain Node.

## Data and provenance

Never hardcode Neuralwatt catalog facts, measurements, prices, model names, or tier membership. Derive them from fetched sources. Preserve each displayed value's endpoint and fetch-time provenance. Read [AGENTS.md](AGENTS.md) before changing data-source behavior; `test/grepInvariant.test.ts` enforces catalog-literal restrictions.

Use the energy-pricing HTML page for board measurements. Use the performance view only for its flex membership tags. `/v1/models` provides catalog pricing, not board data. Keep source precedence and SHA-256 body change detection intact.

## Architecture

Keep activation and orchestration in the extension/controller layer, network and persistence in providers, presentation in UI, and deterministic transformations in `src/core/`. Avoid abstractions that do not clarify ownership or enable a real reuse point. Keep changes narrow and preserve traceability across layers.

## Async behavior

Handle every promise and preserve polling lifecycle, cancellation, disposal, timer behavior, and error reporting. Return promises when callers need to coordinate completion. Use explicit fire-and-forget only when the operation has its own error handling.

## Security and packaging

Keep network endpoints fixed, public, and HTTPS. Do not add dynamic code, computed runtime module paths, obfuscation, or unnecessary runtime dependencies. Ship readable TypeScript output. Encode SVG data URIs with `encodeURIComponent`; use base64 only for required binary PNG payloads. Check the VSIX contents before release.

## Presentation and UX

Preserve existing product behavior unless a change is requested. Apply tooltip changes to both model and flex assembly paths. Escape `&`, `<`, and `>` in trusted tooltip markdown. Keep the required trailing semicolon in span-style regexes and percent-encode parentheses in data URIs.

## Testing and review

Keep core logic testable without a VS Code host. Add focused `node:test` coverage for behavior changes and preserve blocking catalog invariants. Prefer clear local logic over speculative dependencies. Review user-visible behavior, source provenance, lifecycle handling, and package contents when those areas change.

## Mechanical checks

- The pre-push hook lints the working tree, not the pushed commits.
- `npm test`: compile and run tests; `test/grepInvariant.test.ts`: catalog literals.
- `npm run lint`: errors from `no-restricted-imports`, `@typescript-eslint/no-restricted-imports`, `no-restricted-syntax`, `no-eval`, `no-new-func`, `@typescript-eslint/no-implied-eval`, `@typescript-eslint/no-require-imports`, `@typescript-eslint/no-floating-promises`, and `@typescript-eslint/no-misused-promises`; warnings from `@typescript-eslint/no-unused-vars`, `no-irregular-whitespace`, and `no-useless-assignment`.
- `npm run typecheck`: `noImplicitOverride`, `noImplicitReturns`, and `noFallthroughCasesInSwitch`.
- `npm run knip`: advisory unused-code report.
- `npm ls --omit=dev`: runtime dependency tree.
- `set -o pipefail; npm run package:ls --silent | node .github/scripts/check-package-files.mjs`: package allowlist.
