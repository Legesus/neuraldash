# NeuralDash

An unofficial VS Code view of Neuralwatt's public energy-per-request board, its model catalog, and its Flex tier, kept traceable to the documents it was read from.

## Board and catalog

**Board**:
The set of models Neuralwatt's energy-pricing page publishes, with their energy per request at a point in time.
_Avoid_: leaderboard, dashboard

**Snapshot**:
One fetched reading of the board, stamped with its source endpoint and fetch time.
_Avoid_: poll, scrape

**Flex**:
Neuralwatt's discounted, queued tier; a model is "on Flex" when the fetched sources list a Flex lane for it.
_Avoid_: cheap tier, batch tier

**Watched model**:
A model the user has singled out: the configured `myModel` or any pinned model.
_Avoid_: favourite, tracked model

**Eval**:
Neuralwatt's own published accuracy result for a model it serves, on one named test, with the period it was run. Belongs to the exact model it was measured on; a variant may show its base model's eval only when labelled as such.
_Avoid_: benchmark, score

**Benchmark**:
An independent capability score for a model from a source other than Neuralwatt.
_Avoid_: eval, rating

## Changes

**Baseline**:
The state of the board and catalog as of the user's last acknowledgement; the reference every change is measured against.
_Avoid_: previous snapshot, last poll

**Change**:
A difference between the baseline and the current state: a model appearing on or leaving the board, joining or leaving Flex, or having its published price changed.
_Avoid_: event, diff, update

**Drift**:
A watched model's energy sitting away from its own 7-day average, by Neuralwatt's published percentage, by more than the user's threshold.
_Avoid_: spike, anomaly

**Acknowledge**:
The user marking the current changes as seen, which moves the baseline to the current state.
_Avoid_: dismiss, clear, reset
