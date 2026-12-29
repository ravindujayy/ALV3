import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { MarketInterval, OhlcvCandle } from '../../src/aiTypes.ts';
import { DATA_DIR, writeJsonAtomic } from '../persistence.ts';
import { DEFAULT_DISCOVERY_COSTS, type DiscoveryCostConfig } from './vibeDiscovery.ts';
import { DISCOVERY_SYMBOLS, loadHistoricalDataset } from './vibeHistory.ts';
import { classifyRegimesCausal, type TrendRegime, type VolRegime } from './vibePhase4.ts';
import { barsPerYearForInterval, bootstrapSharpeCi, computeAlphaSeries } from './vibeQuant.ts';

export type ForwardCandidateStatus =
  | 'OBSERVING'
  | 'INSUFFICIENT SAMPLE'
  | 'UNDERPERFORMING'
  | 'PROMISING — NOT VALIDATED'
  | 'VALIDATION COMPLETE'
  | 'REJECTED';

export interface FrozenCandidateConfig {
  id: string;
  name: string;
  timeframe: MarketInterval;
  kind: 'FACTOR' | 'COMBINATION';
  components: string[];
  componentPolarities: Record<string, 1 | -1>;
  polarity: 1 | -1;
  description: string;
  phase4SourceId: string;
  phase4RankSummary: string;
  sourceRepoVersion: string;
  symbols: string[];
  executionAssumptions: DiscoveryCostConfig;
  frozenAt: string;
  frozenAtMs: number;
  configHashSha256: string;
}

export interface ForwardSignalRecord {
  id: string;
  candidateId: string;
  symbol: string;
  timeframe: MarketInterval;
  barOpenTime: number;
  barCloseTime: number;
  recordedAt: string;
  action: 'ENTER_LONG' | 'ENTER_SHORT' | 'EXIT_SIGNAL' | 'SKIPPED';
  skipReason: string | null;
  signalValue: number;
  marketPrice: number;
  trendRegime: TrendRegime;
  volRegime: VolRegime;
}

export interface ForwardOpenPosition {
  id: string;
  candidateId: string;
  symbol: string;
  timeframe: MarketInterval;
  side: 'LONG' | 'SHORT';
  entryBarOpenTime: number;
  entryTime: number;
  entryRawPrice: number;
  entryPrice: number;
  currentPrice: number;
  qty: number;
  notionalUsd: number;
  partialFillRatio: number;
  entryFeeUsd: number;
  entrySlippageUsd: number;
  entrySpreadUsd: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  unrealizedPnlUsd: number;
  barsHeld: number;
  trendRegime: TrendRegime;
  volRegime: VolRegime;
}

export interface ForwardClosedTrade {
  id: string;
  candidateId: string;
  symbol: string;
  timeframe: MarketInterval;
  side: 'LONG' | 'SHORT';
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  notionalUsd: number;
  partialFillRatio: number;
  grossPnlUsd: number;
  feesUsd: number;
  slippageUsd: number;
  spreadUsd: number;
  fundingUsd: number;
  totalCostsUsd: number;
  netPnlUsd: number;
  holdMinutes: number;
  exitReason: 'TAKE_PROFIT' | 'STOP_LOSS' | 'STOP_LOSS_GAP' | 'MAX_HOLD' | 'SIGNAL_EXIT';
  trendRegime: TrendRegime;
  volRegime: VolRegime;
}

export interface ForwardCandidateMetrics {
  signalsObserved: number;
  skippedSignals: number;
  completedTrades: number;
  openPositions: number;
  cashBalanceUsd: number;
  equityUsd: number;
  netPnlUsd: number;
  unrealizedPnlUsd: number;
  netExpectancyUsd: number | null;
  winRatePct: number | null; // null when < 10 trades (avoids misleading stat)
  profitFactor: number | null;
  sharpeRatio: number | null;
  sortinoRatio: number | null;
  maxDrawdownPct: number;
  avgHoldMinutes: number | null;
  turnoverX: number;
  totalCostsUsd: number;
  feesUsd: number;
  slippageUsd: number;
  spreadUsd: number;
  fundingUsd: number;
  ciLower: number | null;
  ciUpper: number | null;
  statisticallyMeaningful: boolean;
  costSensitivity: {
    baseNetPnlUsd: number;
    stress15xNetPnlUsd: number;
    stress20xNetPnlUsd: number;
  };
  bySymbol: Array<{ symbol: string; trades: number; netPnlUsd: number; openNotionalUsd: number }>;
  byRegime: Array<{ regime: string; trades: number; netPnlUsd: number }>;
  status: ForwardCandidateStatus;
  statusNote: string;
}

export interface ForwardControlBaseline {
  id: 'BUY_AND_HOLD' | 'SIMPLE_TREND' | 'CASH_BASELINE';
  label: string;
  equityUsd: number;
  netPnlUsd: number;
  returnPct: number;
  maxDrawdownPct: number;
  trades: number;
  costsUsd: number;
  note: string;
}

