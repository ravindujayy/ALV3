import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  BacktestResult,
  MarketInterval,
  StrategyConfig,
  StrategyRecord,
} from '../../src/aiTypes.ts';
import { runBacktestOnCandles } from '../ai/backtester.ts';
import { buildIndicatorSnapshot } from '../ai/indicators.ts';
import { fetchMarketKlines, fetchMarketTicker, normalizeSymbol } from '../ai/marketData.ts';
import { evaluateBarSignals, StrategySeriesCache, validateStrategyConfig } from '../ai/strategyEngine.ts';
import { ACCOUNTS, DATA_DIR, writeJsonAtomic, type AccountNamespace } from '../persistence.ts';
import {
  evaluateAlphaOnCandles,
  validateBacktestResult,
  type FullValidationReport,
} from './vibeQuant.ts';

export type VibeBotStatus = 'stopped' | 'running' | 'paused' | 'emergency_stopped';

export interface VibePaperPosition {
  id: string;
  namespace: AccountNamespace;
  strategyId: string;
  strategyName: string;
  symbol: string;
  interval: MarketInterval;
  side: 'LONG' | 'SHORT';
  marketType: 'spot' | 'perp';
  quantity: number;
  entryRawPrice: number;
  entryPrice: number;
  currentPrice: number;
  notionalUsd: number;
  entryFeeUsd: number;
  entrySlippageUsd: number;
  entrySpreadUsd: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  unrealizedPnlUsd: number;
  unrealizedPnlPct: number;
  openedAt: number;
  source: 'manual' | 'strategy';
}

export interface VibePaperTrade {
  id: string;
  namespace: AccountNamespace;
  strategyId: string;
  strategyName: string;
  symbol: string;
  interval: MarketInterval;
  side: 'LONG' | 'SHORT';
  marketType: 'spot' | 'perp';
  quantity: number;
  entryPrice: number;
  exitPrice: number;
  notionalUsd: number;
  grossPnlUsd: number;
  feesUsd: number;
  slippageUsd: number;
  spreadUsd: number;
  fundingUsd: number;
  totalCostsUsd: number;
  netPnlUsd: number;
  netPnlPct: number;
  exitReason: 'TAKE_PROFIT' | 'STOP_LOSS' | 'STOP_LOSS_GAP' | 'STRATEGY_EXIT' | 'MANUAL' | 'EMERGENCY_CLOSE';
  openedAt: number;
  closedAt: number;
  source: 'manual' | 'strategy';
}

export interface VibePendingOrder {
  id: string;
  namespace: AccountNamespace;
  symbol: string;
  interval: MarketInterval;
  side: 'LONG' | 'SHORT';
  marketType: 'spot' | 'perp';
  orderType: 'LIMIT';
  limitPrice: number;
  notionalUsd: number;
  stopLossPct: number;
  takeProfitPct: number;
  strategyId: string;
  strategyName: string;
  createdAt: number;
  expiresAt: number;
  status: 'PENDING' | 'FILLED' | 'CANCELLED' | 'EXPIRED';
  source: 'manual' | 'strategy';
}

export interface VibeExecutionReport {
  id: string;
  timestamp: number;
  symbol: string;
  action: 'OPEN_MARKET' | 'PLACE_LIMIT' | 'FILL_LIMIT' | 'CANCEL_LIMIT' | 'EXPIRE_LIMIT' | 'CLOSE' | 'REJECTED' | 'CIRCUIT_BREAKER';
  detail: string;
  notionalUsd?: number;
  price?: number;
  feeUsd?: number;
}

export interface VibePaperRiskConfig {
  startingCapitalUsd: number;
  defaultTimeframe: MarketInterval;
  riskPerTradePct: number;
  maxPositionPct: number;
  maxTotalExposurePct: number;
  maxDailyLossPct: number;
  maxDrawdownPct: number;
  maxSimultaneousPositions: number;
  takerFeeBps: number;
  makerFeeBps: number;
  slippageBps: number;
  spreadBps: number;
  fundingRate8hBps: number;
}

export interface VibeEquityPoint {
  timestamp: number;
  equityUsd: number;
  drawdownPct: number;
}

export interface VibePaperLogEntry {
  id: string;
  timestamp: number;
  level: 'info' | 'warn' | 'error';
  message: string;
}

export interface VibeAlphaStrategyRule {
  alphaId: string;
  symbol: string;
  interval: MarketInterval;
  zEntryThreshold: number;
  direction: 'LONG' | 'SHORT' | 'BOTH';
  polarity?: 1 | -1;
  allocationPct?: number;
  stopLossPct: number;
  takeProfitPct: number;
  enabled: boolean;
}

interface VibePaperPersistedState {
  version: 1;
  namespace: AccountNamespace;
  status: VibeBotStatus;
  pauseReason: string | null;
  intervalMs: number;
  symbols: string[];
  risk: VibePaperRiskConfig;
  cashBalanceUsd: number;
  peakEquityUsd: number;
  positions: VibePaperPosition[];
  pendingOrders: VibePendingOrder[];
  trades: VibePaperTrade[];
  equityCurve: VibeEquityPoint[];
  strategies: StrategyRecord[];
  alphaRules: VibeAlphaStrategyRule[];
  backtests: BacktestResult[];
  validations: Record<string, FullValidationReport>;
  executionReports: VibeExecutionReport[];
  logs: VibePaperLogEntry[];
  lastTickAt: number | null;
  lastError: string | null;
  savedAt: number;
}

export interface VibePaperSummary {
  startingCapitalUsd: number;
  cashBalanceUsd: number;
  openNotionalUsd: number;
  unrealizedPnlUsd: number;
  realizedPnlUsd: number;
  totalFeesAndCostsUsd: number;
  totalEquityUsd: number;
  totalReturnPct: number;
  peakEquityUsd: number;
  currentDrawdownPct: number;
  dailyLossUsd: number;
  winRatePct: number;
  profitFactor: number | null;
  expectancyUsd: number | null;
  closedTradesCount: number;
  openPositionsCount: number;
  pendingOrdersCount: number;
}

export interface VibePaperPublicState extends VibePaperPersistedState {
  summary: VibePaperSummary;
}

const VIBE_STATE_FILE = path.join(DATA_DIR, 'vibe-paper-state.json');
const MAX_TRADES = 1000;
const MAX_BACKTESTS = 50;
const MAX_LOGS = 120;
const MAX_EQUITY_POINTS = 500;

const MAX_REPORTS = 150;
const MAX_PENDING_ORDERS = 50;

const DEFAULT_RISK: VibePaperRiskConfig = {
  startingCapitalUsd: 10_000,
  defaultTimeframe: '1h',
  riskPerTradePct: 1,
  maxPositionPct: 20,
  maxTotalExposurePct: 60,
  maxDailyLossPct: 5,
  maxDrawdownPct: 15,
  maxSimultaneousPositions: 4,
  takerFeeBps: 5,
  makerFeeBps: 2,
  slippageBps: 3,
  spreadBps: 2,
  fundingRate8hBps: 1,
};

const DEFAULT_ALPHA_RULES: VibeAlphaStrategyRule[] = [
  {
    alphaId: 'alpha101_006',
    symbol: 'BTCUSDT',
    interval: '1h',
    zEntryThreshold: 1.5,
    direction: 'BOTH',
    stopLossPct: 2,
    takeProfitPct: 4,
    enabled: false,
  },
  {
    alphaId: 'alpha101_012',
    symbol: 'ETHUSDT',
    interval: '1h',
    zEntryThreshold: 1.5,
    direction: 'BOTH',
    stopLossPct: 2,
    takeProfitPct: 3.5,
    enabled: false,
  },
  {
    alphaId: 'academic_strev',
    symbol: 'SOLUSDT',
    interval: '4h',
    zEntryThreshold: 1.6,
    direction: 'BOTH',
    stopLossPct: 2.5,
    takeProfitPct: 4.5,
    enabled: false,
  },
];

