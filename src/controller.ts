import * as vscode from "vscode";
import type { DataProvider, Snapshot, PreferredBand, SortOrder } from "./core/types";
import { CacheManager } from "./core/cache";
import { BoardTreeProvider } from "./ui/treeProvider";
import { StatusBarController } from "./ui/statusBar";
import { rankQuotes, topRankedSlug } from "./core/ranking";
import { parsePerfMetrics, isPerfMetricsDoc } from "./core/perfMetrics";
import type { PerfMetricsDoc } from "./core/perfMetrics";
import { mergedScores, resolveBundledScoresPath } from "./core/scores";
import { loadModelsRegistry, resolveBundledRegistryPath } from "./core/flex";
import { transformModelsDevRegistry } from "./core/registryTransform";
import { RegistryCacheManager } from "./core/registryCache";
import { buildFlexCatalog, harvestDocMultiplier, parseNeuralwattModels } from "./core/flexCatalog";
import type { FlexEntry, FlexSources, NeuralwattModelsDoc } from "./core/flexCatalog";
import { buildFlexDiagnostics } from "./core/flexDiagnostics";
import { energyMatrixDue, isEnergyMatrixDoc, parseEnergyMatrix, withMatrixBands } from "./core/energyMatrix";
import type { EnergyMatrixDoc } from "./core/energyMatrix";
import { evalRetryAllowed, evalSuiteDue, isEvalSuiteList, parseEvalSuite, withEvals } from "./core/evals";
import type { EvalSuite } from "./core/evals";
import { parseFlexPerfView } from "./core/flexPerf";
import type { FlexPerfDoc } from "./core/flexPerf";
import { parseFlexCatalogCards } from "./core/flexCatalogCards";
import type { FlexCardsDoc } from "./core/flexCatalogCards";
import { buildDisplayNameMap, applyDisplayNames, withBoardNames } from "./core/displayNames";
import { buildThinkingMap } from "./core/thinking";
import { buildCapabilityMap } from "./core/capabilities";
import { FlexCatalogCacheManager } from "./core/flexCatalogCache";
import { ChangesBaselineManager, captureBoardState, captureFlexState, capturePricesState, changesSection, planBaselineUpdate } from "./core/changes";
import type { BoardState, ChangesBaselineData, FlexCapture, PriceCapture } from "./core/changes";
import { collectWatchedSlugs, computeDrift, normalizeDriftThresholdPct, DEFAULT_DRIFT_THRESHOLD_PCT } from "./core/drift";
import type { DriftRow } from "./core/drift";
import { decideNotification, nextLocalMidnight } from "./core/notify";
import type { ChangesSection } from "./core/changes";
import { normalizePinnedSlugs } from "./core/pinned";
import { eciScoreTable, isEciDoc } from "./core/eciScores";
import type { EciDoc } from "./core/eciScores";
import { fetchEpochEci } from "./providers/epochProvider";
import type { RegistryDataProvider } from "./providers/modelsDevProvider";
import { NEURALWATT_EVAL_URLS } from "./providers/neuralwattModelsProvider";
import type { NeuralwattModelsProvider } from "./providers/neuralwattModelsProvider";
import { NEURALWATT_URL } from "./providers/neuralwattProvider";

const ECI_STATE_KEY = "neuraldash.eciDoc";
const PERF_STATE_KEY = "neuraldash.perfDoc";
const ENERGY_MATRIX_STATE_KEY = "neuraldash.energyMatrix";
const EVALS_STATE_KEY = "neuraldash.evalSuites";
const NOTIFY_MUTE_KEY = "neuraldash.notifyMuteUntil";
const NOTIFY_DRIFT_KEY = "neuraldash.notifyAlertedDrift";
const NOTIFY_CHANGES_KEY = "neuraldash.notifyAlertedChanges";
const NOTIFY_SHOW_BUTTON = "Show";
const NOTIFY_MUTE_BUTTON = "Mute for today";
const ECI_REFRESH_MS = 24 * 60 * 60 * 1000;

