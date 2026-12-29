import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseNeuralwattModels, formatFlexEntryDescription } from "../src/core/flexCatalog";
import type { NeuralwattModelsDoc, FlexEntry, FlexSources } from "../src/core/flexCatalog";
import {
  buildCapabilityMap,
  capabilityFor,
  capabilityInfo,
  badgeSuffix,
  ctxChip,
  capabilityBadgesSuffix,
  capabilityTooltipSection,
} from "../src/core/capabilities";
import { modelRowDescription, buildModelTooltipMd } from "../src/core/rowView";
import { buildFlexTooltipMd } from "../src/core/flexHover";

function v1Entry(over?: Record<string, unknown>) {
  return {
    id: "model-a",
    object: "model",
    owned_by: "acme",
    max_model_len: 262128,
    metadata: {
      display_name: "Model A",
      provider: "Acme",
      description: "dense <b>fast</b> & tuned model",
      huggingface_id: "Acme/Model-X",
      capabilities: { vision: true, tools: true, json_mode: true, audio_input: true, streaming: true, system_role: true, reasoning: true },
      reasoning: { mandatory: false, default_enabled: true, default_effort: "xhigh", supported_efforts: ["xhigh", "low"] },
    },
    architecture: { modality: "text+image->text", input_modalities: ["text", "image"], output_modalities: ["text"] },
    ...over,
  };
}

function flexEntry(over?: Partial<FlexEntry>): FlexEntry {
  return {
    slug: "model-a-flex",
    baseSlug: "model-a",
    name: "Model A (flex)",
    provider: "Acme",
    family: null,
    context: 262128,
    inputPerMillion: 1.0,
    outputPerMillion: 2.0,
    cacheReadPerMillion: null,
    provenance: "v1-alias",
    membership: "v1-alias",
    preview: false,
    description: null,
    lastUpdated: null,
    ...over,
  };
}

function valued(over?: Record<string, unknown>) {
  const { quote: quoteOver, ...restOver } = over ?? {};
  return {
    quote: {
      displayName: "Model A",
      slug: "model-a",
      isPreview: false,
      contextBand: null,
      cachePct: null,
      rightNowMwh: 22.31,
      typicalMwh: 20.0,
      trend: null,
      sparkline: null,
      bands: [],
      capturedAt: "2026-09-04T00:00:00Z",
      ...((quoteOver as Record<string, unknown>) ?? {}),
    },
    basisMwh: 20.0,
    score: null,
    value: null,
    costPer1kUsd: null,
    descriptionMwh: 22.31,
    ...restOver,
  } as never;
}

const TOOLTIP_OPTS = { fetchedAt: null, isBest: false, pricingUrl: "https://portal.neuralwatt.com/energy-pricing", tariff: 10 };

