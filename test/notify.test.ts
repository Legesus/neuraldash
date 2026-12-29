import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { decideNotification, nextLocalMidnight } from "../src/core/notify";
import type { DriftRow } from "../src/core/drift";
import type { ChangesSection } from "../src/core/changes";

const REPO_ROOT = path.resolve(__dirname, "..", "..");
const NOW = Date.parse("2026-01-01T12:00:00.000Z");
const SINCE = "2026-01-01T00:00:00.000Z";

function driftRow(slug: string, driftPct = 31, displayName = slug): DriftRow {
  return { slug, displayName, rightNowMwh: 131, typicalMwh: 100, driftPct, capturedAt: SINCE };
}

function section(partial: Partial<ChangesSection> = {}): ChangesSection {
  return {
    kind: "changes",
    since: SINCE,
    added: [],
    removed: [],
    flexJoined: [],
    flexLeft: [],
    flexUnavailable: false,
    priceChanges: [],
    priceUnavailable: false,
    ...partial,
  };
}

function decide(partial: {
  section?: ChangesSection | null;
  driftRows?: DriftRow[];
  names?: ReadonlyMap<string, string>;
  watched?: string[];
  notifyEnabled?: unknown;
  now?: number;
  muteUntil?: unknown;
  alertedDrift?: unknown[];
  alertedChanges?: unknown[];
}) {
  return decideNotification({
    section: partial.section ?? null,
    driftRows: partial.driftRows ?? [],
    names: partial.names ?? new Map(),
    watched: partial.watched ?? [],
    notifyEnabled: partial.notifyEnabled ?? true,
    now: partial.now ?? NOW,
    muteUntil: partial.muteUntil ?? null,
    alertedDrift: partial.alertedDrift ?? [],
    alertedChanges: partial.alertedChanges ?? [],
  });
}

describe("notify — decideNotification gates", () => {
  it("returns null when the setting is off", () => {
    const result = decide({ notifyEnabled: false, driftRows: [driftRow("a")], watched: ["a"] });
    assert.equal(result.notification, null);
    assert.deepEqual(result.alertedDrift, []);
    assert.deepEqual(result.alertedChanges, []);
  });

  it("returns null while mute-until is in the future, and alerts once it expires", () => {
    const input = { notifyEnabled: true, driftRows: [driftRow("a")], watched: ["a"], muteUntil: NOW + 1 };
    assert.equal(decide(input).notification, null);
    const after = decide({ ...input, now: NOW + 2 });
    assert.ok(after.notification);
  });

  it("never alerts when nothing is watched, even with items present", () => {
    const result = decide({
      section: section({ added: ["a"] }),
      driftRows: [driftRow("b")],
      watched: ["unrelated"],
    });
    assert.equal(result.notification, null);
    assert.deepEqual(result.alertedDrift, []);
    assert.deepEqual(result.alertedChanges, []);
  });
});

describe("notify — one message per call", () => {
  it("labels changes with fetched display names instead of slugs", () => {
    const result = decide({
      section: section({ removed: ["model-x"], flexLeft: ["model-y"] }),
      names: new Map([["model-x", "Model X Pro"], ["model-y", "Model Y Max"]]),
      watched: ["model-x", "model-y"],
    });
    assert.match(result.notification!.message, /Model X Pro removed, Model Y Max \(flex\) left Flex/);
  });

  it("summarizes all new watched items in a single notification", () => {
    const result = decide({
      section: section({ added: ["a"], removed: ["b"], priceChanges: [{ slug: "c", baseSlug: "c", diffs: [{ field: "input", before: 1, after: 2 }] }] }),
      driftRows: [driftRow("d", 50)],
      watched: ["a", "b", "c", "d"],
    });
    assert.ok(result.notification);
    assert.match(result.notification.message, /4 watched-model changes/);
    assert.match(result.notification.message, /A added/);
    assert.match(result.notification.message, /B removed/);
  });

  it("truncates long item lists with an and-N-more suffix", () => {
    const result = decide({
      section: section({ added: ["a", "b", "c", "d", "e"] }),
      watched: ["a", "b", "c", "d", "e"],
    });
    assert.ok(result.notification);
    assert.match(result.notification.message, /and 2 more/);
    assert.doesNotMatch(result.notification.message, /D added/);
  });

  it("uses the singular noun for a single item and signs drift percentages", () => {
    const result = decide({ driftRows: [driftRow("a", -31, "Model A")], watched: ["a"] });
    assert.ok(result.notification);
    assert.match(result.notification.message, /1 watched-model change/);
    assert.match(result.notification.message, /Model A drift −31%/);
  });
});