export interface ForwardAuditLog {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface ForwardCandidateState {
  config: FrozenCandidateConfig;
  cashBalanceUsd: number;
  peakEquityUsd: number;
  maxDrawdownPct: number;
  totalTradedNotionalUsd: number;
  equityCurve: Array<{ time: number; equityUsd: number }>;
  openPositions: ForwardOpenPosition[];
  closedTrades: ForwardClosedTrade[];
  signals: ForwardSignalRecord[];
  processedSignalKeys: string[];
  lastBarCheckedAt: Record<string, number>;
  firstObservationAt: string | null;
  totalSignalsObserved?: number;
  totalSkippedSignals?: number;
  userApprovedForMainPaper: boolean;
  approvedAt: string | null;
}

export interface ForwardCandleProgress {
  symbol: string;
  timeframe: MarketInterval;
  openTime: number;
  closeTime: number;
  closePrice: number;
  processedAt: string;
}

export interface ForwardMonitoringState {
  lastHeartbeatAt: string | null;
  lastDataRefreshAt: string | null;
  lastDataSource: Record<string, string>;
  lastProcessedCandle: Record<string, ForwardCandleProgress>;
  missedOrDelayedCandleCount: number;
  duplicateProcessingCount: number;
  duplicatePreventedCount: number;
  schedulerErrorCount: number;
  recoveryEventCount: number;
  lastObservedPrices: Record<string, number>;
  buyHoldPeakEquityUsd: number;
  buyHoldMaxDrawdownPct: number;
}

export interface ForwardMonitoringView {
  schedulerActive: boolean;
  lastHeartbeatAt: string | null;
  lastDataRefreshAt: string | null;
  lastDataSource: Record<string, string>;
  lastProcessedCandle: ForwardCandleProgress[];
  nextExpectedCandleClose: Record<string, string>;
  missedOrDelayedCandleCount: number;
  duplicateProcessingCount: number;
  duplicatePreventedCount: number;
  schedulerErrorCount: number;
  recoveryEventCount: number;
  candidateCounters: Array<{
    candidateId: string;
    name: string;
    timeframe: MarketInterval;
    signalsObserved: number;
    skippedSignals: number;
  }>;
  configHashesValid: boolean;
}

export interface ForwardShadowPersistedState {
  version: 1;
  namespace: {
    botId: 'vibe_trading';
    mode: 'PAPER';
    accountId: 'vibe-forward-shadow';
  };
  paused: boolean;
  pollIntervalMs: number;
  createdAt: string;
  updatedAt: string;
  lastTickAt: string | null;
  lastError: string | null;
  buyHoldAnchors: Record<string, { price: number; qty: number; feeUsd: number; timestamp: number }>;
  trendBaseline: {
    cashUsd: number;
    peakEquityUsd: number;
    maxDrawdownPct: number;
    trades: number;
    costsUsd: number;
    positions: Record<string, { side: 'LONG' | 'SHORT'; qty: number; entryPrice: number; entryTime: number }>;
    processedBars: Record<string, number>;
  };
  candidates: ForwardCandidateState[];
  auditLogs: ForwardAuditLog[];
  monitoring?: ForwardMonitoringState;
}

export interface ForwardShadowPublicView {
  namespace: ForwardShadowPersistedState['namespace'];
  paused: boolean;
  running: boolean;
  pollIntervalMs: number;
  createdAt: string;
  updatedAt: string;
  lastTickAt: string | null;
  lastError: string | null;
  candidates: Array<{
    config: FrozenCandidateConfig;
    firstObservationAt: string | null;
    userApprovedForMainPaper: boolean;
    metrics: ForwardCandidateMetrics;
    recentSignals: ForwardSignalRecord[];
    openPositions: ForwardOpenPosition[];
    recentTrades: ForwardClosedTrade[];
    equityCurve: Array<{ time: number; equityUsd: number }>;
  }>;
  baselines: ForwardControlBaseline[];
  auditLogs: ForwardAuditLog[];
  monitoring: ForwardMonitoringView;
}

const SHADOW_FILE = path.join(DATA_DIR, 'vibe-forward-shadow-state.json');
const UPSTREAM_VERSION = 'HKUDS/Vibe-Trading v0.1.21 (commit a79811d)';

function hashConfig(payload: Record<string, unknown>): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function buildInitialFrozenConfigs(nowIso: string, nowMs: number): FrozenCandidateConfig[] {
  const exec = { ...DEFAULT_DISCOVERY_COSTS };
  const syms = [...DISCOVERY_SYMBOLS];
  const make = (partial: Omit<FrozenCandidateConfig, 'executionAssumptions' | 'frozenAt' | 'frozenAtMs' | 'configHashSha256' | 'sourceRepoVersion' | 'symbols'>): FrozenCandidateConfig => {
    const core = {
      ...partial,
      sourceRepoVersion: UPSTREAM_VERSION,
      symbols: syms,
      executionAssumptions: exec,
      frozenAt: nowIso,
      frozenAtMs: nowMs,
    };
    return { ...core, configHashSha256: hashConfig(core) };
  };

  return [
    make({
      id: 'fwd_4h_alpha101_035',
      name: 'alpha101_035',
      timeframe: '4h',
      kind: 'FACTOR',
      components: ['alpha101_035'],
      componentPolarities: { alpha101_035: -1 },
      polarity: -1,
      description: 'ts_rank(volume,32) * (1 - ts_rank(close+high-low,16)) * (1 - ts_rank(returns,32))',
      phase4SourceId: 'p4f_4h_alpha101_035',
      phase4RankSummary: '685 OOS trades, +$4.40/trade, Sharpe 1.01, 4/5 regimes+, rejected solely by BH-FDR q=1.000 over 76 tests',
    }),
    make({
      id: 'fwd_4h_academic_carhart_mom',
      name: 'academic_carhart_mom',
      timeframe: '4h',
      kind: 'FACTOR',
      components: ['academic_carhart_mom'],
      componentPolarities: { academic_carhart_mom: 1 },
      polarity: 1,
      description: '(close[t-21] - close[t-252]) / close[t-252] (single-asset time-series proxy)',
      phase4SourceId: 'p4f_4h_academic_carhart_mom',
      phase4RankSummary: '1,070 OOS trades, +$2.33/trade, Sharpe 0.70, 4/5 regimes+, rejected by CI lower <= 0 and BH-FDR q=1.000',
    }),
    make({
      id: 'fwd_1h_combo_vol_confirm',
      name: 'combo_vol_confirm',
      timeframe: '1h',
      kind: 'COMBINATION',
      components: ['alpha101_024', 'qlib158_vma20'],
      componentPolarities: { alpha101_024: -1, qlib158_vma20: -1 },
      polarity: 1,
      description: 'Volume-confirmed: z(alpha101_024)*-1 emitted when sign agrees with z(qlib158_vma20)*-1',
      phase4SourceId: 'p4c_1h_vol_confirm',
      phase4RankSummary: '494 OOS trades, +$2.03/trade, Sharpe 0.73, WF 83.3%, rejected by CI <= 0, BH-FDR q=1.000 & 1.5x stress',
    }),
  ];
}

function causalZScore(raw: Array<number | null>, win = 40): Array<number | null> {
  const out: Array<number | null> = new Array(raw.length).fill(null);
  for (let i = win - 1; i < raw.length; i++) {
    const vals: number[] = [];
    for (let j = i - win + 1; j <= i; j++) {
      const v = raw[j];
      if (v !== null && Number.isFinite(v)) vals.push(v);
    }
    if (vals.length < Math.floor(win * 0.6)) continue;
    let sum = 0;
    for (const v of vals) sum += v;
    const m = sum / vals.length;
    let vv = 0;
    for (const v of vals) vv += (v - m) * (v - m);
    const sd = Math.sqrt(vv / vals.length);
    const cur = raw[i];
    if (sd > 1e-10 && cur !== null && Number.isFinite(cur)) {
      out[i] = Math.max(-5, Math.min(5, (cur - m) / sd));
    }
  }
  return out;
}

function mean(arr: number[]): number {
  return arr.length === 0 ? 0 : arr.reduce((s, x) => s + x, 0) / arr.length;
}

function stdPop(arr: number[]): number {
  if (arr.length === 0) return 0;
  const m = mean(arr);
  return Math.sqrt(arr.reduce((s, x) => s + (x - m) * (x - m), 0) / arr.length);
}

function barHoursForInterval(interval: MarketInterval): number {
  switch (interval) {
    case '15m':
      return 0.25;
    case '1h':
      return 1;
    case '4h':
      return 4;
    case '1d':
      return 24;
    default:
      return 1;
  }
}

function nextExpectedCloseIso(interval: MarketInterval, nowMs = Date.now()): string {
  const stepMs = barHoursForInterval(interval) * 3_600_000;
  const nextCloseMs = (Math.floor(nowMs / stepMs) + 1) * stepMs;
  return new Date(nextCloseMs).toISOString();
}

function defaultMonitoringState(logs: ForwardAuditLog[] = [], candidates: ForwardCandidateState[] = []): ForwardMonitoringState {
  const recoveryCount = logs.filter((l) => l.message.toLowerCase().includes('restart recovery')).length;
  const errorCount = logs.filter((l) => l.level === 'error').length;
  const lastProcessedCandle: Record<string, ForwardCandleProgress> = {};
  for (const cs of candidates) {
    const stepMs = barHoursForInterval(cs.config.timeframe) * 3_600_000;
    for (const [sym, openTime] of Object.entries(cs.lastBarCheckedAt ?? {})) {
      const key = `${sym}:${cs.config.timeframe}`;
      if (!lastProcessedCandle[key] || openTime > lastProcessedCandle[key].openTime) {
        lastProcessedCandle[key] = {
          symbol: sym,
          timeframe: cs.config.timeframe,
          openTime,
          closeTime: openTime + stepMs - 1,
          closePrice: 0,
          processedAt: cs.firstObservationAt ?? new Date(openTime + stepMs).toISOString(),
        };
      }
    }
  }
  return {
    lastHeartbeatAt: null,
    lastDataRefreshAt: null,
    lastDataSource: {},
    lastProcessedCandle,
    missedOrDelayedCandleCount: 0,
    duplicateProcessingCount: 0,
    duplicatePreventedCount: 0,
    schedulerErrorCount: errorCount,
    recoveryEventCount: recoveryCount,
    lastObservedPrices: {},
    buyHoldPeakEquityUsd: 10_000,
    buyHoldMaxDrawdownPct: 0,
  };
}

export function computeCandidateSignalSeries(cfg: FrozenCandidateConfig, candles: OhlcvCandle[]): Array<number | null> {
  if (cfg.kind === 'FACTOR') {
    const raw = computeAlphaSeries(cfg.components[0], candles);
    const z = causalZScore(raw, cfg.executionAssumptions.zWindow);
    return z.map((v) => (v === null ? null : v * cfg.polarity));
  }
  // Frozen COMBINATION: volume-confirmed agreement
  const [idA, idB] = cfg.components;
  const polA = cfg.componentPolarities[idA] ?? 1;
  const polB = cfg.componentPolarities[idB] ?? 1;
  const zA = causalZScore(computeAlphaSeries(idA, candles), cfg.executionAssumptions.zWindow);
  const zB = causalZScore(computeAlphaSeries(idB, candles), cfg.executionAssumptions.zWindow);
  return zA.map((va, i) => {
    const vb = zB[i];
    if (va === null || vb === null) return null;
    const sa = va * polA;
    const sb = vb * polB;
    return Math.sign(sa) === Math.sign(sb) ? sa : 0;
  });
}

export function evaluateConfigIntegrity(cfg: FrozenCandidateConfig): boolean {
  const { configHashSha256, ...rest } = cfg;
  return hashConfig(rest) === configHashSha256;
}

/**
 * Isolated Prospective Forward PAPER Validation Engine (`vibe-forward-shadow`).
 * Completely separate from `vibe-paper-default`, manual positions, and LIVE accounts.
 */
export class VibeForwardShadowStore {
  private state: ForwardShadowPersistedState;
  private timer: NodeJS.Timeout | null = null;
  private catchUpTimer: NodeJS.Timeout | null = null;
  private running = false;