describe("capabilities — parser passthrough + map join", () => {
  it("parseNeuralwattModels keeps metadata and buildCapabilityMap keys it by entry id", () => {
    const doc = parseNeuralwattModels({ data: [v1Entry()] })!;
    const map = buildCapabilityMap(doc);
    const meta = map.get("model-a")!;
    assert.equal(meta.vision, true);
    assert.equal(meta.tools, true);
    assert.equal(meta.jsonMode, true);
    assert.equal(meta.audioInput, true);
    assert.equal(meta.streaming, true);
    assert.equal(meta.systemRole, true);
    assert.equal(meta.modality, "text+image->text");
    assert.equal(meta.maxModelLen, 262128);
    assert.equal(meta.provider, "Acme");
    assert.equal(meta.huggingfaceId, "Acme/Model-X");
    assert.equal(meta.description, "dense <b>fast</b> & tuned model");
  });

  it("cached doc JSON round-trip keeps the fields (cache persistence safe)", () => {
    const doc = parseNeuralwattModels({ data: [v1Entry()] })!;
    const reread = JSON.parse(JSON.stringify(doc)) as NeuralwattModelsDoc;
    assert.equal(buildCapabilityMap(reread).get("model-a")?.jsonMode, true);
  });

  it("entries without any displayable metadata are omitted (old cache, lean entries)", () => {
    const lean = buildCapabilityMap({ data: [{ id: "model-a", owned_by: "acme" }] } as unknown as NeuralwattModelsDoc);
    assert.equal(lean.size, 0);
    assert.equal(capabilityFor(lean, ["model-a"]), null);
    assert.equal(buildCapabilityMap(null).size, 0);
    assert.equal(buildCapabilityMap({ data: "junk" } as unknown as NeuralwattModelsDoc).size, 0);
  });

  it("capabilityInfo is runtime-defensive against hostile field types", () => {
    assert.equal(capabilityInfo(null), null);
    assert.equal(capabilityInfo(42), null);
    assert.equal(capabilityInfo("model-a"), null);
    const hostile = capabilityInfo(
      v1Entry({
        metadata: {
          provider: 42,
          description: "",
          huggingface_id: 7,
          capabilities: "yes",
          reasoning: "no",
        },
        max_model_len: "262128",
        architecture: "text",
      }),
    );
    assert.equal(hostile, null);
    const falseOnly = capabilityInfo(v1Entry({ metadata: { capabilities: { vision: false, tools: false, json_mode: false, audio_input: false, streaming: false, system_role: false } }, max_model_len: undefined, architecture: undefined }));
    assert.equal(falseOnly, null);
  });

  it("capabilityFor falls back through candidate ids (flex slug -> base slug)", () => {
    const map = buildCapabilityMap(parseNeuralwattModels({ data: [v1Entry()] }));
    assert.equal(capabilityFor(map, ["model-a-flex", "model-a"])?.provider, "Acme");
    assert.equal(capabilityFor(map, ["model-a"])?.provider, "Acme");
    assert.equal(capabilityFor(map, ["missing", ""]), null);
    assert.equal(capabilityFor(map, []), null);
  });
});

describe("capabilities — badge suffix composition", () => {
  it("badgeSuffix joins only present capability glyphs with spaces", () => {
    const full = capabilityInfo(v1Entry())!;
    assert.equal(badgeSuffix(full), "\u{1F441} \u{1F527} {} \u{1F3A7}");
    const partial = capabilityInfo(v1Entry({ metadata: { capabilities: { vision: true, json_mode: true } }, max_model_len: undefined, architecture: undefined }))!;
    assert.equal(badgeSuffix(partial), "\u{1F441} {}");
    const none = capabilityInfo(v1Entry({ metadata: { provider: "Acme", capabilities: { vision: false, tools: false, json_mode: false, audio_input: false, streaming: false, system_role: false } }, max_model_len: undefined, architecture: undefined }))!;
    assert.equal(badgeSuffix(none), "");
    assert.equal(badgeSuffix(null), "");
  });

  it("ctxChip formats decimal K and promotes to one-decimal M at 1M tokens", () => {
    assert.equal(ctxChip({ maxModelLen: 262128 } as never), "262K ctx");
    assert.equal(ctxChip({ maxModelLen: 1048560 } as never), "1.0M ctx");
    assert.equal(ctxChip({ maxModelLen: 1500000 } as never), "1.5M ctx");
    assert.equal(ctxChip({ maxModelLen: 999999 } as never), "1000K ctx");
    assert.equal(ctxChip({ maxModelLen: 8192 } as never), "8K ctx");
    assert.equal(ctxChip({ maxModelLen: 1000 } as never), "1K ctx");
    assert.equal(ctxChip({ maxModelLen: null } as never), null);
    assert.equal(ctxChip({ maxModelLen: 0 } as never), null);
    assert.equal(ctxChip(null), null);
  });

  it("ctxChip yields no chip below 1K tokens instead of a nonsense 0K", () => {
    assert.equal(ctxChip({ maxModelLen: 999 } as never), null);
    assert.equal(ctxChip({ maxModelLen: 1 } as never), null);
    assert.equal(ctxChip({ maxModelLen: 500 } as never), null);
  });

  it("capabilityBadgesSuffix composes glyphs and context only (effort lives on the Thinking line)", () => {
    const full = capabilityInfo(v1Entry())!;
    assert.equal(capabilityBadgesSuffix(full), "\u{1F441} \u{1F527} {} \u{1F3A7} \u00b7 262K ctx");
    const lean = capabilityInfo(v1Entry({ metadata: { capabilities: { tools: true }, reasoning: { default_effort: "high" } }, max_model_len: undefined, architecture: undefined }))!;
    assert.equal(capabilityBadgesSuffix(lean), "\u{1F527}");
    const noSpec = capabilityInfo(v1Entry({ max_model_len: undefined, metadata: { capabilities: { vision: true } }, architecture: undefined }))!;
    assert.equal(capabilityBadgesSuffix(noSpec), "\u{1F441}");
    const ctxOnly = capabilityInfo(v1Entry({ max_model_len: 262128, metadata: {}, architecture: undefined }))!;
    assert.equal(capabilityBadgesSuffix(ctxOnly), "262K ctx");
    assert.equal(capabilityBadgesSuffix(null), "");
  });
});

