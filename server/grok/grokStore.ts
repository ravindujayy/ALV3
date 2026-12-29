import fs from 'node:fs';
import path from 'node:path';
import { fetchMarketKlines, fetchMarketTicker } from '../ai/marketData.ts';
import type { MarketInterval, OhlcvCandle } from '../../src/aiTypes.ts';
import { backupFileIfExists, DATA_DIR, writeJsonAtomic } from '../persistence.ts';
import { runGrokBacktest, type GrokBacktestReport } from './grokBacktester.ts';
import { DEFAULT_GROK_CRYPTO_SYMBOLS, validateCryptoSymbol } from './grokCryptoGuard.ts';
import {
  GROK_RULE_CATALOG,
  computeGrokSignals,
  getGrokRuleByStrategyId,
  type EpistemicCategory,
  type GrokExecutableStrategyId,
} from './grokRules.ts';

export interface GrokAccountNamespace {
  botId: 'grok_bot';
  mode: 'PAPER';
  accountId: 'grok-paper-default';
}

export const GROK_PAPER_NAMESPACE: GrokAccountNamespace = {
  botId: 'grok_bot',
  mode: 'PAPER',
  accountId: 'grok-paper-default',
};

export type GrokEngineStatus = 'running' | 'paused' | 'stopped' | 'emergency_stopped';

export interface GrokRiskConfig {
  startingCapitalUsd: number;
  maxPositionPct: number;
  maxTotalExposurePct: number;
  maxOpenPositions: number;
  maxDrawdownPct: number;
  dailyLossLimitUsd: number;
  takerFeeBps: number;
  slippageBps: number;
  spreadBps: number;
  defaultStopLossPct: number;
  defaultTakeProfitPct: number;
  dailyLossLimitPct?: number;
  duplicateCooldownMs?: number;
}

export interface GrokPosition {
  id: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  strategyId: GrokExecutableStrategyId | 'manual';
  entryPrice: number;
  currentPrice: number;
  qty: number;
  initialQty?: number;
  notionalUsd: number;
  entryCostUsd: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  partialTpPrice?: number | null;
  partialTaken?: boolean;
  peakPrice?: number;
  trailingActive?: boolean;
  trailingStopPct?: number | null;
  realizedPartialGrossUsd?: number;
  realizedPartialCostsUsd?: number;
  unrealizedPnlUsd: number;
  openedAt: number;
  note?: string;
  entryExplanation?: string;
  invalidationReason?: string;
}

export interface GrokTrade {
  id: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  strategyId: GrokExecutableStrategyId | 'manual';
  entryPrice: number;
  exitPrice: number;
  qty: number;
  notionalUsd: number;
  grossPnlUsd: number;
  totalCostsUsd: number;
  netPnlUsd: number;
  exitReason: 'MANUAL' | 'STOP_LOSS' | 'TAKE_PROFIT' | 'TRAILING_STOP' | 'EMERGENCY_STOP';
  partialTaken?: boolean;
  openedAt: number;
  closedAt: number;
  note?: string;
  entryExplanation?: string;
  invalidationReason?: string;
  reviewNote?: string;
  reviewedAt?: number;
}

export interface GrokEquityPoint {
  timestamp: number;
  equityUsd: number;
  drawdownPct: number;
}

export interface GrokEvidenceRecord {
  id: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  exitPrice: number | null;
  netPnlUsd: number | null;
  returnPct: number | null;
  holdMinutes: number | null;
  timestamp: string;
  sourceLabel: string;
  note?: string;
}

export interface GrokEvidenceSummary {
  count: number;
  closedCount: number;
  winRatePct: number | null;
  longCount: number;
  shortCount: number;
  longBiasPct: number | null;
  avgReturnPct: number | null;
  medianHoldMinutes: number | null;
  totalNetPnlUsd: number | null;
  topSymbols: Array<{ symbol: string; count: number; sharePct: number }>;
}

export interface GrokPersistedState {
  version: 1;
  namespace: GrokAccountNamespace;
  status: GrokEngineStatus;
  pauseReason: string | null;
  activeStrategyId: GrokExecutableStrategyId;
  symbols: string[];
  risk: GrokRiskConfig;
  cashBalanceUsd: number;
  peakEquityUsd: number;
  dailyLossDate: string;
  dailyLossUsd: number;
  lastTickAt: number | null;
  lastTickError: string | null;
  lastAutoSignalCandleBySymbol: Record<string, number>;
  positions: GrokPosition[];
  trades: GrokTrade[];
  equityCurve: GrokEquityPoint[];
  consumedHoldouts: string[];
  backtests: GrokBacktestReport[];
  evidence: GrokEvidenceRecord[];
  savedAt: number;
}

export interface GrokPortfolioSummary {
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
  maxDrawdownPct: number;
  dailyLossUsd: number;
  winRatePct: number;
  profitFactor: number | null;
  expectancyUsd: number;
  avgWinUsd: number;
  avgLossUsd: number;
  avgRewardRisk: number | null;
  maxConsecutiveLosses: number;
  closedTradesCount: number;
  openPositionsCount: number;
}

export interface GrokPublicState extends GrokPersistedState {
  summary: GrokPortfolioSummary;
  evidenceSummary: GrokEvidenceSummary;
  ruleCounts: Record<EpistemicCategory, number>;
}

export interface GrokOrderInput {
  symbol: string;
  side: 'LONG' | 'SHORT';
  notionalUsd: number;
  stopLossPct?: number;
  takeProfitPct?: number;
  partialTpPct?: number;
  trailingStopPct?: number;
  strategyId?: GrokExecutableStrategyId | 'manual';
  note?: string;
  entryExplanation?: string;
  invalidationReason?: string;
  executionMode?: 'ANALYSIS' | 'PAPER';
  allowDuplicate?: boolean;
  /** Internal flag for scheduler-originated PAPER entries. */
  automatic?: boolean;
}

export interface GrokEvidenceImportInput {
  symbol: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  exitPrice?: number | null;
  netPnlUsd?: number | null;
  returnPct?: number | null;
  holdMinutes?: number | null;
  timestamp?: string;
  sourceLabel?: string;
  note?: string;
}

export interface GrokBacktestRequest {
  strategyId: GrokExecutableStrategyId;
  symbol: string;
  interval: MarketInterval;
  candles?: OhlcvCandle[];
  limit?: number;
  positionPct?: number;
  stopLossPct?: number;
  takeProfitPct?: number;
  takerFeeBps?: number;
  slippageBps?: number;
  spreadBps?: number;
}

