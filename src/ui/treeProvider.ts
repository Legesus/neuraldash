import * as vscode from "vscode";
import type { Snapshot, ValuedQuote, SortOrder } from "../core/types";
import { costPer1kUsd, formatMwh } from "../core/energy";
import type { DriftRow } from "../core/drift";
import { formatDriftPct } from "../core/drift";
import { computeSeverityScale, basisToSvgUri } from "../core/color";
import type { SeverityScale } from "../core/color";
import type { FlexEntry, FlexSources } from "../core/flexCatalog";
import { formatFlexEntryDescription } from "../core/flexCatalog";
import { modelRowDescription, buildModelTooltipMd, escapeMarkdownLocal } from "../core/rowView";
import { buildFlexTooltipMd } from "../core/flexHover";
import { sortValued, sortFlexEntries, energySortKey, partitionByEnergy, topRankedSlug } from "../core/ranking";
import type { PerfMetricsDoc } from "../core/perfMetrics";
import { NEURALWATT_URL } from "../providers/neuralwattProvider";
import type { ThinkingInfo } from "../core/thinking";
import { thinkingFor } from "../core/thinking";
import type { ModelCapabilityInfo } from "../core/capabilities";
import { capabilityBadgesSuffix, capabilityFor } from "../core/capabilities";
import { normalizePinnedSlugs, partitionPinnedBoard, pinnedContextValue, pinnedLabel } from "../core/pinned";
import type { ChangeKind, ChangesListSection, ChangesSection, PriceChange } from "../core/changes";
import { changesCount } from "../core/changes";
import { resolveDisplayName, resolveFlexDisplayName, resolvePriceDisplayName } from "../core/displayNames";

const CHANGE_GROUPS: Record<ChangeKind, { label: string; icon: string }> = {
  added: { label: "Added", icon: "diff-added" },
  removed: { label: "Removed", icon: "diff-removed" },
  "flex-joined": { label: "Flex joined", icon: "arrow-right" },
  "flex-left": { label: "Flex left", icon: "arrow-left" },
};

const FLEX_CHANGE_KINDS: ReadonlySet<ChangeKind> = new Set(["flex-joined", "flex-left"]);