const DEFAULT_STRATEGIES: StrategyRecord[] = [
  {
    id: 'vibe_strat_ema_momentum',
    version: 1,
    status: 'VALIDATED',
    source: 'template',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    versions: [],
    explanation: {
      entryRationale: 'Captures directional momentum when fast EMA crosses above slow EMA with constructive RSI confirmation.',
      exitRationale: 'Exits on momentum reversal cross or fixed percentage stop-loss / take-profit guards.',
      marketRegime: 'Trending markets across liquid USD-M perpetuals and spot pairs.',
      majorRisks: ['Whipsaw losses during low-volatility sideways chop.', 'Slippage and fees eat small breakouts.'],
      weaknesses: ['Lags sharp V-shaped reversals.'],
    },
    config: {
      name: 'Vibe Alpha · EMA Momentum Cross',
      description: 'Trend-following EMA 20/50 crossover paired with RSI filter.',
      symbol: 'BTCUSDT',
      timeframe: '1h',
      direction: 'BOTH',
      marketType: 'perp',
      entryLong: {
        logic: 'AND',
        conditions: [
          {
            left: { kind: 'indicator', indicator: 'ema', period: 20 },
            operator: 'crosses_above',
            right: { kind: 'indicator', indicator: 'ema', period: 50 },
          },
          {
            left: { kind: 'indicator', indicator: 'rsi', period: 14 },
            operator: 'gt',
            right: { kind: 'constant', value: 50 },
          },
        ],
      },
      entryShort: {
        logic: 'AND',
        conditions: [
          {
            left: { kind: 'indicator', indicator: 'ema', period: 20 },
            operator: 'crosses_below',
            right: { kind: 'indicator', indicator: 'ema', period: 50 },
          },
          {
            left: { kind: 'indicator', indicator: 'rsi', period: 14 },
            operator: 'lt',
            right: { kind: 'constant', value: 50 },
          },
        ],
      },
      risk: {
        stopLossType: 'percent',
        stopLossValue: 2,
        takeProfitType: 'percent',
        takeProfitValue: 4,
        riskPerTradePct: 1,
        maxPositionPct: 20,
        maxHoldBars: 48,
      },
      fees: {
        makerBps: 2,
        takerBps: 5,
        slippageBps: 3,
        spreadBps: 2,
        fundingRate8hBps: 1,
      },
    },
  },
  {
    id: 'vibe_strat_bb_reversion',
    version: 1,
    status: 'DRAFT',
    source: 'template',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    versions: [],
    explanation: {
      entryRationale: 'Mean-reversion factor inspired by reversal alphas: enters long on oversold Bollinger lower-band tags.',
      exitRationale: 'Takes profit back at mean band or exits via strict stop-loss.',
      marketRegime: 'Range-bound / mean-reverting regimes.',
      majorRisks: ['Severe drawdowns during sustained breakdown trends.'],
      weaknesses: ['Requires regime awareness and strict stop-loss discipline.'],
    },
    config: {
      name: 'Vibe Alpha · RSI Bollinger Reversion',
      description: 'Mean-reversion long/short setup around Bollinger Bands and RSI extremes.',
      symbol: 'ETHUSDT',
      timeframe: '1h',
      direction: 'BOTH',
      marketType: 'perp',
      entryLong: {
        logic: 'AND',
        conditions: [
          {
            left: { kind: 'indicator', indicator: 'price' },
            operator: 'lt',
            right: { kind: 'indicator', indicator: 'bb_lower', period: 20, stdDev: 2 },
          },
          {
            left: { kind: 'indicator', indicator: 'rsi', period: 14 },
            operator: 'lt',
            right: { kind: 'constant', value: 32 },
          },
        ],
      },
      entryShort: {
        logic: 'AND',
        conditions: [
          {
            left: { kind: 'indicator', indicator: 'price' },
            operator: 'gt',
            right: { kind: 'indicator', indicator: 'bb_upper', period: 20, stdDev: 2 },
          },
          {
            left: { kind: 'indicator', indicator: 'rsi', period: 14 },
            operator: 'gt',
            right: { kind: 'constant', value: 68 },
          },
        ],
      },
      risk: {
        stopLossType: 'percent',
        stopLossValue: 1.8,
        takeProfitType: 'percent',
        takeProfitValue: 3.2,
        riskPerTradePct: 1,
        maxPositionPct: 15,
        maxHoldBars: 36,
      },
      fees: {
        makerBps: 2,
        takerBps: 5,
        slippageBps: 3,
        spreadBps: 2,
        fundingRate8hBps: 1,
      },
    },
  },
];

function clamp(n: unknown, fallback: number, min: number, max: number): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return fallback;
  return Math.max(min, Math.min(max, v));
}

function createEmptyState(): VibePaperPersistedState {
  const now = Date.now();
  return {
    version: 1,
    namespace: ACCOUNTS.vibe_trading.PAPER,
    status: 'stopped',
    pauseReason: null,
    intervalMs: 60_000,
    symbols: ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'],
    risk: { ...DEFAULT_RISK },
    cashBalanceUsd: DEFAULT_RISK.startingCapitalUsd,
    peakEquityUsd: DEFAULT_RISK.startingCapitalUsd,
    positions: [],
    pendingOrders: [],
    trades: [],
    equityCurve: [{ timestamp: now, equityUsd: DEFAULT_RISK.startingCapitalUsd, drawdownPct: 0 }],
    strategies: structuredClone(DEFAULT_STRATEGIES),
    alphaRules: structuredClone(DEFAULT_ALPHA_RULES),
    backtests: [],
    validations: {},
    executionReports: [],
    logs: [
      {
        id: `vlog_${now}`,
        timestamp: now,
        level: 'info',
        message: 'Vibe-Trading PAPER account initialized with $10,000 simulated capital (vibe-paper-default).',
      },
    ],
    lastTickAt: null,
    lastError: null,
    savedAt: now,
  };
}

/**
 * Independent server-side PAPER trading engine for Vibe-Trading.
 * Hard isolation: never reads LIVE credentials and never submits real orders.
 */
export class VibePaperStore {
  private state: VibePaperPersistedState;
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;

  constructor() {
    this.state = this.load();
  }

  private load(): VibePaperPersistedState {
    try {
      if (!fs.existsSync(VIBE_STATE_FILE)) return createEmptyState();
      const raw = JSON.parse(fs.readFileSync(VIBE_STATE_FILE, 'utf8')) as Partial<VibePaperPersistedState>;
      const base = createEmptyState();
      return {
        ...base,
        ...raw,
        namespace: ACCOUNTS.vibe_trading.PAPER,
        risk: { ...DEFAULT_RISK, ...(raw.risk ?? {}) },
        symbols: Array.isArray(raw.symbols) && raw.symbols.length > 0 ? raw.symbols : base.symbols,
        positions: Array.isArray(raw.positions) ? raw.positions : [],
        pendingOrders: Array.isArray(raw.pendingOrders) ? raw.pendingOrders.slice(0, MAX_PENDING_ORDERS) : [],
        trades: Array.isArray(raw.trades) ? raw.trades.slice(0, MAX_TRADES) : [],
        equityCurve: Array.isArray(raw.equityCurve) && raw.equityCurve.length > 0 ? raw.equityCurve : base.equityCurve,
        strategies: Array.isArray(raw.strategies) && raw.strategies.length > 0 ? raw.strategies : base.strategies,
        alphaRules: Array.isArray(raw.alphaRules) && raw.alphaRules.length > 0 ? raw.alphaRules : base.alphaRules,
        backtests: Array.isArray(raw.backtests) ? raw.backtests.slice(0, MAX_BACKTESTS) : [],
        validations: raw.validations && typeof raw.validations === 'object' ? raw.validations : {},
        executionReports: Array.isArray(raw.executionReports) ? raw.executionReports.slice(0, MAX_REPORTS) : [],
        logs: Array.isArray(raw.logs) ? raw.logs.slice(0, MAX_LOGS) : base.logs,
      };
    } catch {
      return createEmptyState();
    }
  }

