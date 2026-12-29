import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import {
  normalizePinnedSlugs,
  addPinnedSlug,
  removePinnedSlug,
  pinnedLabel,
  pinnedContextValue,
  partitionPinnedBoard,
} from "../src/core/pinned";

const REPO_ROOT = path.resolve(__dirname, "..", "..");

function makeRow(slug: string) {
  return { quote: { slug } };
}

function makeFlex(slug: string) {
  return { slug };
}

describe("pinned — slug normalization & mutations", () => {
  it("normalizes arrays, trims whitespace, ignores empty and non-strings", () => {
    const set = normalizePinnedSlugs([" alpha ", "", "  ", 42, null, "beta", "alpha"]);
    assert.deepEqual([...set], ["alpha", "beta"]);
    assert.equal(normalizePinnedSlugs(null).size, 0);
    assert.equal(normalizePinnedSlugs("alpha").size, 0);
  });

  it("addPinnedSlug appends without duplicating or mutating input", () => {
    const orig = ["alpha"];
    const added = addPinnedSlug(orig, "beta");
    assert.deepEqual(added, ["alpha", "beta"]);
    assert.deepEqual(orig, ["alpha"]);
    assert.deepEqual(addPinnedSlug(added, "beta"), ["alpha", "beta"]);
    assert.deepEqual(addPinnedSlug(added, "  "), ["alpha", "beta"]);
  });

  it("removePinnedSlug removes matching slug without mutating input", () => {
    const orig = ["alpha", "beta"];
    const removed = removePinnedSlug(orig, "alpha");
    assert.deepEqual(removed, ["beta"]);
    assert.deepEqual(orig, ["alpha", "beta"]);
    assert.deepEqual(removePinnedSlug(orig, "missing"), ["alpha", "beta"]);
  });
});

describe("pinned — label & contextValue helpers", () => {
  it("prefixes pinned labels with pin emoji and leaves unpinned unchanged", () => {
    assert.equal(pinnedLabel("Model A", true), "📌 Model A");
    assert.equal(pinnedLabel("Model A (preview)", true), "📌 Model A (preview)");
    assert.equal(pinnedLabel("Model A", false), "Model A");
  });

  it("appends .pinned suffix to contextValue only when pinned", () => {
    assert.equal(pinnedContextValue("model", true), "model.pinned");
    assert.equal(pinnedContextValue("model.best", true), "model.best.pinned");
    assert.equal(pinnedContextValue("model.preview", true), "model.preview.pinned");
    assert.equal(pinnedContextValue("flex.model", true), "flex.model.pinned");
    assert.equal(pinnedContextValue("model", false), "model");
  });
});

describe("pinned — board partitioning", () => {
  it("moves pinned rows out of live, flex, and no-energy lists while preserving active sort order", () => {
    const ranked = [makeRow("live-1"), makeRow("live-2"), makeRow("live-3")];
    const flex = [makeFlex("flex-1"), makeFlex("flex-2")];
    const noEnergy = [makeRow("ne-1"), makeRow("ne-2")];
    const pinned = new Set(["live-3", "live-1", "flex-2", "ne-1"]);

    const res = partitionPinnedBoard(ranked, flex, noEnergy, pinned);

    assert.deepEqual(
      res.pinnedRanked.map((r) => r.quote.slug),
      ["live-1", "live-3"],
    );
    assert.deepEqual(
      res.unpinnedRanked.map((r) => r.quote.slug),
      ["live-2"],
    );
    assert.deepEqual(
      res.pinnedFlex.map((f) => f.slug),
      ["flex-2"],
    );
    assert.deepEqual(
      res.unpinnedFlex.map((f) => f.slug),
      ["flex-1"],
    );
    assert.deepEqual(
      res.pinnedNoEnergy.map((r) => r.quote.slug),
      ["ne-1"],
    );
    assert.deepEqual(
      res.unpinnedNoEnergy.map((r) => r.quote.slug),
      ["ne-2"],
    );
  });

  it("silently skips missing slugs without mutating the pinned set", () => {
    const pinned = new Set(["ghost-slug", "live-2"]);
    const res = partitionPinnedBoard([makeRow("live-1"), makeRow("live-2")], [], [], pinned);
    assert.deepEqual(
      res.pinnedRanked.map((r) => r.quote.slug),
      ["live-2"],
    );
    assert.deepEqual(
      res.unpinnedRanked.map((r) => r.quote.slug),
      ["live-1"],
    );
    assert.equal(pinned.has("ghost-slug"), true);
    assert.equal(pinned.size, 2);
  });

  it("empties unpinned sections when all rows in flex or no-energy are pinned", () => {
    const pinned = new Set(["flex-only", "ne-only"]);
    const res = partitionPinnedBoard([makeRow("live-1")], [makeFlex("flex-only")], [makeRow("ne-only")], pinned);
    assert.equal(res.unpinnedFlex.length, 0);
    assert.equal(res.unpinnedNoEnergy.length, 0);
    assert.deepEqual(res.pinnedFlex.map((f) => f.slug), ["flex-only"]);
    assert.deepEqual(res.pinnedNoEnergy.map((r) => r.quote.slug), ["ne-only"]);
  });
});

describe("pinned — package.json manifest contract", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
  const ctxMenus: Array<{ command: string; when: string; group?: string }> = pkg.contributes.menus["view/item/context"];

  it("declares neuraldash.pinnedModels as string[] defaulting to []", () => {
    const prop = pkg.contributes.configuration.properties["neuraldash.pinnedModels"];
    assert.equal(prop.type, "array");
    assert.equal(prop.items.type, "string");
    assert.deepEqual(prop.default, []);
  });

  it("keeps inline actions to copySlug and openPricingPage only", () => {
    const inlineCmds = ctxMenus.filter((m) => (m.group ?? "").startsWith("inline")).map((m) => m.command);
    assert.deepEqual(inlineCmds, ["neuraldash.copySlug", "neuraldash.openPricingPage"]);
  });

  it("wires pinModel to unpinned rows and unpinModel to pinned rows in context menu", () => {
    const pinEntry = ctxMenus.find((m) => m.command === "neuraldash.pinModel");
    const unpinEntry = ctxMenus.find((m) => m.command === "neuraldash.unpinModel");
    const copyEntry = ctxMenus.find((m) => m.command === "neuraldash.copySlug");
    assert.ok(pinEntry && !(pinEntry.group ?? "").startsWith("inline"));
    assert.ok(unpinEntry && !(unpinEntry.group ?? "").startsWith("inline"));

    const extractValues = (when: string): Set<string> => {
      const vals = new Set<string>();
      for (const m of when.matchAll(/viewItem == ([a-z.]+)/g)) {
        vals.add(m[1]!);
      }
      return vals;
    };

    const pinVals = extractValues(pinEntry.when);
    const unpinVals = extractValues(unpinEntry.when);
    const copyVals = extractValues(copyEntry!.when);

    const unpinnedCtx = ["model", "model.best", "model.preview", "flex.model"];
    const pinnedCtx = unpinnedCtx.map((c) => `${c}.pinned`);

    for (const c of unpinnedCtx) {
      assert.equal(pinVals.has(c), true, `pin should match ${c}`);
      assert.equal(unpinVals.has(c), false, `unpin should not match ${c}`);
      assert.equal(copyVals.has(c), true, `copySlug should match ${c}`);
    }
    for (const c of pinnedCtx) {
      assert.equal(pinVals.has(c), false, `pin should not match ${c}`);
      assert.equal(unpinVals.has(c), true, `unpin should match ${c}`);
      assert.equal(copyVals.has(c), true, `copySlug should match ${c}`);
    }
  });
});