  constructor() {
    this.state = this.load();
  }

  private ensureMonitoring(): ForwardMonitoringState {
    if (!this.state.monitoring) {
      this.state.monitoring = defaultMonitoringState(this.state.auditLogs, this.state.candidates);
    }
    return this.state.monitoring;
  }

  private load(): ForwardShadowPersistedState {
    const nowIso = new Date().toISOString();
    const nowMs = Date.now();
    const createFresh = (): ForwardShadowPersistedState => {
      const configs = buildInitialFrozenConfigs(nowIso, nowMs);
      return {
        version: 1,
        namespace: { botId: 'vibe_trading', mode: 'PAPER', accountId: 'vibe-forward-shadow' },
        paused: false,
        pollIntervalMs: 5 * 60_000,
        createdAt: nowIso,
        updatedAt: nowIso,
        lastTickAt: null,
        lastError: null,
        buyHoldAnchors: {},
        trendBaseline: {
          cashUsd: 10_000,
          peakEquityUsd: 10_000,
          maxDrawdownPct: 0,
          trades: 0,
          costsUsd: 0,
          positions: {},
          processedBars: {},
        },
        candidates: configs.map((config) => ({
          config,
          cashBalanceUsd: config.executionAssumptions.startingCapitalUsd,
          peakEquityUsd: config.executionAssumptions.startingCapitalUsd,
          maxDrawdownPct: 0,
          totalTradedNotionalUsd: 0,
          equityCurve: [{ time: nowMs, equityUsd: config.executionAssumptions.startingCapitalUsd }],
          openPositions: [],
          closedTrades: [],
          signals: [],
          processedSignalKeys: [],
          lastBarCheckedAt: {},
          firstObservationAt: null,
          totalSignalsObserved: 0,
          totalSkippedSignals: 0,
          userApprovedForMainPaper: false,
          approvedAt: null,
        })),
        auditLogs: [
          {
            id: `flog_${crypto.randomUUID().slice(0, 8)}`,
            timestamp: nowIso,
            level: 'info',
            message: 'Initialized isolated vibe-forward-shadow watchlist with 3 frozen Phase 4 candidates. Zero LIVE access.',
          },
        ],
        monitoring: defaultMonitoringState([], []),
      };
    };

    try {
      if (!fs.existsSync(SHADOW_FILE)) {
        const fresh = createFresh();
        writeJsonAtomic(SHADOW_FILE, fresh);
        return fresh;
      }
      const raw = JSON.parse(fs.readFileSync(SHADOW_FILE, 'utf8')) as ForwardShadowPersistedState;
      if (!raw || raw.namespace?.accountId !== 'vibe-forward-shadow' || !Array.isArray(raw.candidates)) {
        return createFresh();
      }
      // Backward-compatible hydration of monitoring telemetry without altering frozen configs/records
      if (!raw.monitoring) {
        raw.monitoring = defaultMonitoringState(raw.auditLogs ?? [], raw.candidates);
      }
      return raw;
    } catch {
      return createFresh();
    }
  }

  private save(): void {
    this.state.updatedAt = new Date().toISOString();
    writeJsonAtomic(SHADOW_FILE, this.state);
  }

  private addLog(level: ForwardAuditLog['level'], message: string): void {
    this.state.auditLogs.unshift({
      id: `flog_${crypto.randomUUID().slice(0, 8)}`,
      timestamp: new Date().toISOString(),
      level,
      message,
    });
    if (this.state.auditLogs.length > 200) this.state.auditLogs.length = 200;
  }

  public startSchedulerIfActive(opts?: { runCatchUpTick?: boolean; catchUpDelayMs?: number }): void {
    if (!this.state.paused && !this.timer) {
      const mon = this.ensureMonitoring();
      mon.recoveryEventCount += 1;
      mon.lastHeartbeatAt = new Date().toISOString();
      this.armTimer();
      this.addLog('info', 'Restart recovery: resumed forward validation polling schedule.');
      this.save();

      if (opts?.runCatchUpTick) {
        const delayMs = Math.max(500, opts.catchUpDelayMs ?? 3_000);
        if (this.catchUpTimer) clearTimeout(this.catchUpTimer);
        this.catchUpTimer = setTimeout(() => {
          this.catchUpTimer = null;
          if (!this.state.paused && !this.running) {
            this.runTick().catch((err) => {
              const m = this.ensureMonitoring();
              m.schedulerErrorCount += 1;
              const msg = err instanceof Error ? err.message : String(err);
              this.state.lastError = msg;
              this.addLog('error', `Restart catch-up tick failed: ${msg}`);
              this.save();
            });
          }
        }, delayMs);
      }
    }
  }

  private armTimer(): void {
    this.clearTimer();
    this.timer = setInterval(() => {
      if (!this.state.paused && !this.running) {
        const mon = this.ensureMonitoring();
        mon.lastHeartbeatAt = new Date().toISOString();
        this.runTick().catch((err) => {
          const m = this.ensureMonitoring();
          m.schedulerErrorCount += 1;
          const msg = err instanceof Error ? err.message : String(err);
          this.state.lastError = msg;
          this.addLog('error', `Scheduled forward tick failed: ${msg}`);
          this.save();
        });
      }
    }, this.state.pollIntervalMs);
  }

  private clearTimer(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.catchUpTimer) {
      clearTimeout(this.catchUpTimer);
      this.catchUpTimer = null;
    }
  }

  public pause(): void {
    this.state.paused = true;
    this.clearTimer();
    this.addLog('info', 'Forward validation scheduler paused by user.');
    this.save();
  }

  public resume(): void {
    this.state.paused = false;
    this.ensureMonitoring().lastHeartbeatAt = new Date().toISOString();
    this.armTimer();
    this.addLog('info', 'Forward validation scheduler resumed by user.');
    this.save();
  }

  public stop(): void {
    this.clearTimer();
  }

  public approveCandidateForTransfer(candidateId: string, userApproved: boolean): ForwardCandidateState {
    const cs = this.state.candidates.find((c) => c.config.id === candidateId);
    if (!cs) throw new Error(`Forward candidate '${candidateId}' not found.`);
    if (!userApproved) throw new Error('Explicit user approval is required before transferring a candidate.');
    const metrics = this.computeMetrics(cs);
    if (metrics.status !== 'VALIDATION COMPLETE') {
      throw new Error(`Cannot transfer '${cs.config.name}': current status is '${metrics.status}' (requires VALIDATION COMPLETE).`);
    }
    cs.userApprovedForMainPaper = true;
    cs.approvedAt = new Date().toISOString();
    this.addLog('info', `User explicitly approved validated candidate '${cs.config.id}' for transfer to main PAPER account.`);
    this.save();
    return cs;
  }