  private save(): void {
    this.state.savedAt = Date.now();
    try {
      writeJsonAtomic(VIBE_STATE_FILE, this.state);
    } catch {
      // ignore disk write issues cleanly
    }
  }

  private log(level: VibePaperLogEntry['level'], message: string): void {
    this.state.logs = [
      { id: `vlog_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, timestamp: Date.now(), level, message },
      ...this.state.logs,
    ].slice(0, MAX_LOGS);
  }

  private recordExecution(report: Omit<VibeExecutionReport, 'id' | 'timestamp'>): void {
    this.state.executionReports = [
      {
        id: `vexec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timestamp: Date.now(),
        ...report,
      },
      ...this.state.executionReports,
    ].slice(0, MAX_REPORTS);
  }

  private computeSummary(): VibePaperSummary {
    const openNotionalUsd = this.state.positions.reduce((s, p) => s + p.notionalUsd, 0);
    const unrealizedPnlUsd = this.state.positions.reduce((s, p) => s + p.unrealizedPnlUsd, 0);
    const realizedPnlUsd = this.state.trades.reduce((s, t) => s + t.netPnlUsd, 0);
    const totalFeesAndCostsUsd = this.state.trades.reduce((s, t) => s + t.totalCostsUsd, 0);
    const totalEquityUsd = this.state.cashBalanceUsd + unrealizedPnlUsd;
    const peakEquityUsd = Math.max(this.state.peakEquityUsd, totalEquityUsd);
    const currentDrawdownPct =
      peakEquityUsd > 0 ? Math.max(0, ((peakEquityUsd - totalEquityUsd) / peakEquityUsd) * 100) : 0;
    const totalReturnPct =
      this.state.risk.startingCapitalUsd > 0
        ? ((totalEquityUsd - this.state.risk.startingCapitalUsd) / this.state.risk.startingCapitalUsd) * 100
        : 0;
    const todayIso = new Date().toISOString().slice(0, 10);
    const dailyLossUsd = this.state.trades
      .filter((t) => new Date(t.closedAt).toISOString().slice(0, 10) === todayIso)
      .reduce((s, t) => s + (t.netPnlUsd < 0 ? Math.abs(t.netPnlUsd) : 0), 0);
    const wins = this.state.trades.filter((t) => t.netPnlUsd > 0);
    const losses = this.state.trades.filter((t) => t.netPnlUsd <= 0);
    const winRatePct = this.state.trades.length > 0 ? (wins.length / this.state.trades.length) * 100 : 0;
    const grossWin = wins.reduce((s, t) => s + t.netPnlUsd, 0);
    const grossLoss = Math.abs(losses.reduce((s, t) => s + t.netPnlUsd, 0));
    const profitFactor = grossLoss > 1e-6 ? Number((grossWin / grossLoss).toFixed(3)) : null;
    const expectancyUsd =
      this.state.trades.length > 0 ? Number((realizedPnlUsd / this.state.trades.length).toFixed(4)) : null;

    return {
      startingCapitalUsd: this.state.risk.startingCapitalUsd,
      cashBalanceUsd: this.state.cashBalanceUsd,
      openNotionalUsd,
      unrealizedPnlUsd,
      realizedPnlUsd,
      totalFeesAndCostsUsd,
      totalEquityUsd,
      totalReturnPct,
      peakEquityUsd,
      currentDrawdownPct,
      dailyLossUsd,
      winRatePct,
      profitFactor,
      expectancyUsd,
      closedTradesCount: this.state.trades.length,
      openPositionsCount: this.state.positions.length,
      pendingOrdersCount: this.state.pendingOrders.filter((o) => o.status === 'PENDING').length,
    };
  }

