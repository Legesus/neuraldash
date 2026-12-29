# Changes are a state diff against the acknowledged baseline

The "What changed" feature compares the current board and catalog against a stored baseline (the state as of the user's last "Mark all as seen"), not against the previous poll and not as an event log. The previous poll would lose changes within minutes, and an event log would grow without bound and replay blips the user never needed; a diff of two states answers "what is different from what I last saw" and stays small. Acknowledgement is all-at-once so the baseline is always one coherent state, and each change kind is compared only when its source document is present on both sides, so a failed fetch never reads as removals.

## Consequences

- Short-lived changes that revert before the user acknowledges are invisible by design; long-term history is a separate feature.
- Drift is not a change: it is a live condition computed from the current snapshot alone and is unaffected by acknowledgement.
- Only prices published directly by `/v1/models` count as price changes; a model moving between derived or fallback price sources is not a change.
