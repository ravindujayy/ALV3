import fs from 'node:fs';
import path from 'node:path';
import {
  buildBtcContextMap,
  buildCryptoIndicatorFrame,
  computeRiskBasedPositionUsd,
  type MarketRegime8,
} from '../ai/cryptoContext.ts';
import {
  computeMakerLimitPrice,
  createDefaultMakerSimConfig,
  doesMakerTpFill,
  emptyMakerStats,
  finalizeMakerStats,
  simulateMakerOrderBar,
} from '../ai/adaptive/makerExecutionSim.ts';
import { DATA_DIR, writeJsonAtomic } from '../persistence.ts';
import {
  analyzeCandleQuality,
  evaluateCandleFreshness,
  INTERVAL_MS,
  type CandleFreshness,
} from './dataQuality.ts';
import type { StrategyCandidateDef } from './experimentEngine.ts';
import { VIBE_CANDIDATES } from './vibeCandidates.ts';
import { GROK_CANDIDATES } from './grokCandidates.ts';
import type { MarketInterval, OhlcvCandle } from '../../src/aiTypes.ts';
import type { MakerExecutionStats, PendingMakerOrder } from '../../src/scalpTypes.ts';

export type ForwardExecutionProfile = 'taker' | 'maker' | 'mixed';
export type ForwardExperimentStatus =
  | 'WAITING_DATA'
  | 'RUNNING'
  | 'PAUSED'
  | 'STALE_DATA'
  | 'DATA_ERROR'
  | 'CIRCUIT_BREAKER_HALT';

export interface ForwardRiskConfig {
  startingCapitalUsd: number;
  riskPerTradePct: number;
  maxPositionPct: number;
  maxTotalExposurePct: number;
  maxSimultaneousPositions: number;
  dailyLossLimitPct: number;
  maxDrawdownPct: number;
  maxConsecutiveLossesPause: number;
  partialExitEnabled: boolean;
  trailingStopEnabled: boolean;
  atrTrailMult: number;
  maxHoldBars: number;
  allowLong: boolean;
  allowShort: boolean;
  executionProfile: ForwardExecutionProfile;
  makerFeeBps: number;
  takerFeeBps: number;
  slippageBps: number;
  spreadBps: number;
  fundingRateBpsPer8h: number;
  adverseSelectionBaseBps: number;
  adverseSelectionSpikeBps: number;
  entryOffsetBps: number;
  queuePenetrationBps: number;
  orderTtlBars: number;
}

export interface ForwardPaperOrder {
  id: string;
  experimentId: string;
  signalKey: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  setupId: string;
  regime: MarketRegime8;
  orderType: 'MARKET' | 'LIMIT';
  status: 'PENDING' | 'PARTIALLY_FILLED' | 'FILLED' | 'EXPIRED' | 'CANCELLED';
  limitPrice: number;
  signalPrice: number;
  signalAtr: number;
  targetNotionalUsd: number;
  filledNotionalUsd: number;
  stopLossPct: number;
  takeProfitPct: number;
  partialTpPct?: number;
  entryReason: string;
  invalidation: string;
  createdAt: string;
  createdCandleOpenTime: number;
  ageBars: number;
  replacements: number;
  lastNote: string;
}

export interface ForwardPaperPosition {
  id: string;
  experimentId: string;
  signalKey: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  setupId: string;
  regime: MarketRegime8;
  entryTimeMs: number;
  entryIso: string;
  entryCandleOpenTime: number;
  entryPrice: number;
  currentPrice: number;
  initialNotionalUsd: number;
  remainingNotionalUsd: number;
  qty: number;
  filledRatio: number;
  executionEntryType: 'TAKER' | 'MAKER_LIMIT' | 'MAKER_PARTIAL';
  stopLossPrice: number;
  takeProfitPrice: number;
  partialTpPrice: number | null;
  partialTaken: boolean;
  entryFeesUsd: number;
  entrySlipSpreadUsd: number;
  adverseSelectionUsd: number;
  fundingAccruedUsd: number;
  lastFundingTimeMs: number;
  realizedPartialPnlUsd: number;
  unrealizedPnlUsd: number;
  barsHeld: number;
  entryReason: string;
  invalidation: string;
}

export interface ForwardPaperTrade {
  id: string;
  experimentId: string;
  signalKey: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  setupId: string;
  regime: MarketRegime8;
  entryTimeMs: number;
  exitTimeMs: number;
  entryIso: string;
  exitIso: string;
  entryPrice: number;
  exitPrice: number;
  notionalUsd: number;
  filledRatio: number;
  executionEntryType: 'TAKER' | 'MAKER_LIMIT' | 'MAKER_PARTIAL';
  executionExitType: 'TAKER' | 'MAKER_TP';
  grossPnlUsd: number;
  feesUsd: number;
  slippageAndSpreadUsd: number;
  adverseSelectionUsd: number;
  fundingCostUsd: number;
  totalCostsUsd: number;
  netPnlUsd: number;
  exitReason: 'STOP_LOSS' | 'TAKE_PROFIT' | 'TRAILING_STOP' | 'MAX_HOLD' | 'MANUAL_CLOSE' | 'BREAKEVEN_STOP';
  barsHeld: number;
  holdingHours: number;
}

export interface ForwardExperimentRecord {
  experimentId: string;
  engine: 'vibe' | 'grok';
  label: string;
  strategyId: string;
  strategyName: string;
  interval: MarketInterval;
  symbols: string[];
  mode: 'PAPER'; // Hard-locked; never LIVE
  enabled: boolean; // User opted into forward ticks
  status: ForwardExperimentStatus;
  statusReason: string;
  createdAt: string;
  updatedAt: string;
  lastTickAt: string | null;
  lastSuccessfulDataAt: string | null;
  dataProvider: string | null;
  consecutiveDataErrors: number;
  lastDataError: string | null;
  haltedReason: string | null;
  dayKey: string;
  dayStartEquityUsd: number;
  consecutiveLosses: number;
  equityUsd: number;
  cashEquityUsd: number;
  peakEquityUsd: number;
  drawdownPct: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd: number;
  grossPnlUsd: number;
  totalFeesUsd: number;
  totalSlipSpreadUsd: number;
  totalAdverseSelectionUsd: number;
  totalFundingUsd: number;
  totalCostsUsd: number;
  risk: ForwardRiskConfig;
  symbolHealth: Record<string, {
    lastClosedOpenTime: number;
    lastClosedCloseTime: number;
    lastClosePrice: number;
    candleCount: number;
    gapSegments: number;
    duplicateCount: number;
    freshness: CandleFreshness;
    lastError: string | null;
  }>;
  lastProcessedCandleOpenTime: Record<string, number>;
  processedSignalKeys: string[];
  openPositions: ForwardPaperPosition[];
  activeOrders: ForwardPaperOrder[];
  orderHistory: ForwardPaperOrder[];
  closedTrades: ForwardPaperTrade[];
  equityCurve: Array<{ timestamp: number; iso: string; equityUsd: number; drawdownPct: number; unrealizedPnlUsd: number }>;
  makerStats: MakerExecutionStats;
  makerFillRatios: number[];
  makerBarsToFill: number[];
  auditLog: Array<{ timestamp: string; level: 'INFO' | 'WARN' | 'ERROR'; action: string; message: string }>;
  /**
   * Read-only historical research metadata kept strictly separate from live forward metrics.
   * NEVER added to forward equity, P&L, trades, or win rate.
   */
  historicalReference: {
    datasetNote: string;
    costAssumption: string;
    netPnlNote: string;
    oosNote: string;
  };
}

export interface Phase4ForwardState {
  version: 1;
  executionMode: 'PAPER_ONLY';
  experiments: ForwardExperimentRecord[];
}