function formatChangesSince(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return at.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function sectionSlugs(section: ChangesListSection, kind: ChangeKind): string[] {
  switch (kind) {
    case "added":
      return section.added;
    case "removed":
      return section.removed;
    case "flex-joined":
      return section.flexJoined;
    case "flex-left":
      return section.flexLeft;
  }
}

export class ChangesSectionItem extends vscode.TreeItem {
  constructor(
    public readonly section: ChangesListSection,
    public readonly driftRows: DriftRow[] = [],
  ) {
    const count = changesCount(section, driftRows);
    super(`Changes since ${formatChangesSince(section.since)} (${count})`, vscode.TreeItemCollapsibleState.Expanded);
    this.contextValue = "changes.section";
    this.id = "changes.section";
    this.iconPath = new vscode.ThemeIcon("bell");
  }
}

export class ChangesGroupItem extends vscode.TreeItem {
  constructor(
    public readonly changeKind: ChangeKind,
    public readonly slugs: string[],
  ) {
    super(`${CHANGE_GROUPS[changeKind].label} (${slugs.length})`, vscode.TreeItemCollapsibleState.Collapsed);
    this.contextValue = `changes.group.${changeKind}`;
    this.id = `changes.group.${changeKind}`;
    this.iconPath = new vscode.ThemeIcon(CHANGE_GROUPS[changeKind].icon);
  }
}

export class PriceGroupItem extends vscode.TreeItem {
  constructor(public readonly priceChanges: PriceChange[]) {
    super(`Price (${priceChanges.length})`, vscode.TreeItemCollapsibleState.Collapsed);
    this.contextValue = "changes.group.price";
    this.id = "changes.group.price";
    this.iconPath = new vscode.ThemeIcon("tag");
  }
}

export class DriftGroupItem extends vscode.TreeItem {
  constructor(
    public readonly driftRows: DriftRow[],
    expanded = false,
  ) {
    super(`Drift (${driftRows.length})`, expanded ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed);
    this.contextValue = "changes.group.drift";
    this.id = "changes.group.drift";
    this.iconPath = new vscode.ThemeIcon("pulse");
  }
}

export class FlexSectionItem extends vscode.TreeItem {
  constructor(public readonly flexEntries: FlexEntry[]) {
    super("Flex tiers — catalog pricing, no live energy data", vscode.TreeItemCollapsibleState.Expanded);
    this.contextValue = "flex.header";
    this.description = `${flexEntries.length} variants`;
    // grey zap icon for the header (same grey as null-basis)
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path fill="#808080" d="M9.5 1 3.5 9.2h3.4L6 15l6.5-8.2H9.1L9.5 1z"/></svg>`;
    this.iconPath = vscode.Uri.parse("data:image/svg+xml;utf8," + encodeURIComponent(svg));
  }
}

export class NoEnergySectionItem extends vscode.TreeItem {
  constructor(public readonly rows: ValuedQuote[]) {
    super("No energy data", vscode.TreeItemCollapsibleState.Collapsed);
    this.contextValue = "no-energy.header";
    this.id = "no-energy.header";
    this.description = rows.length === 1 ? "1 model" : `${rows.length} models`;
    this.iconPath = new vscode.ThemeIcon("circle-slash");
  }
}

export class BoardTreeProvider implements vscode.TreeDataProvider<vscode.TreeItem> {
  private _onDidChange = new vscode.EventEmitter<vscode.TreeItem | undefined>();
  readonly onDidChangeTreeData = this._onDidChange.event;

  private valued: ValuedQuote[] = [];
  private bestSlug: string | null = null;
  private snapshot: Snapshot | null = null;
  private tariff: number = 10;
  private sortOrder: SortOrder = "bangForBuck";
  private statusMessage: string | null = null;
  private colorScaleEnabled = true;
  private flexEnabled = true;
  private scale: SeverityScale = { lnMin: 0, lnMax: 0, count: 0 };
  private flexEntries: FlexEntry[] = [];
  private registrySource = "";
  private flexSources: FlexSources | null = null;
  private thinking: ReadonlyMap<string, ThinkingInfo> = new Map();
  private perfDoc: PerfMetricsDoc | null = null;
  private capabilities: ReadonlyMap<string, ModelCapabilityInfo> = new Map();
  private badgesEnabled = true;
  private pinnedSlugs: ReadonlySet<string> = new Set();
  private changes: ChangesSection | null = null;
  private drift: DriftRow[] = [];
  private displayNames: ReadonlyMap<string, string> = new Map();

  constructor(private readonly context: vscode.ExtensionContext) {
    const saved = context.globalState.get<SortOrder>("neuraldash.sortOrder");
    if (saved === "bangForBuck" || saved === "fastest" || saved === "lowestPrice") this.sortOrder = saved;
  }

  refresh(): void {
    this._onDidChange.fire(undefined);
  }

  setMessage(msg: string | null): void {
    this.statusMessage = msg;
  }

  setData(
    snapshot: Snapshot | null,
    valued: ValuedQuote[],
    bestSlug: string | null,
    tariff: number,
    flexEntries: FlexEntry[] = [],
    registrySource = "",
    flexSources: FlexSources | null = null,
    thinking: ReadonlyMap<string, ThinkingInfo> = new Map(),
    perfDoc: PerfMetricsDoc | null = null,
    capabilities: ReadonlyMap<string, ModelCapabilityInfo> = new Map(),
    displayNames: ReadonlyMap<string, string> = new Map(),
  ): void {
    this.snapshot = snapshot;
    this.valued = valued;
    this.bestSlug = bestSlug;
    this.tariff = tariff;
    this.flexEntries = flexEntries;
    this.registrySource = registrySource;
    this.flexSources = flexSources;
    this.thinking = thinking;
    this.perfDoc = perfDoc;
    this.capabilities = capabilities;
    this.displayNames = displayNames;
    // compute severity scale once per render, over the same energy the rows
    // display and sort by (right-now first) so color tracks the visible order
    const bases = valued.map(energySortKey);
    this.scale = computeSeverityScale(bases);
    // colorScale flag read lazily in toTreeItem; but we also keep a cached value from config
    // Controller will call with updated flags via setFlags or we read VS Code config here
    try {
      const cfg = vscode.workspace.getConfiguration("neuraldash");
      this.colorScaleEnabled = cfg.get<boolean>("colorScale", true);
      this.flexEnabled = cfg.get<boolean>("showFlexTiers", true);
      this.badgesEnabled = cfg.get<boolean>("showCapabilityBadges", true);
      this.pinnedSlugs = normalizePinnedSlugs(cfg.get<string[]>("pinnedModels", []));
    } catch {
      // ignore in tests
    }
    this._onDidChange.fire(undefined);
  }

  setChanges(section: ChangesSection | null): void {
    this.changes = section;
    this._onDidChange.fire(undefined);
  }

  setDrift(rows: DriftRow[]): void {
    this.drift = rows;
    this._onDidChange.fire(undefined);
  }

  changesBadge(): { value: number; tooltip: string } | undefined {
    const count = changesCount(this.changes, this.drift);
    if (count === 0) return undefined;
    const section = this.changes;
    const since = section && section.kind === "changes" ? formatChangesSince(section.since) : null;
    const noun = count === 1 ? "change" : "changes";
    return { value: count, tooltip: since ? `${count} ${noun} since ${since}` : `${count} ${noun}` };
  }

  setSortOrder(order: SortOrder): void {
    this.sortOrder = order;
    void this.context.globalState.update("neuraldash.sortOrder", order);
    this._onDidChange.fire(undefined);
  }

  getSortOrder(): SortOrder {
    return this.sortOrder;
  }

  /** Current board state for diagnostics (e.g. `neuraldash.debugTooltip`). */
  getBoardData(): BoardSnapshotData {
    return {
      snapshot: this.snapshot,
      valued: this.valued,
      bestSlug: this.bestSlug,
      tariff: this.tariff,
      registrySource: this.registrySource,
      thinking: this.thinking,
      flexEntries: this.flexEntries,
      perfDoc: this.perfDoc,
      capabilities: this.capabilities,
    };
  }

  getTreeItem(element: vscode.TreeItem): vscode.TreeItem {
    return element;
  }

  async getChildren(element?: vscode.TreeItem): Promise<vscode.TreeItem[]> {
    // Flex header children
    if (element instanceof FlexSectionItem) {
      return element.flexEntries.map((e) => this.toFlexItem(e));
    }

    if (element instanceof NoEnergySectionItem) {
      return element.rows.map((v) => this.toTreeItem(v));
    }

    if (element instanceof ChangesSectionItem) {
      const groups: vscode.TreeItem[] = [];
      if (element.driftRows.length > 0) groups.push(new DriftGroupItem(element.driftRows));
      for (const kind of ["added", "removed", "flex-joined", "flex-left"] as const) {
        const slugs = sectionSlugs(element.section, kind);
        if (slugs.length > 0) groups.push(new ChangesGroupItem(kind, slugs));
      }
      if (element.section.priceChanges.length > 0) groups.push(new PriceGroupItem(element.section.priceChanges));
      if (element.section.flexUnavailable) groups.push(this.flexUnavailableItem());
      if (element.section.priceUnavailable) groups.push(this.priceUnavailableItem());
      return groups;
    }

    if (element instanceof DriftGroupItem) {
      return element.driftRows.map((row) => this.toDriftItem(row));
    }

    if (element instanceof ChangesGroupItem) {
      return element.slugs.map((slug) => this.toChangeItem(slug, element.changeKind));
    }

    if (element instanceof PriceGroupItem) {
      return element.priceChanges.map((change) => this.toPriceItem(change));
    }

    if (!this.snapshot || this.valued.length === 0) {
      const item = new vscode.TreeItem(this.statusMessage ?? "No data yet — refresh to load.", vscode.TreeItemCollapsibleState.None);
      item.description = this.snapshot ? `${this.snapshot.quotes.length} models` : undefined;
      return [...this.changesRows(), item];
    }
    const sorted = this.applySort(this.valued);
    const { ranked, noEnergy } = partitionByEnergy(sorted);
    const sortedFlex =
      this.flexEnabled && this.flexEntries.length > 0
        ? sortFlexEntries(this.flexEntries, this.valued, this.perfDoc, this.sortOrder)
        : [];
    const {
      pinnedRanked,
      unpinnedRanked,
      pinnedFlex,
      unpinnedFlex,
      pinnedNoEnergy,
      unpinnedNoEnergy,
    } = partitionPinnedBoard(ranked, sortedFlex, noEnergy, this.pinnedSlugs);

    const rows: vscode.TreeItem[] = this.changesRows();
    rows.push(
      ...pinnedRanked.map((v) => this.toTreeItem(v, true)),
      ...pinnedFlex.map((e) => this.toFlexItem(e, true)),
      ...pinnedNoEnergy.map((v) => this.toTreeItem(v, true)),
      ...unpinnedRanked.map((v) => this.toTreeItem(v, false)),
    );

    if (unpinnedFlex.length > 0) {
      rows.push(new FlexSectionItem(unpinnedFlex));
    }
    if (unpinnedNoEnergy.length > 0) {
      rows.push(new NoEnergySectionItem(unpinnedNoEnergy));
    }
    return rows;
  }

  private changesRows(): vscode.TreeItem[] {
    const changes = this.changes;
    if (changes && changes.kind === "unavailable") {
      const unavailable = new vscode.TreeItem(
        "Changes unavailable — board source missing",
        vscode.TreeItemCollapsibleState.None,
      );
      unavailable.id = "changes.unavailable";
      unavailable.contextValue = "changes.unavailable";
      unavailable.iconPath = new vscode.ThemeIcon("eye-slash");
      return [unavailable];
    }
    if (!changes || changes.kind !== "changes") {
      return this.drift.length > 0 ? [new DriftGroupItem(this.drift, true)] : [];
    }
    return [new ChangesSectionItem(changes, this.drift)];
  }

  private flexUnavailableItem(): vscode.TreeItem {
    const item = new vscode.TreeItem("Flex unavailable — flex source missing", vscode.TreeItemCollapsibleState.None);
    item.id = "changes.flexUnavailable";
    item.contextValue = "changes.flexUnavailable";
    item.iconPath = new vscode.ThemeIcon("eye-slash");
    return item;
  }

  private priceUnavailableItem(): vscode.TreeItem {
    const item = new vscode.TreeItem("Price unavailable — catalog source missing", vscode.TreeItemCollapsibleState.None);
    item.id = "changes.priceUnavailable";
    item.contextValue = "changes.priceUnavailable";
    item.iconPath = new vscode.ThemeIcon("eye-slash");
    return item;
  }

  private toDriftItem(row: DriftRow): vscode.TreeItem {
    const name = resolveDisplayName(row.slug, this.displayNames);
    const item = new vscode.TreeItem(name, vscode.TreeItemCollapsibleState.None);
    item.id = `change:drift:${row.slug}`;
    item.contextValue = "change.drift";
    item.description = formatDriftPct(row.driftPct);
    item.iconPath = new vscode.ThemeIcon("pulse");
    item.tooltip = this.driftTooltip(row);
    item.command = { command: "neuraldash.openModelChart", title: "Show 48h trend", arguments: [row.slug] };
    return item;
  }

  private driftTooltip(row: DriftRow): vscode.MarkdownString {
    const md = new vscode.MarkdownString(undefined, true);
    const lines: string[] = [];
    lines.push(`**Drift** · \`${escapeMarkdownLocal(row.slug)}\``);
    lines.push("");
    lines.push(
      `${formatDriftPct(row.driftPct)} vs its 7-day average, as published by Neuralwatt  \nRight now (all sizes): ${formatMwh(row.rightNowMwh)}  \n7-day typical (typical size): ${formatMwh(row.typicalMwh)}`,
    );
    lines.push("");
    const board = this.snapshot;
    lines.push(
      board
        ? `Source: \`${escapeMarkdownLocal(board.sourceUrl)}\` fetched ${escapeMarkdownLocal(board.fetchedAt)}`
        : "Board source unavailable",
    );
    md.value = lines.join("\n");
    return md;
  }

  private toChangeItem(slug: string, kind: ChangeKind): vscode.TreeItem {
    const name = this.changeDisplayName(slug, kind);
    const item = new vscode.TreeItem(name, vscode.TreeItemCollapsibleState.None);
    item.id = `change:${kind}:${slug}`;
    item.contextValue = `change.${kind}`;
    item.iconPath = new vscode.ThemeIcon(CHANGE_GROUPS[kind].icon);
    if (kind !== "removed" && this.valued.some((v) => v.quote.slug === slug)) {
      item.command = { command: "neuraldash.openModelChart", title: "Show 48h trend", arguments: [slug] };
    }
    if (FLEX_CHANGE_KINDS.has(kind)) {
      item.tooltip = this.flexChangeTooltip(kind, slug);
    }
    return item;
  }

  private changeDisplayName(slug: string, kind: ChangeKind): string {
    return FLEX_CHANGE_KINDS.has(kind)
      ? resolveFlexDisplayName(slug, this.displayNames)
      : resolveDisplayName(slug, this.displayNames);
  }

  private flexChangeTooltip(kind: ChangeKind, slug: string): vscode.MarkdownString {
    const md = new vscode.MarkdownString(undefined, true);
    const lines: string[] = [];
    lines.push(`**${CHANGE_GROUPS[kind].label}** · \`${escapeMarkdownLocal(slug)}\``);
    lines.push("");
    const refs: string[] = [];
    const v1 = this.flexSources?.v1 ?? null;
    const perf = this.flexSources?.perf ?? null;
    if (v1) {
      refs.push(`\`${escapeMarkdownLocal(v1.url)}\`${v1.fetchedAt ? ` fetched ${escapeMarkdownLocal(v1.fetchedAt)}` : ""}`);
    }
    if (perf) {
      refs.push(`\`${escapeMarkdownLocal(perf.url)}\`${perf.fetchedAt ? ` fetched ${escapeMarkdownLocal(perf.fetchedAt)}` : ""}`);
    }
    lines.push(refs.length > 0 ? `Source: ${refs.join("  \n")}` : "Flex source unavailable");
    md.value = lines.join("\n");
    return md;
  }

  private toPriceItem(change: PriceChange): vscode.TreeItem {
    const item = new vscode.TreeItem(resolvePriceDisplayName(change, this.displayNames), vscode.TreeItemCollapsibleState.None);
    item.id = `change:price:${change.slug}`;
    item.contextValue = "change.price";
    item.iconPath = new vscode.ThemeIcon("tag");
    item.tooltip = this.priceChangeTooltip(change);
    const row =
      this.valued.find((v) => v.quote.slug === change.slug) ??
      this.valued.find((v) => v.quote.slug === change.baseSlug);
    if (row) {
      item.command = { command: "neuraldash.openModelChart", title: "Show 48h trend", arguments: [row.quote.slug] };
    }
    return item;
  }

  private priceChangeTooltip(change: PriceChange): vscode.MarkdownString {
    const md = new vscode.MarkdownString(undefined, true);
    const lines: string[] = [];
    lines.push(`**Price** · \`${escapeMarkdownLocal(change.slug)}\``);
    lines.push("");
    lines.push(change.diffs.map((diff) => `${diff.field}: $${diff.before} → $${diff.after} per 1M`).join("  \n"));
    lines.push("");
    const v1 = this.flexSources?.v1 ?? null;
    lines.push(
      v1
        ? `Source: \`${escapeMarkdownLocal(v1.url)}\`${v1.fetchedAt ? ` fetched ${escapeMarkdownLocal(v1.fetchedAt)}` : ""}`
        : "Catalog source unavailable",
    );
    md.value = lines.join("\n");
    return md;
  }

  private toFlexItem(entry: FlexEntry, pinned = false): vscode.TreeItem {
    const label = pinnedLabel(entry.name + (entry.preview ? " (preview)" : ""), pinned);
    const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.None);
    item.id = `flex:${entry.slug}`;
    const capMeta = this.badgesEnabled ? capabilityFor(this.capabilities, [entry.slug, entry.baseSlug]) : null;
    item.description = formatFlexEntryDescription(entry, capabilityBadgesSuffix(capMeta));
    item.contextValue = pinnedContextValue("flex.model", pinned);
    item.command = { command: "neuraldash.openModelChart", title: "Show 48h trend", arguments: [`flex:${entry.slug}`] };
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path fill="#808080" d="M9.5 1 3.5 9.2h3.4L6 15l6.5-8.2H9.1L9.5 1z"/></svg>`;
    item.iconPath = vscode.Uri.parse("data:image/svg+xml;utf8," + encodeURIComponent(svg));

    const md = new vscode.MarkdownString(undefined, true);
    const base = this.valued.find((v) => v.quote.slug === entry.baseSlug) ?? null;
    const perfEntry = this.perfDoc?.flex[entry.baseSlug] ?? this.perfDoc?.flex[entry.slug] ?? null;
    md.value = buildFlexTooltipMd(entry, this.flexSources, base, {
      pricingUrl: NEURALWATT_URL,
      thinking: thinkingFor(this.thinking, [entry.slug, entry.baseSlug]),
      dispatchWait: this.perfDoc ? (perfEntry?.flexDispatchWaitMs ?? null) : undefined,
      flexHoldBars: this.perfDoc ? (perfEntry?.flexHoldBars ?? null) : undefined,
      capabilities: capMeta,
    });
    md.isTrusted = true;
    item.tooltip = md;
    return item;
  }

  private applySort(list: ValuedQuote[]): ValuedQuote[] {
    // Single comparator source: core sortValued (ranking.test.ts). Energy
    // order follows the DISPLAYED number (descriptionMwh, right-now first),
    // so the visible list is monotonic; value order keeps the typical basis.
    return sortValued(list, this.sortOrder);
  }

  private toTreeItem(v: ValuedQuote, pinned = false): vscode.TreeItem {
    const label = pinnedLabel(v.quote.displayName + (v.quote.isPreview ? " (preview)" : ""), pinned);
    const activeBest = topRankedSlug(this.valued, this.sortOrder) ?? this.bestSlug;
    const isBest = activeBest != null && v.quote.slug === activeBest;
    const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.None);
    // Slug identity: the openModelChart context-menu / inline invocation
    // passes the TreeItem; its core-serialized string `id` is the lookup key
    // (also improves VS Code identity/selection persistence across refreshes).
    item.id = v.quote.slug;

    const mwh = v.descriptionMwh;
    const cost = costPer1kUsd(mwh, this.tariff);
    const capMeta = this.badgesEnabled ? this.capabilities.get(v.quote.slug) ?? null : null;
    item.description = modelRowDescription(mwh, cost, v.quote.sparkline, v.quote.trend, {
      sortOrder: this.sortOrder,
      perf: v.perf,
      bangForBuck: v.bangForBuck,
      badges: capabilityBadgesSuffix(capMeta),
    });

    if (this.colorScaleEnabled) {
      const svg = basisToSvgUri(energySortKey(v), this.scale, isBest ? "star" : "zap");
      item.iconPath = vscode.Uri.parse("data:image/svg+xml;utf8," + encodeURIComponent(svg));
    } else {
      item.iconPath = new vscode.ThemeIcon(isBest ? "star-full" : "zap");
    }
    const baseContext = isBest ? "model.best" : v.quote.isPreview ? "model.preview" : "model";
    item.contextValue = pinnedContextValue(baseContext, pinned);

    // Tooltip: isTrusted=true so the footer command: link is clickable (content is
    // extension-assembled; only static + formatted numbers flow into it).
    // Footer link markers `](` flip the hover widget to interactive/sticky so the
    // pointer can move into the tooltip; applied to every model row unconditionally.
    // isTrusted is required for the command: link to be clickable.
    const md = new vscode.MarkdownString(undefined, true);
    md.value = buildModelTooltipMd(v, {
      fetchedAt: this.snapshot ? this.snapshot.fetchedAt : null,
      isBest,
      pricingUrl: NEURALWATT_URL,
      tariff: this.tariff,
      thinking: this.thinking.get(v.quote.slug) ?? null,
      sortOrder: this.sortOrder,
      capabilities: capMeta,
    });
    md.isTrusted = true;
    item.tooltip = md;

    item.command = { command: "neuraldash.openModelChart", title: "Show 48h trend", arguments: [v.quote.slug] };

    return item;
  }
}

/**
 * Current board state for diagnostics (e.g. `neuraldash.debugTooltip`).
 * Returns live references — read-only use.
 */
export interface BoardSnapshotData {
  snapshot: Snapshot | null;
  valued: ValuedQuote[];
  bestSlug: string | null;
  tariff: number;
  registrySource: string;
  thinking: ReadonlyMap<string, ThinkingInfo>;
  flexEntries?: FlexEntry[];
  perfDoc?: PerfMetricsDoc | null;
  capabilities: ReadonlyMap<string, ModelCapabilityInfo>;
}