describe("capabilities — tooltip section", () => {
  it("renders description, facts, capability list, and weights link (exact composition)", () => {
    const meta = capabilityInfo(v1Entry())!;
    assert.equal(
      capabilityTooltipSection(meta),
      [
        "dense &lt;b&gt;fast&lt;/b&gt; &amp; tuned model",
        "Provider Acme \u00b7 Modality text+image-&gt;text \u00b7 Context 262K ctx",
        "Capabilities vision \u00b7 tools \u00b7 json-mode \u00b7 audio-input \u00b7 streaming \u00b7 system-role",
        "[Weights huggingface.co/Acme/Model-X](https://huggingface.co/Acme/Model-X)",
      ].join("  \n"),
    );
  });

  it("published effort never leaks into the section (the Thinking tooltip line owns it)", () => {
    const mandatory = capabilityInfo(v1Entry({ metadata: { provider: "Acme", reasoning: { mandatory: true, default_effort: "max" }, capabilities: { tools: true } }, max_model_len: undefined, architecture: undefined }))!;
    assert.equal(capabilityTooltipSection(mandatory), ["Provider Acme", "Capabilities tools"].join("  \n"));
    const effortless = capabilityInfo(v1Entry({ metadata: { provider: "Acme", capabilities: { tools: true } }, max_model_len: undefined, architecture: undefined }))!;
    assert.equal(capabilityTooltipSection(effortless), ["Provider Acme", "Capabilities tools"].join("  \n"));
    assert.equal(capabilityTooltipSection(null), "");
  });

  it("weights link URL percent-encodes hazardous path segments", () => {
    const spaced = capabilityInfo(v1Entry({ metadata: { huggingface_id: "Org Model/X(1)", capabilities: {} }, max_model_len: undefined, architecture: undefined }))!;
    const section = capabilityTooltipSection(spaced)!;
    const line = section.split("  \n").find((l) => l.startsWith("[Weights"))!;
    assert.ok(line.endsWith(")"), line);
    const dest = line.slice(line.indexOf("](") + 2, -1);
    assert.equal(dest, "https://huggingface.co/Org%20Model/X%281%29");
    assert.ok(!dest.includes("(") && !dest.includes(")"), "no raw parens inside the link destination");
    assert.ok(!dest.includes("|") && !dest.includes("#"), "no raw pipe or fragment starter in the destination");
  });
});