export interface ForwardExperimentSummaryView {
  experimentId: string;
  engine: 'vibe' | 'grok';
  label: string;
  strategyId: string;
  strategyName: string;
  interval: MarketInterval;
  symbols: string[];
  mode: 'PAPER';
  enabled: boolean;
  status: ForwardExperimentStatus;
  statusReason: string;
  haltedReason: string | null;
  lastTickAt: string | null;
  lastSuccessfulDataAt: string | null;
  dataProvider: string | null;
  consecutiveDataErrors: number;
  lastDataError: string | null;
  risk: ForwardRiskConfig;
  symbolHealth: ForwardExperimentRecord['symbolHealth'];
  openPositions: ForwardPaperPosition[];
  activeOrders: ForwardPaperOrder[];
  closedTrades: ForwardPaperTrade[];
  orderHistory: ForwardPaperOrder[];
  equityCurve: ForwardExperimentRecord['equityCurve'];
  auditLog: ForwardExperimentRecord['auditLog'];
  historicalReference: ForwardExperimentRecord['historicalReference'];
  forwardMetrics: {
    startingCapitalUsd: number;
    equityUsd: number;
    peakEquityUsd: number;
    drawdownPct: number;
    grossPnlUsd: number;
    realizedPnlUsd: number;
    unrealizedPnlUsd: number;
    netPnlUsd: number;
    returnPct: number;
    feesUsd: number;
    slippageAndSpreadUsd: number;
    adverseSelectionUsd: number;
    fundingCostUsd: number;
    totalCostsUsd: number;
    closedTrades: number;
    openPositions: number;
    activeOrders: number;
    winRatePct: number;
    avgWinUsd: number;
    avgLossUsd: number;
    expectancyUsd: number;
    profitFactor: number | null;
    avgHoldingHours: number;
    sampleFlag: 'WAITING_FOR_TRADES' | 'INSUFFICIENT_SAMPLE' | 'PRELIMINARY' | 'ADEQUATE';
    byPair: Record<string, { trades: number; wins: number; netPnlUsd: number; openPos: number }>;
    byDirection: {
      LONG: { trades: number; wins: number; netPnlUsd: number };
      SHORT: { trades: number; wins: number; netPnlUsd: number };
    };
    byRegime: Record<string, { trades: number; wins: number; netPnlUsd: number }>;
    makerStats: MakerExecutionStats;
  };
}

const DEFAULT_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'];
const DEFAULT_FORWARD_FILE = path.join(DATA_DIR, 'phase4-forward-experiments.json');
const ALL_CANDIDATES: StrategyCandidateDef[] = [...VIBE_CANDIDATES, ...GROK_CANDIDATES];

function findCandidate(strategyId: string): StrategyCandidateDef {
  const c = ALL_CANDIDATES.find((x) => x.id === strategyId);
  if (!c) throw new Error(`Unknown strategy candidate for forward paper: ${strategyId}`);
  return c;
}

function defaultRiskForProfile(
  profile: ForwardExecutionProfile,
  overrides: Partial<ForwardRiskConfig> = {}
): ForwardRiskConfig {
  return {
    startingCapitalUsd: 10_000,
    riskPerTradePct: 0.5,
    maxPositionPct: 35,
    maxTotalExposurePct: 100,
    maxSimultaneousPositions: 4,
    dailyLossLimitPct: 2.0,
    maxDrawdownPct: 12.0,
    maxConsecutiveLossesPause: 6,
    partialExitEnabled: true,
    trailingStopEnabled: true,
    atrTrailMult: 2.0,
    maxHoldBars: 68,
    allowLong: true,
    allowShort: true,
    executionProfile: profile,
    makerFeeBps: 2,
    takerFeeBps: 6,
    slippageBps: profile === 'taker' ? 4 : profile === 'mixed' ? 3.5 : 3,
    spreadBps: profile === 'taker' ? 2 : profile === 'mixed' ? 1 : 0,
    fundingRateBpsPer8h: 1.0,
    adverseSelectionBaseBps: profile === 'taker' ? 0 : 1.5,
    adverseSelectionSpikeBps: profile === 'taker' ? 0 : 3.0,
    entryOffsetBps: profile === 'taker' ? 0 : 1.5,
    queuePenetrationBps: profile === 'taker' ? 0 : 3.0,
    orderTtlBars: 3,
    ...overrides,
  };
}

function buildInitialExperiment(opts: {
  experimentId: string;
  engine: 'vibe' | 'grok';
  label: string;
  strategyId: string;
  interval: MarketInterval;
  symbols?: string[];
  riskOverrides?: Partial<ForwardRiskConfig>;
  historicalReference: ForwardExperimentRecord['historicalReference'];
}): ForwardExperimentRecord {
  const candidate = findCandidate(opts.strategyId);
  const nowIso = new Date().toISOString();
  const risk = defaultRiskForProfile('mixed', {
    ...(candidate.defaultRisk?.atrTrailMult !== undefined ? { atrTrailMult: candidate.defaultRisk.atrTrailMult } : {}),
    ...(candidate.defaultRisk?.maxHoldBars !== undefined ? { maxHoldBars: candidate.defaultRisk.maxHoldBars } : {}),
    ...(candidate.defaultRisk?.partialExitEnabled !== undefined ? { partialExitEnabled: candidate.defaultRisk.partialExitEnabled } : {}),
    ...(candidate.defaultRisk?.trailingStopEnabled !== undefined ? { trailingStopEnabled: candidate.defaultRisk.trailingStopEnabled } : {}),
    ...opts.riskOverrides,
  });

  return {
    experimentId: opts.experimentId,
    engine: opts.engine,
    label: opts.label,
    strategyId: candidate.id,
    strategyName: candidate.name,
    interval: opts.interval,
    symbols: opts.symbols ?? [...DEFAULT_SYMBOLS],
    mode: 'PAPER',
    enabled: false,
    status: 'WAITING_DATA',
    statusReason: 'Initialized isolated forward paper experiment. Awaiting first verified completed-candle tick.',
    createdAt: nowIso,
    updatedAt: nowIso,
    lastTickAt: null,
    lastSuccessfulDataAt: null,
    dataProvider: null,
    consecutiveDataErrors: 0,
    lastDataError: null,
    haltedReason: null,
    dayKey: nowIso.slice(0, 10),
    dayStartEquityUsd: risk.startingCapitalUsd,
    consecutiveLosses: 0,
    equityUsd: risk.startingCapitalUsd,
    cashEquityUsd: risk.startingCapitalUsd,
    peakEquityUsd: risk.startingCapitalUsd,
    drawdownPct: 0,
    realizedPnlUsd: 0,
    unrealizedPnlUsd: 0,
    grossPnlUsd: 0,
    totalFeesUsd: 0,
    totalSlipSpreadUsd: 0,
    totalAdverseSelectionUsd: 0,
    totalFundingUsd: 0,
    totalCostsUsd: 0,
    risk,
    symbolHealth: {},
    lastProcessedCandleOpenTime: {},
    processedSignalKeys: [],
    openPositions: [],
    activeOrders: [],
    orderHistory: [],
    closedTrades: [],
    equityCurve: [
      {
        timestamp: Date.now(),
        iso: nowIso,
        equityUsd: risk.startingCapitalUsd,
        drawdownPct: 0,
        unrealizedPnlUsd: 0,
      },
    ],
    makerStats: emptyMakerStats(),
    makerFillRatios: [],
    makerBarsToFill: [],
    auditLog: [
      {
        timestamp: nowIso,
        level: 'INFO',
        action: 'INITIALIZED',
        message: `Isolated PAPER experiment created for ${candidate.id} (${opts.interval}). Zero LIVE access.`,
      },
    ],
    historicalReference: opts.historicalReference,
  };
}

export function buildDefaultPhase4Experiments(): ForwardExperimentRecord[] {
  return [
    buildInitialExperiment({
      experimentId: 'exp_vibe_v2_mom_brk_4h',
      engine: 'vibe',
      label: 'Vibe Trading — Retest Breakout (4h)',
      strategyId: 'vibe_v2_momentum_breakout',
      interval: '4h',
      historicalReference: {
        datasetNote: 'Phase 3 historical 4h research (266d mixed cycle, BTC/ETH/SOL/BNB)',
        costAssumption: '22 bps RT + 1 bps/8h funding',
        netPnlNote: 'Historical ref: +$269 (0 funding) / +$226 (1 bps/8h funding), 46t, PF 1.18, DD 3.3%',
        oosNote: 'Historical OOS ref: +$100 / +$96 (7t — small sample caveat)',
      },
    }),
    buildInitialExperiment({
      experimentId: 'exp_grok_v2_mtf_retest_4h',
      engine: 'grok',
      label: 'Grok Bot — Hold & Retest Key Levels (4h)',
      strategyId: 'grok_v2_mtf_retest',
      interval: '4h',
      historicalReference: {
        datasetNote: 'Phase 3 historical 4h research (266d mixed cycle, BTC/ETH/SOL/BNB)',
        costAssumption: '22 bps RT + 1 bps/8h funding',
        netPnlNote: 'Historical ref: +$614 (0 funding) / +$511 (1 bps/8h funding), 64t, PF 1.33, DD 2.6%',
        oosNote: 'Historical OOS ref: +$211 / +$198 (8t, 3/4 coins+ — small sample caveat)',
      },
    }),
    buildInitialExperiment({
      experimentId: 'exp_grok_v1_baseline_1d',
      engine: 'grok',
      label: 'Grok Higher-Timeframe — Baseline v1 (1d)',
      strategyId: 'grok_v1_baseline',
      interval: '1d',
      riskOverrides: { maxHoldBars: 36, atrTrailMult: 1.5 },
      historicalReference: {
        datasetNote: 'Phase 3 historical 1d research (749d, 2 years, BTC/ETH/SOL/BNB)',
        costAssumption: '22 bps RT + 1 bps/8h funding',
        netPnlNote: 'Historical ref: +$1,255 (0 funding) / +$789 (1 bps/8h funding), 313t, DD 6.4%',
        oosNote: 'Historical OOS ref: +$1,297 / +$1,180 (65t, 4/4 coins+; BNB drove bulk of net)',
      },
    }),
  ];
}