describe("notify — drift repeat suppression", () => {
  it("does not re-alert an already-alerted ongoing drift", () => {
    const first = decide({ driftRows: [driftRow("a")], watched: ["a"] });
    assert.ok(first.notification);
    assert.deepEqual(first.alertedDrift, ["a"]);
    const second = decide({ driftRows: [driftRow("a")], watched: ["a"], alertedDrift: first.alertedDrift });
    assert.equal(second.notification, null);
    assert.deepEqual(second.alertedDrift, ["a"]);
  });

  it("removes a slug that stopped drifting, so a returning drift alerts again", () => {
    const alerted = decide({ driftRows: [driftRow("a")], watched: ["a"] }).alertedDrift;
    const quiet = decide({ driftRows: [], watched: ["a"], alertedDrift: alerted });
    assert.deepEqual(quiet.alertedDrift, []);
    const returned = decide({ driftRows: [driftRow("a")], watched: ["a"], alertedDrift: quiet.alertedDrift });
    assert.ok(returned.notification);
    assert.deepEqual(returned.alertedDrift, ["a"]);
  });

  it("keeps one drifting slug alerted while another ends", () => {
    const alerted = decide({ driftRows: [driftRow("a"), driftRow("b")], watched: ["a", "b"] }).alertedDrift;
    assert.deepEqual(alerted, ["a", "b"]);
    const partial = decide({ driftRows: [driftRow("a")], watched: ["a", "b"], alertedDrift: alerted });
    assert.deepEqual(partial.alertedDrift, ["a"]);
  });
});

describe("notify — change repeat suppression", () => {
  it("does not re-alert an already-alerted change, and re-alerts after acknowledge clears the set", () => {
    const input = { section: section({ added: ["a"] }), watched: ["a"] };
    const first = decide(input);
    assert.ok(first.notification);
    assert.deepEqual(first.alertedChanges, ["added:a"]);
    const second = decide({ ...input, alertedChanges: first.alertedChanges });
    assert.equal(second.notification, null);
    const afterAck = decide({ ...input, alertedChanges: [] });
    assert.ok(afterAck.notification);
    assert.deepEqual(afterAck.alertedChanges, ["added:a"]);
  });

  it("suppresses each kind independently by its kind:slug key", () => {
    const alerted = decide({
      section: section({ added: ["a"], flexJoined: ["b"] }),
      watched: ["a", "b"],
    }).alertedChanges;
    assert.deepEqual(alerted, ["added:a", "flex-joined:b"]);
    const again = decide({
      section: section({ added: ["a"], flexJoined: ["b"], removed: ["c"] }),
      watched: ["a", "b", "c"],
      alertedChanges: alerted,
    });
    assert.ok(again.notification);
    assert.match(again.notification!.message, /C removed/);
    assert.doesNotMatch(again.notification!.message, /A added/);
  });
});