  /**
   * Process one strictly forward-only evaluation pass using real Binance OHLCV candles.
   * Accepts optional custom candle loader for deterministic unit testing.
   */
  public async runTick(loader?: (sym: string, tf: MarketInterval) => Promise<OhlcvCandle[]>): Promise<{
    signalsAdded: number;
    tradesClosed: number;
    errors: string[];
  }> {
    if (this.running) {
      return { signalsAdded: 0, tradesClosed: 0, errors: ['Forward tick already running.'] };
    }
    this.running = true;
    let signalsAdded = 0;
    let tradesClosed = 0;
    const errors: string[] = [];
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const mon = this.ensureMonitoring();
    mon.lastHeartbeatAt = nowIso;
    let anyFreshRefresh = false;

    try {
      const fetchCandles =
        loader ??
        (async (sym: string, tf: MarketInterval) => {
          // Enforce maxCacheAgeMs shorter than the 5-minute poll so 1h/4h bars are never stale
          const maxFreshMs = Math.min(4 * 60_000, Math.max(60_000, this.state.pollIntervalMs - 60_000));
          const ds = await loadHistoricalDataset(sym, tf, { targetBars: 360, maxCacheAgeMs: maxFreshMs });
          if (!ds.meta.monotonic || ds.candles.length === 0) {
            throw new Error(`Data integrity check failed for ${sym} ${tf}.`);
          }
          const key = `${sym}:${tf}`;
          mon.lastDataSource[key] = ds.meta.source;
          if (ds.meta.tailRefreshError) {
            errors.push(`${sym} ${tf}: stale tail refresh failed (${ds.meta.tailRefreshError})`);
            mon.schedulerErrorCount += 1;
            this.addLog('warn', `Stale Binance tail for ${sym} ${tf}: ${ds.meta.tailRefreshError}`);
          } else {
            anyFreshRefresh = true;
          }
          return ds.candles;
        });

      const cache = new Map<string, OhlcvCandle[]>();
      const getSeries = async (sym: string, tf: MarketInterval): Promise<OhlcvCandle[] | null> => {
        const key = `${sym}:${tf}`;
        if (cache.has(key)) return cache.get(key)!;
        try {
          const c = await fetchCandles(sym, tf);
          if (loader) {
            mon.lastDataSource[key] = 'custom';
            anyFreshRefresh = true;
          }
          cache.set(key, c);
          if (c.length > 0) {
            const lastClosed = [...c].reverse().find((bar) => bar.closed);
            if (lastClosed) {
              mon.lastObservedPrices[sym] = lastClosed.close;
            }
          }
          return c;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          errors.push(`${sym} ${tf}: ${msg}`);
          mon.schedulerErrorCount += 1;
          this.addLog('warn', `Skipped ${sym} ${tf} — market data unavailable (${msg}). No observation fabricated.`);
          return null;
        }
      };

      // Evaluate each frozen candidate strictly on closed bars available NOW
      for (const cs of this.state.candidates) {
        if (!evaluateConfigIntegrity(cs.config)) {
          errors.push(`Config hash mismatch for ${cs.config.id}; skipped.`);
          mon.schedulerErrorCount += 1;
          this.addLog('error', `Frozen config integrity check FAILED for ${cs.config.id}.`);
          continue;
        }
        const cfg = cs.config;
        const costs = cfg.executionAssumptions;
        const slipSpread = (costs.slippageBps + costs.spreadBps / 2) / 10_000;
        const takerRate = costs.takerFeeBps / 10_000;
        const barHrs = barHoursForInterval(cfg.timeframe);
        const stepMs = barHrs * 3_600_000;
        const delayThresholdMs = Math.max(2 * this.state.pollIntervalMs, 10 * 60_000);

        // Ensure monotonic counters stay aligned with legacy persisted state
        if (cs.totalSignalsObserved === undefined) cs.totalSignalsObserved = cs.signals.length;
        if (cs.totalSkippedSignals === undefined) {
          cs.totalSkippedSignals = cs.signals.filter((s) => s.action === 'SKIPPED').length;
        }

        for (const sym of cfg.symbols) {
          const candles = await getSeries(sym, cfg.timeframe);
          if (!candles || candles.length < 80) continue;

          // Filter strictly to closed candles only (never touch forming candle)
          const closedCandles = candles.filter((c) => c.closed);
          if (closedCandles.length < 80) continue;
          const latestBar = closedCandles[closedCandles.length - 1];
          const progressKey = `${sym}:${cfg.timeframe}`;

          // Record first real observation timestamp
          if (!cs.firstObservationAt) cs.firstObservationAt = nowIso;

          // Determine chronological closed bar indices to inspect:
          // - On first check or pre-freeze catchup, inspect only latest closed bar.
          // - Once synced, process EVERY newly closed post-freeze bar in order (max 48) so outages never silently skip bars.
          const prevOpen = cs.lastBarCheckedAt[sym];
          let barIndicesToProcess: number[] = [];
          if (prevOpen === undefined) {
            barIndicesToProcess = [closedCandles.length - 1];
          } else {
            for (let idx = 0; idx < closedCandles.length; idx++) {
              if (closedCandles[idx].openTime > prevOpen) barIndicesToProcess.push(idx);
            }
            if (barIndicesToProcess.length > 48) {
              const skippedGap = barIndicesToProcess.length - 48;
              mon.missedOrDelayedCandleCount += skippedGap;
              barIndicesToProcess = barIndicesToProcess.slice(-48);
            }
            // If no newer closed bar exists, track dedup guard hit cleanly & refresh MTM on latest closed bar
            if (barIndicesToProcess.length === 0) {
              const dupKey = `${cfg.id}:${sym}:${latestBar.openTime}`;
              if (cs.processedSignalKeys.includes(dupKey) || latestBar.openTime <= prevOpen) {
                mon.duplicatePreventedCount += 1;
              }
              const openIdx = cs.openPositions.findIndex((p) => p.symbol === sym);
              if (openIdx >= 0) {
                const pos = cs.openPositions[openIdx];
                pos.currentPrice = latestBar.close;
                pos.unrealizedPnlUsd =
                  pos.side === 'LONG'
                    ? (latestBar.close - pos.entryPrice) * pos.qty
                    : (pos.entryPrice - latestBar.close) * pos.qty;
              }
              if (!mon.lastProcessedCandle[progressKey] || mon.lastProcessedCandle[progressKey].openTime <= latestBar.openTime) {
                mon.lastProcessedCandle[progressKey] = {
                  symbol: sym,
                  timeframe: cfg.timeframe,
                  openTime: latestBar.openTime,
                  closeTime: latestBar.closeTime,
                  closePrice: latestBar.close,
                  processedAt: mon.lastProcessedCandle[progressKey]?.processedAt ?? nowIso,
                };
              }
              continue;
            }
          }

          // Compute causal signal & regime series once per symbol series (zero look-ahead at each index)
          const sigSeries = computeCandidateSignalSeries(cfg, closedCandles);
          const regimes = classifyRegimesCausal(closedCandles, 24, 24);

          let lastCheckedOpen = prevOpen;
          for (const barIdx of barIndicesToProcess) {
            const bar = closedCandles[barIdx];

            // Count missing intermediate bar gap if non-contiguous
            if (lastCheckedOpen !== undefined && bar.openTime - lastCheckedOpen > stepMs + 1000) {
              const missingCount = Math.max(1, Math.floor((bar.openTime - lastCheckedOpen) / stepMs) - 1);
              mon.missedOrDelayedCandleCount += missingCount;
              this.addLog('warn', `[${cfg.id}] Detected ${missingCount} missing closed bar(s) on ${sym} ${cfg.timeframe}.`);
            }

            // Update mark-to-market & exit checks on any existing open position for this symbol
            const openIdx = cs.openPositions.findIndex((p) => p.symbol === sym);
            if (openIdx >= 0 && bar.closeTime >= cs.openPositions[openIdx].entryBarOpenTime) {
              const pos = cs.openPositions[openIdx];
              pos.currentPrice = bar.close;
              pos.unrealizedPnlUsd =
                pos.side === 'LONG'
                  ? (bar.close - pos.entryPrice) * pos.qty
                  : (pos.entryPrice - bar.close) * pos.qty;
              pos.barsHeld = Math.max(0, Math.floor((bar.openTime - pos.entryBarOpenTime) / stepMs));

              let exitRaw: number | null = null;
              let exitReason: ForwardClosedTrade['exitReason'] | null = null;
              if (pos.side === 'LONG') {
                if (bar.open <= pos.stopLossPrice) { exitRaw = bar.open; exitReason = 'STOP_LOSS_GAP'; }
                else if (bar.low <= pos.stopLossPrice) { exitRaw = pos.stopLossPrice; exitReason = 'STOP_LOSS'; }
                else if (bar.high >= pos.takeProfitPrice) { exitRaw = pos.takeProfitPrice; exitReason = 'TAKE_PROFIT'; }
              } else {
                if (bar.open >= pos.stopLossPrice) { exitRaw = bar.open; exitReason = 'STOP_LOSS_GAP'; }
                else if (bar.high >= pos.stopLossPrice) { exitRaw = pos.stopLossPrice; exitReason = 'STOP_LOSS'; }
                else if (bar.low <= pos.takeProfitPrice) { exitRaw = pos.takeProfitPrice; exitReason = 'TAKE_PROFIT'; }
              }
              if (!exitReason && pos.barsHeld >= costs.maxHoldBars) {
                exitRaw = bar.close;
                exitReason = 'MAX_HOLD';
              }

              if (exitRaw !== null && exitReason !== null) {
                this.closePosition(cs, openIdx, exitRaw, bar.closeTime, exitReason);
                tradesClosed++;
              }
            }

            // Duplicate prevention key for this exact closed bar
            const sigKey = `${cfg.id}:${sym}:${bar.openTime}`;
            if (cs.processedSignalKeys.includes(sigKey)) {
              mon.duplicatePreventedCount += 1;
              lastCheckedOpen = bar.openTime;
              continue;
            }

            // Forward-only guard: never execute entries on bars that closed BEFORE the candidate was frozen
            if (bar.closeTime < cfg.frozenAtMs) {
              cs.lastBarCheckedAt[sym] = bar.openTime;
              lastCheckedOpen = bar.openTime;
              mon.lastProcessedCandle[progressKey] = {
                symbol: sym,
                timeframe: cfg.timeframe,
                openTime: bar.openTime,
                closeTime: bar.closeTime,
                closePrice: bar.close,
                processedAt: nowIso,
              };
              continue;
            }

            // Flag delayed processing when a post-freeze closed bar is evaluated > 2 poll intervals after close
            if (nowMs - bar.closeTime > delayThresholdMs) {
              mon.missedOrDelayedCandleCount += 1;
            }

            const sigVal = sigSeries[barIdx];
            const regime = regimes[barIdx];

            cs.processedSignalKeys.push(sigKey);
            if (cs.processedSignalKeys.length > 4000) cs.processedSignalKeys.splice(0, 1000);
            cs.lastBarCheckedAt[sym] = bar.openTime;
            lastCheckedOpen = bar.openTime;
            mon.lastProcessedCandle[progressKey] = {
              symbol: sym,
              timeframe: cfg.timeframe,
              openTime: bar.openTime,
              closeTime: bar.closeTime,
              closePrice: bar.close,
              processedAt: nowIso,
            };

            // Check exit signal on open position
            const posNowIdx = cs.openPositions.findIndex((p) => p.symbol === sym);
            if (posNowIdx >= 0 && sigVal !== null && Number.isFinite(sigVal)) {
              const p = cs.openPositions[posNowIdx];
              if (
                (p.side === 'LONG' && sigVal <= -costs.zEntryThreshold * 0.75) ||
                (p.side === 'SHORT' && sigVal >= costs.zEntryThreshold * 0.75)
              ) {
                this.closePosition(cs, posNowIdx, bar.close, bar.closeTime, 'SIGNAL_EXIT');
                tradesClosed++;
                cs.signals.unshift({
                  id: `fsig_${crypto.randomUUID().slice(0, 8)}`,
                  candidateId: cfg.id,
                  symbol: sym,
                  timeframe: cfg.timeframe,
                  barOpenTime: bar.openTime,
                  barCloseTime: bar.closeTime,
                  recordedAt: nowIso,
                  action: 'EXIT_SIGNAL',
                  skipReason: null,
                  signalValue: Number(sigVal.toFixed(4)),
                  marketPrice: bar.close,
                  trendRegime: regime.trend,
                  volRegime: regime.vol,
                });
                cs.totalSignalsObserved += 1;
                signalsAdded++;
                continue;
              }
            }

            // Check qualifying entry signal
            if (sigVal !== null && Number.isFinite(sigVal) && Math.abs(sigVal) >= costs.zEntryThreshold) {
              const side: 'LONG' | 'SHORT' = sigVal > 0 ? 'LONG' : 'SHORT';
              let skipReason: string | null = null;
              if (cs.openPositions.some((p) => p.symbol === sym)) skipReason = 'ALREADY_OPEN';
              else if (cs.cashBalanceUsd < 50) skipReason = 'INSUFFICIENT_CASH';

              const targetNotional = cs.cashBalanceUsd * (costs.positionNotionalPct / 100);
              const qVol = Math.max(0, bar.volume * bar.close);
              const liqCap = qVol > 0 ? qVol * (costs.maxBarQuoteVolumePct / 100) : targetNotional;
              const notional = Math.min(targetNotional, liqCap);
              if (!skipReason && notional < 25) skipReason = 'BELOW_LIQUIDITY_MIN';

              if (skipReason) {
                cs.signals.unshift({
                  id: `fsig_${crypto.randomUUID().slice(0, 8)}`,
                  candidateId: cfg.id,
                  symbol: sym,
                  timeframe: cfg.timeframe,
                  barOpenTime: bar.openTime,
                  barCloseTime: bar.closeTime,
                  recordedAt: nowIso,
                  action: 'SKIPPED',
                  skipReason,
                  signalValue: Number(sigVal.toFixed(4)),
                  marketPrice: bar.close,
                  trendRegime: regime.trend,
                  volRegime: regime.vol,
                });
                cs.totalSignalsObserved += 1;
                cs.totalSkippedSignals += 1;
                signalsAdded++;
              } else {
                const entryPrice =
                  side === 'LONG' ? bar.close * (1 + slipSpread) : bar.close * (1 - slipSpread);
                const qty = notional / entryPrice;
                const entryFeeUsd = notional * takerRate;
                const partialFillRatio = targetNotional > 0 ? Math.min(1, notional / targetNotional) : 1;
                cs.cashBalanceUsd -= entryFeeUsd;
                cs.totalTradedNotionalUsd += notional;
                cs.openPositions.push({
                  id: `fpos_${crypto.randomUUID().slice(0, 8)}`,
                  candidateId: cfg.id,
                  symbol: sym,
                  timeframe: cfg.timeframe,
                  side,
                  entryBarOpenTime: bar.openTime,
                  entryTime: bar.closeTime, // Exact closed-bar decision timestamp for accurate holdMinutes & funding
                  entryRawPrice: bar.close,
                  entryPrice,
                  currentPrice: bar.close,
                  qty,
                  notionalUsd: notional,
                  partialFillRatio,
                  entryFeeUsd,
                  entrySlippageUsd: notional * (costs.slippageBps / 10_000),
                  entrySpreadUsd: notional * (costs.spreadBps / 2 / 10_000),
                  stopLossPrice:
                    side === 'LONG'
                      ? entryPrice * (1 - costs.stopLossPct / 100)
                      : entryPrice * (1 + costs.stopLossPct / 100),
                  takeProfitPrice:
                    side === 'LONG'
                      ? entryPrice * (1 + costs.takeProfitPct / 100)
                      : entryPrice * (1 - costs.takeProfitPct / 100),
                  unrealizedPnlUsd: 0,
                  barsHeld: 0,
                  trendRegime: regime.trend,
                  volRegime: regime.vol,
                });
                cs.signals.unshift({
                  id: `fsig_${crypto.randomUUID().slice(0, 8)}`,
                  candidateId: cfg.id,
                  symbol: sym,
                  timeframe: cfg.timeframe,
                  barOpenTime: bar.openTime,
                  barCloseTime: bar.closeTime,
                  recordedAt: nowIso,
                  action: side === 'LONG' ? 'ENTER_LONG' : 'ENTER_SHORT',
                  skipReason: null,
                  signalValue: Number(sigVal.toFixed(4)),
                  marketPrice: bar.close,
                  trendRegime: regime.trend,
                  volRegime: regime.vol,
                });
                cs.totalSignalsObserved += 1;
                signalsAdded++;
                this.addLog('info', `[${cfg.id}] ${side} ${sym} @ ${entryPrice.toFixed(2)} (z=${sigVal.toFixed(2)}, notional $${notional.toFixed(0)})`);
              }
            }
            // Trim signal log
            if (cs.signals.length > 500) cs.signals.length = 500;
          }
        }

        // Update candidate equity curve & drawdown
        const unrealized = cs.openPositions.reduce((s, p) => s + p.unrealizedPnlUsd, 0);
        const eq = cs.cashBalanceUsd + unrealized;
        if (eq > cs.peakEquityUsd) cs.peakEquityUsd = eq;
        const dd = cs.peakEquityUsd > 0 ? ((cs.peakEquityUsd - eq) / cs.peakEquityUsd) * 100 : 0;
        if (dd > cs.maxDrawdownPct) cs.maxDrawdownPct = dd;
        cs.equityCurve.push({ time: Date.now(), equityUsd: Number(eq.toFixed(2)) });
        if (cs.equityCurve.length > 500) cs.equityCurve.splice(0, cs.equityCurve.length - 500);
      }

      // Update Control Baselines on 4h candles for equivalent period
      await this.updateBaselines(getSeries);
      // Persist baseline peaks/drawdowns using latest observed prices
      this.updateBaselineDrawdowns(mon.lastObservedPrices);

      if (anyFreshRefresh) mon.lastDataRefreshAt = nowIso;
      this.state.lastTickAt = nowIso;
      this.state.lastError = errors.length > 0 ? errors[0] : null;
      this.save();
      return { signalsAdded, tradesClosed, errors };
    } finally {
      this.running = false;
    }
  }