export type ForwardCandleFetcher = (
  symbol: string,
  interval: MarketInterval,
  limit: number
) => Promise<{ candles: OhlcvCandle[]; provider: string }>;

/**
 * Fetches latest strictly-closed real candles directly from public Binance endpoints
 * with fallback, deduplication, and explicit error propagation on rate-limit/timeout.
 */
export const defaultLiveForwardCandleFetcher: ForwardCandleFetcher = async (
  symbol: string,
  interval: MarketInterval,
  limit = 260
): Promise<{ candles: OhlcvCandle[]; provider: string }> => {
  const sym = symbol.toUpperCase();
  const capped = Math.max(120, Math.min(500, Math.round(limit)));
  const hosts = ['https://data-api.binance.vision', 'https://api.binance.com'];
  const errors: string[] = [];
  const now = Date.now();

  for (const host of hosts) {
    try {
      const url = `${host}/api/v3/klines?symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(interval)}&limit=${capped}`;
      const res = await fetch(url, {
        signal: AbortSignal.timeout(8_000),
        headers: { Accept: 'application/json' },
      });
      if (res.status === 429 || res.status === 418) {
        errors.push(`${host} HTTP ${res.status} (rate limited)`);
        continue;
      }
      if (!res.ok) {
        errors.push(`${host} HTTP ${res.status}`);
        continue;
      }
      const rows = (await res.json()) as unknown;
      if (!Array.isArray(rows) || rows.length === 0) {
        errors.push(`${host} empty response`);
        continue;
      }
      const map = new Map<number, OhlcvCandle>();
      for (const r of rows) {
        if (!Array.isArray(r) || r.length < 7) continue;
        const openTime = Number(r[0]);
        const closeTime = Number(r[6]);
        if (closeTime > now) continue; // strictly exclude forming candles
        const candle: OhlcvCandle = {
          openTime,
          closeTime,
          open: Number(r[1]),
          high: Number(r[2]),
          low: Number(r[3]),
          close: Number(r[4]),
          volume: Number(r[5]),
          closed: true,
        };
        if (candle.low > 0 && Number.isFinite(candle.close)) {
          map.set(openTime, candle);
        }
      }
      const candles = [...map.values()].sort((a, b) => a.openTime - b.openTime);
      if (candles.length >= 60) {
        return {
          candles,
          provider: host.includes('vision') ? 'binance-vision' : 'binance-spot',
        };
      }
      errors.push(`${host} insufficient closed bars (${candles.length})`);
    } catch (err) {
      errors.push(`${host} ${err instanceof Error ? err.message : 'fetch error'}`);
    }
  }
  throw new Error(`Failed live candle ingestion for ${sym} ${interval}: ${errors.join(' | ')}`);
};

function pushAudit(
  exp: ForwardExperimentRecord,
  level: 'INFO' | 'WARN' | 'ERROR',
  action: string,
  message: string
): void {
  exp.auditLog.unshift({
    timestamp: new Date().toISOString(),
    level,
    action,
    message,
  });
  if (exp.auditLog.length > 150) exp.auditLog = exp.auditLog.slice(0, 150);
}

function summarizeExperiment(exp: ForwardExperimentRecord): ForwardExperimentSummaryView {
  const closed = exp.closedTrades;
  const n = closed.length;
  const wins = closed.filter((t) => t.netPnlUsd > 0);
  const losses = closed.filter((t) => t.netPnlUsd < 0);
  const grossWin = wins.reduce((a, t) => a + t.netPnlUsd, 0);
  const grossLoss = Math.abs(losses.reduce((a, t) => a + t.netPnlUsd, 0));
  const avgWinUsd = wins.length > 0 ? grossWin / wins.length : 0;
  const avgLossUsd = losses.length > 0 ? grossLoss / losses.length : 0;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? null : 0;
  const avgHoldingHours = n > 0 ? closed.reduce((a, t) => a + t.holdingHours, 0) / n : 0;
  const netPnlUsd = exp.equityUsd - exp.risk.startingCapitalUsd;

  const byPair: ForwardExperimentSummaryView['forwardMetrics']['byPair'] = {};
  for (const sym of exp.symbols) {
    byPair[sym] = { trades: 0, wins: 0, netPnlUsd: 0, openPos: 0 };
  }
  for (const t of closed) {
    const b = (byPair[t.symbol] ??= { trades: 0, wins: 0, netPnlUsd: 0, openPos: 0 });
    b.trades += 1;
    if (t.netPnlUsd > 0) b.wins += 1;
    b.netPnlUsd = Number((b.netPnlUsd + t.netPnlUsd).toFixed(2));
  }
  for (const p of exp.openPositions) {
    const b = (byPair[p.symbol] ??= { trades: 0, wins: 0, netPnlUsd: 0, openPos: 0 });
    b.openPos += 1;
  }

  const byDirection: ForwardExperimentSummaryView['forwardMetrics']['byDirection'] = {
    LONG: { trades: 0, wins: 0, netPnlUsd: 0 },
    SHORT: { trades: 0, wins: 0, netPnlUsd: 0 },
  };
  for (const t of closed) {
    const b = byDirection[t.side];
    b.trades += 1;
    if (t.netPnlUsd > 0) b.wins += 1;
    b.netPnlUsd = Number((b.netPnlUsd + t.netPnlUsd).toFixed(2));
  }

  const byRegime: ForwardExperimentSummaryView['forwardMetrics']['byRegime'] = {};
  for (const t of closed) {
    const b = (byRegime[t.regime] ??= { trades: 0, wins: 0, netPnlUsd: 0 });
    b.trades += 1;
    if (t.netPnlUsd > 0) b.wins += 1;
    b.netPnlUsd = Number((b.netPnlUsd + t.netPnlUsd).toFixed(2));
  }

  const sampleFlag: ForwardExperimentSummaryView['forwardMetrics']['sampleFlag'] =
    n === 0 ? 'WAITING_FOR_TRADES' : n < 10 ? 'INSUFFICIENT_SAMPLE' : n < 30 ? 'PRELIMINARY' : 'ADEQUATE';

  return {
    experimentId: exp.experimentId,
    engine: exp.engine,
    label: exp.label,
    strategyId: exp.strategyId,
    strategyName: exp.strategyName,
    interval: exp.interval,
    symbols: exp.symbols,
    mode: 'PAPER',
    enabled: exp.enabled,
    status: exp.status,
    statusReason: exp.statusReason,
    haltedReason: exp.haltedReason,
    lastTickAt: exp.lastTickAt,
    lastSuccessfulDataAt: exp.lastSuccessfulDataAt,
    dataProvider: exp.dataProvider,
    consecutiveDataErrors: exp.consecutiveDataErrors,
    lastDataError: exp.lastDataError,
    risk: exp.risk,
    symbolHealth: exp.symbolHealth,
    openPositions: exp.openPositions,
    activeOrders: exp.activeOrders,
    closedTrades: exp.closedTrades.slice(0, 150),
    orderHistory: exp.orderHistory.slice(0, 100),
    equityCurve: exp.equityCurve.slice(-400),
    auditLog: exp.auditLog.slice(0, 60),
    historicalReference: exp.historicalReference,
    forwardMetrics: {
      startingCapitalUsd: exp.risk.startingCapitalUsd,
      equityUsd: Number(exp.equityUsd.toFixed(2)),
      peakEquityUsd: Number(exp.peakEquityUsd.toFixed(2)),
      drawdownPct: Number(exp.drawdownPct.toFixed(3)),
      grossPnlUsd: Number(exp.grossPnlUsd.toFixed(2)),
      realizedPnlUsd: Number(exp.realizedPnlUsd.toFixed(2)),
      unrealizedPnlUsd: Number(exp.unrealizedPnlUsd.toFixed(2)),
      netPnlUsd: Number(netPnlUsd.toFixed(2)),
      returnPct: Number(((netPnlUsd / Math.max(1, exp.risk.startingCapitalUsd)) * 100).toFixed(3)),
      feesUsd: Number(exp.totalFeesUsd.toFixed(2)),
      slippageAndSpreadUsd: Number(exp.totalSlipSpreadUsd.toFixed(2)),
      adverseSelectionUsd: Number(exp.totalAdverseSelectionUsd.toFixed(2)),
      fundingCostUsd: Number(exp.totalFundingUsd.toFixed(2)),
      totalCostsUsd: Number(exp.totalCostsUsd.toFixed(2)),
      closedTrades: n,
      openPositions: exp.openPositions.length,
      activeOrders: exp.activeOrders.length,
      winRatePct: n > 0 ? Number(((wins.length / n) * 100).toFixed(2)) : 0,
      avgWinUsd: Number(avgWinUsd.toFixed(2)),
      avgLossUsd: Number(avgLossUsd.toFixed(2)),
      expectancyUsd: n > 0 ? Number((netPnlUsd / n).toFixed(2)) : 0,
      profitFactor: profitFactor !== null ? Number(profitFactor.toFixed(3)) : null,
      avgHoldingHours: Number(avgHoldingHours.toFixed(2)),
      sampleFlag,
      byPair,
      byDirection,
      byRegime,
      makerStats: finalizeMakerStats(exp.makerStats, exp.makerFillRatios, exp.makerBarsToFill),
    },
  };
}

