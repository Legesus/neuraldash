# Issue tracker: local markdown

Issues and specs for this repo live as markdown files under `.scratch/`, which is git-ignored.

## Layout

- One folder per feature: `.scratch/<feature-slug>/`
- The spec: `.scratch/<feature-slug>/spec.md`
- One file per ticket: `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`

## File conventions

- Near the top of every spec and issue, a `Status:` line with one of: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`.
- At the bottom, a `## Comments` section. Append dated entries; never rewrite earlier ones.
- Issues link back to their spec and to the issues they're blocked by, using relative paths.

## Wayfinding

- To find work, list `.scratch/*/issues/` and read the `Status:` lines.
- "Publishing" an issue means writing its file; "closing" one means setting its `Status:` and adding a closing comment.
- Read the feature's `spec.md` before starting any of its issues.