describe("notify — watched matching", () => {
  it("matches a flex-alias price change by base slug", () => {
    const result = decide({
      section: section({ priceChanges: [{ slug: "a-flex", baseSlug: "a", diffs: [{ field: "output", before: 1, after: 2 }] }] }),
      watched: ["a"],
    });
    assert.ok(result.notification);
    assert.match(result.notification!.message, /A \(flex\) price/);
    assert.deepEqual(result.alertedChanges, ["price:a-flex"]);
  });

  it("matches a flex join on the watched base slug and ignores unwatched price changes", () => {
    const result = decide({
      section: section({
        flexJoined: ["a"],
        priceChanges: [{ slug: "other", baseSlug: "other", diffs: [{ field: "input", before: 1, after: 2 }] }],
      }),
      watched: ["a"],
    });
    assert.ok(result.notification);
    assert.deepEqual(result.alertedChanges, ["flex-joined:a"]);
  });

  it("matches added/removed/flex changes by exact board slug", () => {
    const result = decide({
      section: section({ added: ["a"], removed: ["b"], flexLeft: ["c"] }),
      watched: ["a", "b", "c"],
    });
    assert.ok(result.notification);
    assert.deepEqual(result.alertedChanges, ["added:a", "removed:b", "flex-left:c"]);
  });
});

describe("notify — config robustness", () => {
  it("treats non-boolean truthy settings as off", () => {
    for (const value of ["true", 1, null, undefined, {}]) {
      const result = decideNotification({
        section: null,
        driftRows: [driftRow("a")],
        names: new Map(),
        watched: ["a"],
        notifyEnabled: value,
        now: NOW,
        muteUntil: null,
        alertedDrift: [],
        alertedChanges: [],
      });
      assert.equal(result.notification, null, `value ${String(value)} should not notify`);
    }
  });

  it("ignores a non-numeric or past mute-until", () => {
    for (const value of ["soon", NaN, Infinity, NOW - 1, null]) {
      const result = decide({ muteUntil: value, driftRows: [driftRow("a")], watched: ["a"] });
      assert.ok(result.notification, `muteUntil ${String(value)} should not mute`);
    }
  });

  it("sanitizes non-string and duplicate entries out of the alerted sets", () => {
    const result = decide({
      driftRows: [driftRow("a")],
      watched: ["a"],
      alertedDrift: [3, null, "  ", "a", "a"],
      alertedChanges: [42, "added:b"],
    });
    assert.equal(result.notification, null);
    assert.deepEqual(result.alertedDrift, ["a"]);
    assert.deepEqual(result.alertedChanges, ["added:b"]);
  });

  it("returns an unavailable section's changes as nothing while drift still works", () => {
    const result = decide({
      section: section({ kind: "unavailable" } as unknown as ChangesSection),
      driftRows: [driftRow("a")],
      watched: ["a"],
    });
    assert.ok(result.notification);
    assert.deepEqual(result.alertedChanges, []);
  });
});

describe("notify — nextLocalMidnight", () => {
  it("lands on the next local calendar day at exactly midnight", () => {
    const late = new Date(2026, 0, 1, 23, 59, 59, 999).getTime();
    const midnight = nextLocalMidnight(late);
    const d = new Date(midnight);
    assert.equal(d.getFullYear(), 2026);
    assert.equal(d.getMonth(), 0);
    assert.equal(d.getDate(), 2);
    assert.equal(d.getHours(), 0);
    assert.equal(d.getMinutes(), 0);
    assert.equal(d.getSeconds(), 0);
    assert.equal(d.getMilliseconds(), 0);
  });

  it("crosses into the next month and rolls the year over", () => {
    const jan31 = new Date(2026, 0, 31, 12, 0, 0, 0).getTime();
    assert.equal(new Date(nextLocalMidnight(jan31)).getDate(), 1);
    assert.equal(new Date(nextLocalMidnight(jan31)).getMonth(), 1);
    const dec31 = new Date(2026, 11, 31, 12, 0, 0, 0).getTime();
    assert.equal(new Date(nextLocalMidnight(dec31)).getFullYear(), 2027);
    assert.equal(new Date(nextLocalMidnight(dec31)).getMonth(), 0);
  });
});

describe("notify — package.json manifest contract", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));

  it("declares neuraldash.changes.notify as a boolean defaulting to false", () => {
    const prop = pkg.contributes.configuration.properties["neuraldash.changes.notify"];
    assert.equal(prop.type, "boolean");
    assert.equal(prop.default, false);
  });
});