  public getPerformanceReport() {
    const summary = this.computeSummary();
    const byDay = new Map<string, { netPnlUsd: number; trades: number; wins: number; losses: number }>();
    const asc = this.state.trades.slice().sort((a, b) => a.closedAt - b.closedAt);
    for (const t of asc) {
      const date = new Date(t.closedAt).toISOString().slice(0, 10);
      const cur = byDay.get(date) ?? { netPnlUsd: 0, trades: 0, wins: 0, losses: 0 };
      cur.netPnlUsd += t.netPnlUsd;
      cur.trades += 1;
      if (t.netPnlUsd > 0) cur.wins += 1;
      else cur.losses += 1;
      byDay.set(date, cur);
    }
    let cum = 0;
    const dailyPnl = Array.from(byDay.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, d]) => {
        cum += d.netPnlUsd;
        return {
          date,
          netPnlUsd: Number(d.netPnlUsd.toFixed(4)),
          trades: d.trades,
          wins: d.wins,
          losses: d.losses,
          cumulativePnlUsd: Number(cum.toFixed(4)),
          cumulativeRoiPct:
            this.state.risk.startingCapitalUsd > 0
              ? Number(((cum / this.state.risk.startingCapitalUsd) * 100).toFixed(4))
              : 0,
        };
      });
    const wins = this.state.trades.filter((t) => t.netPnlUsd > 0);
    const losses = this.state.trades.filter((t) => t.netPnlUsd <= 0);
    const totalVolumeUsd = this.state.trades.reduce((s, t) => s + t.notionalUsd, 0);
    const totalHoldMs = this.state.trades.reduce((s, t) => s + Math.max(0, t.closedAt - t.openedAt), 0);

    // Per-strategy attribution
    const attrMap = new Map<
      string,
      { strategyId: string; strategyName: string; trades: number; wins: number; netPnlUsd: number; costsUsd: number; openNotionalUsd: number }
    >();
    for (const t of this.state.trades) {
      const cur = attrMap.get(t.strategyId) ?? {
        strategyId: t.strategyId,
        strategyName: t.strategyName,
        trades: 0,
        wins: 0,
        netPnlUsd: 0,
        costsUsd: 0,
        openNotionalUsd: 0,
      };
      cur.trades++;
      if (t.netPnlUsd > 0) cur.wins++;
      cur.netPnlUsd += t.netPnlUsd;
      cur.costsUsd += t.totalCostsUsd;
      attrMap.set(t.strategyId, cur);
    }
    for (const p of this.state.positions) {
      const cur = attrMap.get(p.strategyId) ?? {
        strategyId: p.strategyId,
        strategyName: p.strategyName,
        trades: 0,
        wins: 0,
        netPnlUsd: 0,
        costsUsd: 0,
        openNotionalUsd: 0,
      };
      cur.openNotionalUsd += p.notionalUsd;
      attrMap.set(p.strategyId, cur);
    }
    const strategyAttribution = Array.from(attrMap.values()).map((a) => ({
      strategyId: a.strategyId,
      strategyName: a.strategyName,
      trades: a.trades,
      winRatePct: a.trades > 0 ? Number(((a.wins / a.trades) * 100).toFixed(2)) : 0,
      netPnlUsd: Number(a.netPnlUsd.toFixed(4)),
      costsUsd: Number(a.costsUsd.toFixed(4)),
      openNotionalUsd: Number(a.openNotionalUsd.toFixed(2)),
    }));

    return {
      namespace: this.state.namespace,
      summary,
      grossProfitUsd: Number(wins.reduce((s, t) => s + t.netPnlUsd, 0).toFixed(4)),
      grossLossUsd: Number(losses.reduce((s, t) => s + t.netPnlUsd, 0).toFixed(4)),
      avgWinUsd: wins.length > 0 ? Number((wins.reduce((s, t) => s + t.netPnlUsd, 0) / wins.length).toFixed(4)) : null,
      avgLossUsd:
        losses.length > 0 ? Number((losses.reduce((s, t) => s + t.netPnlUsd, 0) / losses.length).toFixed(4)) : null,
      totalVolumeUsd: Number(totalVolumeUsd.toFixed(2)),
      avgHoldMinutes:
        this.state.trades.length > 0 ? Number((totalHoldMs / this.state.trades.length / 60_000).toFixed(1)) : null,
      dailyPnl,
      strategyAttribution,
      equityCurve: this.state.equityCurve,
      executionReports: this.state.executionReports,
    };
  }

  public getPublicState(): VibePaperPublicState {
    return {
      ...this.state,
      summary: this.computeSummary(),
    };
  }

  private recordEquityPoint(): void {
    const summary = this.computeSummary();
    if (summary.totalEquityUsd > this.state.peakEquityUsd) {
      this.state.peakEquityUsd = summary.totalEquityUsd;
    }
    this.state.equityCurve = [
      ...this.state.equityCurve,
      {
        timestamp: Date.now(),
        equityUsd: Number(summary.totalEquityUsd.toFixed(4)),
        drawdownPct: Number(summary.currentDrawdownPct.toFixed(4)),
      },
    ].slice(-MAX_EQUITY_POINTS);
  }

  public startSchedulerIfRunning(): void {
    if (this.state.status === 'running') {
      this.log('info', 'Restart recovery: resumed autonomous Vibe-Trading PAPER scheduler from persisted state.');
      this.startTimer();
      this.save();
    }
  }

  private startTimer(): void {
    this.stopTimer();
    this.timer = setInterval(() => {
      if (this.state.status === 'running') {
        void this.runTick();
      }
    }, Math.max(15_000, this.state.intervalMs));
  }

  private stopTimer(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  public stopScheduler(): void {
    this.stopTimer();
  }

  public start(): VibePaperPublicState {
    this.state.status = 'running';
    this.state.pauseReason = null;
    this.state.lastError = null;
    this.log('info', 'Vibe-Trading PAPER bot started.');
    this.startTimer();
    this.save();
    return this.getPublicState();
  }

  public pause(reason = 'Paused manually.'): VibePaperPublicState {
    this.state.status = 'paused';
    this.state.pauseReason = reason;
    this.stopTimer();
    this.log('warn', `Vibe-Trading PAPER bot paused: ${reason}`);
    this.save();
    return this.getPublicState();
  }

  public resume(): VibePaperPublicState {
    if (this.state.status === 'emergency_stopped') {
      throw new Error('Clear emergency stop before resuming Vibe-Trading PAPER.');
    }
    this.state.status = 'running';
    this.state.pauseReason = null;
    this.log('info', 'Vibe-Trading PAPER bot resumed.');
    this.startTimer();
    this.save();
    return this.getPublicState();
  }

  public stop(): VibePaperPublicState {
    this.state.status = 'stopped';
    this.state.pauseReason = null;
    this.stopTimer();
    this.log('info', 'Vibe-Trading PAPER bot stopped.');
    this.save();
    return this.getPublicState();
  }

  public async emergencyStop(reason = 'Emergency stop triggered.'): Promise<VibePaperPublicState> {
    this.state.status = 'emergency_stopped';
    this.state.pauseReason = reason;
    this.stopTimer();
    // Attempt to mark and close all open simulated positions
    for (const pos of [...this.state.positions]) {
      try {
        await this.closePosition(pos.id, 'EMERGENCY_CLOSE');
      } catch {
        // leave position if market quote unavailable
      }
    }
    this.log('error', `EMERGENCY STOP: ${reason}`);
    this.save();
    return this.getPublicState();
  }

  public reset(): VibePaperPublicState {
    this.stopTimer();
    const preservedStrategies = this.state.strategies;
    const preservedBacktests = this.state.backtests;
    const preservedSymbols = this.state.symbols;
    this.state = createEmptyState();
    this.state.strategies = preservedStrategies;
    this.state.backtests = preservedBacktests;
    this.state.symbols = preservedSymbols;
    this.log('info', 'Vibe-Trading PAPER balances and trade history reset (strategies & backtests preserved).');
    this.save();
    return this.getPublicState();
  }

  public addSymbol(rawSymbol: string): string[] {
    const sym = normalizeSymbol(rawSymbol);
    if (!this.state.symbols.includes(sym)) {
      this.state.symbols = [...this.state.symbols, sym];
      this.log('info', `Added tracked market ${sym}.`);
      this.save();
    }
    return this.state.symbols;
  }

  public removeSymbol(rawSymbol: string): string[] {
    const sym = normalizeSymbol(rawSymbol);
    if (this.state.symbols.length <= 1) {
      throw new Error('At least one tracked symbol must remain.');
    }
    this.state.symbols = this.state.symbols.filter((s) => s !== sym);
    this.log('info', `Removed tracked market ${sym}.`);
    this.save();
    return this.state.symbols;
  }

  public setIntervalMs(ms: number): VibePaperPublicState {
    this.state.intervalMs = Math.max(15_000, Math.min(3_600_000, Math.round(Number(ms) || 60_000)));
    if (this.state.status === 'running') {
      this.startTimer();
    }
    this.save();
    return this.getPublicState();
  }

  public toggleAlphaRule(
    alphaId: string,
    enabled: boolean,
    symbol?: string,
    interval?: MarketInterval,
    opts?: { allocationPct?: number; polarity?: 1 | -1; stopLossPct?: number; takeProfitPct?: number; zEntryThreshold?: number }
  ): VibePaperPublicState {
    const existing = this.state.alphaRules.find((r) => r.alphaId === alphaId && (!symbol || r.symbol === symbol));
    if (existing) {
      existing.enabled = enabled;
      if (interval) existing.interval = interval;
      if (opts?.allocationPct !== undefined) existing.allocationPct = clamp(opts.allocationPct, 10, 1, 50);
      if (opts?.polarity !== undefined) existing.polarity = opts.polarity;
      if (opts?.stopLossPct !== undefined) existing.stopLossPct = clamp(opts.stopLossPct, 2, 0.5, 25);
      if (opts?.takeProfitPct !== undefined) existing.takeProfitPct = clamp(opts.takeProfitPct, 3.5, 0.5, 50);
      if (opts?.zEntryThreshold !== undefined) existing.zEntryThreshold = clamp(opts.zEntryThreshold, 1.5, 0.5, 4);
    } else if (symbol) {
      this.state.alphaRules.push({
        alphaId,
        symbol: normalizeSymbol(symbol),
        interval: interval ?? this.state.risk.defaultTimeframe,
        zEntryThreshold: opts?.zEntryThreshold ?? 1.5,
        direction: 'BOTH',
        polarity: opts?.polarity ?? 1,
        allocationPct: clamp(opts?.allocationPct ?? 10, 10, 1, 50),
        stopLossPct: opts?.stopLossPct ?? 2,
        takeProfitPct: opts?.takeProfitPct ?? 3.5,
        enabled,
      });
    } else {
      throw new Error(`Alpha rule '${alphaId}' not found.`);
    }
    this.log('info', `Alpha strategy rule ${alphaId} ${enabled ? 'enabled' : 'disabled'} for PAPER execution.`);
    this.save();
    return this.getPublicState();
  }

  public updateRiskConfig(patch: Partial<VibePaperRiskConfig>): VibePaperPublicState {
    const cur = this.state.risk;
    const validIntervals: MarketInterval[] = ['1m', '5m', '15m', '1h', '4h', '1d'];
    const nextTf =
      patch.defaultTimeframe && validIntervals.includes(patch.defaultTimeframe)
        ? patch.defaultTimeframe
        : cur.defaultTimeframe;
    this.state.risk = {
      startingCapitalUsd: clamp(patch.startingCapitalUsd, cur.startingCapitalUsd, 100, 10_000_000),
      defaultTimeframe: nextTf,
      riskPerTradePct: clamp(patch.riskPerTradePct, cur.riskPerTradePct, 0.1, 10),
      maxPositionPct: clamp(patch.maxPositionPct, cur.maxPositionPct, 1, 100),
      maxTotalExposurePct: clamp(patch.maxTotalExposurePct, cur.maxTotalExposurePct, 5, 200),
      maxDailyLossPct: clamp(patch.maxDailyLossPct, cur.maxDailyLossPct, 0.5, 50),
      maxDrawdownPct: clamp(patch.maxDrawdownPct, cur.maxDrawdownPct, 1, 80),
      maxSimultaneousPositions: Math.round(clamp(patch.maxSimultaneousPositions, cur.maxSimultaneousPositions, 1, 20)),
      takerFeeBps: clamp(patch.takerFeeBps, cur.takerFeeBps, 0, 100),
      makerFeeBps: clamp(patch.makerFeeBps, cur.makerFeeBps, 0, 100),
      slippageBps: clamp(patch.slippageBps, cur.slippageBps, 0, 100),
      spreadBps: clamp(patch.spreadBps, cur.spreadBps, 0, 100),
      fundingRate8hBps: clamp(patch.fundingRate8hBps, cur.fundingRate8hBps, -100, 100),
    };
    if (this.state.trades.length === 0 && this.state.positions.length === 0 && patch.startingCapitalUsd !== undefined) {
      this.state.cashBalanceUsd = this.state.risk.startingCapitalUsd;
      this.state.peakEquityUsd = this.state.risk.startingCapitalUsd;
    }
    this.save();
    return this.getPublicState();
  }

  public validateBacktest(
    backtestId: string,
    opts?: { nSimulations?: number; nBootstrap?: number; nWindows?: number }
  ): FullValidationReport {
    const bt = this.state.backtests.find((b) => b.id === backtestId);
    if (!bt) throw new Error('Backtest run not found.');
    const report = validateBacktestResult(bt, opts);
    this.state.validations[backtestId] = report;
    this.log('info', `Statistical validation completed for backtest ${backtestId} (Monte Carlo + Bootstrap + Walk-Forward).`);
    this.save();
    return report;
  }

  public saveStrategy(input: {
    config: StrategyConfig;
    explanation?: StrategyRecord['explanation'];
    source?: StrategyRecord['source'];
    originalPrompt?: string;
  }): StrategyRecord {
    const cleanConfig = validateStrategyConfig(input.config);
    const now = new Date().toISOString();
    const record: StrategyRecord = {
      id: `vibe_${crypto.randomUUID().slice(0, 8)}`,
      version: 1,
      status: 'DRAFT',
      source: input.source ?? 'manual',
      originalPrompt: input.originalPrompt,
      createdAt: now,
      updatedAt: now,
      versions: [],
      explanation: input.explanation ?? {
        entryRationale: 'Rule-based entry configured in Vibe-Trading.',
        exitRationale: 'Fixed stop-loss and take-profit risk exits.',
        marketRegime: 'Validate via out-of-sample backtest before enabling PAPER automation.',
        majorRisks: ['Fees, slippage, and funding erode thin edges.'],
        weaknesses: ['Unvalidated until tested out-of-sample.'],
      },
      config: cleanConfig,
    };
    this.state.strategies = [record, ...this.state.strategies];
    this.log('info', `Saved strategy "${cleanConfig.name}".`);
    this.save();
    return record;
  }

  public setStrategyStatus(id: string, status: StrategyRecord['status']): StrategyRecord {
    const rec = this.state.strategies.find((s) => s.id === id);
    if (!rec) throw new Error('Strategy not found.');
    rec.status = status;
    rec.updatedAt = new Date().toISOString();
    this.save();
    return rec;
  }

  public deleteStrategy(id: string): void {
    this.state.strategies = this.state.strategies.filter((s) => s.id !== id);
    this.save();
  }

  public async runBacktest(params: {
    strategyId?: string;
    config?: StrategyConfig;
    limit?: number;
    startingBalanceUsd?: number;
    useMakerFees?: boolean;
    includeFunding?: boolean;
  }): Promise<BacktestResult> {
    const strat = params.strategyId
      ? this.state.strategies.find((s) => s.id === params.strategyId)
      : undefined;
    const config = validateStrategyConfig(params.config ?? strat?.config);
    const limit = Math.max(120, Math.min(1000, Number(params.limit) || 450));
    const startingBalanceUsd = Math.max(
      100,
      Math.min(10_000_000, Number(params.startingBalanceUsd) || this.state.risk.startingCapitalUsd)
    );
    const klines = await fetchMarketKlines(config.symbol, config.timeframe, limit);
    const result = runBacktestOnCandles({
      strategyId: strat?.id,
      strategyName: strat?.config.name ?? config.name,
      config,
      candles: klines.candles,
      source: klines.source,
      validation: klines.validation,
      startingBalanceUsd,
      useMakerFees: Boolean(params.useMakerFees),
      includeFunding:
        params.includeFunding !== undefined ? Boolean(params.includeFunding) : config.marketType === 'perp',
    });
    this.state.backtests = [result, ...this.state.backtests].slice(0, MAX_BACKTESTS);
    if (strat) {
      strat.lastBacktestId = result.id;
      strat.lastBacktestSummary = result.metrics;
      strat.updatedAt = new Date().toISOString();
    }
    this.log(
      'info',
      `Backtest completed for ${config.name} on ${config.symbol} ${config.timeframe}: ${result.metrics.totalTrades} trades, net $${result.metrics.netProfitUsd.toFixed(2)}.`
    );
    this.save();
    return result;
  }

  public async openPosition(params: {
    symbol: string;
    interval: MarketInterval;
    side: 'LONG' | 'SHORT';
    notionalUsd: number;
    stopLossPct?: number;
    takeProfitPct?: number;
    marketType?: 'spot' | 'perp';
    strategyId?: string;
    strategyName?: string;
    source?: 'manual' | 'strategy';
  }): Promise<VibePaperPosition> {
    if (this.state.status === 'emergency_stopped') {
      throw new Error('Cannot open orders while emergency stop is active.');
    }
    const symbol = normalizeSymbol(params.symbol);
    const summary = this.computeSummary();
    if (this.state.positions.length >= this.state.risk.maxSimultaneousPositions) {
      throw new Error(
        `Max simultaneous positions limit reached (${this.state.risk.maxSimultaneousPositions}).`
      );
    }
    const notionalUsd = Number(params.notionalUsd);
    if (!Number.isFinite(notionalUsd) || notionalUsd < 10) {
      throw new Error('Order notional must be at least $10.');
    }
    const maxPosUsd = summary.totalEquityUsd * (this.state.risk.maxPositionPct / 100);
    if (notionalUsd > maxPosUsd) {
      throw new Error(
        `Order size $${notionalUsd.toFixed(2)} exceeds max position limit $${maxPosUsd.toFixed(2)} (${this.state.risk.maxPositionPct}%).`
      );
    }
    const maxExposureUsd = summary.totalEquityUsd * (this.state.risk.maxTotalExposurePct / 100);
    if (summary.openNotionalUsd + notionalUsd > maxExposureUsd) {
      throw new Error(
        `Total exposure would exceed ${this.state.risk.maxTotalExposurePct}% limit ($${maxExposureUsd.toFixed(2)}).`
      );
    }
    const maxDailyLossUsd = this.state.risk.startingCapitalUsd * (this.state.risk.maxDailyLossPct / 100);
    if (summary.dailyLossUsd >= maxDailyLossUsd) {
      throw new Error(`Daily loss circuit breaker triggered ($${summary.dailyLossUsd.toFixed(2)} / $${maxDailyLossUsd.toFixed(2)}).`);
    }

    const ticker = await fetchMarketTicker(symbol, true);
    const rawPrice = ticker.price;
    if (!Number.isFinite(rawPrice) || rawPrice <= 0) {
      throw new Error(`Invalid live market price returned for ${symbol}.`);
    }
    const slipRate = (this.state.risk.slippageBps + this.state.risk.spreadBps / 2) / 10_000;
    const entryPrice = params.side === 'LONG' ? rawPrice * (1 + slipRate) : rawPrice * (1 - slipRate);
    const quantity = notionalUsd / entryPrice;
    const entryFeeUsd = notionalUsd * (this.state.risk.takerFeeBps / 10_000);
    const entrySlippageUsd = notionalUsd * (this.state.risk.slippageBps / 10_000);
    const entrySpreadUsd = notionalUsd * (this.state.risk.spreadBps / 2 / 10_000);

    const slPct = Math.max(0.2, Math.min(25, Number(params.stopLossPct ?? 2)));
    const tpPct = Math.max(0.2, Math.min(50, Number(params.takeProfitPct ?? 4)));
    const stopLossPrice =
      params.side === 'LONG' ? entryPrice * (1 - slPct / 100) : entryPrice * (1 + slPct / 100);
    const takeProfitPrice =
      params.side === 'LONG' ? entryPrice * (1 + tpPct / 100) : entryPrice * (1 - tpPct / 100);

    const pos: VibePaperPosition = {
      id: `vpos_${crypto.randomUUID().slice(0, 8)}`,
      namespace: ACCOUNTS.vibe_trading.PAPER,
      strategyId: params.strategyId ?? 'manual_vibe',
      strategyName: params.strategyName ?? 'Manual Vibe-Trading Order',
      symbol,
      interval: params.interval,
      side: params.side,
      marketType: params.marketType ?? 'perp',
      quantity,
      entryRawPrice: rawPrice,
      entryPrice,
      currentPrice: rawPrice,
      notionalUsd,
      entryFeeUsd,
      entrySlippageUsd,
      entrySpreadUsd,
      stopLossPrice,
      takeProfitPrice,
      unrealizedPnlUsd: -entryFeeUsd - entrySlippageUsd - entrySpreadUsd,
      unrealizedPnlPct: ((-entryFeeUsd - entrySlippageUsd - entrySpreadUsd) / notionalUsd) * 100,
      openedAt: Date.now(),
      source: params.source ?? 'manual',
    };

    this.state.cashBalanceUsd -= entryFeeUsd;
    this.state.positions = [pos, ...this.state.positions];
    this.recordEquityPoint();
    this.recordExecution({
      symbol: pos.symbol,
      action: 'OPEN_MARKET',
      detail: `Opened PAPER ${pos.side} ${pos.symbol} via ${pos.strategyName}.`,
      notionalUsd,
      price: entryPrice,
      feeUsd: entryFeeUsd,
    });
    this.log(
      'info',
      `Opened PAPER ${pos.side} ${pos.symbol} ($${notionalUsd.toFixed(2)}) @ ${entryPrice.toFixed(2)} (fee $${entryFeeUsd.toFixed(2)}).`
    );
    this.save();
    return pos;
  }

  public placeLimitOrder(params: {
    symbol: string;
    interval: MarketInterval;
    side: 'LONG' | 'SHORT';
    limitPrice: number;
    notionalUsd: number;
    stopLossPct?: number;
    takeProfitPct?: number;
    marketType?: 'spot' | 'perp';
    ttlHours?: number;
    strategyId?: string;
    strategyName?: string;
  }): VibePendingOrder {
    if (this.state.status === 'emergency_stopped') {
      throw new Error('Cannot place orders while emergency stop is active.');
    }
    const symbol = normalizeSymbol(params.symbol);
    const limitPrice = Number(params.limitPrice);
    if (!Number.isFinite(limitPrice) || limitPrice <= 0) {
      throw new Error('Limit price must be a positive number.');
    }
    const notionalUsd = Number(params.notionalUsd);
    if (!Number.isFinite(notionalUsd) || notionalUsd < 10) {
      throw new Error('Order notional must be at least $10.');
    }
    const summary = this.computeSummary();
    const maxPosUsd = summary.totalEquityUsd * (this.state.risk.maxPositionPct / 100);
    if (notionalUsd > maxPosUsd) {
      throw new Error(`Order size $${notionalUsd.toFixed(2)} exceeds max position limit $${maxPosUsd.toFixed(2)}.`);
    }
    const ttlMs = Math.max(5 * 60_000, Math.min(168 * 3_600_000, (Number(params.ttlHours) || 24) * 3_600_000));
    const order: VibePendingOrder = {
      id: `vord_${crypto.randomUUID().slice(0, 8)}`,
      namespace: ACCOUNTS.vibe_trading.PAPER,
      symbol,
      interval: params.interval,
      side: params.side,
      marketType: params.marketType ?? 'perp',
      orderType: 'LIMIT',
      limitPrice,
      notionalUsd,
      stopLossPct: Math.max(0.2, Math.min(25, Number(params.stopLossPct ?? 2))),
      takeProfitPct: Math.max(0.2, Math.min(50, Number(params.takeProfitPct ?? 4))),
      strategyId: params.strategyId ?? 'manual_limit',
      strategyName: params.strategyName ?? 'Manual Limit Order',
      createdAt: Date.now(),
      expiresAt: Date.now() + ttlMs,
      status: 'PENDING',
      source: 'manual',
    };
    this.state.pendingOrders = [order, ...this.state.pendingOrders].slice(0, MAX_PENDING_ORDERS);
    this.recordExecution({
      symbol,
      action: 'PLACE_LIMIT',
      detail: `Placed simulated ${order.side} LIMIT @ ${limitPrice.toFixed(4)} ($${notionalUsd.toFixed(2)}).`,
      notionalUsd,
      price: limitPrice,
    });
    this.log('info', `Placed pending PAPER LIMIT ${order.side} ${symbol} @ ${limitPrice.toFixed(4)}.`);
    this.save();
    return order;
  }

  public cancelLimitOrder(id: string): VibePendingOrder {
    const order = this.state.pendingOrders.find((o) => o.id === id);
    if (!order || order.status !== 'PENDING') throw new Error('Pending order not found.');
    order.status = 'CANCELLED';
    this.recordExecution({
      symbol: order.symbol,
      action: 'CANCEL_LIMIT',
      detail: `Cancelled pending LIMIT order ${order.id}.`,
      notionalUsd: order.notionalUsd,
      price: order.limitPrice,
    });
    this.save();
    return order;
  }

  private fillPendingOrderAtPrice(order: VibePendingOrder, fillPrice: number): VibePaperPosition {
    const entryFeeUsd = order.notionalUsd * (this.state.risk.makerFeeBps / 10_000);
    const quantity = order.notionalUsd / fillPrice;
    const stopLossPrice =
      order.side === 'LONG'
        ? fillPrice * (1 - order.stopLossPct / 100)
        : fillPrice * (1 + order.stopLossPct / 100);
    const takeProfitPrice =
      order.side === 'LONG'
        ? fillPrice * (1 + order.takeProfitPct / 100)
        : fillPrice * (1 - order.takeProfitPct / 100);
    const pos: VibePaperPosition = {
      id: `vpos_${crypto.randomUUID().slice(0, 8)}`,
      namespace: ACCOUNTS.vibe_trading.PAPER,
      strategyId: order.strategyId,
      strategyName: order.strategyName,
      symbol: order.symbol,
      interval: order.interval,
      side: order.side,
      marketType: order.marketType,
      quantity,
      entryRawPrice: fillPrice,
      entryPrice: fillPrice,
      currentPrice: fillPrice,
      notionalUsd: order.notionalUsd,
      entryFeeUsd,
      entrySlippageUsd: 0,
      entrySpreadUsd: 0,
      stopLossPrice,
      takeProfitPrice,
      unrealizedPnlUsd: -entryFeeUsd,
      unrealizedPnlPct: (-entryFeeUsd / order.notionalUsd) * 100,
      openedAt: Date.now(),
      source: order.source,
    };
    order.status = 'FILLED';
    this.state.cashBalanceUsd -= entryFeeUsd;
    this.state.positions = [pos, ...this.state.positions];
    this.recordExecution({
      symbol: order.symbol,
      action: 'FILL_LIMIT',
      detail: `Filled LIMIT ${order.side} ${order.symbol} @ ${fillPrice.toFixed(4)} (maker fee $${entryFeeUsd.toFixed(4)}).`,
      notionalUsd: order.notionalUsd,
      price: fillPrice,
      feeUsd: entryFeeUsd,
    });
    return pos;
  }

  public async closePosition(
    id: string,
    reason: VibePaperTrade['exitReason'] = 'MANUAL',
    overrideExitRawPrice?: number
  ): Promise<VibePaperTrade> {
    const idx = this.state.positions.findIndex((p) => p.id === id);
    if (idx === -1) throw new Error('PAPER position not found.');
    const pos = this.state.positions[idx];
    const tickerPrice =
      overrideExitRawPrice && overrideExitRawPrice > 0
        ? overrideExitRawPrice
        : (await fetchMarketTicker(pos.symbol, true)).price;

    const slipRate = (this.state.risk.slippageBps + this.state.risk.spreadBps / 2) / 10_000;
    const exitPrice = pos.side === 'LONG' ? tickerPrice * (1 - slipRate) : tickerPrice * (1 + slipRate);
    const exitNotionalUsd = pos.quantity * exitPrice;
    const grossPnlUsd =
      pos.side === 'LONG'
        ? (exitPrice - pos.entryPrice) * pos.quantity
        : (pos.entryPrice - exitPrice) * pos.quantity;
    const exitFeeUsd = exitNotionalUsd * (this.state.risk.takerFeeBps / 10_000);
    const exitSlippageUsd = exitNotionalUsd * (this.state.risk.slippageBps / 10_000);
    const exitSpreadUsd = exitNotionalUsd * (this.state.risk.spreadBps / 2 / 10_000);

    const hoursHeld = Math.max(0, (Date.now() - pos.openedAt) / 3_600_000);
    const fundingPeriods = pos.marketType === 'perp' ? Math.floor(hoursHeld / 8) : 0;
    const signedFundingRate =
      (this.state.risk.fundingRate8hBps / 10_000) * (pos.side === 'LONG' ? 1 : -1);
    const fundingUsd = fundingPeriods * pos.notionalUsd * signedFundingRate;

    const feesUsd = pos.entryFeeUsd + exitFeeUsd;
    const slippageUsd = pos.entrySlippageUsd + exitSlippageUsd;
    const spreadUsd = pos.entrySpreadUsd + exitSpreadUsd;
    const totalCostsUsd = feesUsd + slippageUsd + spreadUsd + fundingUsd;
    const netPnlUsd = grossPnlUsd - exitFeeUsd - fundingUsd;
    // Note: entryFeeUsd was already deducted from cash on open; entry/exit slippage are already baked into entryPrice/exitPrice.
    this.state.cashBalanceUsd += grossPnlUsd - exitFeeUsd - fundingUsd;

    const trade: VibePaperTrade = {
      id: `vtrd_${crypto.randomUUID().slice(0, 8)}`,
      namespace: ACCOUNTS.vibe_trading.PAPER,
      strategyId: pos.strategyId,
      strategyName: pos.strategyName,
      symbol: pos.symbol,
      interval: pos.interval,
      side: pos.side,
      marketType: pos.marketType,
      quantity: pos.quantity,
      entryPrice: pos.entryPrice,
      exitPrice,
      notionalUsd: pos.notionalUsd,
      grossPnlUsd,
      feesUsd,
      slippageUsd,
      spreadUsd,
      fundingUsd,
      totalCostsUsd,
      netPnlUsd: grossPnlUsd - feesUsd - fundingUsd,
      netPnlPct: pos.notionalUsd > 0 ? ((grossPnlUsd - feesUsd - fundingUsd) / pos.notionalUsd) * 100 : 0,
      exitReason: reason,
      openedAt: pos.openedAt,
      closedAt: Date.now(),
      source: pos.source,
    };

    void netPnlUsd;
    this.state.positions.splice(idx, 1);
    this.state.trades = [trade, ...this.state.trades].slice(0, MAX_TRADES);
    this.recordEquityPoint();
    this.recordExecution({
      symbol: trade.symbol,
      action: 'CLOSE',
      detail: `Closed ${trade.side} ${trade.symbol} (${reason}) net ${trade.netPnlUsd >= 0 ? '+' : ''}$${trade.netPnlUsd.toFixed(2)}.`,
      notionalUsd: trade.notionalUsd,
      price: exitPrice,
      feeUsd: exitFeeUsd,
    });
    this.log(
      'info',
      `Closed PAPER ${trade.side} ${trade.symbol} (${reason}) net ${trade.netPnlUsd >= 0 ? '+' : ''}$${trade.netPnlUsd.toFixed(2)}.`
    );
    this.save();
    return trade;
  }

  public async runTick(): Promise<{ actions: string[]; state: VibePaperPublicState }> {
    if (this.ticking) return { actions: ['Tick already in progress.'], state: this.getPublicState() };
    this.ticking = true;
    const actions: string[] = [];
    try {
      this.state.lastTickAt = Date.now();
      this.state.lastError = null;

      // 0) Evaluate pending simulated LIMIT orders against real live market prices
      for (const ord of this.state.pendingOrders) {
        if (ord.status !== 'PENDING') continue;
        if (Date.now() >= ord.expiresAt) {
          ord.status = 'EXPIRED';
          this.recordExecution({ symbol: ord.symbol, action: 'EXPIRE_LIMIT', detail: `Expired LIMIT ${ord.id}.`, price: ord.limitPrice });
          actions.push(`Expired pending LIMIT ${ord.symbol}`);
          continue;
        }
        try {
          const t = await fetchMarketTicker(ord.symbol, false);
          const crosses =
            (ord.side === 'LONG' && t.price <= ord.limitPrice) ||
            (ord.side === 'SHORT' && t.price >= ord.limitPrice);
          if (crosses && this.state.positions.length < this.state.risk.maxSimultaneousPositions) {
            this.fillPendingOrderAtPrice(ord, ord.limitPrice);
            actions.push(`Filled pending LIMIT ${ord.side} ${ord.symbol} @ ${ord.limitPrice}`);
          }
        } catch {
          // leave pending if quote fetch fails
        }
      }

      // 1) Mark-to-market open positions & enforce SL/TP gap execution
      for (const pos of [...this.state.positions]) {
        try {
          const ticker = await fetchMarketTicker(pos.symbol, false);
          const price = ticker.price;
          if (!Number.isFinite(price) || price <= 0) continue;
          pos.currentPrice = price;
          const rawGross =
            pos.side === 'LONG' ? (price - pos.entryPrice) * pos.quantity : (pos.entryPrice - price) * pos.quantity;
          pos.unrealizedPnlUsd = rawGross - pos.entryFeeUsd;
          pos.unrealizedPnlPct = pos.notionalUsd > 0 ? (pos.unrealizedPnlUsd / pos.notionalUsd) * 100 : 0;

          if (pos.side === 'LONG' && price <= pos.stopLossPrice) {
            const reason = price < pos.stopLossPrice * 0.997 ? 'STOP_LOSS_GAP' : 'STOP_LOSS';
            await this.closePosition(pos.id, reason, price);
            actions.push(`Closed LONG ${pos.symbol} via ${reason}`);
          } else if (pos.side === 'SHORT' && price >= pos.stopLossPrice) {
            const reason = price > pos.stopLossPrice * 1.003 ? 'STOP_LOSS_GAP' : 'STOP_LOSS';
            await this.closePosition(pos.id, reason, price);
            actions.push(`Closed SHORT ${pos.symbol} via ${reason}`);
          } else if (pos.side === 'LONG' && price >= pos.takeProfitPrice) {
            await this.closePosition(pos.id, 'TAKE_PROFIT', price);
            actions.push(`Closed LONG ${pos.symbol} via TAKE_PROFIT`);
          } else if (pos.side === 'SHORT' && price <= pos.takeProfitPrice) {
            await this.closePosition(pos.id, 'TAKE_PROFIT', price);
            actions.push(`Closed SHORT ${pos.symbol} via TAKE_PROFIT`);
          }
        } catch (err) {
          actions.push(`Price check skipped for ${pos.symbol}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }

      // 2) Check portfolio drawdown & daily loss circuit breakers
      const summary = this.computeSummary();
      if (summary.currentDrawdownPct >= this.state.risk.maxDrawdownPct) {
        this.recordExecution({
          symbol: 'PORTFOLIO',
          action: 'CIRCUIT_BREAKER',
          detail: `Max drawdown reached (${summary.currentDrawdownPct.toFixed(2)}% >= ${this.state.risk.maxDrawdownPct}%).`,
        });
        this.pause(
          `Max drawdown circuit breaker (${summary.currentDrawdownPct.toFixed(2)}% >= ${this.state.risk.maxDrawdownPct}%).`
        );
        actions.push('Circuit breaker paused PAPER trading (max drawdown).');
        return { actions, state: this.getPublicState() };
      }

      const maxDailyLossUsd = this.state.risk.startingCapitalUsd * (this.state.risk.maxDailyLossPct / 100);
      if (summary.dailyLossUsd >= maxDailyLossUsd) {
        this.recordExecution({
          symbol: 'PORTFOLIO',
          action: 'CIRCUIT_BREAKER',
          detail: `Daily loss limit reached ($${summary.dailyLossUsd.toFixed(2)} >= $${maxDailyLossUsd.toFixed(2)}).`,
        });
        this.pause(`Daily loss circuit breaker ($${summary.dailyLossUsd.toFixed(2)} / $${maxDailyLossUsd.toFixed(2)}).`);
        actions.push('Circuit breaker paused PAPER trading (daily loss limit).');
        return { actions, state: this.getPublicState() };
      }

      // 3) Evaluate active PAPER TRADING indicator strategies & enabled upstream Alpha Zoo rules
      if (this.state.status === 'running') {
        const activeStrats = this.state.strategies.filter((s) => s.status === 'PAPER TRADING');
        for (const strat of activeStrats) {
          if (this.state.positions.some((p) => p.strategyId === strat.id && p.symbol === strat.config.symbol)) {
            continue;
          }
          try {
            const klines = await fetchMarketKlines(strat.config.symbol, strat.config.timeframe, 180);
            const closedCandles = klines.candles.filter((c) => c.closed);
            if (closedCandles.length < 60) continue;
            const cache = new StrategySeriesCache(closedCandles);
            const lastIdx = closedCandles.length - 1;
            const sig = evaluateBarSignals(strat.config, cache, lastIdx, closedCandles[lastIdx].closeTime);
            if (sig.enterLong || sig.enterShort) {
              const side = sig.enterLong ? 'LONG' : 'SHORT';
              const targetNotional = Math.min(
                summary.totalEquityUsd * (strat.config.risk.maxPositionPct / 100),
                summary.totalEquityUsd * (this.state.risk.maxPositionPct / 100)
              );
              if (targetNotional >= 10) {
                await this.openPosition({
                  symbol: strat.config.symbol,
                  interval: strat.config.timeframe,
                  side,
                  notionalUsd: targetNotional,
                  stopLossPct:
                    strat.config.risk.stopLossType === 'percent' ? strat.config.risk.stopLossValue : 2,
                  takeProfitPct:
                    strat.config.risk.takeProfitType === 'percent' ? strat.config.risk.takeProfitValue : 4,
                  marketType: strat.config.marketType,
                  strategyId: strat.id,
                  strategyName: strat.config.name,
                  source: 'strategy',
                });
                actions.push(`Opened ${side} ${strat.config.symbol} via ${strat.config.name}`);
              }
            }
          } catch (err) {
            actions.push(`Strategy ${strat.config.name} error: ${err instanceof Error ? err.message : String(err)}`);
          }
        }

        const enabledAlphas = this.state.alphaRules.filter((r) => r.enabled);
        for (const rule of enabledAlphas) {
          const stratId = `alpha:${rule.alphaId}`;
          if (this.state.positions.some((p) => p.strategyId === stratId && p.symbol === rule.symbol)) {
            continue;
          }
          try {
            const klines = await fetchMarketKlines(rule.symbol, rule.interval, 300);
            const report = evaluateAlphaOnCandles(rule.alphaId, rule.symbol, rule.interval, klines.candles, 5);
            const rawZ = report.latestZScore;
            if (rawZ === null) continue;
            const z = rawZ * (rule.polarity ?? 1);
            const longTrig = (rule.direction === 'LONG' || rule.direction === 'BOTH') && z >= rule.zEntryThreshold;
            const shortTrig = (rule.direction === 'SHORT' || rule.direction === 'BOTH') && z <= -rule.zEntryThreshold;
            if (longTrig || shortTrig) {
              const side: 'LONG' | 'SHORT' = longTrig ? 'LONG' : 'SHORT';
              const allocCap = summary.totalEquityUsd * ((rule.allocationPct ?? this.state.risk.maxPositionPct) / 100);
              const riskNotional = (summary.totalEquityUsd * (this.state.risk.riskPerTradePct / 100)) / (rule.stopLossPct / 100);
              const capNotional = Math.min(allocCap, summary.totalEquityUsd * (this.state.risk.maxPositionPct / 100));
              const targetNotional = Math.min(riskNotional, capNotional);
              if (targetNotional >= 10) {
                await this.openPosition({
                  symbol: rule.symbol,
                  interval: rule.interval,
                  side,
                  notionalUsd: targetNotional,
                  stopLossPct: rule.stopLossPct,
                  takeProfitPct: rule.takeProfitPct,
                  marketType: 'perp',
                  strategyId: stratId,
                  strategyName: `Upstream ${rule.alphaId} (z=${z.toFixed(2)})`,
                  source: 'strategy',
                });
                actions.push(`Opened ${side} ${rule.symbol} via upstream ${rule.alphaId} (z=${z.toFixed(2)})`);
              }
            }
          } catch (err) {
            actions.push(`Alpha rule ${rule.alphaId} error: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      }

      this.recordEquityPoint();
      this.save();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.state.lastError = msg;
      this.log('error', `Tick error: ${msg}`);
      this.save();
    } finally {
      this.ticking = false;
    }
    return { actions, state: this.getPublicState() };
  }

  public async getMarketSnapshot(symbol: string, interval: MarketInterval) {
    const klines = await fetchMarketKlines(symbol, interval, 180);
    return buildIndicatorSnapshot(klines);
  }
}