  private closePosition(
    cs: ForwardCandidateState,
    posIdx: number,
    rawExit: number,
    exitTime: number,
    exitReason: ForwardClosedTrade['exitReason']
  ): void {
    const pos = cs.openPositions[posIdx];
    const costs = cs.config.executionAssumptions;
    const slipSpread = (costs.slippageBps + costs.spreadBps / 2) / 10_000;
    const takerRate = costs.takerFeeBps / 10_000;
    const fundingPer8h = costs.fundingRate8hBps / 10_000;

    const exitPrice = pos.side === 'LONG' ? rawExit * (1 - slipSpread) : rawExit * (1 + slipSpread);
    const gross =
      pos.side === 'LONG' ? (exitPrice - pos.entryPrice) * pos.qty : (pos.entryPrice - exitPrice) * pos.qty;
    const exitNotional = exitPrice * pos.qty;
    const exitFee = exitNotional * takerRate;
    const exitSlip = exitNotional * (costs.slippageBps / 10_000);
    const exitSpread = exitNotional * (costs.spreadBps / 2 / 10_000);
    const holdMinutes = Math.max(1, Math.round((exitTime - pos.entryTime) / 60_000));
    const fundingPeriods = Math.floor(holdMinutes / (8 * 60));
    const funding = fundingPeriods * pos.notionalUsd * fundingPer8h * (pos.side === 'LONG' ? 1 : -1);
    const fees = pos.entryFeeUsd + exitFee;
    const slip = pos.entrySlippageUsd + exitSlip;
    const spread = pos.entrySpreadUsd + exitSpread;
    const totalCosts = fees + slip + spread + funding;
    // slippage & spread already baked into entryPrice/exitPrice
    const net = gross - fees - funding;

    cs.cashBalanceUsd += gross - exitFee - funding;
    cs.totalTradedNotionalUsd += exitNotional;
    cs.openPositions.splice(posIdx, 1);
    cs.closedTrades.unshift({
      id: `ftr_${crypto.randomUUID().slice(0, 8)}`,
      candidateId: cs.config.id,
      symbol: pos.symbol,
      timeframe: pos.timeframe,
      side: pos.side,
      entryTime: pos.entryTime,
      exitTime,
      entryPrice: Number(pos.entryPrice.toFixed(6)),
      exitPrice: Number(exitPrice.toFixed(6)),
      notionalUsd: Number(pos.notionalUsd.toFixed(2)),
      partialFillRatio: pos.partialFillRatio,
      grossPnlUsd: Number(gross.toFixed(4)),
      feesUsd: Number(fees.toFixed(4)),
      slippageUsd: Number(slip.toFixed(4)),
      spreadUsd: Number(spread.toFixed(4)),
      fundingUsd: Number(funding.toFixed(4)),
      totalCostsUsd: Number(totalCosts.toFixed(4)),
      netPnlUsd: Number(net.toFixed(4)),
      holdMinutes,
      exitReason,
      trendRegime: pos.trendRegime,
      volRegime: pos.volRegime,
    });
    if (cs.closedTrades.length > 500) cs.closedTrades.length = 500;
    this.addLog('info', `[${cs.config.id}] CLOSED ${pos.side} ${pos.symbol} (${exitReason}) net ${net >= 0 ? '+' : ''}$${net.toFixed(2)}`);
  }

