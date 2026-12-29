import {
  buildCryptoIndicatorFrame,
  computeRiskBasedPositionUsd,
  type MarketRegime8,
} from '../ai/cryptoContext.ts';
import { computeEMA, computeSMA } from '../ai/indicators.ts';
import {
  computeMakerLimitPrice,
  createDefaultMakerSimConfig,
  doesMakerTpFill,
  emptyMakerStats,
  finalizeMakerStats,
  simulateMakerOrderBar,
} from '../ai/adaptive/makerExecutionSim.ts';
import {
  analyzeCandleQuality,
  evaluateCandleFreshness,
  INTERVAL_MS,
  type CandleFreshness,
  type DataQualityReport,
} from '../research/dataQuality.ts';
import type { MarketInterval, OhlcvCandle } from '../../src/aiTypes.ts';
import type { MakerExecutionStats, PendingMakerOrder } from '../../src/scalpTypes.ts';

export type ValidationExecutionProfile = 'taker' | 'maker' | 'mixed';
export type ValidationSizingMode = 'FIXED_PCT' | 'RISK_PCT';
export type ValidationTrendFilter = 'NONE' | 'EMA50' | 'EMA200';
export type ValidationVolFilter = 'NONE' | 'EXPANSION_105' | 'EXPANSION_115' | 'EXCLUDE_HIGH_VOL';
export type ValidationEntryConfirm = 'CLOSE_BREAK' | 'HOLD_CONFIRM' | 'RETEST_HOLD';

export interface AtrChannelParams {
  label: string;
  atrPeriod: number;
  atrBasePeriod: number;
  atrExpansionMult: number;
  channelPeriod: number;
  entryConfirm: ValidationEntryConfirm;
  stopLossPct: number;
  takeProfitPct: number;
  trailingAtrMult: number; // 0 disables trailing stop
  maxHoldBars: number;
  sizingMode: ValidationSizingMode;
  positionPct: number;
  riskPerTradePct: number;
  trendFilter: ValidationTrendFilter;
  volFilter: ValidationVolFilter;
  allowLong: boolean;
  allowShort: boolean;
}

/**
 * Exact frozen original baseline parameters matching server/grok/grokRules.ts
 * (`grok_atr_breakout`) and server/grok/grokBacktester.ts.
 * Do NOT modify — experimental variants run separately.
 */
export const ORIGINAL_ATR_CHANNEL_BASELINE: AtrChannelParams = {
  label: 'ATR Channel Breakdown (Original Baseline)',
  atrPeriod: 14,
  atrBasePeriod: 30,
  atrExpansionMult: 1.05,
  channelPeriod: 20,
  entryConfirm: 'CLOSE_BREAK',
  stopLossPct: 2.5,
  takeProfitPct: 5.0,
  trailingAtrMult: 0,
  maxHoldBars: 48,
  sizingMode: 'FIXED_PCT',
  positionPct: 20,
  riskPerTradePct: 0.5,
  trendFilter: 'NONE',
  volFilter: 'EXPANSION_105',
  allowLong: true,
  allowShort: true,
};