export interface GrokStoreOptions {
  filePath?: string;
  tickerFetcher?: (symbol: string) => Promise<{ price: number }>;
  klineFetcher?: (symbol: string, interval: MarketInterval, limit: number) => Promise<OhlcvCandle[]>;
}

const DEFAULT_RISK: GrokRiskConfig = {
  startingCapitalUsd: 10_000,
  maxPositionPct: 20,
  maxTotalExposurePct: 60,
  maxOpenPositions: 4,
  maxDrawdownPct: 12,
  dailyLossLimitUsd: 350,
  takerFeeBps: 6,
  slippageBps: 4,
  spreadBps: 2,
  defaultStopLossPct: 2.2,
  defaultTakeProfitPct: 4.5,
  dailyLossLimitPct: 3.5,
  duplicateCooldownMs: 30_000,
};

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function clamp(num: number, min: number, max: number): number {
  if (!Number.isFinite(num)) return min;
  return Math.max(min, Math.min(max, num));
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function createInitialState(): GrokPersistedState {
  const now = Date.now();
  return {
    version: 1,
    namespace: { ...GROK_PAPER_NAMESPACE },
    status: 'stopped',
    pauseReason: null,
    activeStrategyId: 'grok_atr_breakout',
    symbols: [...DEFAULT_GROK_CRYPTO_SYMBOLS],
    risk: { ...DEFAULT_RISK },
    cashBalanceUsd: DEFAULT_RISK.startingCapitalUsd,
    peakEquityUsd: DEFAULT_RISK.startingCapitalUsd,
    dailyLossDate: todayIso(),
    dailyLossUsd: 0,
    lastTickAt: null,
    lastTickError: null,
    lastAutoSignalCandleBySymbol: {},
    positions: [],
    trades: [],
    equityCurve: [
      {
        timestamp: now,
        equityUsd: DEFAULT_RISK.startingCapitalUsd,
        drawdownPct: 0,
      },
    ],
    consumedHoldouts: [],
    backtests: [],
    evidence: [],
    savedAt: now,
  };
}

export class GrokStore {
  private readonly filePath: string;
  private readonly tickerFetcher: (symbol: string) => Promise<{ price: number }>;
  private readonly klineFetcher: (symbol: string, interval: MarketInterval, limit: number) => Promise<OhlcvCandle[]>;
  private state: GrokPersistedState;

  constructor(options: GrokStoreOptions = {}) {
    this.filePath = options.filePath ?? path.join(DATA_DIR, 'grok-paper-state.json');
    this.tickerFetcher = options.tickerFetcher ?? (async (symbol: string) => {
      const t = await fetchMarketTicker(symbol);
      return { price: t.price };
    });
    this.klineFetcher = options.klineFetcher ?? (async (symbol: string, interval: MarketInterval, limit: number) => {
      const resp = await fetchMarketKlines(symbol, interval, limit);
      return resp.candles;
    });
    this.state = this.load();
  }

  private load(): GrokPersistedState {
    try {
      if (!fs.existsSync(this.filePath)) {
        return createInitialState();
      }
      const raw = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<GrokPersistedState>;
      const base = createInitialState();
      return {
        ...base,
        ...raw,
        lastAutoSignalCandleBySymbol: raw.lastAutoSignalCandleBySymbol && typeof raw.lastAutoSignalCandleBySymbol === 'object'
          ? raw.lastAutoSignalCandleBySymbol
          : {},
        // Move only the untouched legacy default to the new primary strategy.
        // Preserve any strategy the operator deliberately selected.
        activeStrategyId: raw.activeStrategyId === 'grok_trend_momentum' || raw.activeStrategyId === 'grok_atr_ema200' || !raw.activeStrategyId
          ? 'grok_atr_breakout'
          : raw.activeStrategyId,
        namespace: { ...GROK_PAPER_NAMESPACE },
        risk: { ...DEFAULT_RISK, ...(raw.risk ?? {}) },
        symbols: Array.isArray(raw.symbols) && raw.symbols.length > 0
          ? raw.symbols.filter((s) => typeof s === 'string' && validateCryptoSymbol(s).ok)
          : base.symbols,
        positions: Array.isArray(raw.positions) ? raw.positions : [],
        trades: Array.isArray(raw.trades) ? raw.trades : [],
        equityCurve: Array.isArray(raw.equityCurve) && raw.equityCurve.length > 0
          ? raw.equityCurve
          : base.equityCurve,
        consumedHoldouts: Array.isArray(raw.consumedHoldouts) ? raw.consumedHoldouts : [],
        backtests: Array.isArray(raw.backtests) ? raw.backtests : [],
        evidence: Array.isArray(raw.evidence) ? raw.evidence : [],
      };
    } catch {
      return createInitialState();
    }
  }

  private persist(): void {
    this.state.savedAt = Date.now();
    writeJsonAtomic(this.filePath, this.state);
  }

  private ensureDailyBucket(): void {
    const today = todayIso();
    if (this.state.dailyLossDate !== today) {
      this.state.dailyLossDate = today;
      this.state.dailyLossUsd = 0;
    }
  }

  private oneWayCostRate(): number {
    return (
      (this.state.risk.takerFeeBps +
        this.state.risk.slippageBps +
        this.state.risk.spreadBps * 0.5) /
      10_000
    );
  }

  private computeSummary(): GrokPortfolioSummary {
    const s = this.state;
    const openNotionalUsd = s.positions.reduce((sum, p) => sum + p.notionalUsd, 0);
    const unrealizedPnlUsd = s.positions.reduce((sum, p) => sum + p.unrealizedPnlUsd, 0);
    const realizedPnlUsd = s.trades.reduce((sum, t) => sum + t.netPnlUsd, 0);
    const closedCosts = s.trades.reduce((sum, t) => sum + t.totalCostsUsd, 0);
    const openCosts = s.positions.reduce((sum, p) => sum + p.entryCostUsd, 0);
    const totalFeesAndCostsUsd = closedCosts + openCosts;

    const totalEquityUsd = s.cashBalanceUsd + unrealizedPnlUsd;
    const peakEquityUsd = Math.max(s.peakEquityUsd, totalEquityUsd, s.risk.startingCapitalUsd);
    const currentDrawdownPct =
      peakEquityUsd > 0 ? Math.max(0, ((peakEquityUsd - totalEquityUsd) / peakEquityUsd) * 100) : 0;
    const maxDrawdownPct = Math.max(
      currentDrawdownPct,
      s.equityCurve.reduce((m, pt) => Math.max(m, pt.drawdownPct), 0)
    );
    const totalReturnPct =
      s.risk.startingCapitalUsd > 0
        ? ((totalEquityUsd - s.risk.startingCapitalUsd) / s.risk.startingCapitalUsd) * 100
        : 0;

    const wins = s.trades.filter((t) => t.netPnlUsd > 0);
    const losses = s.trades.filter((t) => t.netPnlUsd < 0);
    const grossWin = wins.reduce((sum, t) => sum + t.netPnlUsd, 0);
    const grossLoss = Math.abs(losses.reduce((sum, t) => sum + t.netPnlUsd, 0));
    const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? null : 0;
    const avgWinUsd = wins.length > 0 ? grossWin / wins.length : 0;
    const avgLossUsd = losses.length > 0 ? grossLoss / losses.length : 0;
    const avgRewardRisk = avgLossUsd > 0 ? avgWinUsd / avgLossUsd : null;
    const expectancyUsd = s.trades.length > 0 ? realizedPnlUsd / s.trades.length : 0;

    let maxConsecutiveLosses = 0;
    let streak = 0;
    for (let i = s.trades.length - 1; i >= 0; i--) {
      if (s.trades[i].netPnlUsd < 0) {
        streak++;
        if (streak > maxConsecutiveLosses) maxConsecutiveLosses = streak;
      } else {
        streak = 0;
      }
    }

    return {
      startingCapitalUsd: Number(s.risk.startingCapitalUsd.toFixed(2)),
      cashBalanceUsd: Number(s.cashBalanceUsd.toFixed(2)),
      openNotionalUsd: Number(openNotionalUsd.toFixed(2)),
      unrealizedPnlUsd: Number(unrealizedPnlUsd.toFixed(2)),
      realizedPnlUsd: Number(realizedPnlUsd.toFixed(2)),
      totalFeesAndCostsUsd: Number(totalFeesAndCostsUsd.toFixed(2)),
      totalEquityUsd: Number(totalEquityUsd.toFixed(2)),
      totalReturnPct: Number(totalReturnPct.toFixed(3)),
      peakEquityUsd: Number(peakEquityUsd.toFixed(2)),
      currentDrawdownPct: Number(currentDrawdownPct.toFixed(3)),
      maxDrawdownPct: Number(maxDrawdownPct.toFixed(3)),
      dailyLossUsd: Number(s.dailyLossUsd.toFixed(2)),
      winRatePct: s.trades.length > 0 ? Number(((wins.length / s.trades.length) * 100).toFixed(2)) : 0,
      profitFactor: profitFactor !== null ? Number(profitFactor.toFixed(3)) : null,
      expectancyUsd: Number(expectancyUsd.toFixed(2)),
      avgWinUsd: Number(avgWinUsd.toFixed(2)),
      avgLossUsd: Number(avgLossUsd.toFixed(2)),
      avgRewardRisk: avgRewardRisk !== null ? Number(avgRewardRisk.toFixed(3)) : null,
      maxConsecutiveLosses,
      closedTradesCount: s.trades.length,
      openPositionsCount: s.positions.length,
    };
  }

  private computeEvidenceSummary(): GrokEvidenceSummary {
    const records = this.state.evidence;
    if (records.length === 0) {
      return {
        count: 0,
        closedCount: 0,
        winRatePct: null,
        longCount: 0,
        shortCount: 0,
        longBiasPct: null,
        avgReturnPct: null,
        medianHoldMinutes: null,
        totalNetPnlUsd: null,
        topSymbols: [],
      };
    }

    const longCount = records.filter((r) => r.side === 'LONG').length;
    const shortCount = records.filter((r) => r.side === 'SHORT').length;
    const withPnl = records.filter((r) => r.netPnlUsd !== null && Number.isFinite(r.netPnlUsd));
    const withReturn = records.filter((r) => r.returnPct !== null && Number.isFinite(r.returnPct));
    const withHold = records
      .map((r) => r.holdMinutes)
      .filter((m): m is number => m !== null && Number.isFinite(m) && m >= 0);

    const wins = withPnl.filter((r) => (r.netPnlUsd ?? 0) > 0).length;
    const avgReturnPct =
      withReturn.length > 0
        ? withReturn.reduce((sum, r) => sum + (r.returnPct ?? 0), 0) / withReturn.length
        : null;
    const totalNetPnlUsd =
      withPnl.length > 0 ? withPnl.reduce((sum, r) => sum + (r.netPnlUsd ?? 0), 0) : null;

    const counts = new Map<string, number>();
    for (const r of records) {
      counts.set(r.symbol, (counts.get(r.symbol) ?? 0) + 1);
    }
    const topSymbols = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([symbol, count]) => ({
        symbol,
        count,
        sharePct: Number(((count / records.length) * 100).toFixed(1)),
      }));

    return {
      count: records.length,
      closedCount: withPnl.length,
      winRatePct: withPnl.length > 0 ? Number(((wins / withPnl.length) * 100).toFixed(1)) : null,
      longCount,
      shortCount,
      longBiasPct: Number(((longCount / records.length) * 100).toFixed(1)),
      avgReturnPct: avgReturnPct !== null ? Number(avgReturnPct.toFixed(3)) : null,
      medianHoldMinutes: (() => {
        const m = median(withHold);
        return m !== null ? Number(m.toFixed(1)) : null;
      })(),
      totalNetPnlUsd: totalNetPnlUsd !== null ? Number(totalNetPnlUsd.toFixed(2)) : null,
      topSymbols,
    };
  }

  private ruleCounts(): Record<EpistemicCategory, number> {
    const counts: Record<EpistemicCategory, number> = {
      VERIFIED: 0,
      INFERRED: 0,
      HYPOTHESIS: 0,
      UNAVAILABLE: 0,
    };
    for (const r of GROK_RULE_CATALOG) {
      counts[r.category] += 1;
    }
    return counts;
  }

  private recordEquityPoint(): void {
    const summary = this.computeSummary();
    if (summary.totalEquityUsd > this.state.peakEquityUsd) {
      this.state.peakEquityUsd = summary.totalEquityUsd;
    }
    const ddPct =
      this.state.peakEquityUsd > 0
        ? Math.max(0, ((this.state.peakEquityUsd - summary.totalEquityUsd) / this.state.peakEquityUsd) * 100)
        : 0;
    this.state.equityCurve.push({
      timestamp: Date.now(),
      equityUsd: Number(summary.totalEquityUsd.toFixed(2)),
      drawdownPct: Number(ddPct.toFixed(3)),
    });
    if (this.state.equityCurve.length > 500) {
      this.state.equityCurve = this.state.equityCurve.slice(-500);
    }
  }

  private finalizeClose(pos: GrokPosition, exitPrice: number, reason: GrokTrade['exitReason']): GrokTrade {
    this.ensureDailyBucket();
    const diff = pos.side === 'LONG' ? exitPrice - pos.entryPrice : pos.entryPrice - exitPrice;
    const legGross = diff * pos.qty;
    const legExitCost = pos.qty * exitPrice * this.oneWayCostRate();
    const priorGross = pos.realizedPartialGrossUsd ?? 0;
    const priorCosts = pos.realizedPartialCostsUsd ?? 0;
    const grossPnlUsd = priorGross + legGross;
    const totalCostsUsd = pos.entryCostUsd + priorCosts + legExitCost;
    const netPnlUsd = grossPnlUsd - totalCostsUsd;

    // Entry cost and any partial leg P&L/costs were already applied to cashBalanceUsd
    this.state.cashBalanceUsd += legGross - legExitCost;
    const legNet = legGross - legExitCost;
    if (legNet < 0) {
      this.state.dailyLossUsd += Math.abs(legNet);
    }

    const trade: GrokTrade = {
      id: `grok-tr-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      symbol: pos.symbol,
      side: pos.side,
      strategyId: pos.strategyId,
      entryPrice: pos.entryPrice,
      exitPrice,
      qty: pos.initialQty ?? pos.qty,
      notionalUsd: pos.notionalUsd,
      grossPnlUsd: Number(grossPnlUsd.toFixed(4)),
      totalCostsUsd: Number(totalCostsUsd.toFixed(4)),
      netPnlUsd: Number(netPnlUsd.toFixed(4)),
      exitReason: reason,
      partialTaken: Boolean(pos.partialTaken),
      openedAt: pos.openedAt,
      closedAt: Date.now(),
      note: pos.note,
      entryExplanation: pos.entryExplanation,
      invalidationReason: pos.invalidationReason,
    };

    this.state.positions = this.state.positions.filter((p) => p.id !== pos.id);
    this.state.trades.unshift(trade);
    if (this.state.trades.length > 500) {
      this.state.trades = this.state.trades.slice(0, 500);
    }
    this.recordEquityPoint();
    return trade;
  }

  private effectiveDailyLossLimitUsd(equityUsd: number): number {
    const pctCap =
      this.state.risk.dailyLossLimitPct !== undefined && this.state.risk.dailyLossLimitPct > 0
        ? (equityUsd * this.state.risk.dailyLossLimitPct) / 100
        : Infinity;
    return Math.min(this.state.risk.dailyLossLimitUsd, pctCap);
  }

  getPublicState(): GrokPublicState {
    return {
      ...this.state,
      summary: this.computeSummary(),
      evidenceSummary: this.computeEvidenceSummary(),
      ruleCounts: this.ruleCounts(),
    };
  }

  getStatus() {
    const summary = this.computeSummary();
    return {
      ok: true,
      namespace: { ...GROK_PAPER_NAMESPACE },
      status: this.state.status,
      mode: 'PAPER' as const,
      cryptoOnly: true,
      liveTradingEnabled: false,
      activeStrategyId: this.state.activeStrategyId,
      symbolsCount: this.state.symbols.length,
      ruleCounts: this.ruleCounts(),
      consumedHoldoutsCount: this.state.consumedHoldouts.length,
      backtestsCount: this.state.backtests.length,
      evidenceCount: this.state.evidence.length,
      lastTickAt: this.state.lastTickAt,
      lastTickError: this.state.lastTickError,
      summary,
    };
  }

  start(): GrokPublicState {
    if (this.state.status === 'emergency_stopped') {
      throw new Error('Grok Bot is emergency stopped. Reset or explicitly resume after clearing risk halt.');
    }
    this.state.status = 'running';
    this.state.pauseReason = null;
    this.persist();
    return this.getPublicState();
  }

  pause(reason?: string): GrokPublicState {
    this.state.status = 'paused';
    this.state.pauseReason = reason?.trim() || 'Paused manually by user.';
    this.persist();
    return this.getPublicState();
  }

  resume(): GrokPublicState {
    this.state.status = 'running';
    this.state.pauseReason = null;
    this.persist();
    return this.getPublicState();
  }

  stop(): GrokPublicState {
    this.state.status = 'stopped';
    this.state.pauseReason = null;
    this.persist();
    return this.getPublicState();
  }

  emergencyStop(reason = 'Grok Bot emergency stop triggered.'): GrokPublicState {
    for (const pos of [...this.state.positions]) {
      this.finalizeClose(pos, pos.currentPrice, 'EMERGENCY_STOP');
    }
    this.state.status = 'emergency_stopped';
    this.state.pauseReason = reason;
    this.persist();
    return this.getPublicState();
  }

  reset(): GrokPublicState {
    backupFileIfExists(this.filePath, 'reset');
    this.state = createInitialState();
    this.persist();
    return this.getPublicState();
  }

  setActiveStrategy(strategyId: GrokExecutableStrategyId): GrokPublicState {
    getGrokRuleByStrategyId(strategyId); // validates ID
    this.state.activeStrategyId = strategyId;
    this.persist();
    return this.getPublicState();
  }

  updateRisk(patch: Partial<GrokRiskConfig>): GrokPublicState {
    const r = this.state.risk;
    const next: GrokRiskConfig = {
      ...r,
      maxPositionPct: patch.maxPositionPct !== undefined ? clamp(Number(patch.maxPositionPct), 1, 50) : r.maxPositionPct,
      maxTotalExposurePct: patch.maxTotalExposurePct !== undefined ? clamp(Number(patch.maxTotalExposurePct), 5, 100) : r.maxTotalExposurePct,
      maxOpenPositions: patch.maxOpenPositions !== undefined ? Math.round(clamp(Number(patch.maxOpenPositions), 1, 12)) : r.maxOpenPositions,
      maxDrawdownPct: patch.maxDrawdownPct !== undefined ? clamp(Number(patch.maxDrawdownPct), 2, 50) : r.maxDrawdownPct,
      dailyLossLimitUsd: patch.dailyLossLimitUsd !== undefined ? clamp(Number(patch.dailyLossLimitUsd), 25, 10_000) : r.dailyLossLimitUsd,
      takerFeeBps: patch.takerFeeBps !== undefined ? clamp(Number(patch.takerFeeBps), 0, 50) : r.takerFeeBps,
      slippageBps: patch.slippageBps !== undefined ? clamp(Number(patch.slippageBps), 0, 50) : r.slippageBps,
      spreadBps: patch.spreadBps !== undefined ? clamp(Number(patch.spreadBps), 0, 50) : r.spreadBps,
      defaultStopLossPct: patch.defaultStopLossPct !== undefined ? clamp(Number(patch.defaultStopLossPct), 0.3, 25) : r.defaultStopLossPct,
      defaultTakeProfitPct: patch.defaultTakeProfitPct !== undefined ? clamp(Number(patch.defaultTakeProfitPct), 0.5, 50) : r.defaultTakeProfitPct,
      dailyLossLimitPct: patch.dailyLossLimitPct !== undefined ? clamp(Number(patch.dailyLossLimitPct), 0.5, 25) : r.dailyLossLimitPct,
      duplicateCooldownMs: patch.duplicateCooldownMs !== undefined ? Math.round(clamp(Number(patch.duplicateCooldownMs), 0, 3_600_000)) : r.duplicateCooldownMs,
    };
    this.state.risk = next;
    this.persist();
    return this.getPublicState();
  }

  addSymbol(rawSymbol: string): GrokPublicState {
    const check = validateCryptoSymbol(rawSymbol);
    if (!check.ok) {
      throw new Error(check.reason ?? 'Invalid cryptocurrency symbol.');
    }
    if (!this.state.symbols.includes(check.normalized)) {
      this.state.symbols.push(check.normalized);
      this.persist();
    }
    return this.getPublicState();
  }

  removeSymbol(rawSymbol: string): GrokPublicState {
    const normalized = rawSymbol.trim().toUpperCase().replace(/[-/_:\s]/g, '');
    this.state.symbols = this.state.symbols.filter((s) => s !== normalized);
    this.persist();
    return this.getPublicState();
  }

  async openManualOrder(input: GrokOrderInput): Promise<{ position: GrokPosition; state: GrokPublicState }> {
    this.ensureDailyBucket();
    if (input.executionMode === 'ANALYSIS') {
      throw new Error('ANALYSIS mode is read-only — order execution blocked.');
    }
    if (input.automatic && this.state.status !== 'running') {
      throw new Error('Automatic PAPER entry cancelled because Grok Bot is not running.');
    }
    if (this.state.status === 'emergency_stopped') {
      throw new Error('Cannot open PAPER orders while Grok Bot is emergency stopped.');
    }
    const check = validateCryptoSymbol(input.symbol);
    if (!check.ok) {
      throw new Error(check.reason ?? 'Rejected non-crypto symbol.');
    }
    if (input.side !== 'LONG' && input.side !== 'SHORT') {
      throw new Error('Order side must be LONG or SHORT.');
    }

    if (!input.allowDuplicate) {
      const openDup = this.state.positions.find(
        (p) => p.symbol === check.normalized && p.side === input.side
      );
      if (openDup) {
        throw new Error(`Duplicate order blocked: ${check.normalized} ${input.side} position is already open.`);
      }
      const cooldownMs = this.state.risk.duplicateCooldownMs ?? 30_000;
      if (cooldownMs > 0) {
        const now = Date.now();
        const recentDup = this.state.trades.find(
          (t) => t.symbol === check.normalized && t.side === input.side && now - t.closedAt < cooldownMs
        );
        if (recentDup) {
          throw new Error(
            `Duplicate order blocked: ${check.normalized} ${input.side} closed within cooldown (${Math.ceil(cooldownMs / 1000)}s).`
          );
        }
      }
    }

    const summary = this.computeSummary();
    if (summary.currentDrawdownPct >= this.state.risk.maxDrawdownPct) {
      this.state.status = 'paused';
      this.state.pauseReason = `Max drawdown limit (${this.state.risk.maxDrawdownPct}%) reached.`;
      this.persist();
      throw new Error(this.state.pauseReason);
    }
    const dailyCapUsd = this.effectiveDailyLossLimitUsd(summary.totalEquityUsd);
    if (this.state.dailyLossUsd >= dailyCapUsd) {
      this.state.status = 'paused';
      this.state.pauseReason = `Daily loss limit ($${dailyCapUsd.toFixed(2)}) reached.`;
      this.persist();
      throw new Error(this.state.pauseReason);
    }
    if (this.state.positions.length >= this.state.risk.maxOpenPositions) {
      throw new Error(`Max open positions cap (${this.state.risk.maxOpenPositions}) reached.`);
    }

    const notionalUsd = Number(input.notionalUsd);
    if (!Number.isFinite(notionalUsd) || notionalUsd < 10) {
      throw new Error('Minimum simulated order size is $10.');
    }
    const maxPerPos = summary.totalEquityUsd * (this.state.risk.maxPositionPct / 100);
    if (notionalUsd > maxPerPos + 1e-6) {
      throw new Error(
        `Order exceeds max position cap of ${this.state.risk.maxPositionPct}% ($${maxPerPos.toFixed(2)}).`
      );
    }
    const nextExposure = summary.openNotionalUsd + notionalUsd;
    const maxExposure = summary.totalEquityUsd * (this.state.risk.maxTotalExposurePct / 100);
    if (nextExposure > maxExposure + 1e-6) {
      throw new Error(
        `Order exceeds max total exposure cap of ${this.state.risk.maxTotalExposurePct}% ($${maxExposure.toFixed(2)}).`
      );
    }

    const ticker = await this.tickerFetcher(check.normalized);
    if (input.automatic && this.state.status !== 'running') {
      throw new Error('Automatic PAPER entry cancelled because Grok Bot was paused or stopped during price lookup.');
    }
    if (!Number.isFinite(ticker.price) || ticker.price <= 0) {
      throw new Error(`Unable to obtain valid market price for ${check.normalized}.`);
    }

    const slPct = clamp(Number(input.stopLossPct ?? this.state.risk.defaultStopLossPct), 0.3, 25);
    const tpPct = clamp(Number(input.takeProfitPct ?? this.state.risk.defaultTakeProfitPct), 0.5, 50);
    const partialPct =
      input.partialTpPct !== undefined && Number.isFinite(Number(input.partialTpPct)) && Number(input.partialTpPct) > 0
        ? clamp(Number(input.partialTpPct), 0.3, tpPct * 0.9)
        : null;
    const trailingStopPct =
      input.trailingStopPct !== undefined && Number.isFinite(Number(input.trailingStopPct)) && Number(input.trailingStopPct) > 0
        ? clamp(Number(input.trailingStopPct), 0.3, 15)
        : null;
    const entryPrice = ticker.price;
    const qty = notionalUsd / entryPrice;
    const entryCostUsd = notionalUsd * this.oneWayCostRate();

    this.state.cashBalanceUsd -= entryCostUsd;

    const pos: GrokPosition = {
      id: `grok-pos-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      symbol: check.normalized,
      side: input.side,
      strategyId: input.strategyId ?? 'manual',
      entryPrice,
      currentPrice: entryPrice,
      qty,
      initialQty: qty,
      notionalUsd: Number(notionalUsd.toFixed(2)),
      entryCostUsd: Number(entryCostUsd.toFixed(4)),
      stopLossPrice:
        input.side === 'LONG' ? entryPrice * (1 - slPct / 100) : entryPrice * (1 + slPct / 100),
      takeProfitPrice:
        input.side === 'LONG' ? entryPrice * (1 + tpPct / 100) : entryPrice * (1 - tpPct / 100),
      partialTpPrice:
        partialPct !== null
          ? input.side === 'LONG'
            ? entryPrice * (1 + partialPct / 100)
            : entryPrice * (1 - partialPct / 100)
          : null,
      partialTaken: false,
      peakPrice: entryPrice,
      trailingActive: false,
      trailingStopPct,
      realizedPartialGrossUsd: 0,
      realizedPartialCostsUsd: 0,
      unrealizedPnlUsd: 0,
      openedAt: Date.now(),
      note: input.note?.trim().slice(0, 180) || undefined,
      entryExplanation: input.entryExplanation?.trim().slice(0, 240) || undefined,
      invalidationReason: input.invalidationReason?.trim().slice(0, 180) || undefined,
    };

    this.state.positions.push(pos);
    this.recordEquityPoint();
    this.persist();
    return { position: pos, state: this.getPublicState() };
  }

  async closePosition(id: string): Promise<{ trade: GrokTrade; state: GrokPublicState }> {
    const pos = this.state.positions.find((p) => p.id === id);
    if (!pos) {
      throw new Error('Open Grok Bot position not found.');
    }
    let exitPrice = pos.currentPrice;
    try {
      const ticker = await this.tickerFetcher(pos.symbol);
      if (Number.isFinite(ticker.price) && ticker.price > 0) {
        exitPrice = ticker.price;
      }
    } catch {
      // Fall back to last known mark price if network lookup is transiently unavailable
    }
    const trade = this.finalizeClose(pos, exitPrice, 'MANUAL');
    this.persist();
    return { trade, state: this.getPublicState() };
  }

  private async evaluateAutomaticEntries(errors: string[]): Promise<number> {
    if (this.state.status !== 'running') return 0;
    let opened = 0;
    const strategyId = this.state.activeStrategyId;
    const rule = getGrokRuleByStrategyId(strategyId);
    const stopLossPct = rule.defaultStopLossPct ?? this.state.risk.defaultStopLossPct;
    const takeProfitPct = rule.defaultTakeProfitPct ?? this.state.risk.defaultTakeProfitPct;

    for (const symbol of this.state.symbols) {
      try {
        // Strategy-specific candle interval; 200-DMA needs at least 200 completed daily bars.
        const dailyMeanReversion = strategyId === 'grok_200dma_rsi10';
        const signalInterval: MarketInterval = dailyMeanReversion ? '1d' : '4h';
        const rawCandles = await this.klineFetcher(symbol, signalInterval, dailyMeanReversion ? 320 : 240);
        const candles = rawCandles.filter((c) => c.closed !== false);
        if (candles.length < (dailyMeanReversion ? 220 : 60)) continue;
        const latest = candles[candles.length - 1];
        // Do not trade a stale cached candle after an exchange/data outage.
        const staleAfterMs = dailyMeanReversion ? 24 * 60 * 60 * 1000 : 4 * 60 * 60 * 1000;
        if (!Number.isFinite(latest.closeTime) || Date.now() - latest.closeTime > staleAfterMs) continue;
        const candleKey = Number(latest.openTime);
        if (!Number.isFinite(candleKey) || candleKey <= 0) continue;
        if ((this.state.lastAutoSignalCandleBySymbol[symbol] ?? 0) >= candleKey) continue;

        // Abort if the user paused/stopped the bot while market data was loading.
        if (this.state.status !== 'running') break;

        // Persist the evaluation marker even when there is no signal, preventing repeat scans
        // after a process restart between scheduled ticks.
        this.state.lastAutoSignalCandleBySymbol[symbol] = candleKey;
        this.persist();
        const signals = computeGrokSignals(strategyId, candles);
        const side = signals[signals.length - 1];
        const existing = this.state.positions.find((p) => p.symbol === symbol);
        if (dailyMeanReversion && existing && existing.strategyId === strategyId) {
          const heldDays = Math.floor((Date.now() - existing.openedAt) / (24 * 60 * 60 * 1000));
          if (side === 'SHORT' || heldDays >= 10) {
            await this.closePosition(existing.id);
          }
          continue;
        }
        if (!side || (dailyMeanReversion && side === 'SHORT')) continue;

        // Never stack or reverse an existing position in the same pair automatically.
        if (this.state.positions.some((p) => p.symbol === symbol)) continue;

        const summary = this.computeSummary();
        const notionalUsd = Math.floor(summary.totalEquityUsd * (this.state.risk.maxPositionPct / 100) * 100) / 100;
        if (!Number.isFinite(notionalUsd) || notionalUsd < 10) continue;

        // Re-check immediately before execution so a pause/stop during evaluation wins.
        if (this.state.status !== 'running') break;

        await this.openManualOrder({
          symbol,
          side,
          notionalUsd,
          stopLossPct,
          takeProfitPct,
          strategyId,
          executionMode: 'PAPER',
          automatic: true,
          note: 'Automatic closed-candle strategy execution (PAPER).',
          entryExplanation: rule.summary,
          invalidationReason: `Closed 4h candle signal invalidated at the configured ${stopLossPct}% stop loss.`,
        });
        opened++;
      } catch (e) {
        errors.push(`${symbol}: automatic entry skipped — ${e instanceof Error ? e.message : 'signal evaluation failed'}`);
      }
    }
    return opened;
  }

  async tick(): Promise<{ updated: number; closed: number; opened: number; error: string | null; state: GrokPublicState }> {
    this.ensureDailyBucket();
    let updated = 0;
    let closed = 0;
    const errors: string[] = [];

    for (const pos of [...this.state.positions]) {
      try {
        const ticker = await this.tickerFetcher(pos.symbol);
        if (!Number.isFinite(ticker.price) || ticker.price <= 0) continue;
        pos.currentPrice = ticker.price;
        if (pos.side === 'LONG') {
          pos.peakPrice = Math.max(pos.peakPrice ?? pos.entryPrice, ticker.price);
        } else {
          pos.peakPrice = Math.min(pos.peakPrice ?? pos.entryPrice, ticker.price);
        }

        const diff = pos.side === 'LONG' ? ticker.price - pos.entryPrice : pos.entryPrice - ticker.price;
        pos.unrealizedPnlUsd = Number((diff * pos.qty).toFixed(4));
        updated++;

        if (pos.side === 'LONG') {
          if (ticker.price <= pos.stopLossPrice) {
            const reason: GrokTrade['exitReason'] = pos.trailingActive || pos.partialTaken ? 'TRAILING_STOP' : 'STOP_LOSS';
            this.finalizeClose(pos, pos.stopLossPrice, reason);
            closed++;
          } else if (ticker.price >= pos.takeProfitPrice) {
            this.finalizeClose(pos, pos.takeProfitPrice, 'TAKE_PROFIT');
            closed++;
          } else if (pos.partialTpPrice && !pos.partialTaken && ticker.price >= pos.partialTpPrice) {
            const sellQty = pos.qty * 0.5;
            const partGross = (pos.partialTpPrice - pos.entryPrice) * sellQty;
            const partCost = sellQty * pos.partialTpPrice * this.oneWayCostRate();
            pos.realizedPartialGrossUsd = (pos.realizedPartialGrossUsd ?? 0) + partGross;
            pos.realizedPartialCostsUsd = (pos.realizedPartialCostsUsd ?? 0) + partCost;
            this.state.cashBalanceUsd += partGross - partCost;
            pos.qty -= sellQty;
            pos.notionalUsd = Number((pos.qty * pos.entryPrice).toFixed(2));
            pos.partialTaken = true;
            pos.trailingActive = true;
            pos.stopLossPrice = Math.max(pos.stopLossPrice, pos.entryPrice * 1.0012);
            pos.unrealizedPnlUsd = Number(((ticker.price - pos.entryPrice) * pos.qty).toFixed(4));
          } else if (pos.trailingActive && pos.trailingStopPct && pos.peakPrice) {
            const trailStop = pos.peakPrice * (1 - pos.trailingStopPct / 100);
            pos.stopLossPrice = Math.max(pos.stopLossPrice, trailStop);
          }
        } else {
          if (ticker.price >= pos.stopLossPrice) {
            const reason: GrokTrade['exitReason'] = pos.trailingActive || pos.partialTaken ? 'TRAILING_STOP' : 'STOP_LOSS';
            this.finalizeClose(pos, pos.stopLossPrice, reason);
            closed++;
          } else if (ticker.price <= pos.takeProfitPrice) {
            this.finalizeClose(pos, pos.takeProfitPrice, 'TAKE_PROFIT');
            closed++;
          } else if (pos.partialTpPrice && !pos.partialTaken && ticker.price <= pos.partialTpPrice) {
            const sellQty = pos.qty * 0.5;
            const partGross = (pos.entryPrice - pos.partialTpPrice) * sellQty;
            const partCost = sellQty * pos.partialTpPrice * this.oneWayCostRate();
            pos.realizedPartialGrossUsd = (pos.realizedPartialGrossUsd ?? 0) + partGross;
            pos.realizedPartialCostsUsd = (pos.realizedPartialCostsUsd ?? 0) + partCost;
            this.state.cashBalanceUsd += partGross - partCost;
            pos.qty -= sellQty;
            pos.notionalUsd = Number((pos.qty * pos.entryPrice).toFixed(2));
            pos.partialTaken = true;
            pos.trailingActive = true;
            pos.stopLossPrice = Math.min(pos.stopLossPrice, pos.entryPrice * 0.9988);
            pos.unrealizedPnlUsd = Number(((pos.entryPrice - ticker.price) * pos.qty).toFixed(4));
          } else if (pos.trailingActive && pos.trailingStopPct && pos.peakPrice) {
            const trailStop = pos.peakPrice * (1 + pos.trailingStopPct / 100);
            pos.stopLossPrice = Math.min(pos.stopLossPrice, trailStop);
          }
        }
      } catch (e) {
        errors.push(`${pos.symbol}: ${e instanceof Error ? e.message : 'price fetch failed'}`);
      }
    }

    const autoOpened = await this.evaluateAutomaticEntries(errors);

    this.state.lastTickAt = Date.now();
    this.state.lastTickError = errors.length > 0 ? errors.join(' | ') : null;
    this.recordEquityPoint();

    const summary = this.computeSummary();
    const dailyCapUsd = this.effectiveDailyLossLimitUsd(summary.totalEquityUsd);
    if (this.state.status === 'running') {
      if (summary.currentDrawdownPct >= this.state.risk.maxDrawdownPct) {
        this.state.status = 'paused';
        this.state.pauseReason = `Auto-paused: drawdown ${summary.currentDrawdownPct.toFixed(2)}% reached cap ${this.state.risk.maxDrawdownPct}%.`;
      } else if (this.state.dailyLossUsd >= dailyCapUsd) {
        this.state.status = 'paused';
        this.state.pauseReason = `Auto-paused: daily loss $${this.state.dailyLossUsd.toFixed(2)} reached cap $${dailyCapUsd.toFixed(2)}.`;
      }
    }

    this.persist();
    return {
      updated,
      closed,
      opened: autoOpened,
      error: this.state.lastTickError,
      state: this.getPublicState(),
    };
  }

  addTradeReview(tradeId: string, reviewNote: string): GrokPublicState {
    const trade = this.state.trades.find((t) => t.id === tradeId);
    if (!trade) {
      throw new Error('Grok Bot trade record not found.');
    }
    const clean = String(reviewNote ?? '').trim().slice(0, 400);
    if (!clean) {
      throw new Error('Review note cannot be empty.');
    }
    trade.reviewNote = clean;
    trade.reviewedAt = Date.now();
    this.persist();
    return this.getPublicState();
  }

  async runBacktest(req: GrokBacktestRequest): Promise<{ report: GrokBacktestReport; state: GrokPublicState }> {
    const check = validateCryptoSymbol(req.symbol);
    if (!check.ok) {
      throw new Error(check.reason ?? 'Rejected non-crypto symbol for backtest.');
    }
    const limit = Math.round(clamp(Number(req.limit ?? 320), 120, 1000));
    const candles =
      Array.isArray(req.candles) && req.candles.length >= 100
        ? req.candles
        : await this.klineFetcher(check.normalized, req.interval, limit);

    const closed = candles.filter((c) => c.closed !== false);
    const valEnd = Math.floor(closed.length * 0.8);
    const holdCandles = closed.slice(valEnd);
    const rangeKey = `${check.normalized}:${req.interval}:${holdCandles[0]?.openTime ?? 0}-${holdCandles[holdCandles.length - 1]?.openTime ?? 0}`;
    const previouslyConsumed = this.state.consumedHoldouts.includes(rangeKey);

    const report = runGrokBacktest({
      strategyId: req.strategyId,
      symbol: check.normalized,
      interval: req.interval,
      candles,
      startingCapitalUsd: this.state.risk.startingCapitalUsd,
      positionPct: req.positionPct ?? this.state.risk.maxPositionPct,
      stopLossPct: req.stopLossPct,
      takeProfitPct: req.takeProfitPct,
      takerFeeBps: req.takerFeeBps ?? this.state.risk.takerFeeBps,
      slippageBps: req.slippageBps ?? this.state.risk.slippageBps,
      spreadBps: req.spreadBps ?? this.state.risk.spreadBps,
      holdoutPreviouslyConsumed: previouslyConsumed,
    });

    if (!previouslyConsumed) {
      this.state.consumedHoldouts.push(report.holdoutRangeKey);
      if (this.state.consumedHoldouts.length > 200) {
        this.state.consumedHoldouts = this.state.consumedHoldouts.slice(-200);
      }
    }

    this.state.backtests.unshift(report);
    if (this.state.backtests.length > 25) {
      this.state.backtests = this.state.backtests.slice(0, 25);
    }

    this.persist();
    return { report, state: this.getPublicState() };
  }

  importEvidence(records: GrokEvidenceImportInput[]): {
    importedCount: number;
    rejected: Array<{ index: number; symbol: string; reason: string }>;
    state: GrokPublicState;
  } {
    if (!Array.isArray(records) || records.length === 0) {
      throw new Error('Provide at least one crypto trade evidence record.');
    }
    if (records.length > 500) {
      throw new Error('Maximum 500 evidence records per import.');
    }

    let importedCount = 0;
    const rejected: Array<{ index: number; symbol: string; reason: string }> = [];

    records.forEach((raw, index) => {
      const check = validateCryptoSymbol(String(raw?.symbol ?? ''));
      if (!check.ok) {
        rejected.push({
          index,
          symbol: String(raw?.symbol ?? ''),
          reason: check.reason ?? 'Rejected non-crypto symbol.',
        });
        return;
      }

      const side = String(raw.side ?? '').trim().toUpperCase();
      if (side !== 'LONG' && side !== 'SHORT') {
        rejected.push({ index, symbol: check.normalized, reason: 'Side must be LONG or SHORT.' });
        return;
      }

      const entryPrice = Number(raw.entryPrice);
      if (!Number.isFinite(entryPrice) || entryPrice <= 0) {
        rejected.push({ index, symbol: check.normalized, reason: 'Entry price must be positive.' });
        return;
      }

      const exitPrice =
        raw.exitPrice !== undefined && raw.exitPrice !== null && raw.exitPrice !== ('' as unknown)
          ? Number(raw.exitPrice)
          : null;
      if (exitPrice !== null && (!Number.isFinite(exitPrice) || exitPrice <= 0)) {
        rejected.push({ index, symbol: check.normalized, reason: 'Exit price must be positive if provided.' });
        return;
      }

      let returnPct =
        raw.returnPct !== undefined && raw.returnPct !== null && raw.returnPct !== ('' as unknown)
          ? Number(raw.returnPct)
          : null;
      if (returnPct === null && exitPrice !== null) {
        returnPct =
          side === 'LONG'
            ? ((exitPrice - entryPrice) / entryPrice) * 100
            : ((entryPrice - exitPrice) / entryPrice) * 100;
      }

      const netPnlUsd =
        raw.netPnlUsd !== undefined && raw.netPnlUsd !== null && raw.netPnlUsd !== ('' as unknown)
          ? Number(raw.netPnlUsd)
          : null;
      const holdMinutes =
        raw.holdMinutes !== undefined && raw.holdMinutes !== null && raw.holdMinutes !== ('' as unknown)
          ? Number(raw.holdMinutes)
          : null;

      this.state.evidence.unshift({
        id: `grok-ev-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 6)}`,
        symbol: check.normalized,
        side,
        entryPrice,
        exitPrice,
        netPnlUsd: netPnlUsd !== null && Number.isFinite(netPnlUsd) ? Number(netPnlUsd.toFixed(4)) : null,
        returnPct: returnPct !== null && Number.isFinite(returnPct) ? Number(returnPct.toFixed(4)) : null,
        holdMinutes: holdMinutes !== null && Number.isFinite(holdMinutes) && holdMinutes >= 0 ? holdMinutes : null,
        timestamp:
          typeof raw.timestamp === 'string' && raw.timestamp.trim()
            ? raw.timestamp.trim()
            : new Date().toISOString(),
        sourceLabel:
          typeof raw.sourceLabel === 'string' && raw.sourceLabel.trim()
            ? raw.sourceLabel.trim().slice(0, 80)
            : 'user-import',
        note: typeof raw.note === 'string' && raw.note.trim() ? raw.note.trim().slice(0, 240) : undefined,
      });
      importedCount++;
    });

    if (this.state.evidence.length > 1000) {
      this.state.evidence = this.state.evidence.slice(0, 1000);
    }

    this.persist();
    return { importedCount, rejected, state: this.getPublicState() };
  }

  deleteEvidence(id: string): GrokPublicState {
    this.state.evidence = this.state.evidence.filter((e) => e.id !== id);
    this.persist();
    return this.getPublicState();
  }
}