  private async updateBaselines(
    getSeries: (sym: string, tf: MarketInterval) => Promise<OhlcvCandle[] | null>
  ): Promise<void> {
    const costs = DEFAULT_DISCOVERY_COSTS;
    const slipSpread = (costs.slippageBps + costs.spreadBps / 2) / 10_000;
    const takerRate = costs.takerFeeBps / 10_000;

    for (const sym of DISCOVERY_SYMBOLS) {
      const candles = await getSeries(sym, '4h');
      if (!candles || candles.length < 65) continue;
      const last = candles[candles.length - 1];
      if (!last.closed) continue;

      // 1) Buy-and-Hold anchor ($2,500 per symbol = $10,000 basket)
      if (!this.state.buyHoldAnchors[sym]) {
        const alloc = 10_000 / DISCOVERY_SYMBOLS.length;
        const fill = last.close * (1 + slipSpread);
        const fee = alloc * takerRate;
        this.state.buyHoldAnchors[sym] = {
          price: fill,
          qty: (alloc - fee) / fill,
          feeUsd: fee,
          timestamp: Date.now(),
        };
      }

      // 2) Simple Trend baseline (SMA 20 vs SMA 60 crossover)
      if (this.state.trendBaseline.processedBars[sym] !== last.openTime) {
        this.state.trendBaseline.processedBars[sym] = last.openTime;
        const closes = candles.map((c) => c.close);
        const sma20 = mean(closes.slice(-20));
        const sma60 = mean(closes.slice(-60));
        const desired: 'LONG' | 'SHORT' = sma20 >= sma60 ? 'LONG' : 'SHORT';
        const existing = this.state.trendBaseline.positions[sym];
        if (!existing) {
          const alloc = this.state.trendBaseline.cashUsd * 0.2;
          if (alloc >= 25) {
            const fill = desired === 'LONG' ? last.close * (1 + slipSpread) : last.close * (1 - slipSpread);
            const fee = alloc * takerRate;
            this.state.trendBaseline.cashUsd -= fee;
            this.state.trendBaseline.costsUsd += fee;
          this.state.trendBaseline.positions[sym] = {
            side: desired,
            qty: alloc / fill,
            entryPrice: fill,
            entryTime: last.closeTime,
          };
        }
        } else if (existing.side !== desired) {
          const exitFill = existing.side === 'LONG' ? last.close * (1 - slipSpread) : last.close * (1 + slipSpread);
          const gross =
            existing.side === 'LONG'
              ? (exitFill - existing.entryPrice) * existing.qty
              : (existing.entryPrice - exitFill) * existing.qty;
          const exitFee = exitFill * existing.qty * takerRate;
          this.state.trendBaseline.cashUsd += gross - exitFee;
          this.state.trendBaseline.costsUsd += exitFee;
          this.state.trendBaseline.trades++;
          delete this.state.trendBaseline.positions[sym];
        }
      }
    }
  }

