# Domain docs

This repo is single-context.

- `GLOSSARY.md` at the root defines the domain vocabulary (Board, Snapshot, Flex, Watched model, Baseline, Change, Drift, Acknowledge).
- `docs/adr/` holds architecture decision records.

## Rules

- Before exploring code for a task, read `GLOSSARY.md` and any ADR relevant to the area. If either is missing, carry on without them.
- Use the glossary's terms in specs, issues, code names and commit messages, and avoid the terms it lists under _Avoid_.
- If a plan conflicts with an ADR, flag the conflict instead of silently working around it.