export class ForwardPaperEngine {
  private readonly filePath: string;
  private readonly fetcher: ForwardCandleFetcher;
  private state: Phase4ForwardState;
  private ticking = new Set<string>();
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  constructor(opts: { filePath?: string; fetcher?: ForwardCandleFetcher } = {}) {
    this.filePath = opts.filePath ?? DEFAULT_FORWARD_FILE;
    this.fetcher = opts.fetcher ?? defaultLiveForwardCandleFetcher;
    this.state = this.load();
  }

  private load(): Phase4ForwardState {
    const defaults = buildDefaultPhase4Experiments();
    try {
      if (!fs.existsSync(this.filePath)) {
        const init: Phase4ForwardState = { version: 1, executionMode: 'PAPER_ONLY', experiments: defaults };
        writeJsonAtomic(this.filePath, init);
        return init;
      }
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<Phase4ForwardState>;
      const loaded = Array.isArray(raw.experiments) ? raw.experiments : [];
      // Preserve all loaded experiments and ensure all 3 required Phase 4 experiments exist
      const byId = new Map<string, ForwardExperimentRecord>();
      for (const e of loaded) {
        if (e?.experimentId) {
          byId.set(e.experimentId, { ...e, mode: 'PAPER' });
        }
      }
      for (const d of defaults) {
        if (!byId.has(d.experimentId)) {
          byId.set(d.experimentId, d);
        }
      }
      return {
        version: 1,
        executionMode: 'PAPER_ONLY',
        experiments: [...byId.values()],
      };
    } catch {
      return { version: 1, executionMode: 'PAPER_ONLY', experiments: defaults };
    }
  }

  private persist(): void {
    this.state.executionMode = 'PAPER_ONLY';
    writeJsonAtomic(this.filePath, this.state);
  }

  private getExp(experimentId: string): ForwardExperimentRecord {
    const exp = this.state.experiments.find((e) => e.experimentId === experimentId);
    if (!exp) throw new Error(`Unknown Phase 4 experiment: ${experimentId}`);
    return exp;
  }

  getAllSummaries(): ForwardExperimentSummaryView[] {
    return this.state.experiments.map(summarizeExperiment);
  }

  getSummary(experimentId: string): ForwardExperimentSummaryView {
    return summarizeExperiment(this.getExp(experimentId));
  }

  startExperiment(experimentId: string): ForwardExperimentSummaryView {
    const exp = this.getExp(experimentId);
    if (exp.haltedReason) {
      throw new Error(`Experiment is halted (${exp.haltedReason}). Reset circuit breaker before restarting.`);
    }
    exp.enabled = true;
    exp.status = exp.lastSuccessfulDataAt ? 'RUNNING' : 'WAITING_DATA';
    exp.statusReason = exp.lastSuccessfulDataAt
      ? 'Forward paper monitoring active on completed candles.'
      : 'Enabled; awaiting first healthy completed-candle tick before marking RUNNING.';
    exp.updatedAt = new Date().toISOString();
    pushAudit(exp, 'INFO', 'STARTED', exp.statusReason);
    this.persist();
    return summarizeExperiment(exp);
  }

  pauseExperiment(experimentId: string, reason = 'Paused manually by operator.'): ForwardExperimentSummaryView {
    const exp = this.getExp(experimentId);
    exp.enabled = false;
    exp.status = 'PAUSED';
    exp.statusReason = reason;
    exp.updatedAt = new Date().toISOString();
    pushAudit(exp, 'INFO', 'PAUSED', reason);
    this.persist();
    return summarizeExperiment(exp);
  }

  resetCircuitBreaker(experimentId: string): ForwardExperimentSummaryView {
    const exp = this.getExp(experimentId);
    exp.haltedReason = null;
    exp.consecutiveLosses = 0;
    exp.dayStartEquityUsd = exp.equityUsd;
    exp.status = 'PAUSED';
    exp.enabled = false;
    exp.statusReason = 'Circuit breaker reset; experiment placed in PAUSED state pending manual start.';
    exp.updatedAt = new Date().toISOString();
    pushAudit(exp, 'WARN', 'RESET_CIRCUIT_BREAKER', exp.statusReason);
    this.persist();
    return summarizeExperiment(exp);
  }

  updateExecutionConfig(
    experimentId: string,
    patch: {
      mode?: string;
      executionProfile?: ForwardExecutionProfile;
      fundingRateBpsPer8h?: number;
      riskPerTradePct?: number;
      allowLong?: boolean;
      allowShort?: boolean;
    }
  ): ForwardExperimentSummaryView {
    if (patch.mode && patch.mode.toUpperCase() !== 'PAPER') {
      throw new Error('LIVE trading is strictly locked. Phase 4 forward experiments only permit PAPER mode.');
    }
    const exp = this.getExp(experimentId);
    if (patch.executionProfile && ['taker', 'maker', 'mixed'].includes(patch.executionProfile)) {
      const p = patch.executionProfile;
      exp.risk.executionProfile = p;
      exp.risk.slippageBps = p === 'taker' ? 4 : p === 'mixed' ? 3.5 : 3;
      exp.risk.spreadBps = p === 'taker' ? 2 : p === 'mixed' ? 1 : 0;
      exp.risk.adverseSelectionBaseBps = p === 'taker' ? 0 : 1.5;
      exp.risk.adverseSelectionSpikeBps = p === 'taker' ? 0 : 3.0;
      exp.risk.entryOffsetBps = p === 'taker' ? 0 : 1.5;
      exp.risk.queuePenetrationBps = p === 'taker' ? 0 : 3.0;
    }
    if (patch.fundingRateBpsPer8h !== undefined && Number.isFinite(patch.fundingRateBpsPer8h)) {
      exp.risk.fundingRateBpsPer8h = Math.max(0, Math.min(10, patch.fundingRateBpsPer8h));
    }
    if (patch.riskPerTradePct !== undefined && Number.isFinite(patch.riskPerTradePct)) {
      exp.risk.riskPerTradePct = Math.max(0.1, Math.min(2.0, patch.riskPerTradePct));
    }
    if (typeof patch.allowLong === 'boolean') exp.risk.allowLong = patch.allowLong;
    if (typeof patch.allowShort === 'boolean') exp.risk.allowShort = patch.allowShort;

    exp.updatedAt = new Date().toISOString();
    pushAudit(
      exp,
      'INFO',
      'CONFIG_UPDATED',
      `Execution profile=${exp.risk.executionProfile}, funding=${exp.risk.fundingRateBpsPer8h} bps/8h, risk=${exp.risk.riskPerTradePct}%.`
    );
    this.persist();
    return summarizeExperiment(exp);
  }

  cancelOrder(experimentId: string, orderId: string): ForwardExperimentSummaryView {
    const exp = this.getExp(experimentId);
    const idx = exp.activeOrders.findIndex((o) => o.id === orderId);
    if (idx === -1) throw new Error('Active order not found.');
    const [ord] = exp.activeOrders.splice(idx, 1);
    ord.status = 'CANCELLED';
    ord.lastNote = 'Manually cancelled by operator.';
    exp.orderHistory.unshift(ord);
    exp.makerStats.cancelledOrders += 1;
    exp.makerStats.missedFills += 1;
    exp.updatedAt = new Date().toISOString();
    pushAudit(exp, 'INFO', 'ORDER_CANCELLED', `Cancelled ${ord.side} limit order for ${ord.symbol} @ ${ord.limitPrice.toFixed(4)}.`);
    this.persist();
    return summarizeExperiment(exp);
  }