const SORT_TITLES: Record<SortOrder, string> = {
  bangForBuck: "Energy Board (Bang for Buck)",
  fastest: "Energy Board (Fastest)",
  lowestPrice: "Energy Board (Lowest Price)",
};

export class Controller {
  private timer: NodeJS.Timeout | null = null;
  private backoffMin = 20;
  private pollMin = 20;
  private isFetching = false;
  private registryCache: import("./core/flex").ModelsRegistry | null = null;
  private registrySource = "";
  private registryFetching = false;
  private flexV1DocCache: NeuralwattModelsDoc | null = null;
  private flexV1FetchedAt: string | null = null;
  private flexV1Hash: string | null = null;
  private flexPerfDocCache: FlexPerfDoc | null = null;
  private flexPerfFetchedAt: string | null = null;
  private flexPerfHash: string | null = null;
  private flexCardsDocCache: FlexCardsDoc | null = null;
  private flexCardsFetchedAt: string | null = null;
  private flexCardsHash: string | null = null;
  private flexFetching = false;
  private eciDoc: EciDoc | null = null;
  private eciFetching = false;
  private perfDoc: PerfMetricsDoc | null = null;
  private energyMatrix: EnergyMatrixDoc | null = null;
  private energyMatrixFetching = false;
  private evalSuites: EvalSuite[] = [];
  private evalsFetching = false;
  private readonly evalAttempts = new Map<string, number>();
  private changesSeq = 0;
  private changesCapture: BoardState | null = null;
  private changeNames: ReadonlyMap<string, string> = new Map();
  private boardPresent = true;
  private notifyLock: Promise<void> = Promise.resolve();

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly provider: DataProvider,
    private readonly registryProvider: RegistryDataProvider,
    private readonly flexProvider: NeuralwattModelsProvider,
    private readonly cache: CacheManager,
    private readonly registryStore: RegistryCacheManager,
    private readonly flexStore: FlexCatalogCacheManager,
    private readonly changesStore: ChangesBaselineManager,
    private readonly tree: BoardTreeProvider,
    private readonly statusBar: StatusBarController,
    private readonly treeView: vscode.TreeView<vscode.TreeItem>,
    private readonly extensionRoot: string,
  ) {}

  async activate(): Promise<void> {
    this.pollMin = this.readPollInterval();
    this.treeView.title = SORT_TITLES[this.tree.getSortOrder()];

    // Load registry: bundled fallback first, then cached live wins (stale-first)
    const registryPath = resolveBundledRegistryPath(this.extensionRoot);
    this.registryCache = loadModelsRegistry(registryPath);
    this.registrySource = this.registryCache ? `bundled registry (${this.registryCache.generatedAt})` : "";
    try {
      const stored = await this.registryStore.load();
      if (stored.registry) {
        this.registryCache = stored.registry;
        this.registrySource = `models.dev api.json (cached ${stored.lastSuccessAt ?? stored.lastCheckedAt ?? ""})`;
      }
    } catch {
      // corrupt/unreadable registry cache -> bundled fallback stays
    }

    // Load flex catalog: cached docs only (no bundled fallback — the fetched
    // /v1/models + perf-view + /models-cards documents are authoritative and
    // refreshed below).
    try {
      const storedFlex = await this.flexStore.load();
      if (storedFlex.v1.doc) {
        this.flexV1DocCache = storedFlex.v1.doc;
        this.flexV1FetchedAt = storedFlex.v1.lastSuccessAt;
        this.flexV1Hash = storedFlex.v1.contentHash;
      }
      if (storedFlex.perf.doc) {
        this.flexPerfDocCache = storedFlex.perf.doc;
        this.flexPerfFetchedAt = storedFlex.perf.lastSuccessAt;
        this.flexPerfHash = storedFlex.perf.contentHash;
      }
      if (storedFlex.cards.doc) {
        this.flexCardsDocCache = storedFlex.cards.doc;
        this.flexCardsFetchedAt = storedFlex.cards.lastSuccessAt;
        this.flexCardsHash = storedFlex.cards.contentHash;
      }
    } catch {
      // corrupt/unreadable flex cache -> empty flex section until first fetch
    }

    const storedEci = this.context.globalState.get<unknown>(ECI_STATE_KEY);
    if (isEciDoc(storedEci)) this.eciDoc = storedEci;
    const storedPerf = this.context.globalState.get<unknown>(PERF_STATE_KEY);
    if (isPerfMetricsDoc(storedPerf)) this.perfDoc = storedPerf;
    const storedMatrix = this.context.globalState.get<unknown>(ENERGY_MATRIX_STATE_KEY);
    if (isEnergyMatrixDoc(storedMatrix)) this.energyMatrix = storedMatrix;
    const storedEvals = this.context.globalState.get<unknown>(EVALS_STATE_KEY);
    if (isEvalSuiteList(storedEvals)) this.evalSuites = storedEvals;

    // stale-first render
    const cached = await this.cache.load();
    if (cached.snapshot) {
      this.render(cached.snapshot);
    } else {
      this.tree.setMessage("Loading board…");
      this.tree.refresh();
    }

    // immediate fetch
    void this.fetchAndRender();

    // schedule poll
    this.schedule(this.pollMin);

    // config watchers
    this.context.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("neuraldash.pollIntervalMinutes")) {
          this.pollMin = this.readPollInterval();
          this.backoffMin = this.pollMin; // reset backoff
          this.schedule(this.pollMin);
        }
        if (e.affectsConfiguration("neuraldash.changes.enabled")) {
          this.changesSeq++;
          if (!this.changesEnabled()) {
            this.changesCapture = null;
            this.tree.setChanges(null);
            this.tree.setDrift([]);
            this.updateChangesBadge();
          }
        }
        if (
          e.affectsConfiguration("neuraldash.tariffPerKWh") ||
          e.affectsConfiguration("neuraldash.preferredBand") ||
          e.affectsConfiguration("neuraldash.scoresOverridePath") ||
          e.affectsConfiguration("neuraldash.colorScale") ||
          e.affectsConfiguration("neuraldash.showFlexTiers") ||
          e.affectsConfiguration("neuraldash.showCapabilityBadges") ||
          e.affectsConfiguration("neuraldash.pinnedModels") ||
          e.affectsConfiguration("neuraldash.changes.enabled") ||
          e.affectsConfiguration("neuraldash.changes.driftThresholdPct")
        ) {
          // re-render from cached snapshot
          void this.rerenderFromCache();
        }
        if (e.affectsConfiguration("neuraldash.myModel")) {
          void this.rerenderFromCache();
        }
      }),
    );
  }

  private readPollInterval(): number {
    const v = vscode.workspace.getConfiguration("neuraldash").get<number>("pollIntervalMinutes", 20);
    return Math.max(5, Math.floor(v));
  }

  private readTariff(): number {
    return vscode.workspace.getConfiguration("neuraldash").get<number>("tariffPerKWh", 10);
  }

  private readPreferredBand(): PreferredBand {
    return vscode.workspace.getConfiguration("neuraldash").get<PreferredBand>("preferredBand", "typical");
  }

  private async rerenderFromCache(): Promise<void> {
    const cached = await this.cache.load();
    if (cached.snapshot) this.render(cached.snapshot, this.boardPresent);
    else if (!this.boardPresent) void this.refreshChanges(null, false, null, null);
  }

  private render(board: Snapshot, boardPresent = true, allowNotify = false, trackChanges = true): void {
    const snapshot = withEvals(withMatrixBands(board, this.energyMatrix), this.evalSuites, this.flexV1DocCache);
    const tariff = this.readTariff();
    const preferred = this.readPreferredBand();
    const bundledPath = resolveBundledScoresPath(this.extensionRoot);
    const overridePath = vscode.workspace.getConfiguration("neuraldash").get<string>("scoresOverridePath", "");
    const table = mergedScores(bundledPath, overridePath, eciScoreTable(snapshot.quotes, this.eciDoc));
    const sortOrder = this.tree.getSortOrder();
    const valued = rankQuotes(snapshot.quotes, table, tariff, preferred, this.perfDoc);
    const best = topRankedSlug(valued, sortOrder);

    // Board display names: re-attach the publisher's proper label (the board
    // page serves raw ids) by joining the three already-fetched flex docs.
    // Non-mutating — the cached snapshot keeps the scraped titles.
    const fetchedNames = this.boardDisplayNames();
    const enriched = applyDisplayNames(valued, fetchedNames);
    this.changeNames = withBoardNames(fetchedNames, enriched);
    const thinking = buildThinkingMap(this.flexV1DocCache);
    const capabilities = buildCapabilityMap(this.flexV1DocCache);

    const showFlex = vscode.workspace.getConfiguration("neuraldash").get<boolean>("showFlexTiers", true);
    const flexCatalog = buildFlexCatalog(this.flexV1DocCache, this.flexPerfDocCache, this.flexCardsDocCache, this.registryCache, new Set(snapshot.quotes.map((q) => q.slug)));
    const flexList: FlexEntry[] = showFlex ? flexCatalog : [];

    this.tree.setData(snapshot, enriched, best, tariff, flexList, this.registrySource, this.flexSources(), thinking, this.perfDoc, capabilities, this.changeNames);
    this.treeView.title = SORT_TITLES[sortOrder];
    const myModel = vscode.workspace.getConfiguration("neuraldash").get<string>("myModel", "");
    this.statusBar.update(myModel, enriched, sortOrder);
    if (!trackChanges) return;
    const flexCapture = captureFlexState(flexCatalog, this.flexV1DocCache !== null || this.flexPerfDocCache !== null);
    const priceCapture = capturePricesState(this.flexV1DocCache);
    void this.refreshChanges(snapshot, boardPresent, flexCapture, priceCapture, allowNotify);
  }

  private changesEnabled(): boolean {
    return vscode.workspace.getConfiguration("neuraldash").get<boolean>("changes.enabled", true);
  }

  private changesStale(seq: number): boolean {
    return seq !== this.changesSeq || !this.changesEnabled();
  }

  private updateChangesBadge(): void {
    this.treeView.badge = this.tree.changesBadge();
  }

  private driftRows(snapshot: Snapshot | null, boardPresent: boolean): DriftRow[] {
    if (!snapshot || !boardPresent || !this.changesEnabled()) return [];
    const cfg = vscode.workspace.getConfiguration("neuraldash");
    const watched = collectWatchedSlugs(
      cfg.get<string>("myModel", ""),
      normalizePinnedSlugs(cfg.get<string[]>("pinnedModels", [])),
    );
    const threshold = normalizeDriftThresholdPct(
      cfg.get<number>("changes.driftThresholdPct", DEFAULT_DRIFT_THRESHOLD_PCT),
    );
    return computeDrift(snapshot.quotes, watched, threshold);
  }

  private async refreshChanges(
    snapshot: Snapshot | null,
    boardPresent: boolean,
    flex: FlexCapture | null,
    prices: PriceCapture | null,
    allowNotify = false,
  ): Promise<void> {
    const seq = ++this.changesSeq;
    const drift = this.driftRows(snapshot, boardPresent);
    this.tree.setDrift(drift);
    this.updateChangesBadge();
    if (!boardPresent) this.changesCapture = null;
    if (!this.changesEnabled()) {
      this.changesCapture = null;
      this.tree.setChanges(null);
      this.updateChangesBadge();
      return;
    }
    let baseline: ChangesBaselineData;
    try {
      baseline = await this.changesStore.load();
    } catch {
      return;
    }
    if (this.changesStale(seq)) return;
    const current = snapshot ? captureBoardState(snapshot.quotes, boardPresent, snapshot.fetchedAt, flex, prices) : null;
    const plan = planBaselineUpdate(current, baseline.board);
    if (plan.kind === "replace") {
      try {
        await this.changesStore.save(plan.baseline);
      } catch {
        return;
      }
      if (this.changesStale(seq)) return;
      this.changesCapture = plan.baseline;
      this.tree.setChanges(null);
      this.updateChangesBadge();
      if (allowNotify) void this.maybeNotify(seq, drift, null);
      return;
    }
    if (plan.kind === "adopt") {
      try {
        await this.changesStore.save(plan.baseline);
      } catch {
        return;
      }
      if (this.changesStale(seq)) return;
    }
    this.changesCapture = plan.kind === "ignore" ? null : current;
    const section = changesSection(current, plan.kind === "adopt" ? plan.baseline : baseline.board);
    this.tree.setChanges(section);
    this.updateChangesBadge();
    if (allowNotify && plan.kind !== "ignore") void this.maybeNotify(seq, drift, section);
  }

  async markAllSeen(): Promise<void> {
    if (!this.changesEnabled()) return;
    const acknowledged = this.changesCapture;
    if (!acknowledged || !acknowledged.boardPresent) return;
    const seq = ++this.changesSeq;
    try {
      await this.changesStore.save(acknowledged);
    } catch {
      return;
    }
    if (this.changesStale(seq)) return;
    this.changesCapture = acknowledged;
    this.tree.setChanges(null);
    this.updateChangesBadge();
    await this.runInNotifyLock(async () => {
      try {
        await this.context.globalState.update(NOTIFY_CHANGES_KEY, []);
      } catch {
        return;
      }
    });
  }

  private notifyEnabled(): unknown {
    return vscode.workspace.getConfiguration("neuraldash").get<unknown>("changes.notify", false);
  }

  private runInNotifyLock(task: () => Promise<void>): Promise<void> {
    const next = this.notifyLock.then(task);
    this.notifyLock = next.catch(() => undefined);
    return next;
  }

  private async maybeNotify(seq: number, drift: readonly DriftRow[], section: ChangesSection | null): Promise<void> {
    try {
      let message: string | null = null;
      await this.runInNotifyLock(async () => {
        const notifySetting = this.notifyEnabled();
        if (this.changesStale(seq) || notifySetting !== true) return;
        const cfg = vscode.workspace.getConfiguration("neuraldash");
        const watched = collectWatchedSlugs(
          cfg.get<string>("myModel", ""),
          normalizePinnedSlugs(cfg.get<string[]>("pinnedModels", [])),
        );
        const decision = decideNotification({
          section,
          driftRows: drift,
          names: this.changeNames,
          watched,
          notifyEnabled: notifySetting,
          now: Date.now(),
          muteUntil: this.context.globalState.get<unknown>(NOTIFY_MUTE_KEY),
          alertedDrift: this.context.globalState.get<unknown>(NOTIFY_DRIFT_KEY),
          alertedChanges: this.context.globalState.get<unknown>(NOTIFY_CHANGES_KEY),
        });
        await this.context.globalState.update(NOTIFY_DRIFT_KEY, decision.alertedDrift);
        await this.context.globalState.update(NOTIFY_CHANGES_KEY, decision.alertedChanges);
        if (decision.notification) message = decision.notification.message;
      });
      if (message === null || !this.changesEnabled() || this.notifyEnabled() !== true) return;
      const pick = await vscode.window.showInformationMessage(message, NOTIFY_SHOW_BUTTON, NOTIFY_MUTE_BUTTON);
      if (pick === NOTIFY_MUTE_BUTTON) {
        await this.context.globalState.update(NOTIFY_MUTE_KEY, nextLocalMidnight(Date.now()));
      } else if (pick === NOTIFY_SHOW_BUTTON) {
        await vscode.commands.executeCommand("neuralwatt.board.focus");
      }
    } catch {
      return;
    }
  }

  refreshStatusBar(): void {
    const order = this.tree.getSortOrder();
    this.treeView.title = SORT_TITLES[order];
    const myModel = vscode.workspace.getConfiguration("neuraldash").get<string>("myModel", "");
    this.statusBar.update(myModel, this.tree.getBoardData().valued, order);
  }

  /**
   * Current board id -> display-name map, built from the in-memory fetched
   * docs (render parity). The quick-pick commands re-rank from cache
   * independently of render(), so they wrap their own rankQuotes output with
   * this instead of consuming tree state.
   */
  boardDisplayNames(): ReadonlyMap<string, string> {
    return buildDisplayNameMap(this.flexV1DocCache, this.registryCache, this.flexCardsDocCache);
  }

  private schedule(minutes: number): void {
    if (this.timer) clearTimeout(this.timer);
    const ms = minutes * 60_000;
    this.timer = setTimeout(() => {
      void this.fetchAndRender();
    }, ms);
  }

  async manualRefresh(): Promise<void> {
    this.backoffMin = this.pollMin;
    await this.fetchAndRender();
  }

  private async fetchAndRender(): Promise<void> {
    if (this.isFetching) return;
    this.isFetching = true;
    try {
      // Registry + flex catalog refreshes ride the board cycle but never block it.
      void this.refreshRegistry();
      void this.refreshFlexCatalog();
      void this.refreshEnergyMatrix();
      void this.refreshEvals();
      void this.refreshBenchmarks();
      const cached = await this.cache.load();
      const etag = cached.etag;
      const result = await this.provider.fetchSnapshot(etag);

      if (result.notModified) {
        // 304
        await this.cache.saveNotModified();
        this.boardPresent = true;
        const fresh = await this.cache.load();
        if (fresh.snapshot) this.render(fresh.snapshot, true, true);
        this.backoffMin = this.pollMin;
        this.tree.setMessage(null);
        this.treeView.message = undefined;
        this.schedule(this.pollMin);
        return;
      }

      if (result.status === "ok" && result.snapshot) {
        const etagOut = result.etag ?? null;
        const etagToSave = etagOut ?? etag ?? null;
        await this.cache.saveSnapshot(result.snapshot, etagToSave);
        this.boardPresent = true;
        this.render(result.snapshot, true, true);
        this.backoffMin = this.pollMin;
        this.tree.setMessage(null);
        this.treeView.message = undefined;
        this.schedule(this.pollMin);
        return;
      }

      // blocked / error -> stale + message + backoff
      const detail = result.detail ?? "Unknown error";
      const isBlocked = result.status === "blocked";
      const msg = isBlocked ? `Blocked (${detail}) — showing cached data` : `Fetch failed (${detail}) — showing cached data`;
      this.treeView.message = msg;
      this.tree.setMessage(msg);
      // keep stale render
      const stale = await this.cache.load();
      this.boardPresent = false;
      if (stale.snapshot) this.render(stale.snapshot, false);
      else {
        void this.refreshChanges(null, false, null, null);
        this.tree.refresh();
      }

      this.backoffMin = Math.min(120, this.backoffMin * 2);
      this.schedule(this.backoffMin);
    } finally {
      this.isFetching = false;
    }
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
  }

  /**
   * Live registry refresh — fire-and-forget from fetchAndRender.
   * Silent on all failures (never touches treeView.message, backoff, or
   * scheduling); keeps last-known registry on any non-ok outcome.
   */
  private async refreshRegistry(): Promise<void> {
    if (this.registryFetching) return;
    this.registryFetching = true;
    try {
      let etag: string | null = null;
      try {
        etag = (await this.registryStore.load()).etag;
      } catch {
        etag = null;
      }
      const result = await this.registryProvider.fetchRegistry(etag);
      if (result.status === "ok") {
        const transformed = transformModelsDevRegistry(result.json);
        // Transform-null: keep last-known, persist NOTHING (self-heal next cycle).
        if (!transformed) return;
        const fetchedAt = new Date().toISOString();
        this.registryCache = transformed;
        this.registrySource = `models.dev api.json (live, fetched ${fetchedAt})`;
        try {
          await this.registryStore.saveRegistry(transformed, result.etag);
        } catch {
          // persistence is best-effort; in-memory registry already applied
        }
        await this.rerenderFlexFromCache();
      } else if (result.status === "notModified") {
        try {
          await this.registryStore.saveNotModified();
        } catch {
          // best-effort
        }
      }
      // blocked / error -> silent no-op
    } catch {
      // Silent: a fire-and-forget refresh must never surface as an unhandled
      // rejection and must never touch treeView.message, backoff, or scheduling.
    } finally {
      this.registryFetching = false;
    }
  }

  /**
   * Evidence dump for `neuraldash.debugFlex`: per-row membership + pricing
   * provenance built from the SAME inputs as render() (never a separate code
   * path). Null when no flex document has ever been fetched.
   */
  async flexDiagnostics(): Promise<string | null> {
    if (!this.flexV1DocCache && !this.flexPerfDocCache && !this.flexCardsDocCache) return null;
    const cached = await this.cache.load();
    const quotes = cached.snapshot?.quotes ?? [];
    const boardSlugs = new Set(quotes.map((q) => q.slug));
    const entries = buildFlexCatalog(this.flexV1DocCache, this.flexPerfDocCache, this.flexCardsDocCache, this.registryCache, boardSlugs);
    return buildFlexDiagnostics({
      entries,
      sources: this.flexSources(),
      v1Hash: this.flexV1Hash,
      perfHash: this.flexPerfHash,
      cardsHash: this.flexCardsHash,
      harvest: harvestDocMultiplier(this.flexV1DocCache),
      boardPreviewSlugs: new Set(quotes.filter((q) => q.isPreview).map((q) => q.slug)),
      boardSlugs,
    });
  }

  /** Document refs for tooltip Source lines / diagnostics. */
  private flexSources(): FlexSources {
    return {
      v1: this.flexV1DocCache ? { url: this.flexProvider.sourceUrl, fetchedAt: this.flexV1FetchedAt } : null,
      perf: this.flexPerfDocCache ? { url: this.flexProvider.perfUrl, fetchedAt: this.flexPerfFetchedAt } : null,
      cards: this.flexCardsDocCache ? { url: this.flexProvider.modelsPageUrl, fetchedAt: this.flexCardsFetchedAt } : null,
    };
  }

  /**
   * Live triple-document refresh (v1 JSON + perf-view HTML + /models cards
   * HTML) — fire-and-forget from fetchAndRender. Mirrors refreshRegistry's
   * guarantees: ONE re-entrancy guard, silent on all failures (never touches
   * treeView.message, backoff, or scheduling); per-document independent
   * handling — content-hash-equal is a no-op, a parse-null keeps last-known
   * and persists NOTHING (self-heal next cycle), a parsed ok updates memory +
   * the cache slot. The view re-renders only when a document actually
   * changed; otherwise lastCheckedAt is touched.
   */
  private async refreshBenchmarks(): Promise<void> {
    if (this.eciFetching) return;
    const lastAt = this.eciDoc ? Date.parse(this.eciDoc.fetchedAt) : NaN;
    if (Number.isFinite(lastAt) && Date.now() - lastAt < ECI_REFRESH_MS) return;
    this.eciFetching = true;
    try {
      const result = await fetchEpochEci(this.eciDoc?.contentHash ?? null);
      if (result.status === "ok") {
        this.eciDoc = result.doc;
      } else if (result.status === "notModified" && this.eciDoc) {
        this.eciDoc = { ...this.eciDoc, fetchedAt: new Date().toISOString() };
      } else {
        return;
      }
      await this.context.globalState.update(ECI_STATE_KEY, this.eciDoc);
      await this.rerenderFromCache();
    } catch {
      // best-effort: scores stay at last-known
    } finally {
      this.eciFetching = false;
    }
  }

  getEciDoc(): EciDoc | null {
    return this.eciDoc;
  }

  private async rerenderWithoutChanges(): Promise<void> {
    const cached = await this.cache.load();
    if (cached.snapshot) this.render(cached.snapshot, this.boardPresent, false, false);
  }

  private async refreshEvals(): Promise<void> {
    if (this.evalsFetching) return;
    this.evalsFetching = true;
    try {
      for (const url of NEURALWATT_EVAL_URLS) {
        const now = new Date();
        if (!evalSuiteDue(this.evalSuites, url, now) || !evalRetryAllowed(this.evalAttempts.get(url), now)) continue;
        this.evalAttempts.set(url, now.getTime());
        const result = await this.flexProvider.fetchEvalSuite(url);
        if (result.status === "blocked") return;
        const parsed = result.status === "ok" ? parseEvalSuite(result.html, url, new Date().toISOString()) : null;
        if (!parsed) continue;
        const suites = [...this.evalSuites.filter((s) => s.source.url !== url), parsed];
        this.evalSuites = NEURALWATT_EVAL_URLS.flatMap((known) => suites.filter((s) => s.source.url === known));
        await this.rerenderWithoutChanges();
        await this.context.globalState.update(EVALS_STATE_KEY, this.evalSuites);
      }
    } catch {
      return;
    } finally {
      this.evalsFetching = false;
    }
  }

  private async refreshEnergyMatrix(): Promise<void> {
    if (this.energyMatrixFetching || !energyMatrixDue(this.energyMatrix, new Date())) return;
    this.energyMatrixFetching = true;
    try {
      const result = await this.flexProvider.fetchEnergyMatrix();
      if (result.status !== "ok") return;
      const parsed = parseEnergyMatrix(result.json, this.flexProvider.energyMatrixUrl, new Date().toISOString());
      if (!parsed) return;
      this.energyMatrix = parsed;
      await this.rerenderWithoutChanges();
      await this.context.globalState.update(ENERGY_MATRIX_STATE_KEY, parsed);
    } catch {
      return;
    } finally {
      this.energyMatrixFetching = false;
    }
  }

  private async refreshFlexCatalog(): Promise<void> {
    if (this.flexFetching) return;
    this.flexFetching = true;
    try {
      const stored = await this.flexStore.load();
      let changed = false;

      const v1Result = await this.flexProvider.fetchModels(stored.v1.contentHash);
      if (v1Result.status === "ok") {
        const parsed = parseNeuralwattModels(v1Result.json);
        if (parsed) {
          this.flexV1DocCache = parsed;
          this.flexV1FetchedAt = new Date().toISOString();
          this.flexV1Hash = v1Result.contentHash;
          try {
            await this.flexStore.saveV1(parsed, v1Result.contentHash);
          } catch {
            // persistence is best-effort; in-memory doc already applied
          }
          changed = true;
        }
      }

      const perfResult = await this.flexProvider.fetchPerformanceView(this.perfDoc ? stored.perf.contentHash : null);
      if (perfResult.status === "ok") {
        try {
          this.perfDoc = parsePerfMetrics(perfResult.html);
          await this.context.globalState.update(PERF_STATE_KEY, this.perfDoc);
          changed = true;
        } catch {
          // keep last-known perfDoc on malformed shape
        }
        const parsed = parseFlexPerfView(perfResult.html);
        if (parsed) {
          this.flexPerfDocCache = parsed;
          this.flexPerfFetchedAt = new Date().toISOString();
          this.flexPerfHash = perfResult.contentHash;
          try {
            await this.flexStore.savePerf(parsed, perfResult.contentHash);
          } catch {
            // persistence is best-effort; in-memory doc already applied
          }
          changed = true;
        }
      }

      const cardsResult = await this.flexProvider.fetchModelsCards(stored.cards.contentHash);
      if (cardsResult.status === "ok") {
        const parsed = parseFlexCatalogCards(cardsResult.html);
        if (parsed) {
          this.flexCardsDocCache = parsed;
          this.flexCardsFetchedAt = new Date().toISOString();
          this.flexCardsHash = cardsResult.contentHash;
          try {
            await this.flexStore.saveCards(parsed, cardsResult.contentHash);
          } catch {
            // persistence is best-effort; in-memory doc already applied
          }
          changed = true;
        }
      }

      if (changed) {
        await this.rerenderFlexFromCache();
      } else {
        try {
          await this.flexStore.touchChecked();
        } catch {
          // best-effort
        }
      }
      // blocked / error / notModified -> silent no-op
    } catch {
      // Silent: a fire-and-forget refresh must never surface as an unhandled
      // rejection and must never touch treeView.message, backoff, or scheduling.
    } finally {
      this.flexFetching = false;
    }
  }

  /**
   * Re-render the flex section from the board cache so a late-arriving live
   * registry updates the view without disturbing board state.
   */
  private async rerenderFlexFromCache(): Promise<void> {
    try {
      const cached = await this.cache.load();
      if (cached.snapshot) this.render(cached.snapshot, this.boardPresent);
    } catch {
      // render path already null-safe; never let the registry break the board
    }
  }
}