export interface ExecutionCostProfileConfig {
  profile: ValidationExecutionProfile;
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

export const EXECUTION_PROFILE_PRESETS: Record<ValidationExecutionProfile, ExecutionCostProfileConfig> = {
  taker: {
    profile: 'taker',
    makerFeeBps: 2,
    takerFeeBps: 6,
    slippageBps: 4,
    spreadBps: 2,
    fundingRateBpsPer8h: 0,
    adverseSelectionBaseBps: 0,
    adverseSelectionSpikeBps: 0,
    entryOffsetBps: 0,
    queuePenetrationBps: 0,
    orderTtlBars: 0,
  },
  maker: {
    profile: 'maker',
    makerFeeBps: 2,
    takerFeeBps: 6,
    slippageBps: 3,
    spreadBps: 0,
    fundingRateBpsPer8h: 0,
    adverseSelectionBaseBps: 1.5,
    adverseSelectionSpikeBps: 3.0,
    entryOffsetBps: 1.5,
    queuePenetrationBps: 3.0,
    orderTtlBars: 3,
  },
  mixed: {
    profile: 'mixed',
    makerFeeBps: 2,
    takerFeeBps: 6,
    slippageBps: 3.5,
    spreadBps: 1.0,
    fundingRateBpsPer8h: 0,
    adverseSelectionBaseBps: 1.2,
    adverseSelectionSpikeBps: 2.5,
    entryOffsetBps: 1.0,
    queuePenetrationBps: 2.5,
    orderTtlBars: 2,
  },
};

export interface GrokValidationTrade {
  id: string;
  symbol: string;
  split: 'TRAIN' | 'VALIDATION' | 'HOLDOUT';
  side: 'LONG' | 'SHORT';
  regime: MarketRegime8;
  entryTime: number;
  exitTime: number;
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
  exitReason: 'STOP_LOSS' | 'TAKE_PROFIT' | 'TRAILING_STOP' | 'OPPOSITE_SIGNAL' | 'MAX_HOLD' | 'END_OF_SPLIT';
  barsHeld: number;
  holdingHours: number;
}

export interface GrokValidationMetrics {
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  grossPnlUsd: number;
  feesUsd: number;
  slippageAndSpreadUsd: number;
  adverseSelectionUsd: number;
  fundingCostUsd: number;
  totalCostsUsd: number;
  netPnlUsd: number;
  returnPct: number;
  avgWinUsd: number;
  avgLossUsd: number;
  expectancyUsd: number;
  profitFactor: number | null;
  maxDrawdownPct: number;
  sharpeRatio: number;
  sortinoRatio: number;
  avgHoldingBars: number;
  avgHoldingHours: number;
  costDragPctOfGross: number | null;
  insufficientSample: boolean;
}

export interface LookAheadCheckResult {
  passed: boolean;
  checkedIndices: number[];
  mismatches: number;
  note: string;
}

export interface GrokValidationRunReport {
  id: string;
  isBaseline: boolean;
  strategyLabel: string;
  symbol: string;
  interval: MarketInterval;
  params: AtrChannelParams;
  execution: ExecutionCostProfileConfig;
  dataAudit: {
    requestedCandles: number;
    actualCandles: number;
    shortfall: boolean;
    provider: string;
    completedOnly: boolean;
    quality: DataQualityReport;
    freshness: CandleFreshness;
  };
  startingCapitalUsd: number;
  overall: GrokValidationMetrics;
  splits: {
    train: GrokValidationMetrics & { bars: number; startIso: string; endIso: string };
    validation: GrokValidationMetrics & { bars: number; startIso: string; endIso: string };
    holdout: GrokValidationMetrics & { bars: number; startIso: string; endIso: string };
  };
  walkForward: Array<{
    fold: number;
    startIso: string;
    endIso: string;
    bars: number;
    trades: number;
    winRatePct: number;
    netPnlUsd: number;
    maxDrawdownPct: number;
    profitFactor: number | null;
    insufficientSample: boolean;
  }>;
  byRegime: Record<string, { trades: number; winRatePct: number; netPnlUsd: number; expectancyUsd: number; insufficientSample: boolean }>;
  byDirection: {
    long: { trades: number; winRatePct: number; netPnlUsd: number; expectancyUsd: number };
    short: { trades: number; winRatePct: number; netPnlUsd: number; expectancyUsd: number };
  };
  makerStats: MakerExecutionStats | null;
  overfittingDiagnostics: {
    trainVsOosReturnGapPct: number;
    trainVsOosSharpeGap: number;
    profitConcentrationWarning: boolean;
    sampleSizeWarning: boolean;
    flags: string[];
  };
  lookAheadCheck: LookAheadCheckResult;
  equityCurve: Array<{ timestamp: number; equityUsd: number; drawdownPct: number; split: 'TRAIN' | 'VALIDATION' | 'HOLDOUT' }>;
  trades: GrokValidationTrade[];
  ranAt: string;
}

export interface GrokValidationVariantRow {
  variantId: string;
  label: string;
  isBaseline: boolean;
  params: AtrChannelParams;
  overall: GrokValidationMetrics;
  trainNetPnlUsd: number;
  valNetPnlUsd: number;
  holdoutNetPnlUsd: number;
  holdoutTrades: number;
  holdoutProfitFactor: number | null;
  walkForwardPositiveFolds: number;
  walkForwardTotalFolds: number;
  makerFillRatePct: number | null;
  sampleFlag: 'ADEQUATE' | 'LOW_SAMPLE' | 'INSUFFICIENT_SAMPLE';
  overfitFlags: string[];
}

export interface GrokValidationSweepReport {
  symbol: string;
  interval: MarketInterval;
  requestedCandles: number;
  actualCandles: number;
  shortfall: boolean;
  provider: string;
  executionProfile: ValidationExecutionProfile;
  executionConfig: ExecutionCostProfileConfig;
  dataQuality: DataQualityReport;
  freshness: CandleFreshness;
  baselineReport: GrokValidationRunReport;
  variants: GrokValidationVariantRow[];
  parameterSensitivity: {
    testedNeighbors: number;
    positiveNeighbors: number;
    stabilityRatioPct: number;
    note: string;
  };
  lookAheadCheck: LookAheadCheckResult;
  ranAt: string;
}

function computeRollingAtr(candles: OhlcvCandle[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(candles.length).fill(null);
  if (candles.length < period + 1 || period < 1) return out;
  const trs: number[] = [];
  for (let i = 0; i < candles.length; i++) {
    if (i === 0) {
      trs.push(candles[i].high - candles[i].low);
    } else {
      const prevClose = candles[i - 1].close;
      trs.push(
        Math.max(
          candles[i].high - candles[i].low,
          Math.abs(candles[i].high - prevClose),
          Math.abs(candles[i].low - prevClose)
        )
      );
    }
  }
  let sum = 0;
  for (let i = 0; i < trs.length; i++) {
    sum += trs[i];
    if (i >= period) sum -= trs[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

/**
 * Strictly causal ATR Channel Breakdown signal generator.
 * Uses only bars <= i for signal at bar i.
 */
export function computeAtrChannelSignals(
  candles: OhlcvCandle[],
  params: AtrChannelParams,
  regimes?: MarketRegime8[]
): Array<'LONG' | 'SHORT' | null> {
  const n = candles.length;
  const signals: Array<'LONG' | 'SHORT' | null> = new Array(n).fill(null);
  const warmup = Math.max(
    params.channelPeriod + 2,
    params.atrPeriod + params.atrBasePeriod,
    params.trendFilter === 'EMA200' ? 200 : params.trendFilter === 'EMA50' ? 50 : 45
  );
  if (n <= warmup) return signals;

  const closes = candles.map((c) => c.close);
  const atr = computeRollingAtr(candles, params.atrPeriod);
  const atrBase = computeSMA(
    atr.map((v) => v ?? 0),
    params.atrBasePeriod
  );
  const ema50 = params.trendFilter === 'EMA50' ? computeEMA(closes, 50) : null;
  const ema200 = params.trendFilter === 'EMA200' ? computeEMA(closes, 200) : null;

  for (let i = Math.max(45, warmup); i < n; i++) {
    const curAtr = atr[i];
    const baseAtr = atrBase[i];
    if (curAtr === null || baseAtr === null || baseAtr <= 0) continue;

    // Volatility filter
    if (params.volFilter === 'EXPANSION_105' && curAtr < baseAtr * params.atrExpansionMult) continue;
    if (params.volFilter === 'EXPANSION_115' && curAtr < baseAtr * Math.max(1.15, params.atrExpansionMult)) continue;
    if (params.volFilter === 'EXCLUDE_HIGH_VOL' && regimes && regimes[i] === 'HIGH_VOL') continue;

    let priorHigh = -Infinity;
    let priorLow = Infinity;
    for (let j = i - params.channelPeriod; j < i; j++) {
      if (candles[j].high > priorHigh) priorHigh = candles[j].high;
      if (candles[j].low < priorLow) priorLow = candles[j].low;
    }

    let rawSig: 'LONG' | 'SHORT' | null = null;
    if (params.entryConfirm === 'CLOSE_BREAK') {
      if (closes[i] > priorHigh) rawSig = 'LONG';
      else if (closes[i] < priorLow) rawSig = 'SHORT';
    } else if (params.entryConfirm === 'HOLD_CONFIRM' && i > params.channelPeriod) {
      let prevHigh = -Infinity;
      let prevLow = Infinity;
      for (let j = i - 1 - params.channelPeriod; j < i - 1; j++) {
        if (candles[j].high > prevHigh) prevHigh = candles[j].high;
        if (candles[j].low < prevLow) prevLow = candles[j].low;
      }
      if (closes[i - 1] > prevHigh && closes[i] > prevHigh && closes[i] > candles[i].open) rawSig = 'LONG';
      else if (closes[i - 1] < prevLow && closes[i] < prevLow && closes[i] < candles[i].open) rawSig = 'SHORT';
    } else if (params.entryConfirm === 'RETEST_HOLD' && i > params.channelPeriod) {
      let prevHigh = -Infinity;
      let prevLow = Infinity;
      for (let j = i - 1 - params.channelPeriod; j < i - 1; j++) {
        if (candles[j].high > prevHigh) prevHigh = candles[j].high;
        if (candles[j].low < prevLow) prevLow = candles[j].low;
      }
      if (closes[i - 1] > prevHigh && candles[i].low <= prevHigh * 1.006 && closes[i] > prevHigh && closes[i] > candles[i].open) {
        rawSig = 'LONG';
      } else if (closes[i - 1] < prevLow && candles[i].high >= prevLow * 0.994 && closes[i] < prevLow && closes[i] < candles[i].open) {
        rawSig = 'SHORT';
      }
    }

    if (!rawSig) continue;

    // Trend filter
    if (ema50 && ema50[i] !== null) {
      if (rawSig === 'LONG' && closes[i] <= ema50[i]!) continue;
      if (rawSig === 'SHORT' && closes[i] >= ema50[i]!) continue;
    }
    if (ema200 && ema200[i] !== null) {
      if (rawSig === 'LONG' && closes[i] <= ema200[i]!) continue;
      if (rawSig === 'SHORT' && closes[i] >= ema200[i]!) continue;
    }

    if (rawSig === 'LONG' && !params.allowLong) continue;
    if (rawSig === 'SHORT' && !params.allowShort) continue;
    signals[i] = rawSig;
  }

  return signals;
}

/**
 * Verifies zero look-ahead bias by recomputing signals on truncated prefixes
 * and confirming exact equality with the full-series signal at each sampled index.
 */
export function verifyAtrChannelNoLookAhead(
  candles: OhlcvCandle[],
  params: AtrChannelParams,
  maxChecks = 10
): LookAheadCheckResult {
  const closed = candles.filter((c) => c.closed !== false);
  const full = computeAtrChannelSignals(closed, params);
  if (closed.length < 80) {
    return {
      passed: true,
      checkedIndices: [],
      mismatches: 0,
      note: 'Dataset too short for prefix truncation check (< 80 closed bars).',
    };
  }
  const start = Math.floor(closed.length * 0.4);
  const end = closed.length - 1;
  const step = Math.max(1, Math.floor((end - start) / maxChecks));
  const checkedIndices: number[] = [];
  let mismatches = 0;

  for (let idx = start; idx <= end && checkedIndices.length < maxChecks; idx += step) {
    const truncated = closed.slice(0, idx + 1);
    const truncSig = computeAtrChannelSignals(truncated, params)[idx];
    if (truncSig !== full[idx]) mismatches++;
    checkedIndices.push(idx);
  }

  return {
    passed: mismatches === 0,
    checkedIndices,
    mismatches,
    note:
      mismatches === 0
        ? `Verified strictly causal across ${checkedIndices.length} truncated prefix checks (0 mismatches).`
        : `Look-ahead leak detected: ${mismatches} mismatch(es) across ${checkedIndices.length} checks.`,
  };
}

function summarizeMetrics(
  trades: GrokValidationTrade[],
  startingCapitalUsd: number,
  equitySlice: Array<{ equityUsd: number; drawdownPct: number }>,
  interval: MarketInterval
): GrokValidationMetrics {
  const n = trades.length;
  const grossPnlUsd = trades.reduce((a, t) => a + t.grossPnlUsd, 0);
  const feesUsd = trades.reduce((a, t) => a + t.feesUsd, 0);
  const slippageAndSpreadUsd = trades.reduce((a, t) => a + t.slippageAndSpreadUsd, 0);
  const adverseSelectionUsd = trades.reduce((a, t) => a + t.adverseSelectionUsd, 0);
  const fundingCostUsd = trades.reduce((a, t) => a + t.fundingCostUsd, 0);
  const totalCostsUsd = trades.reduce((a, t) => a + t.totalCostsUsd, 0);
  const netPnlUsd = trades.reduce((a, t) => a + t.netPnlUsd, 0);

  const wins = trades.filter((t) => t.netPnlUsd > 0);
  const losses = trades.filter((t) => t.netPnlUsd < 0);
  const grossWin = wins.reduce((a, t) => a + t.netPnlUsd, 0);
  const grossLoss = Math.abs(losses.reduce((a, t) => a + t.netPnlUsd, 0));
  const avgWinUsd = wins.length > 0 ? grossWin / wins.length : 0;
  const avgLossUsd = losses.length > 0 ? grossLoss / losses.length : 0;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? null : 0;
  const maxDrawdownPct = equitySlice.reduce((m, p) => Math.max(m, p.drawdownPct), 0);

  const barsPerHours = (INTERVAL_MS[interval] ?? 3_600_000) / 3_600_000;
  const avgHoldingBars = n > 0 ? trades.reduce((a, t) => a + t.barsHeld, 0) / n : 0;
  const avgHoldingHours = avgHoldingBars * barsPerHours;

  let sharpeRatio = 0;
  let sortinoRatio = 0;
  if (n >= 2) {
    const rets = trades.map((t) => t.netPnlUsd / Math.max(1, startingCapitalUsd));
    const mean = rets.reduce((a, b) => a + b, 0) / n;
    const variance = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1);
    const std = Math.sqrt(variance);
    if (std > 1e-12) sharpeRatio = (mean / std) * Math.sqrt(n);
    const downDiffs = rets.filter((r) => r < 0).map((r) => r * r);
    const downDev = downDiffs.length > 0 ? Math.sqrt(downDiffs.reduce((a, b) => a + b, 0) / downDiffs.length) : 0;
    if (downDev > 1e-12) sortinoRatio = (mean / downDev) * Math.sqrt(n);
  }

  const costDragPctOfGross = grossPnlUsd > 0 ? Number(((totalCostsUsd / grossPnlUsd) * 100).toFixed(1)) : null;

  return {
    trades: n,
    wins: wins.length,
    losses: losses.length,
    winRatePct: n > 0 ? Number(((wins.length / n) * 100).toFixed(2)) : 0,
    grossPnlUsd: Number(grossPnlUsd.toFixed(4)),
    feesUsd: Number(feesUsd.toFixed(4)),
    slippageAndSpreadUsd: Number(slippageAndSpreadUsd.toFixed(4)),
    adverseSelectionUsd: Number(adverseSelectionUsd.toFixed(4)),
    fundingCostUsd: Number(fundingCostUsd.toFixed(4)),
    totalCostsUsd: Number(totalCostsUsd.toFixed(4)),
    netPnlUsd: Number(netPnlUsd.toFixed(4)),
    returnPct: Number(((netPnlUsd / Math.max(1, startingCapitalUsd)) * 100).toFixed(4)),
    avgWinUsd: Number(avgWinUsd.toFixed(2)),
    avgLossUsd: Number(avgLossUsd.toFixed(2)),
    expectancyUsd: n > 0 ? Number((netPnlUsd / n).toFixed(2)) : 0,
    profitFactor: profitFactor !== null ? Number(profitFactor.toFixed(3)) : null,
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(3)),
    sharpeRatio: Number(sharpeRatio.toFixed(3)),
    sortinoRatio: Number(sortinoRatio.toFixed(3)),
    avgHoldingBars: Number(avgHoldingBars.toFixed(2)),
    avgHoldingHours: Number(avgHoldingHours.toFixed(2)),
    costDragPctOfGross,
    insufficientSample: n < 20,
  };
}

function resolveExecutionConfig(
  profile: ValidationExecutionProfile,
  override?: Partial<ExecutionCostProfileConfig>
): ExecutionCostProfileConfig {
  const base = EXECUTION_PROFILE_PRESETS[profile];
  return {
    ...base,
    ...override,
    profile,
  };
}

/**
 * Runs a single causal, cost-adjusted, execution-profile-aware validation backtest
 * for ATR Channel Breakdown (or any variant thereof).
 */
export function runGrokAtrValidation(opts: {
  symbol: string;
  interval: MarketInterval;
  candles: OhlcvCandle[];
  requestedCandles?: number;
  provider?: string;
  params?: Partial<AtrChannelParams>;
  isBaseline?: boolean;
  executionProfile?: ValidationExecutionProfile;
  executionOverride?: Partial<ExecutionCostProfileConfig>;
  startingCapitalUsd?: number;
  nowMs?: number;
}): GrokValidationRunReport {
  const allClosed = opts.candles
    .filter((c) => c.closed !== false)
    .sort((a, b) => a.openTime - b.openTime);

  const requestedCandles = Math.max(100, opts.requestedCandles ?? allClosed.length);
  const closed = allClosed.length > requestedCandles ? allClosed.slice(-requestedCandles) : allClosed;
  if (closed.length < 100) {
    throw new Error(`Insufficient closed candles (${closed.length}). At least 100 closed candles required.`);
  }

  const params: AtrChannelParams = {
    ...ORIGINAL_ATR_CHANNEL_BASELINE,
    ...opts.params,
  };
  const isBaseline = Boolean(opts.isBaseline);
  const execution = resolveExecutionConfig(opts.executionProfile ?? 'taker', opts.executionOverride);
  const startingCapitalUsd = opts.startingCapitalUsd ?? 10_000;
  const provider = opts.provider ?? 'research-cache';
  const quality = analyzeCandleQuality(opts.symbol, opts.interval, closed, provider);
  const freshness = evaluateCandleFreshness(closed, opts.interval, opts.nowMs);

  const frame = buildCryptoIndicatorFrame(closed, 24);
  const signals = computeAtrChannelSignals(closed, params, frame.regimes);
  const intervalHours = (INTERVAL_MS[opts.interval] ?? 3_600_000) / 3_600_000;
  const fundingPerBarRate = (execution.fundingRateBpsPer8h / 10_000) * (intervalHours / 8);

  const makerCfg = createDefaultMakerSimConfig({
    enabled: execution.profile !== 'taker',
    entryOffsetBps: execution.entryOffsetBps,
    queuePenetrationBps: execution.queuePenetrationBps,
    orderTtlBars: Math.max(1, execution.orderTtlBars || 3),
    adverseSelectionBaseBps: execution.adverseSelectionBaseBps,
    adverseSelectionSpikeBps: execution.adverseSelectionSpikeBps,
    emergencyExitFeeBps: execution.takerFeeBps,
    emergencyExitSlippageBps: execution.slippageBps,
  });
  const makerStats = execution.profile !== 'taker' ? emptyMakerStats() : null;
  const fillRatios: number[] = [];
  const barsToFill: number[] = [];

  const trainEnd = Math.floor(closed.length * 0.6);
  const valEnd = Math.floor(closed.length * 0.8);
  const splitFor = (idx: number): 'TRAIN' | 'VALIDATION' | 'HOLDOUT' =>
    idx < trainEnd ? 'TRAIN' : idx < valEnd ? 'VALIDATION' : 'HOLDOUT';

  const takerFeeRate = execution.takerFeeBps / 10_000;
  const makerFeeRate = execution.makerFeeBps / 10_000;
  const takerSlipSpreadRate = (execution.slippageBps + execution.spreadBps * 0.5) / 10_000;

  let equity = startingCapitalUsd;
  let peak = startingCapitalUsd;
  const trades: GrokValidationTrade[] = [];
  const equityCurve: GrokValidationRunReport['equityCurve'] = [];

  interface ActivePos {
    side: 'LONG' | 'SHORT';
    split: 'TRAIN' | 'VALIDATION' | 'HOLDOUT';
    regime: MarketRegime8;
    entryIdx: number;
    entryTime: number;
    entryPrice: number;
    notionalUsd: number;
    qty: number;
    filledRatio: number;
    executionEntryType: 'TAKER' | 'MAKER_LIMIT' | 'MAKER_PARTIAL';
    entryFeeUsd: number;
    entrySlipSpreadUsd: number;
    adverseSelectionUsd: number;
    fundingAccruedUsd: number;
    slPrice: number;
    tpPrice: number;
  }

  let active: ActivePos | null = null;
  let pendingOrder: (PendingMakerOrder & { split: 'TRAIN' | 'VALIDATION' | 'HOLDOUT'; regime: MarketRegime8 }) | null = null;

  const closeActive = (
    exitPrice: number,
    exitTime: number,
    exitIdx: number,
    reason: GrokValidationTrade['exitReason'],
    isMakerExit: boolean
  ) => {
    if (!active) return;
    const rawDiff = active.side === 'LONG' ? exitPrice - active.entryPrice : active.entryPrice - exitPrice;
    const grossPnlUsd = rawDiff * active.qty;
    const exitNotional = active.qty * exitPrice;
    const exitFeeUsd = exitNotional * (isMakerExit ? makerFeeRate : takerFeeRate);
    const exitSlipSpreadUsd = isMakerExit ? 0 : exitNotional * takerSlipSpreadRate;
    const totalFeesUsd = active.entryFeeUsd + exitFeeUsd;
    const totalSlipSpreadUsd = active.entrySlipSpreadUsd + exitSlipSpreadUsd;
    const totalCostsUsd = totalFeesUsd + totalSlipSpreadUsd + active.adverseSelectionUsd + active.fundingAccruedUsd;
    const netPnlUsd = grossPnlUsd - totalCostsUsd;
    equity += netPnlUsd;
    if (equity > peak) peak = equity;

    const barsHeld = Math.max(1, exitIdx - active.entryIdx);
    if (makerStats) {
      if (isMakerExit) makerStats.makerTpExits += 1;
      else makerStats.emergencyTakerExits += 1;
    }

    trades.push({
      id: `gv-${trades.length + 1}`,
      symbol: opts.symbol.toUpperCase(),
      split: active.split,
      side: active.side,
      regime: active.regime,
      entryTime: active.entryTime,
      exitTime,
      entryPrice: Number(active.entryPrice.toFixed(6)),
      exitPrice: Number(exitPrice.toFixed(6)),
      notionalUsd: Number(active.notionalUsd.toFixed(2)),
      filledRatio: Number(active.filledRatio.toFixed(3)),
      executionEntryType: active.executionEntryType,
      executionExitType: isMakerExit ? 'MAKER_TP' : 'TAKER',
      grossPnlUsd: Number(grossPnlUsd.toFixed(4)),
      feesUsd: Number(totalFeesUsd.toFixed(4)),
      slippageAndSpreadUsd: Number(totalSlipSpreadUsd.toFixed(4)),
      adverseSelectionUsd: Number(active.adverseSelectionUsd.toFixed(4)),
      fundingCostUsd: Number(active.fundingAccruedUsd.toFixed(4)),
      totalCostsUsd: Number(totalCostsUsd.toFixed(4)),
      netPnlUsd: Number(netPnlUsd.toFixed(4)),
      exitReason: reason,
      barsHeld,
      holdingHours: Number((barsHeld * intervalHours).toFixed(2)),
    });
    active = null;
  };

  for (let i = 1; i < closed.length; i++) {
    const bar = closed[i];
    const barSplit = splitFor(i);
    const volRatio = frame.relVol[i] ?? 1.0;

    // 1. Accrue funding and manage existing position
    if (active) {
      active.fundingAccruedUsd += active.notionalUsd * fundingPerBarRate;
      const held = i - active.entryIdx;
      const atrNow = frame.atr14[i - 1] ?? 0;

      // Optional ATR trailing stop (strictly uses prior closed bar ATR)
      if (params.trailingAtrMult > 0 && atrNow > 0) {
        if (active.side === 'LONG') {
          const trailCandidate = closed[i - 1].close - atrNow * params.trailingAtrMult;
          if (trailCandidate > active.slPrice) active.slPrice = trailCandidate;
        } else {
          const trailCandidate = closed[i - 1].close + atrNow * params.trailingAtrMult;
          if (trailCandidate < active.slPrice) active.slPrice = trailCandidate;
        }
      }

      if (active.side === 'LONG') {
        if (bar.low <= active.slPrice) {
          const isTrail = params.trailingAtrMult > 0 && active.slPrice > active.entryPrice * (1 - params.stopLossPct / 100);
          closeActive(active.slPrice, bar.openTime, i, isTrail ? 'TRAILING_STOP' : 'STOP_LOSS', false);
        } else if (execution.profile === 'taker' ? bar.high >= active.tpPrice : doesMakerTpFill({ side: 'LONG', tpPrice: active.tpPrice, bar, volumeRatio: volRatio, cfg: makerCfg })) {
          closeActive(active.tpPrice, bar.openTime, i, 'TAKE_PROFIT', execution.profile !== 'taker');
        }
      } else {
        if (bar.high >= active.slPrice) {
          const isTrail = params.trailingAtrMult > 0 && active.slPrice < active.entryPrice * (1 + params.stopLossPct / 100);
          closeActive(active.slPrice, bar.openTime, i, isTrail ? 'TRAILING_STOP' : 'STOP_LOSS', false);
        } else if (execution.profile === 'taker' ? bar.low <= active.tpPrice : doesMakerTpFill({ side: 'SHORT', tpPrice: active.tpPrice, bar, volumeRatio: volRatio, cfg: makerCfg })) {
          closeActive(active.tpPrice, bar.openTime, i, 'TAKE_PROFIT', execution.profile !== 'taker');
        }
      }

      if (active && held >= params.maxHoldBars) {
        closeActive(bar.close, bar.openTime, i, 'MAX_HOLD', false);
      } else if (active && barSplit !== active.split) {
        closeActive(bar.open, bar.openTime, i, 'END_OF_SPLIT', false);
      } else if (active && signals[i - 1] && signals[i - 1] !== active.side) {
        closeActive(bar.open, bar.openTime, i, 'OPPOSITE_SIGNAL', false);
      }
    }

    // 2. Evaluate pending maker/mixed limit order against this completed bar
    if (pendingOrder && makerStats) {
      if (pendingOrder.split !== barSplit) {
        makerStats.cancelledOrders += 1;
        pendingOrder = null;
      } else if (!active) {
        pendingOrder.ageBars += 1;
        const sim = simulateMakerOrderBar({ order: pendingOrder, bar, volumeRatio: volRatio, cfg: makerCfg });
        if (sim.outcome === 'FULL' || sim.outcome === 'PARTIAL') {
          const fillNotional = pendingOrder.targetNotionalUsd * sim.fillFraction;
          if (fillNotional >= 10) {
            const qty = fillNotional / sim.fillPrice;
            const advUsd = fillNotional * (sim.adverseSelectionBps / 10_000);
            const entryFeeUsd = fillNotional * makerFeeRate;
            const filledRatio = fillNotional / pendingOrder.targetNotionalUsd;
            makerStats.totalAdverseSelectionUsd += advUsd;
            if (sim.outcome === 'FULL') {
              makerStats.fullFills += 1;
            } else {
              makerStats.partialFills += 1;
              makerStats.partialRemaindersCancelled = (makerStats.partialRemaindersCancelled ?? 0) + 1;
              makerStats.totalRemainderCancelledUsd =
                (makerStats.totalRemainderCancelledUsd ?? 0) + (pendingOrder.targetNotionalUsd - fillNotional);
            }
            fillRatios.push(filledRatio);
            barsToFill.push(pendingOrder.ageBars);

            const slPrice =
              pendingOrder.side === 'LONG'
                ? sim.fillPrice * (1 - params.stopLossPct / 100)
                : sim.fillPrice * (1 + params.stopLossPct / 100);
            const tpPrice =
              pendingOrder.side === 'LONG'
                ? sim.fillPrice * (1 + params.takeProfitPct / 100)
                : sim.fillPrice * (1 - params.takeProfitPct / 100);

            active = {
              side: pendingOrder.side,
              split: pendingOrder.split,
              regime: pendingOrder.regime,
              entryIdx: i,
              entryTime: bar.openTime,
              entryPrice: sim.fillPrice,
              notionalUsd: fillNotional,
              qty,
              filledRatio,
              executionEntryType: sim.outcome === 'FULL' ? 'MAKER_LIMIT' : 'MAKER_PARTIAL',
              entryFeeUsd,
              entrySlipSpreadUsd: 0,
              adverseSelectionUsd: advUsd,
              fundingAccruedUsd: 0,
              slPrice,
              tpPrice,
            };
          }
          pendingOrder = null;
        } else if (sim.outcome === 'REPLACED' && sim.newLimitPrice) {
          pendingOrder.limitPrice = sim.newLimitPrice;
          pendingOrder.replacements += 1;
          makerStats.replacedOrders += 1;
        } else if (sim.outcome === 'EXPIRED') {
          makerStats.expiredOrders += 1;
          makerStats.missedFills += 1;
          pendingOrder = null;
        } else if (sim.outcome === 'CANCELLED') {
          makerStats.cancelledOrders += 1;
          makerStats.missedFills += 1;
          pendingOrder = null;
        }
      }
    }

    // 3. Submit new entry from strictly closed prior bar signal
    const sig = signals[i - 1];
    if (!active && !pendingOrder && sig && equity > 100 && i < closed.length - 1) {
      const targetNotional =
        params.sizingMode === 'RISK_PCT'
          ? computeRiskBasedPositionUsd({
              equityUsd: equity,
              riskPerTradePct: params.riskPerTradePct,
              stopDistancePct: params.stopLossPct,
              maxPositionPct: Math.max(params.positionPct, 35),
              maxLeverage: 1.0,
            })
          : Math.max(25, equity * (params.positionPct / 100));

      if (execution.profile === 'taker') {
        const entryPrice = bar.open;
        const qty = targetNotional / entryPrice;
        const entryFeeUsd = targetNotional * takerFeeRate;
        const entrySlipSpreadUsd = targetNotional * takerSlipSpreadRate;
        active = {
          side: sig,
          split: barSplit,
          regime: frame.regimes[i - 1] ?? 'UNCERTAIN',
          entryIdx: i,
          entryTime: bar.openTime,
          entryPrice,
          notionalUsd: targetNotional,
          qty,
          filledRatio: 1,
          executionEntryType: 'TAKER',
          entryFeeUsd,
          entrySlipSpreadUsd,
          adverseSelectionUsd: 0,
          fundingAccruedUsd: 0,
          slPrice:
            sig === 'LONG'
              ? entryPrice * (1 - params.stopLossPct / 100)
              : entryPrice * (1 + params.stopLossPct / 100),
          tpPrice:
            sig === 'LONG'
              ? entryPrice * (1 + params.takeProfitPct / 100)
              : entryPrice * (1 - params.takeProfitPct / 100),
        };
      } else if (makerStats) {
        const refPrice = closed[i - 1].close;
        const limitPrice = computeMakerLimitPrice(refPrice, sig, makerCfg);
        makerStats.ordersSubmitted += 1;
        pendingOrder = {
          id: `mk-${i}-${sig}`,
          idempotencyKey: `${opts.symbol}:${opts.interval}:${bar.openTime}:${sig}`,
          symbol: opts.symbol.toUpperCase(),
          interval: opts.interval === '1d' ? '15m' : opts.interval === '4h' ? '15m' : opts.interval === '1h' ? '15m' : '5m',
          style: 'short_momentum',
          entryRegime: 'UNKNOWN',
          side: sig,
          limitPrice,
          targetNotionalUsd: targetNotional,
          filledNotionalUsd: 0,
          filledQty: 0,
          targetGrossPct: params.takeProfitPct,
          stopGrossPct: params.stopLossPct,
          targetNetProfitPct: Math.max(0, params.takeProfitPct - 0.12),
          createdAtBarTime: bar.openTime,
          createdAtMs: bar.openTime,
          ageBars: 0,
          replacements: 0,
          signalAtr: frame.atr14[i - 1] ?? refPrice * 0.015,
          confidence: 65,
          expectedNetEdgePct: 0,
          split: barSplit,
          regime: frame.regimes[i - 1] ?? 'UNCERTAIN',
        };
      }
    }

    // 4. Mark-to-market snapshot
    let mtm = equity;
    if (active) {
      const diff = active.side === 'LONG' ? bar.close - active.entryPrice : active.entryPrice - bar.close;
      mtm = equity + diff * active.qty - active.entryFeeUsd - active.entrySlipSpreadUsd - active.adverseSelectionUsd - active.fundingAccruedUsd;
    }
    if (mtm > peak) peak = mtm;
    const ddPct = peak > 0 ? Math.max(0, ((peak - mtm) / peak) * 100) : 0;
    equityCurve.push({
      timestamp: bar.openTime,
      equityUsd: Number(mtm.toFixed(2)),
      drawdownPct: Number(ddPct.toFixed(3)),
      split: barSplit,
    });
  }

  if (active) {
    const last = closed[closed.length - 1];
    closeActive(last.close, last.openTime, closed.length - 1, 'END_OF_SPLIT', false);
  }
  if (pendingOrder && makerStats) {
    makerStats.expiredOrders += 1;
    makerStats.missedFills += 1;
  }

  const trainCandles = closed.slice(0, trainEnd);
  const valCandles = closed.slice(trainEnd, valEnd);
  const holdCandles = closed.slice(valEnd);

  const overall = summarizeMetrics(trades, startingCapitalUsd, equityCurve, opts.interval);
  const trainM = summarizeMetrics(
    trades.filter((t) => t.split === 'TRAIN'),
    startingCapitalUsd,
    equityCurve.filter((p) => p.split === 'TRAIN'),
    opts.interval
  );
  const valM = summarizeMetrics(
    trades.filter((t) => t.split === 'VALIDATION'),
    startingCapitalUsd,
    equityCurve.filter((p) => p.split === 'VALIDATION'),
    opts.interval
  );
  const holdM = summarizeMetrics(
    trades.filter((t) => t.split === 'HOLDOUT'),
    startingCapitalUsd,
    equityCurve.filter((p) => p.split === 'HOLDOUT'),
    opts.interval
  );

  // 4-fold chronological walk-forward summary
  const foldCount = 4;
  const foldSize = Math.floor(closed.length / foldCount);
  const walkForward: GrokValidationRunReport['walkForward'] = [];
  for (let f = 0; f < foldCount; f++) {
    const startIdx = f * foldSize;
    const endIdx = f === foldCount - 1 ? closed.length : (f + 1) * foldSize;
    const slice = closed.slice(startIdx, endIdx);
    const startTs = slice[0]?.openTime ?? 0;
    const endTs = slice[slice.length - 1]?.openTime ?? 0;
    const fTrades = trades.filter((t) => t.entryTime >= startTs && t.entryTime <= endTs);
    const fEq = equityCurve.filter((p) => p.timestamp >= startTs && p.timestamp <= endTs);
    const fm = summarizeMetrics(fTrades, startingCapitalUsd, fEq, opts.interval);
    walkForward.push({
      fold: f + 1,
      startIso: startTs ? new Date(startTs).toISOString().slice(0, 10) : '',
      endIso: endTs ? new Date(endTs).toISOString().slice(0, 10) : '',
      bars: slice.length,
      trades: fm.trades,
      winRatePct: fm.winRatePct,
      netPnlUsd: fm.netPnlUsd,
      maxDrawdownPct: fm.maxDrawdownPct,
      profitFactor: fm.profitFactor,
      insufficientSample: fm.trades < 5,
    });
  }

  // Breakdown by regime
  const byRegime: GrokValidationRunReport['byRegime'] = {};
  for (const t of trades) {
    const bucket = (byRegime[t.regime] ??= {
      trades: 0,
      winRatePct: 0,
      netPnlUsd: 0,
      expectancyUsd: 0,
      insufficientSample: true,
    });
    bucket.trades += 1;
    bucket.netPnlUsd += t.netPnlUsd;
  }
  for (const [reg, b] of Object.entries(byRegime)) {
    const regWins = trades.filter((t) => t.regime === reg && t.netPnlUsd > 0).length;
    b.winRatePct = b.trades > 0 ? Number(((regWins / b.trades) * 100).toFixed(1)) : 0;
    b.netPnlUsd = Number(b.netPnlUsd.toFixed(2));
    b.expectancyUsd = b.trades > 0 ? Number((b.netPnlUsd / b.trades).toFixed(2)) : 0;
    b.insufficientSample = b.trades < 10;
  }

  const dirSummary = (side: 'LONG' | 'SHORT') => {
    const dTrades = trades.filter((t) => t.side === side);
    const dWins = dTrades.filter((t) => t.netPnlUsd > 0).length;
    const dNet = dTrades.reduce((a, t) => a + t.netPnlUsd, 0);
    return {
      trades: dTrades.length,
      winRatePct: dTrades.length > 0 ? Number(((dWins / dTrades.length) * 100).toFixed(1)) : 0,
      netPnlUsd: Number(dNet.toFixed(2)),
      expectancyUsd: dTrades.length > 0 ? Number((dNet / dTrades.length).toFixed(2)) : 0,
    };
  };

  // Overfitting & sample diagnostics
  const flags: string[] = [];
  const trainVsOosReturnGapPct = Number((trainM.returnPct - holdM.returnPct).toFixed(2));
  const trainVsOosSharpeGap = Number((trainM.sharpeRatio - holdM.sharpeRatio).toFixed(2));
  const sampleSizeWarning = overall.trades < 20 || holdM.trades < 5;
  if (overall.trades < 20) flags.push(`INSUFFICIENT_SAMPLE: only ${overall.trades} total trades (< 20).`);
  if (holdM.trades < 5) flags.push(`INSUFFICIENT_OOS_SAMPLE: only ${holdM.trades} holdout trades (< 5).`);
  if (trainM.netPnlUsd > 0 && holdM.netPnlUsd < 0) flags.push('OOS_DEGRADATION: positive Train turned negative in Holdout.');
  if (trainVsOosSharpeGap > 1.2) flags.push(`SHARPE_DECAY: Train Sharpe exceeds Holdout by ${trainVsOosSharpeGap.toFixed(2)}.`);

  const maxSingleWin = trades.reduce((m, t) => Math.max(m, t.netPnlUsd), 0);
  const totalPositiveWins = trades.filter((t) => t.netPnlUsd > 0).reduce((a, t) => a + t.netPnlUsd, 0);
  const profitConcentrationWarning = totalPositiveWins > 0 && maxSingleWin / totalPositiveWins > 0.45 && overall.trades >= 3;
  if (profitConcentrationWarning) {
    flags.push(`CONCENTRATION: single largest win accounts for ${((maxSingleWin / totalPositiveWins) * 100).toFixed(0)}% of gross wins.`);
  }
  if (closed.length < requestedCandles) {
    flags.push(`DATA_SHORTFALL: requested ${requestedCandles} bars, provider supplied ${closed.length} real closed bars.`);
  }
  if (freshness.isStale) {
    flags.push(`STALE_DATA: latest closed candle is ${freshness.ageMinutes ?? '?'} min old.`);
  }

  const lookAheadCheck = verifyAtrChannelNoLookAhead(closed, params, 8);
  if (!lookAheadCheck.passed) {
    flags.push('LOOK_AHEAD_BIAS_DETECTED');
  }

  return {
    id: `gval-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    isBaseline,
    strategyLabel: params.label,
    symbol: opts.symbol.toUpperCase(),
    interval: opts.interval,
    params,
    execution,
    dataAudit: {
      requestedCandles,
      actualCandles: closed.length,
      shortfall: closed.length < requestedCandles,
      provider,
      completedOnly: true,
      quality,
      freshness,
    },
    startingCapitalUsd,
    overall,
    splits: {
      train: {
        ...trainM,
        bars: trainCandles.length,
        startIso: trainCandles[0] ? new Date(trainCandles[0].openTime).toISOString().slice(0, 10) : '',
        endIso: trainCandles[trainCandles.length - 1] ? new Date(trainCandles[trainCandles.length - 1].openTime).toISOString().slice(0, 10) : '',
      },
      validation: {
        ...valM,
        bars: valCandles.length,
        startIso: valCandles[0] ? new Date(valCandles[0].openTime).toISOString().slice(0, 10) : '',
        endIso: valCandles[valCandles.length - 1] ? new Date(valCandles[valCandles.length - 1].openTime).toISOString().slice(0, 10) : '',
      },
      holdout: {
        ...holdM,
        bars: holdCandles.length,
        startIso: holdCandles[0] ? new Date(holdCandles[0].openTime).toISOString().slice(0, 10) : '',
        endIso: holdCandles[holdCandles.length - 1] ? new Date(holdCandles[holdCandles.length - 1].openTime).toISOString().slice(0, 10) : '',
      },
    },
    walkForward,
    byRegime,
    byDirection: {
      long: dirSummary('LONG'),
      short: dirSummary('SHORT'),
    },
    makerStats: makerStats ? finalizeMakerStats(makerStats, fillRatios, barsToFill) : null,
    overfittingDiagnostics: {
      trainVsOosReturnGapPct,
      trainVsOosSharpeGap,
      profitConcentrationWarning,
      sampleSizeWarning,
      flags,
    },
    lookAheadCheck,
    equityCurve: equityCurve.slice(-500),
    trades: trades.slice(-250),
    ranAt: new Date().toISOString(),
  };
}

/**
 * Curated experimental variants of ATR Channel Breakdown for systematic comparison
 * alongside the strictly preserved original baseline.
 */
export function buildAtrChannelVariants(): Array<{ variantId: string; isBaseline: boolean; params: AtrChannelParams }> {
  return [
    { variantId: 'atr_baseline', isBaseline: true, params: { ...ORIGINAL_ATR_CHANNEL_BASELINE } },
    {
      variantId: 'atr_tight_channel_10',
      isBaseline: false,
      params: { ...ORIGINAL_ATR_CHANNEL_BASELINE, label: 'Channel 10 / ATR 14 (Faster)', channelPeriod: 10, atrPeriod: 14 },
    },
    {
      variantId: 'atr_wide_channel_30',
      isBaseline: false,
      params: { ...ORIGINAL_ATR_CHANNEL_BASELINE, label: 'Channel 30 / ATR 20 (Slower)', channelPeriod: 30, atrPeriod: 20 },
    },
    {
      variantId: 'atr_ema50_trend',
      isBaseline: false,
      params: { ...ORIGINAL_ATR_CHANNEL_BASELINE, label: 'ATR Channel + EMA-50 Trend Filter', trendFilter: 'EMA50' },
    },
    {
      variantId: 'atr_ema200_trend',
      isBaseline: false,
      params: { ...ORIGINAL_ATR_CHANNEL_BASELINE, label: 'ATR Channel + EMA-200 Trend Filter', trendFilter: 'EMA200' },
    },
    {
      variantId: 'atr_hold_confirm',
      isBaseline: false,
      params: { ...ORIGINAL_ATR_CHANNEL_BASELINE, label: 'ATR Channel + Hold Confirmation', entryConfirm: 'HOLD_CONFIRM', trendFilter: 'EMA50' },
    },
    {
      variantId: 'atr_retest_trail',
      isBaseline: false,
      params: {
        ...ORIGINAL_ATR_CHANNEL_BASELINE,
        label: 'ATR Retest + Trail 2.2x + Risk Sizing 0.5%',
        entryConfirm: 'RETEST_HOLD',
        trailingAtrMult: 2.2,
        stopLossPct: 3.0,
        takeProfitPct: 7.5,
        sizingMode: 'RISK_PCT',
        riskPerTradePct: 0.5,
        maxHoldBars: 72,
      },
    },
    {
      variantId: 'atr_high_vol_excluded',
      isBaseline: false,
      params: {
        ...ORIGINAL_ATR_CHANNEL_BASELINE,
        label: 'ATR Channel (No HIGH_VOL + 3.0/6.0 SL/TP)',
        volFilter: 'EXCLUDE_HIGH_VOL',
        stopLossPct: 3.0,
        takeProfitPct: 6.0,
        atrExpansionMult: 1.15,
      },
    },
    {
      variantId: 'atr_no_vol_filter',
      isBaseline: false,
      params: {
        ...ORIGINAL_ATR_CHANNEL_BASELINE,
        label: 'Pure Donchian 20 (No ATR Expansion Filter)',
        volFilter: 'NONE',
      },
    },
  ];
}

export function runGrokAtrValidationSweep(opts: {
  symbol: string;
  interval: MarketInterval;
  candles: OhlcvCandle[];
  requestedCandles: number;
  provider: string;
  executionProfile?: ValidationExecutionProfile;
  executionOverride?: Partial<ExecutionCostProfileConfig>;
  startingCapitalUsd?: number;
}): GrokValidationSweepReport {
  const profile = opts.executionProfile ?? 'taker';
  const execCfg = resolveExecutionConfig(profile, opts.executionOverride);
  const defs = buildAtrChannelVariants();
  const runs = defs.map((d) => ({
    def: d,
    report: runGrokAtrValidation({
      symbol: opts.symbol,
      interval: opts.interval,
      candles: opts.candles,
      requestedCandles: opts.requestedCandles,
      provider: opts.provider,
      params: d.params,
      isBaseline: d.isBaseline,
      executionProfile: profile,
      executionOverride: opts.executionOverride,
      startingCapitalUsd: opts.startingCapitalUsd,
    }),
  }));

  const baselineReport = runs.find((r) => r.def.isBaseline)!.report;

  // Parameter sensitivity grid around baseline channelPeriod & stopLossPct/takeProfitPct
  const neighborConfigs: Array<Partial<AtrChannelParams>> = [
    { channelPeriod: 16, stopLossPct: 2.2, takeProfitPct: 4.5 },
    { channelPeriod: 18, stopLossPct: 2.5, takeProfitPct: 5.0 },
    { channelPeriod: 22, stopLossPct: 2.5, takeProfitPct: 5.0 },
    { channelPeriod: 24, stopLossPct: 2.8, takeProfitPct: 5.5 },
    { channelPeriod: 20, atrPeriod: 10, stopLossPct: 2.5, takeProfitPct: 5.0 },
    { channelPeriod: 20, atrPeriod: 20, stopLossPct: 2.5, takeProfitPct: 5.0 },
  ];
  const neighborNets = neighborConfigs.map((cfg) =>
    runGrokAtrValidation({
      symbol: opts.symbol,
      interval: opts.interval,
      candles: opts.candles,
      requestedCandles: opts.requestedCandles,
      provider: opts.provider,
      params: { ...ORIGINAL_ATR_CHANNEL_BASELINE, ...cfg },
      executionProfile: profile,
      executionOverride: opts.executionOverride,
      startingCapitalUsd: opts.startingCapitalUsd,
    }).overall.netPnlUsd
  );
  const positiveNeighbors = neighborNets.filter((v) => v > 0).length;
  const stabilityRatioPct = Number(((positiveNeighbors / neighborConfigs.length) * 100).toFixed(1));

  const variants: GrokValidationVariantRow[] = runs.map(({ def, report }) => {
    const sampleFlag: GrokValidationVariantRow['sampleFlag'] =
      report.overall.trades < 15
        ? 'INSUFFICIENT_SAMPLE'
        : report.overall.trades < 30 || report.splits.holdout.trades < 8
          ? 'LOW_SAMPLE'
          : 'ADEQUATE';
    return {
      variantId: def.variantId,
      label: def.params.label,
      isBaseline: def.isBaseline,
      params: def.params,
      overall: report.overall,
      trainNetPnlUsd: report.splits.train.netPnlUsd,
      valNetPnlUsd: report.splits.validation.netPnlUsd,
      holdoutNetPnlUsd: report.splits.holdout.netPnlUsd,
      holdoutTrades: report.splits.holdout.trades,
      holdoutProfitFactor: report.splits.holdout.profitFactor,
      walkForwardPositiveFolds: report.walkForward.filter((f) => f.netPnlUsd > 0).length,
      walkForwardTotalFolds: report.walkForward.length,
      makerFillRatePct: report.makerStats ? report.makerStats.fillRatePct : null,
      sampleFlag,
      overfitFlags: report.overfittingDiagnostics.flags,
    };
  });

  return {
    symbol: opts.symbol.toUpperCase(),
    interval: opts.interval,
    requestedCandles: opts.requestedCandles,
    actualCandles: baselineReport.dataAudit.actualCandles,
    shortfall: baselineReport.dataAudit.shortfall,
    provider: opts.provider,
    executionProfile: profile,
    executionConfig: execCfg,
    dataQuality: baselineReport.dataAudit.quality,
    freshness: baselineReport.dataAudit.freshness,
    baselineReport,
    variants,
    parameterSensitivity: {
      testedNeighbors: neighborConfigs.length,
      positiveNeighbors,
      stabilityRatioPct,
      note:
        stabilityRatioPct >= 66
          ? `Broad parameter plateau: ${positiveNeighbors}/${neighborConfigs.length} neighboring configs profitable.`
          : `Fragile parameter surface: only ${positiveNeighbors}/${neighborConfigs.length} neighboring configs profitable (high overfitting risk).`,
    },
    lookAheadCheck: baselineReport.lookAheadCheck,
    ranAt: new Date().toISOString(),
  };
}