describe("capabilities — model tooltip path (buildModelTooltipMd)", () => {
  it("appends the capability section between the detail rows and the footer", () => {
    const meta = capabilityInfo(v1Entry())!;
    const md = buildModelTooltipMd(valued(), { ...TOOLTIP_OPTS, capabilities: meta });
    assert.ok(md.includes("dense &lt;b&gt;fast&lt;/b&gt; &amp; tuned model"), md);
    assert.ok(md.includes("Provider Acme \u00b7 Modality text+image-&gt;text"), md);
    assert.ok(md.includes("Capabilities vision \u00b7 tools \u00b7 json-mode \u00b7 audio-input \u00b7 streaming \u00b7 system-role"), md);
    assert.ok(md.includes("[Weights huggingface.co/Acme/Model-X](https://huggingface.co/Acme/Model-X)"), md);
    assert.ok(!md.includes("<b>"), "description must be entity-escaped in the trusted tooltip");
    const footerAt = md.indexOf("[Copy Slug]");
    const sectionAt = md.indexOf("Capabilities vision");
    assert.ok(sectionAt > 0 && sectionAt < footerAt, "section lands before the sticky footer");
  });

  it("null capabilities renders EXACTLY the legacy tooltip (old-cache contract)", () => {
    const legacy = buildModelTooltipMd(valued(), TOOLTIP_OPTS);
    assert.equal(buildModelTooltipMd(valued(), { ...TOOLTIP_OPTS, capabilities: null }), legacy);
    assert.equal(buildModelTooltipMd(valued(), { ...TOOLTIP_OPTS, capabilities: undefined }), legacy);
  });
});

describe("capabilities — flex tooltip path (buildFlexTooltipMd)", () => {
  const sources: FlexSources | null = { v1: null, perf: null, cards: null };

  it("appends the capability section to the flex hover", () => {
    const meta = capabilityInfo(v1Entry())!;
    const md = buildFlexTooltipMd(flexEntry(), sources, null, { pricingUrl: "https://portal.neuralwatt.com/energy-pricing", capabilities: meta });
    assert.ok(md.includes("Capabilities vision \u00b7 tools"), md);
    assert.ok(md.includes("[Weights huggingface.co/Acme/Model-X](https://huggingface.co/Acme/Model-X)"), md);
    const footerAt = md.indexOf("[Copy Slug]");
    const sectionAt = md.indexOf("Capabilities vision");
    assert.ok(sectionAt > 0 && sectionAt < footerAt, "section lands before the sticky footer");
  });

  it("null capabilities renders EXACTLY the legacy flex tooltip", () => {
    const legacy = buildFlexTooltipMd(flexEntry(), sources, null, { pricingUrl: "https://portal.neuralwatt.com/energy-pricing" });
    assert.equal(
      buildFlexTooltipMd(flexEntry(), sources, null, { pricingUrl: "https://portal.neuralwatt.com/energy-pricing", capabilities: null }),
      legacy,
    );
  });
});

describe("capabilities — row descriptions append badges", () => {
  it("modelRowDescription appends the badge suffix after existing text in every branch", () => {
    assert.equal(
      modelRowDescription(22.31, 0.2231, undefined, null, { badges: "\u{1F441} \u{1F527} \u00b7 256K ctx \u00b7 xhigh" }),
      "22.31 mWh \u00b7 $0.22/1k \u00b7 \u{1F441} \u{1F527} \u00b7 256K ctx \u00b7 xhigh",
    );
    assert.equal(
      modelRowDescription(null, null, undefined, null, { badges: "\u{1F527}" }),
      "\u{1F527}",
    );
    assert.equal(
      modelRowDescription(null, null, undefined, null, { badges: "" }),
      "-",
    );
    const legacy = modelRowDescription(22.31, 0.2231, undefined, null);
    assert.equal(legacy, "22.31 mWh \u00b7 $0.22/1k");
  });

  it("formatFlexEntryDescription appends the badge suffix without replacing provenance text", () => {
    assert.equal(
      formatFlexEntryDescription(flexEntry(), "\u{1F527} \u00b7 256K ctx"),
      "$1.00 in \u00b7 $2.00 out /1M tok \u00b7 \u{1F527} \u00b7 256K ctx",
    );
    assert.equal(
      formatFlexEntryDescription(flexEntry({ provenance: "tbd", inputPerMillion: null, outputPerMillion: null }), "\u{1F527}"),
      "pricing TBD \u00b7 \u{1F527}",
    );
    assert.equal(formatFlexEntryDescription(flexEntry()), "$1.00 in \u00b7 $2.00 out /1M tok");
    assert.equal(
      formatFlexEntryDescription(flexEntry({ preview: true, provenance: "tbd", inputPerMillion: null, outputPerMillion: null }), ""),
      "pricing TBD \u00b7 preview",
    );
  });
});