  closePositionManually(experimentId: string, positionId: string): ForwardExperimentSummaryView {
    const exp = this.getExp(experimentId);
    const pos = exp.openPositions.find((p) => p.id === positionId);
    if (!pos) throw new Error('Open position not found.');
    this.closePosition(exp, pos, pos.currentPrice, Date.now(), 'MANUAL_CLOSE', false);
    this.recomputeEquity(exp, Date.now());
    this.persist();
    return summarizeExperiment(exp);
  }

  private makerCfg(risk: ForwardRiskConfig) {
    return createDefaultMakerSimConfig({
      enabled: risk.executionProfile !== 'taker',
      entryOffsetBps: risk.entryOffsetBps,
      queuePenetrationBps: risk.queuePenetrationBps,
      orderTtlBars: Math.max(1, risk.orderTtlBars || 3),
      adverseSelectionBaseBps: risk.adverseSelectionBaseBps,
      adverseSelectionSpikeBps: risk.adverseSelectionSpikeBps,
      emergencyExitFeeBps: risk.takerFeeBps,
      emergencyExitSlippageBps: risk.slippageBps,
    });
  }

  private closePosition(
    exp: ForwardExperimentRecord,
    pos: ForwardPaperPosition,
    exitPrice: number,
    exitTimeMs: number,
    reason: ForwardPaperTrade['exitReason'],
    isMakerExit: boolean
  ): void {
    const rawDiff = pos.side === 'LONG' ? exitPrice - pos.entryPrice : pos.entryPrice - exitPrice;
    const grossRemain = rawDiff * pos.qty;
    const exitNotional = pos.qty * exitPrice;
    const feeRate = (isMakerExit ? exp.risk.makerFeeBps : exp.risk.takerFeeBps) / 10_000;
    const slipSpreadRate = isMakerExit ? 0 : (exp.risk.slippageBps + exp.risk.spreadBps * 0.5) / 10_000;
    const exitFeeUsd = exitNotional * feeRate;
    const exitSlipSpreadUsd = exitNotional * slipSpreadRate;
    const remainingEntryCostsUsd = pos.entryFeesUsd + pos.entrySlipSpreadUsd + pos.adverseSelectionUsd;
    const totalFeesUsd = pos.entryFeesUsd + exitFeeUsd;
    const totalSlipSpreadUsd = pos.entrySlipSpreadUsd + exitSlipSpreadUsd;
    const totalCostsUsd = remainingEntryCostsUsd + exitFeeUsd + exitSlipSpreadUsd + pos.fundingAccruedUsd;
    const closeLegNet = grossRemain - totalCostsUsd;
    const finalNet = pos.realizedPartialPnlUsd + closeLegNet;

    exp.cashEquityUsd += closeLegNet;
    exp.realizedPnlUsd += finalNet;
    exp.grossPnlUsd += grossRemain;
    exp.totalFeesUsd += totalFeesUsd;
    exp.totalSlipSpreadUsd += totalSlipSpreadUsd;
    exp.totalAdverseSelectionUsd += pos.adverseSelectionUsd;
    exp.totalFundingUsd += pos.fundingAccruedUsd;
    exp.totalCostsUsd += totalCostsUsd;

    if (finalNet < 0) exp.consecutiveLosses += 1;
    else exp.consecutiveLosses = 0;

    if (isMakerExit) exp.makerStats.makerTpExits += 1;
    else exp.makerStats.emergencyTakerExits += 1;

    const holdingHours = Math.max(0, (exitTimeMs - pos.entryTimeMs) / 3_600_000);
    const trade: ForwardPaperTrade = {
      id: `p4t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      experimentId: exp.experimentId,
      signalKey: pos.signalKey,
      symbol: pos.symbol,
      side: pos.side,
      setupId: pos.setupId,
      regime: pos.regime,
      entryTimeMs: pos.entryTimeMs,
      exitTimeMs,
      entryIso: pos.entryIso,
      exitIso: new Date(exitTimeMs).toISOString(),
      entryPrice: Number(pos.entryPrice.toFixed(6)),
      exitPrice: Number(exitPrice.toFixed(6)),
      notionalUsd: Number(pos.initialNotionalUsd.toFixed(2)),
      filledRatio: Number(pos.filledRatio.toFixed(3)),
      executionEntryType: pos.executionEntryType,
      executionExitType: isMakerExit ? 'MAKER_TP' : 'TAKER',
      grossPnlUsd: Number((pos.realizedPartialPnlUsd + grossRemain).toFixed(4)),
      feesUsd: Number(totalFeesUsd.toFixed(4)),
      slippageAndSpreadUsd: Number(totalSlipSpreadUsd.toFixed(4)),
      adverseSelectionUsd: Number(pos.adverseSelectionUsd.toFixed(4)),
      fundingCostUsd: Number(pos.fundingAccruedUsd.toFixed(4)),
      totalCostsUsd: Number(totalCostsUsd.toFixed(4)),
      netPnlUsd: Number(finalNet.toFixed(4)),
      exitReason: reason,
      barsHeld: Math.max(1, pos.barsHeld),
      holdingHours: Number(holdingHours.toFixed(2)),
    };

    exp.openPositions = exp.openPositions.filter((p) => p.id !== pos.id);
    exp.closedTrades.unshift(trade);
    if (exp.closedTrades.length > 500) exp.closedTrades = exp.closedTrades.slice(0, 500);
    pushAudit(
      exp,
      finalNet >= 0 ? 'INFO' : 'WARN',
      'POSITION_CLOSED',
      `${pos.symbol} ${pos.side} closed (${reason}, ${isMakerExit ? 'MAKER' : 'TAKER'}): net ${finalNet >= 0 ? '+' : ''}$${finalNet.toFixed(2)}.`
    );
  }

  private recomputeEquity(exp: ForwardExperimentRecord, nowMs: number): void {
    let unreal = 0;
    for (const p of exp.openPositions) {
      const diff = p.side === 'LONG' ? p.currentPrice - p.entryPrice : p.entryPrice - p.currentPrice;
      const mtm = diff * p.qty - p.fundingAccruedUsd;
      p.unrealizedPnlUsd = Number(mtm.toFixed(4));
      unreal += mtm;
    }
    exp.unrealizedPnlUsd = unreal;
    exp.equityUsd = exp.cashEquityUsd + unreal;
    if (exp.equityUsd > exp.peakEquityUsd) exp.peakEquityUsd = exp.equityUsd;
    exp.drawdownPct =
      exp.peakEquityUsd > 0 ? Math.max(0, ((exp.peakEquityUsd - exp.equityUsd) / exp.peakEquityUsd) * 100) : 0;

    // Daily loss reset
    const todayKey = new Date(nowMs).toISOString().slice(0, 10);
    if (todayKey !== exp.dayKey) {
      exp.dayKey = todayKey;
      exp.dayStartEquityUsd = exp.equityUsd;
    }

    // Circuit breakers
    if (!exp.haltedReason) {
      if (exp.drawdownPct >= exp.risk.maxDrawdownPct) {
        exp.haltedReason = `Max drawdown limit reached (${exp.drawdownPct.toFixed(2)}% >= ${exp.risk.maxDrawdownPct.toFixed(2)}%).`;
        exp.status = 'CIRCUIT_BREAKER_HALT';
        exp.enabled = false;
        exp.statusReason = exp.haltedReason;
        pushAudit(exp, 'ERROR', 'CIRCUIT_BREAKER', exp.haltedReason);
      } else {
        const dayLossPct =
          exp.dayStartEquityUsd > 0 ? ((exp.dayStartEquityUsd - exp.equityUsd) / exp.dayStartEquityUsd) * 100 : 0;
        if (dayLossPct >= exp.risk.dailyLossLimitPct) {
          exp.haltedReason = `Daily loss limit hit (${dayLossPct.toFixed(2)}% >= ${exp.risk.dailyLossLimitPct.toFixed(2)}%).`;
          exp.status = 'CIRCUIT_BREAKER_HALT';
          exp.enabled = false;
          exp.statusReason = exp.haltedReason;
          pushAudit(exp, 'ERROR', 'CIRCUIT_BREAKER', exp.haltedReason);
        } else if (exp.risk.maxConsecutiveLossesPause > 0 && exp.consecutiveLosses >= exp.risk.maxConsecutiveLossesPause) {
          exp.haltedReason = `Loss streak pause (${exp.consecutiveLosses} consecutive losses).`;
          exp.status = 'CIRCUIT_BREAKER_HALT';
          exp.enabled = false;
          exp.statusReason = exp.haltedReason;
          pushAudit(exp, 'WARN', 'LOSS_STREAK_PAUSE', exp.haltedReason);
        }
      }
    }

    const lastPt = exp.equityCurve[exp.equityCurve.length - 1];
    if (!lastPt || nowMs - lastPt.timestamp >= 60_000 || Math.abs(lastPt.equityUsd - exp.equityUsd) > 0.01) {
      exp.equityCurve.push({
        timestamp: nowMs,
        iso: new Date(nowMs).toISOString(),
        equityUsd: Number(exp.equityUsd.toFixed(2)),
        drawdownPct: Number(exp.drawdownPct.toFixed(3)),
        unrealizedPnlUsd: Number(unreal.toFixed(2)),
      });
      if (exp.equityCurve.length > 600) exp.equityCurve = exp.equityCurve.slice(-600);
    }
  }

  /**
   * Executes one strictly-causal forward paper evaluation tick for an experiment.
   * Safe across restarts: idempotent per (experimentId, symbol, interval, closedOpenTime, side).
   */
  async tickExperiment(
    experimentId: string,
    opts: { nowMs?: number; injectedData?: Record<string, { candles: OhlcvCandle[]; provider: string }>; forceWhenPaused?: boolean } = {}
  ): Promise<ForwardExperimentSummaryView> {
    if (this.ticking.has(experimentId)) {
      return this.getSummary(experimentId);
    }
    this.ticking.add(experimentId);
    const nowMs = opts.nowMs ?? Date.now();
    const exp = this.getExp(experimentId);
    const candidate = findCandidate(exp.strategyId);
    const makerCfg = this.makerCfg(exp.risk);

    try {
      exp.lastTickAt = new Date(nowMs).toISOString();
      if (exp.haltedReason) {
        exp.status = 'CIRCUIT_BREAKER_HALT';
        this.persist();
        return summarizeExperiment(exp);
      }

      // 1. Fetch completed candles per symbol
      const symbolData = new Map<string, { candles: OhlcvCandle[]; provider: string }>();
      let fetchFailures = 0;
      let providerUsed: string | null = null;
      let staleCount = 0;

      for (const sym of exp.symbols) {
        try {
          const got = opts.injectedData?.[sym]
            ? opts.injectedData[sym]
            : await this.fetcher(sym, exp.interval, 260);
          const closed = got.candles
            .filter((c) => c.closed !== false && (c.closeTime || c.openTime) <= nowMs)
            .sort((a, b) => a.openTime - b.openTime);
          // Strict deduplication by openTime
          const dedupMap = new Map<number, OhlcvCandle>();
          let dupCount = 0;
          for (const c of closed) {
            if (dedupMap.has(c.openTime)) dupCount++;
            dedupMap.set(c.openTime, c);
          }
          const uniqueClosed = [...dedupMap.values()].sort((a, b) => a.openTime - b.openTime);
          const quality = analyzeCandleQuality(sym, exp.interval, uniqueClosed, got.provider);
          const freshness = evaluateCandleFreshness(uniqueClosed, exp.interval, nowMs);
          if (freshness.isStale) staleCount++;

          const last = uniqueClosed[uniqueClosed.length - 1];
          exp.symbolHealth[sym] = {
            lastClosedOpenTime: last?.openTime ?? 0,
            lastClosedCloseTime: last?.closeTime ?? 0,
            lastClosePrice: last?.close ?? 0,
            candleCount: uniqueClosed.length,
            gapSegments: quality.gapSegments,
            duplicateCount: dupCount,
            freshness,
            lastError: null,
          };
          symbolData.set(sym, { candles: uniqueClosed, provider: got.provider });
          providerUsed = got.provider;
        } catch (err) {
          fetchFailures++;
          const msg = err instanceof Error ? err.message : 'Data fetch error';
          const prev = exp.symbolHealth[sym];
          exp.symbolHealth[sym] = {
            lastClosedOpenTime: prev?.lastClosedOpenTime ?? 0,
            lastClosedCloseTime: prev?.lastClosedCloseTime ?? 0,
            lastClosePrice: prev?.lastClosePrice ?? 0,
            candleCount: prev?.candleCount ?? 0,
            gapSegments: prev?.gapSegments ?? 0,
            duplicateCount: prev?.duplicateCount ?? 0,
            freshness: prev?.freshness ?? { latestCloseTimeMs: null, latestCloseIso: null, ageMinutes: null, staleThresholdMinutes: 0, isStale: true },
            lastError: msg,
          };
          exp.lastDataError = msg;
        }
      }

      if (symbolData.size === 0) {
        exp.consecutiveDataErrors += 1;
        exp.status = 'DATA_ERROR';
        exp.statusReason = `All ${exp.symbols.length} symbol feeds failed: ${exp.lastDataError ?? 'unknown error'}`;
        pushAudit(exp, 'ERROR', 'DATA_ERROR', exp.statusReason);
        this.persist();
        return summarizeExperiment(exp);
      }

      exp.consecutiveDataErrors = fetchFailures > 0 ? exp.consecutiveDataErrors + 1 : 0;
      if (fetchFailures === 0) exp.lastDataError = null;
      exp.lastSuccessfulDataAt = new Date(nowMs).toISOString();
      exp.dataProvider = providerUsed;

      const btcCandles = symbolData.get('BTCUSDT')?.candles ?? [];
      const btcMap = btcCandles.length >= 60 ? buildBtcContextMap(btcCandles) : new Map<number, 'BULL' | 'BEAR' | 'NEUTRAL'>();

      const intervalHours = (INTERVAL_MS[exp.interval] ?? 3_600_000) / 3_600_000;
      const fundingPerBarRate = (exp.risk.fundingRateBpsPer8h / 10_000) * (intervalHours / 8);

      // 2. Process each symbol strictly on newly closed candle(s)
      let processedNewBars = 0;
      for (const sym of exp.symbols) {
        const sd = symbolData.get(sym);
        if (!sd || sd.candles.length < 65) continue;
        const closed = sd.candles;
        const lastBar = closed[closed.length - 1];
        const prevProcessed = exp.lastProcessedCandleOpenTime[sym] ?? 0;

        // Always update MTM price for open positions
        for (const p of exp.openPositions) {
          if (p.symbol === sym) p.currentPrice = lastBar.close;
        }

        // Strict idempotency: skip if this completed bar was already processed (including across restarts!)
        if (lastBar.openTime <= prevProcessed) {
          continue;
        }
        processedNewBars++;
        const frame = buildCryptoIndicatorFrame(closed, 24);
        const lastIdx = closed.length - 1;
        const volRatio = frame.relVol[lastIdx] ?? 1.0;

        // 2a. Manage open positions for this symbol
        const symPositions = exp.openPositions.filter((p) => p.symbol === sym);
        for (const pos of symPositions) {
          pos.barsHeld += 1;
          pos.currentPrice = lastBar.close;
          // Accrue funding strictly once per newly closed bar elapsed
          pos.fundingAccruedUsd += pos.remainingNotionalUsd * fundingPerBarRate;
          pos.lastFundingTimeMs = lastBar.closeTime || nowMs;

          // ATR trailing stop
          const atrNow = frame.atr14[lastIdx] ?? 0;
          if (exp.risk.trailingStopEnabled && exp.risk.atrTrailMult > 0 && atrNow > 0) {
            if (pos.side === 'LONG') {
              const cand = lastBar.close - atrNow * exp.risk.atrTrailMult;
              if (cand > pos.stopLossPrice && pos.partialTaken) pos.stopLossPrice = cand;
            } else {
              const cand = lastBar.close + atrNow * exp.risk.atrTrailMult;
              if (cand < pos.stopLossPrice && pos.partialTaken) pos.stopLossPrice = cand;
            }
          }

          // Check partial TP (50% exit + breakeven move)
          if (exp.risk.partialExitEnabled && !pos.partialTaken && pos.partialTpPrice !== null) {
            const pHit = pos.side === 'LONG' ? lastBar.high >= pos.partialTpPrice : lastBar.low <= pos.partialTpPrice;
            if (pHit) {
              const halfQty = pos.qty * 0.5;
              const halfNotional = halfQty * pos.partialTpPrice;
              const pDiff = pos.side === 'LONG' ? pos.partialTpPrice - pos.entryPrice : pos.entryPrice - pos.partialTpPrice;
              const pGross = pDiff * halfQty;
              const pFee = halfNotional * (exp.risk.makerFeeBps / 10_000);
              const halfEntryFee = pos.entryFeesUsd * 0.5;
              const halfEntrySlip = pos.entrySlipSpreadUsd * 0.5;
              const halfEntryAdv = pos.adverseSelectionUsd * 0.5;
              const halfEntryCost = halfEntryFee + halfEntrySlip + halfEntryAdv;
              const pNet = pGross - pFee - halfEntryCost;
              pos.realizedPartialPnlUsd += pNet;
              pos.qty -= halfQty;
              pos.remainingNotionalUsd *= 0.5;
              pos.entryFeesUsd -= halfEntryFee;
              pos.entrySlipSpreadUsd -= halfEntrySlip;
              pos.adverseSelectionUsd -= halfEntryAdv;
              pos.partialTaken = true;
              exp.cashEquityUsd += pNet;
              exp.grossPnlUsd += pGross;
              exp.totalFeesUsd += pFee + halfEntryFee;
              exp.totalSlipSpreadUsd += halfEntrySlip;
              exp.totalAdverseSelectionUsd += halfEntryAdv;
              exp.totalCostsUsd += pFee + halfEntryCost;
              // Move SL to breakeven (+0.12%)
              pos.stopLossPrice = pos.side === 'LONG' ? pos.entryPrice * 1.0012 : pos.entryPrice * 0.9988;
              pushAudit(exp, 'INFO', 'PARTIAL_TP', `${sym} ${pos.side} took 50% partial TP @ ${pos.partialTpPrice.toFixed(4)} (+$${pNet.toFixed(2)}). Stop moved to breakeven.`);
            }
          }

          // Check SL / TP / Max Hold
          const makerMode = exp.risk.executionProfile !== 'taker';
          if (pos.side === 'LONG') {
            if (lastBar.low <= pos.stopLossPrice) {
              const reason = pos.partialTaken ? 'TRAILING_STOP' : 'STOP_LOSS';
              this.closePosition(exp, pos, pos.stopLossPrice, lastBar.closeTime || nowMs, reason, false);
              continue;
            }
            const tpHit = makerMode
              ? doesMakerTpFill({ side: 'LONG', tpPrice: pos.takeProfitPrice, bar: lastBar, volumeRatio: volRatio, cfg: makerCfg })
              : lastBar.high >= pos.takeProfitPrice;
            if (tpHit) {
              this.closePosition(exp, pos, pos.takeProfitPrice, lastBar.closeTime || nowMs, 'TAKE_PROFIT', makerMode);
              continue;
            }
          } else {
            if (lastBar.high >= pos.stopLossPrice) {
              const reason = pos.partialTaken ? 'TRAILING_STOP' : 'STOP_LOSS';
              this.closePosition(exp, pos, pos.stopLossPrice, lastBar.closeTime || nowMs, reason, false);
              continue;
            }
            const tpHit = makerMode
              ? doesMakerTpFill({ side: 'SHORT', tpPrice: pos.takeProfitPrice, bar: lastBar, volumeRatio: volRatio, cfg: makerCfg })
              : lastBar.low <= pos.takeProfitPrice;
            if (tpHit) {
              this.closePosition(exp, pos, pos.takeProfitPrice, lastBar.closeTime || nowMs, 'TAKE_PROFIT', makerMode);
              continue;
            }
          }
          if (pos.barsHeld >= exp.risk.maxHoldBars) {
            this.closePosition(exp, pos, lastBar.close, lastBar.closeTime || nowMs, 'MAX_HOLD', false);
          }
        }

        // 2b. Process resting limit orders for this symbol
        const symOrders = exp.activeOrders.filter((o) => o.symbol === sym && (o.status === 'PENDING' || o.status === 'PARTIALLY_FILLED'));
        for (const ord of symOrders) {
          ord.ageBars += 1;
          const pendingAdapter: PendingMakerOrder = {
            id: ord.id,
            idempotencyKey: ord.signalKey,
            symbol: ord.symbol,
            interval: exp.interval === '1d' || exp.interval === '4h' || exp.interval === '1h' ? '15m' : '5m',
            style: 'short_momentum',
            entryRegime: 'UNKNOWN',
            side: ord.side,
            limitPrice: ord.limitPrice,
            targetNotionalUsd: ord.targetNotionalUsd,
            filledNotionalUsd: ord.filledNotionalUsd,
            filledQty: ord.limitPrice > 0 ? ord.filledNotionalUsd / ord.limitPrice : 0,
            targetGrossPct: ord.takeProfitPct,
            stopGrossPct: ord.stopLossPct,
            targetNetProfitPct: Math.max(0, ord.takeProfitPct - 0.12),
            createdAtBarTime: ord.createdCandleOpenTime,
            createdAtMs: ord.createdCandleOpenTime,
            ageBars: ord.ageBars,
            replacements: ord.replacements,
            signalAtr: ord.signalAtr,
            confidence: 70,
            expectedNetEdgePct: 0,
          };
          const sim = simulateMakerOrderBar({ order: pendingAdapter, bar: lastBar, volumeRatio: volRatio, cfg: makerCfg });
          ord.lastNote = sim.reason;
          if (sim.outcome === 'FULL' || sim.outcome === 'PARTIAL') {
            const fillNotional = ord.targetNotionalUsd * sim.fillFraction;
            if (fillNotional >= 10) {
              const entryFee = fillNotional * (exp.risk.makerFeeBps / 10_000);
              const advUsd = fillNotional * (sim.adverseSelectionBps / 10_000);
              ord.filledNotionalUsd += fillNotional;
              exp.makerStats.totalAdverseSelectionUsd += advUsd;
              if (sim.outcome === 'FULL') {
                exp.makerStats.fullFills += 1;
                ord.status = 'FILLED';
              } else {
                exp.makerStats.partialFills += 1;
                exp.makerStats.partialRemaindersCancelled = (exp.makerStats.partialRemaindersCancelled ?? 0) + 1;
                exp.makerStats.totalRemainderCancelledUsd =
                  (exp.makerStats.totalRemainderCancelledUsd ?? 0) + (ord.targetNotionalUsd - ord.filledNotionalUsd);
                ord.status = 'PARTIALLY_FILLED';
              }
              const fillRatio = ord.filledNotionalUsd / Math.max(1, ord.targetNotionalUsd);
              exp.makerFillRatios.push(fillRatio);
              exp.makerBarsToFill.push(ord.ageBars);

              const qty = fillNotional / sim.fillPrice;
              const slPrice = ord.side === 'LONG' ? sim.fillPrice * (1 - ord.stopLossPct / 100) : sim.fillPrice * (1 + ord.stopLossPct / 100);
              const tpPrice = ord.side === 'LONG' ? sim.fillPrice * (1 + ord.takeProfitPct / 100) : sim.fillPrice * (1 - ord.takeProfitPct / 100);
              const ptpPrice = ord.partialTpPct
                ? ord.side === 'LONG'
                  ? sim.fillPrice * (1 + ord.partialTpPct / 100)
                  : sim.fillPrice * (1 - ord.partialTpPct / 100)
                : null;

              exp.openPositions.push({
                id: `p4p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                experimentId: exp.experimentId,
                signalKey: ord.signalKey,
                symbol: sym,
                side: ord.side,
                setupId: ord.setupId,
                regime: ord.regime,
                entryTimeMs: lastBar.closeTime || nowMs,
                entryIso: new Date(lastBar.closeTime || nowMs).toISOString(),
                entryCandleOpenTime: lastBar.openTime,
                entryPrice: sim.fillPrice,
                currentPrice: lastBar.close,
                initialNotionalUsd: fillNotional,
                remainingNotionalUsd: fillNotional,
                qty,
                filledRatio: fillRatio,
                executionEntryType: sim.outcome === 'FULL' ? 'MAKER_LIMIT' : 'MAKER_PARTIAL',
                stopLossPrice: slPrice,
                takeProfitPrice: tpPrice,
                partialTpPrice: ptpPrice,
                partialTaken: false,
                entryFeesUsd: entryFee,
                entrySlipSpreadUsd: 0,
                adverseSelectionUsd: advUsd,
                fundingAccruedUsd: 0,
                lastFundingTimeMs: lastBar.closeTime || nowMs,
                realizedPartialPnlUsd: 0,
                unrealizedPnlUsd: 0,
                barsHeld: 0,
                entryReason: ord.entryReason,
                invalidation: ord.invalidation,
              });
              pushAudit(exp, 'INFO', sim.outcome === 'FULL' ? 'LIMIT_FILLED' : 'LIMIT_PARTIAL', `${sym} ${ord.side} ${sim.reason}`);
            }
            exp.activeOrders = exp.activeOrders.filter((o) => o.id !== ord.id);
            exp.orderHistory.unshift(ord);
          } else if (sim.outcome === 'REPLACED' && sim.newLimitPrice) {
            ord.limitPrice = sim.newLimitPrice;
            ord.replacements += 1;
            exp.makerStats.replacedOrders += 1;
          } else if (sim.outcome === 'EXPIRED') {
            ord.status = 'EXPIRED';
            exp.makerStats.expiredOrders += 1;
            exp.makerStats.missedFills += 1;
            exp.activeOrders = exp.activeOrders.filter((o) => o.id !== ord.id);
            exp.orderHistory.unshift(ord);
            pushAudit(exp, 'INFO', 'ORDER_EXPIRED', `${sym} ${ord.side} limit order expired.`);
          } else if (sim.outcome === 'CANCELLED') {
            ord.status = 'CANCELLED';
            exp.makerStats.cancelledOrders += 1;
            exp.makerStats.missedFills += 1;
            exp.activeOrders = exp.activeOrders.filter((o) => o.id !== ord.id);
            exp.orderHistory.unshift(ord);
            pushAudit(exp, 'INFO', 'ORDER_CANCELLED', `${sym} ${ord.side} limit order cancelled: ${sim.reason}`);
          }
        }

        // 2c. Evaluate new causal signal strictly on this newly closed candle
        const canOpenNew =
          (exp.enabled || opts.forceWhenPaused) &&
          !exp.haltedReason &&
          exp.openPositions.length < exp.risk.maxSimultaneousPositions &&
          !exp.openPositions.some((p) => p.symbol === sym) &&
          !exp.activeOrders.some((o) => o.symbol === sym);

        if (canOpenNew) {
          const btcBias = sym === 'BTCUSDT' ? 'NEUTRAL' : (btcMap.get(lastBar.openTime) ?? 'NEUTRAL');
          const sig = candidate.evaluate(closed, frame, lastIdx, btcBias);
          if (sig) {
            const sideAllowed = (sig.side === 'LONG' && exp.risk.allowLong) || (sig.side === 'SHORT' && exp.risk.allowShort);
            const signalKey = `${exp.experimentId}:${sym}:${exp.interval}:${lastBar.openTime}:${sig.side}`;
            if (sideAllowed && !exp.processedSignalKeys.includes(signalKey)) {
              const currentExposure = exp.openPositions.reduce((a, p) => a + p.remainingNotionalUsd, 0);
              const maxTotalExposure = exp.equityUsd * (exp.risk.maxTotalExposurePct / 100);
              const rawNotional = computeRiskBasedPositionUsd({
                equityUsd: exp.equityUsd,
                riskPerTradePct: exp.risk.riskPerTradePct,
                stopDistancePct: sig.stopLossPct,
                maxPositionPct: exp.risk.maxPositionPct,
                maxLeverage: 1.0,
              });
              const targetNotional = Math.min(rawNotional, Math.max(0, maxTotalExposure - currentExposure));

              if (targetNotional >= 25) {
                exp.processedSignalKeys.push(signalKey);
                if (exp.processedSignalKeys.length > 1000) {
                  exp.processedSignalKeys = exp.processedSignalKeys.slice(-1000);
                }

                if (exp.risk.executionProfile === 'taker') {
                  const slipSpreadRate = (exp.risk.slippageBps + exp.risk.spreadBps * 0.5) / 10_000;
                  const fillPrice = sig.side === 'LONG' ? lastBar.close * (1 + slipSpreadRate) : lastBar.close * (1 - slipSpreadRate);
                  const qty = targetNotional / fillPrice;
                  const entryFee = targetNotional * (exp.risk.takerFeeBps / 10_000);
                  const entrySlipSpread = targetNotional * slipSpreadRate;
                  exp.openPositions.push({
                    id: `p4p-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    experimentId: exp.experimentId,
                    signalKey,
                    symbol: sym,
                    side: sig.side,
                    setupId: sig.setupId,
                    regime: sig.regime,
                    entryTimeMs: lastBar.closeTime || nowMs,
                    entryIso: new Date(lastBar.closeTime || nowMs).toISOString(),
                    entryCandleOpenTime: lastBar.openTime,
                    entryPrice: fillPrice,
                    currentPrice: lastBar.close,
                    initialNotionalUsd: targetNotional,
                    remainingNotionalUsd: targetNotional,
                    qty,
                    filledRatio: 1,
                    executionEntryType: 'TAKER',
                    stopLossPrice: sig.side === 'LONG' ? fillPrice * (1 - sig.stopLossPct / 100) : fillPrice * (1 + sig.stopLossPct / 100),
                    takeProfitPrice: sig.side === 'LONG' ? fillPrice * (1 + sig.takeProfitPct / 100) : fillPrice * (1 - sig.takeProfitPct / 100),
                    partialTpPrice: sig.partialTpPct
                      ? sig.side === 'LONG'
                        ? fillPrice * (1 + sig.partialTpPct / 100)
                        : fillPrice * (1 - sig.partialTpPct / 100)
                      : null,
                    partialTaken: false,
                    entryFeesUsd: entryFee,
                    entrySlipSpreadUsd: entrySlipSpread,
                    adverseSelectionUsd: 0,
                    fundingAccruedUsd: 0,
                    lastFundingTimeMs: lastBar.closeTime || nowMs,
                    realizedPartialPnlUsd: 0,
                    unrealizedPnlUsd: 0,
                    barsHeld: 0,
                    entryReason: sig.entryReason,
                    invalidation: sig.invalidation,
                  });
                  pushAudit(exp, 'INFO', 'TAKER_OPENED', `${sym} ${sig.side} opened via TAKER @ ${fillPrice.toFixed(4)} ($${targetNotional.toFixed(0)}). ${sig.entryReason}`);
                } else {
                  const limitPrice = computeMakerLimitPrice(lastBar.close, sig.side, makerCfg);
                  const order: ForwardPaperOrder = {
                    id: `p4o-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                    experimentId: exp.experimentId,
                    signalKey,
                    symbol: sym,
                    side: sig.side,
                    setupId: sig.setupId,
                    regime: sig.regime,
                    orderType: 'LIMIT',
                    status: 'PENDING',
                    limitPrice,
                    signalPrice: lastBar.close,
                    signalAtr: frame.atr14[lastIdx] ?? lastBar.close * 0.015,
                    targetNotionalUsd: targetNotional,
                    filledNotionalUsd: 0,
                    stopLossPct: sig.stopLossPct,
                    takeProfitPct: sig.takeProfitPct,
                    partialTpPct: sig.partialTpPct,
                    entryReason: sig.entryReason,
                    invalidation: sig.invalidation,
                    createdAt: new Date(nowMs).toISOString(),
                    createdCandleOpenTime: lastBar.openTime,
                    ageBars: 0,
                    replacements: 0,
                    lastNote: `Resting ${exp.risk.executionProfile.toUpperCase()} limit @ ${limitPrice.toFixed(4)} (TTL ${exp.risk.orderTtlBars} bars).`,
                  };
                  exp.makerStats.ordersSubmitted += 1;
                  exp.activeOrders.push(order);
                  pushAudit(exp, 'INFO', 'LIMIT_SUBMITTED', `${sym} ${sig.side} resting limit @ ${limitPrice.toFixed(4)} ($${targetNotional.toFixed(0)}).`);
                }
              }
            }
          }
        }

        // Persist watermark strictly after processing this closed candle
        exp.lastProcessedCandleOpenTime[sym] = lastBar.openTime;
      }

      this.recomputeEquity(exp, nowMs);

      if (!exp.haltedReason) {
        if (!exp.enabled) {
          exp.status = 'PAUSED';
          exp.statusReason = `Data verified (${symbolData.size}/${exp.symbols.length} symbols, provider: ${providerUsed}). Experiment paused — click Start to trade forward.`;
        } else if (staleCount === symbolData.size) {
          exp.status = 'STALE_DATA';
          exp.statusReason = `All ${symbolData.size} symbol feeds are stale relative to ${exp.interval} candle interval.`;
        } else if (fetchFailures > 0) {
          exp.status = 'DATA_ERROR';
          exp.statusReason = `Partial feed error: ${fetchFailures}/${exp.symbols.length} symbols failed (${exp.lastDataError ?? ''}).`;
        } else {
          exp.status = 'RUNNING';
          exp.statusReason = `Operational on completed ${exp.interval} candles (${providerUsed}, ${processedNewBars} new bar(s) processed).`;
        }
      }

      exp.updatedAt = new Date(nowMs).toISOString();
      this.persist();
      return summarizeExperiment(exp);
    } finally {
      this.ticking.delete(experimentId);
    }
  }

  async tickAllEnabled(): Promise<ForwardExperimentSummaryView[]> {
    const results: ForwardExperimentSummaryView[] = [];
    for (const exp of this.state.experiments) {
      if (exp.enabled && !exp.haltedReason) {
        results.push(await this.tickExperiment(exp.experimentId));
      } else {
        results.push(summarizeExperiment(exp));
      }
    }
    return results;
  }

  startSchedulerIfNeeded(intervalMs = 5 * 60_000): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      const anyEnabled = this.state.experiments.some((e) => e.enabled && !e.haltedReason);
      if (anyEnabled) {
        void this.tickAllEnabled().catch(() => {});
      }
    }, intervalMs);
    if (typeof this.pollTimer.unref === 'function') this.pollTimer.unref();
  }

  shutdown(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }
}