  private updateBaselineDrawdowns(latestPrices: Record<string, number>): void {
    const mon = this.ensureMonitoring();
    // Buy & Hold peak/DD
    let bhEq = 0;
    for (const sym of DISCOVERY_SYMBOLS) {
      const a = this.state.buyHoldAnchors[sym];
      if (!a) bhEq += 10_000 / DISCOVERY_SYMBOLS.length;
      else bhEq += a.qty * (latestPrices[sym] ?? a.price);
    }
    if (bhEq > mon.buyHoldPeakEquityUsd) mon.buyHoldPeakEquityUsd = bhEq;
    const bhDd = mon.buyHoldPeakEquityUsd > 0 ? ((mon.buyHoldPeakEquityUsd - bhEq) / mon.buyHoldPeakEquityUsd) * 100 : 0;
    if (bhDd > mon.buyHoldMaxDrawdownPct) mon.buyHoldMaxDrawdownPct = bhDd;

    // Simple Trend peak/DD
    let trUnreal = 0;
    for (const [sym, p] of Object.entries(this.state.trendBaseline.positions)) {
      const px = latestPrices[sym] ?? p.entryPrice;
      trUnreal += p.side === 'LONG' ? (px - p.entryPrice) * p.qty : (p.entryPrice - px) * p.qty;
    }
    const trEq = this.state.trendBaseline.cashUsd + trUnreal;
    if (trEq > this.state.trendBaseline.peakEquityUsd) this.state.trendBaseline.peakEquityUsd = trEq;
    const trDd =
      this.state.trendBaseline.peakEquityUsd > 0
        ? ((this.state.trendBaseline.peakEquityUsd - trEq) / this.state.trendBaseline.peakEquityUsd) * 100
        : 0;
    if (trDd > this.state.trendBaseline.maxDrawdownPct) this.state.trendBaseline.maxDrawdownPct = trDd;
  }

  public computeBaselines(latestPrices: Record<string, number>): ForwardControlBaseline[] {
    const mon = this.ensureMonitoring();
    // 1) Buy and hold (read-only view; peak/DD updated in runTick)
    let bhEq = 0;
    let bhCosts = 0;
    let bhTrades = 0;
    for (const sym of DISCOVERY_SYMBOLS) {
      const a = this.state.buyHoldAnchors[sym];
      if (!a) {
        bhEq += 10_000 / DISCOVERY_SYMBOLS.length;
      } else {
        const px = latestPrices[sym] ?? mon.lastObservedPrices[sym] ?? a.price;
        bhEq += a.qty * px;
        bhCosts += a.feeUsd;
        bhTrades++;
      }
    }
    const bhDdLive =
      mon.buyHoldPeakEquityUsd > 0
        ? Math.max(mon.buyHoldMaxDrawdownPct, ((mon.buyHoldPeakEquityUsd - bhEq) / mon.buyHoldPeakEquityUsd) * 100)
        : 0;

    // 2) Simple trend baseline (read-only view; peak/DD updated in runTick)
    let trUnreal = 0;
    for (const [sym, p] of Object.entries(this.state.trendBaseline.positions)) {
      const px = latestPrices[sym] ?? mon.lastObservedPrices[sym] ?? p.entryPrice;
      trUnreal += p.side === 'LONG' ? (px - p.entryPrice) * p.qty : (p.entryPrice - px) * p.qty;
    }
    const trEq = this.state.trendBaseline.cashUsd + trUnreal;
    const trDdLive =
      this.state.trendBaseline.peakEquityUsd > 0
        ? Math.max(
            this.state.trendBaseline.maxDrawdownPct,
            ((this.state.trendBaseline.peakEquityUsd - trEq) / this.state.trendBaseline.peakEquityUsd) * 100
          )
        : 0;

    return [
      {
        id: 'BUY_AND_HOLD',
        label: 'Buy & Hold (Equal-Weight Basket)',
        equityUsd: Number(bhEq.toFixed(2)),
        netPnlUsd: Number((bhEq - 10_000).toFixed(2)),
        returnPct: Number((((bhEq - 10_000) / 10_000) * 100).toFixed(2)),
        maxDrawdownPct: Number(bhDdLive.toFixed(2)),
        trades: bhTrades,
        costsUsd: Number(bhCosts.toFixed(2)),
        note: 'Anchored at first forward observation price across BTC/ETH/BNB/SOL with realistic entry cost.',
      },
      {
        id: 'SIMPLE_TREND',
        label: 'Simple Trend Baseline (SMA20 / SMA60)',
        equityUsd: Number(trEq.toFixed(2)),
        netPnlUsd: Number((trEq - 10_000).toFixed(2)),
        returnPct: Number((((trEq - 10_000) / 10_000) * 100).toFixed(2)),
        maxDrawdownPct: Number(trDdLive.toFixed(2)),
        trades: this.state.trendBaseline.trades,
        costsUsd: Number(this.state.trendBaseline.costsUsd.toFixed(2)),
        note: '4h SMA20 vs SMA60 crossover baseline with identical fees, spread, and slippage.',
      },
      {
        id: 'CASH_BASELINE',
        label: 'No-Trade Cash Baseline',
        equityUsd: 10_000,
        netPnlUsd: 0,
        returnPct: 0,
        maxDrawdownPct: 0,
        trades: 0,
        costsUsd: 0,
        note: 'Risk-free zero-turnover benchmark ($10,000 flat).',
      },
    ];
  }

  public computeMetrics(cs: ForwardCandidateState): ForwardCandidateMetrics {
    const trs = cs.closedTrades;
    const unrealized = cs.openPositions.reduce((s, p) => s + p.unrealizedPnlUsd, 0);
    const equity = cs.cashBalanceUsd + unrealized;
    const realizedPnl = trs.reduce((s, t) => s + t.netPnlUsd, 0);
    const fees = trs.reduce((s, t) => s + t.feesUsd, 0);
    const slip = trs.reduce((s, t) => s + t.slippageUsd, 0);
    const spread = trs.reduce((s, t) => s + t.spreadUsd, 0);
    const funding = trs.reduce((s, t) => s + t.fundingUsd, 0);
    const totalCosts = trs.reduce((s, t) => s + t.totalCostsUsd, 0);
    const grossWin = trs.filter((t) => t.netPnlUsd > 0).reduce((s, t) => s + t.netPnlUsd, 0);
    const grossLoss = Math.abs(trs.filter((t) => t.netPnlUsd < 0).reduce((s, t) => s + t.netPnlUsd, 0));
    const wins = trs.filter((t) => t.netPnlUsd > 0).length;

    const eqSeries = cs.equityCurve.map((p) => p.equityUsd);
    const bs = trs.length >= 10 ? bootstrapSharpeCi(eqSeries, 10_000, 120, 0.95, 12, 42) : null;
    const retSeries = trs.map((t) => t.netPnlUsd / Math.max(1, t.notionalUsd));
    const downSide = retSeries.filter((r) => r < 0);
    const sd = stdPop(retSeries);
    const dSd = stdPop(downSide);
    const ann = Math.sqrt(Math.max(1, Math.min(barsPerYearForInterval(cs.config.timeframe), Math.max(12, trs.length))));
    const sharpe = trs.length >= 10 && sd > 1e-12 ? (mean(retSeries) / sd) * ann : null;
    const sortino = trs.length >= 10 && dSd > 1e-12 ? (mean(retSeries) / dSd) * ann : null;

    // Cost stress on actual forward trades
    const baseNet = realizedPnl;
    const s15Net = trs.reduce((s, t) => s + (t.grossPnlUsd - t.feesUsd * 1.5 - t.slippageUsd * 0.5 - t.spreadUsd * 0.5 - t.fundingUsd * 1.5), 0);
    const s20Net = trs.reduce((s, t) => s + (t.grossPnlUsd - t.feesUsd * 2.0 - t.slippageUsd * 1.0 - t.spreadUsd * 1.0 - t.fundingUsd * 2.0), 0);

    const bySymbol = DISCOVERY_SYMBOLS.map((sym) => ({
      symbol: sym,
      trades: trs.filter((t) => t.symbol === sym).length,
      netPnlUsd: Number(trs.filter((t) => t.symbol === sym).reduce((s, t) => s + t.netPnlUsd, 0).toFixed(2)),
      openNotionalUsd: Number(cs.openPositions.filter((p) => p.symbol === sym).reduce((s, p) => s + p.notionalUsd, 0).toFixed(2)),
    }));

    const regMap = new Map<string, { trades: number; pnl: number }>();
    for (const t of trs) {
      for (const k of [t.trendRegime, t.volRegime]) {
        const cur = regMap.get(k) ?? { trades: 0, pnl: 0 };
        cur.trades++;
        cur.pnl += t.netPnlUsd;
        regMap.set(k, cur);
      }
    }
    const byRegime = Array.from(regMap.entries()).map(([regime, v]) => ({
      regime,
      trades: v.trades,
      netPnlUsd: Number(v.pnl.toFixed(2)),
    }));

    const exp = trs.length > 0 ? realizedPnl / trs.length : null;
    const ciLo = bs && bs.ok ? Number(bs.ciLower.toFixed(3)) : null;
    const ciHi = bs && bs.ok ? Number(bs.ciUpper.toFixed(3)) : null;
    let status: ForwardCandidateStatus = 'OBSERVING';
    let statusNote = 'Accumulating live forward observations with frozen Phase 4 parameters.';

    if (trs.length === 0) {
      status = 'OBSERVING';
      statusNote = 'No completed forward trades yet. Do not draw conclusions prematurely.';
    } else if (trs.length < 10) {
      status = 'INSUFFICIENT SAMPLE';
      statusNote = `${trs.length}/30 completed trades. Win rate and Sharpe suppressed until sample >= 10.`;
    } else if (trs.length < 30) {
      if (exp !== null && exp > 0 && (sharpe ?? 0) > 0) {
        status = 'PROMISING — NOT VALIDATED';
        statusNote = `Preliminary positive results (${trs.length}/30 trades). NOT validated for promotion.`;
      } else {
        status = 'UNDERPERFORMING';
        statusNote = `Negative interim expectancy across ${trs.length} completed trades.`;
      }
    } else {
      if (exp !== null && exp > 0 && ciLo !== null && ciLo > 0 && cs.maxDrawdownPct <= 20 && s15Net > 0) {
        status = 'VALIDATION COMPLETE';
        statusNote = 'Cleared forward sample, positive expectancy, 95% CI, drawdown, and 1.5x cost stress. Awaiting explicit user approval.';
      } else {
        status = 'REJECTED';
        statusNote = 'Reached 30+ forward trades without clearing acceptance gates.';
      }
    }

    return {
      signalsObserved: cs.totalSignalsObserved ?? cs.signals.length,
      skippedSignals: cs.totalSkippedSignals ?? cs.signals.filter((s) => s.action === 'SKIPPED').length,
      completedTrades: trs.length,
      openPositions: cs.openPositions.length,
      cashBalanceUsd: Number(cs.cashBalanceUsd.toFixed(2)),
      equityUsd: Number(equity.toFixed(2)),
      netPnlUsd: Number(realizedPnl.toFixed(2)),
      unrealizedPnlUsd: Number(unrealized.toFixed(2)),
      netExpectancyUsd: exp !== null ? Number(exp.toFixed(2)) : null,
      winRatePct: trs.length >= 10 ? Number(((wins / trs.length) * 100).toFixed(1)) : null,
      profitFactor: trs.length >= 10 && grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : null,
      sharpeRatio: sharpe !== null ? Number(sharpe.toFixed(2)) : null,
      sortinoRatio: sortino !== null ? Number(sortino.toFixed(2)) : null,
      maxDrawdownPct: Number(cs.maxDrawdownPct.toFixed(2)),
      avgHoldMinutes: trs.length > 0 ? Number((mean(trs.map((t) => t.holdMinutes))).toFixed(1)) : null,
      turnoverX: Number((cs.totalTradedNotionalUsd / 10_000).toFixed(2)),
      totalCostsUsd: Number(totalCosts.toFixed(2)),
      feesUsd: Number(fees.toFixed(2)),
      slippageUsd: Number(slip.toFixed(2)),
      spreadUsd: Number(spread.toFixed(2)),
      fundingUsd: Number(funding.toFixed(2)),
      ciLower: ciLo,
      ciUpper: ciHi,
      statisticallyMeaningful: trs.length >= 30,
      costSensitivity: {
        baseNetPnlUsd: Number(baseNet.toFixed(2)),
        stress15xNetPnlUsd: Number(s15Net.toFixed(2)),
        stress20xNetPnlUsd: Number(s20Net.toFixed(2)),
      },
      bySymbol,
      byRegime,
      status,
      statusNote,
    };
  }

  public getPublicView(): ForwardShadowPublicView {
    const mon = this.ensureMonitoring();
    const latestPrices: Record<string, number> = { ...mon.lastObservedPrices };
    for (const cs of this.state.candidates) {
      for (const p of cs.openPositions) latestPrices[p.symbol] = p.currentPrice;
      for (const s of cs.signals) {
        if (!latestPrices[s.symbol]) latestPrices[s.symbol] = s.marketPrice;
      }
    }
    const nowMs = Date.now();
    const candidateViews = this.state.candidates.map((cs) => ({
      config: cs.config,
      firstObservationAt: cs.firstObservationAt,
      userApprovedForMainPaper: cs.userApprovedForMainPaper,
      metrics: this.computeMetrics(cs),
      recentSignals: cs.signals.slice(0, 25),
      openPositions: cs.openPositions,
      recentTrades: cs.closedTrades.slice(0, 25),
      equityCurve: cs.equityCurve,
    }));
    const uniqueTimeframes = Array.from(new Set(this.state.candidates.map((c) => c.config.timeframe)));
    const nextExpectedCandleClose: Record<string, string> = {};
    for (const tf of uniqueTimeframes) {
      nextExpectedCandleClose[tf] = nextExpectedCloseIso(tf, nowMs);
    }

    const lastProcessedCandle = Object.values(mon.lastProcessedCandle).sort(
      (a, b) => a.timeframe.localeCompare(b.timeframe) || a.symbol.localeCompare(b.symbol)
    );

    return {
      namespace: this.state.namespace,
      paused: this.state.paused,
      running: this.running,
      pollIntervalMs: this.state.pollIntervalMs,
      createdAt: this.state.createdAt,
      updatedAt: this.state.updatedAt,
      lastTickAt: this.state.lastTickAt,
      lastError: this.state.lastError,
      candidates: candidateViews,
      baselines: this.computeBaselines(latestPrices),
      auditLogs: this.state.auditLogs.slice(0, 40),
      monitoring: {
        schedulerActive: this.timer !== null && !this.state.paused,
        lastHeartbeatAt: mon.lastHeartbeatAt,
        lastDataRefreshAt: mon.lastDataRefreshAt,
        lastDataSource: { ...mon.lastDataSource },
        lastProcessedCandle,
        nextExpectedCandleClose,
        missedOrDelayedCandleCount: mon.missedOrDelayedCandleCount,
        duplicateProcessingCount: mon.duplicateProcessingCount,
        duplicatePreventedCount: mon.duplicatePreventedCount,
        schedulerErrorCount: mon.schedulerErrorCount,
        recoveryEventCount: mon.recoveryEventCount,
        candidateCounters: candidateViews.map((cv) => ({
          candidateId: cv.config.id,
          name: cv.config.name,
          timeframe: cv.config.timeframe,
          signalsObserved: cv.metrics.signalsObserved,
          skippedSignals: cv.metrics.skippedSignals,
        })),
        configHashesValid: this.state.candidates.every((cs) => evaluateConfigIntegrity(cs.config)),
      },
    };
  }
}
