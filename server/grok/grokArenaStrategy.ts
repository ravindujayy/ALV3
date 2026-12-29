import {
  buildBtcContextMap,
  buildCryptoIndicatorFrame,
  computeRiskBasedPositionUsd,
  computeTradeStats,
  type CryptoIndicatorFrame,
  type MarketRegime8,
} from '../ai/cryptoContext.ts';
import { runMonteCarloRisk, type MonteCarloRiskReport } from '../ai/monteCarloRisk.ts';
import type { MarketInterval, OhlcvCandle } from '../../src/aiTypes.ts';
import type { EpistemicCategory } from './grokRules.ts';

export type GrokArenaSetupId =
  | 'catalyst_momentum'
  | 'key_level_breakout'
  | 'key_level_breakdown'
  | 'vwap_reclaim'
  | 'vwap_rejection'
  | 'failed_breakout'
  | 'failed_breakdown'
  | 'momentum_continuation'
  | 'failed_bounce'
  | 'trend_reversal';

export interface GrokArenaMethodologyEntry {
  setupId: GrokArenaSetupId;
  name: string;
  arenaOrigin: string;
  cryptoTranslation: string;
  entryLogic: string;
  exitLogic: string;
  confidence: EpistemicCategory;
  defaultEnabled: boolean;
}

/**
 * Observable Tradytics Arena (US stocks intraday) methodology translated into
 * testable cryptocurrency-specific causal setups.
 */
export const GROK_ARENA_METHODOLOGY_MATRIX: GrokArenaMethodologyEntry[] = [
  {
    setupId: 'catalyst_momentum',
    name: 'Catalyst-Driven Momentum',
    arenaOrigin: 'News/earnings catalyst gap + unusual premarket RVOL drive.',
    cryptoTranslation: 'Volatility expansion bar (>1.4x ATR) with relative volume >= 1.8x in crypto.',
    entryLogic: 'Strong directional close with expanding body & RVOL surge above VWAP (long) or below VWAP (short).',
    exitLogic: 'ATR stop, 50% partial at 1.2R, trailing stop on runner.',
    confidence: 'INFERRED',
    defaultEnabled: true,
  },
  {
    setupId: 'key_level_breakout',
    name: 'Key-Level Breakout',
    arenaOrigin: 'Break & hold above previous-day high (PDH) with volume confirmation.',
    cryptoTranslation: 'Clean close above prior 24h / rolling swing high with relative volume >= 1.25x.',
    entryLogic: 'Close > prior 24h high while close > VWAP and candle closes in upper 35% of range.',
    exitLogic: 'Stop back inside range, partial profit at 1.2R, runner to 2.4R.',
    confidence: 'INFERRED',
    defaultEnabled: true,
  },
  {
    setupId: 'key_level_breakdown',
    name: 'Key-Level Breakdown',
    arenaOrigin: 'Break & hold below previous-day low (PDL) on heavy selling volume.',
    cryptoTranslation: 'Clean close below prior 24h / rolling swing low with relative volume >= 1.25x.',
    entryLogic: 'Close < prior 24h low while close < VWAP and candle closes in lower 35% of range.',
    exitLogic: 'Stop back above broken level, partial at 1.2R, runner to 2.4R.',
    confidence: 'INFERRED',
    defaultEnabled: true,
  },
  {
    setupId: 'vwap_reclaim',
    name: 'VWAP Reclaim',
    arenaOrigin: 'Stock reclaims intraday VWAP from below and holds with buyer follow-through.',
    cryptoTranslation: 'Cross & close back above rolling 24h VWAP after dip below, RSI recovering.',
    entryLogic: 'Prev close <= VWAP, current close > VWAP, relVol >= 1.0, EMA-20 supportive.',
    exitLogic: 'Invalidation close back below VWAP / initial ATR stop.',
    confidence: 'INFERRED',
    defaultEnabled: true,
  },
  {
    setupId: 'vwap_rejection',
    name: 'VWAP Rejection',
    arenaOrigin: 'Weak bounce stalls at intraday VWAP and rejects lower.',
    cryptoTranslation: 'High probes rolling 24h VWAP from below and closes back down firmly.',
    entryLogic: 'High >= VWAP * 0.999, close < VWAP, bearish candle body, below EMA-50.',
    exitLogic: 'Stop above rejection wick / VWAP reclaim.',
    confidence: 'INFERRED',
    defaultEnabled: true,
  },
  {
    setupId: 'failed_breakout',
    name: 'Failed Breakout (Fade)',
    arenaOrigin: 'Trap wick above PDH quickly sold back inside range.',
    cryptoTranslation: 'Bar sweeps above prior 24h high but closes back below it with upper wick.',
    entryLogic: 'High > priorHigh24, close < priorHigh24, bearish close, relVol >= 1.15.',
    exitLogic: 'Tight stop above sweep high; target VWAP / mid-range.',
    confidence: 'HYPOTHESIS',
    defaultEnabled: false,
  },
  {
    setupId: 'failed_breakdown',
    name: 'Failed Breakdown (Reclaim)',
    arenaOrigin: 'Sweep below PDL reclaimed by buyers for squeeze bounce.',
    cryptoTranslation: 'Bar sweeps below prior 24h low but closes back above it with lower wick.',
    entryLogic: 'Low < priorLow24, close > priorLow24, bullish close, relVol >= 1.15.',
    exitLogic: 'Tight stop below sweep low; target VWAP / mid-range.',
    confidence: 'HYPOTHESIS',
    defaultEnabled: false,
  },
  {
    setupId: 'momentum_continuation',
    name: 'Momentum Continuation',
    arenaOrigin: 'Controlled pullback hold above VWAP/EMA9 after impulse leg.',
    cryptoTranslation: 'Tight retest of EMA-9 / VWAP inside active trend without extended chase.',
    entryLogic: 'Price dips to EMA-9/VWAP zone in aligned EMA-20/50 trend and closes back with trend.',
    exitLogic: 'Stop below pullback swing, trail along ATR.',
    confidence: 'INFERRED',
    defaultEnabled: true,
  },
  {
    setupId: 'failed_bounce',
    name: 'Failed Bounce (Short)',
    arenaOrigin: 'Dead-cat bounce below VWAP loses momentum and rolls over.',
    cryptoTranslation: 'Lower-high rally fails beneath EMA-20 and VWAP in bearish context.',
    entryLogic: 'Prev green bounce below VWAP followed by bearish break below prev low.',
    exitLogic: 'Stop above bounce high; partial at prior low.',
    confidence: 'HYPOTHESIS',
    defaultEnabled: false,
  },
  {
    setupId: 'trend_reversal',
    name: 'Trend Reversal (Confirmed)',
    arenaOrigin: 'Exhaustion move flips VWAP + short-term structure on volume.',
    cryptoTranslation: 'Oversold/overbought RSI extreme recovers across EMA-20 & VWAP with volume.',
    entryLogic: 'RSI cross from <35 (long) or >65 (short) accompanied by VWAP flip and relVol >= 1.2.',
    exitLogic: 'Initial stop beyond exhaustion extreme, conservative RR target.',
    confidence: 'HYPOTHESIS',
    defaultEnabled: false,
  },
];

export interface GrokArenaConfig {
  executionMode: 'ANALYSIS' | 'PAPER' | 'LIVE';
  enabledSetups: Record<GrokArenaSetupId, boolean>;
  allowLong: boolean;
  allowShort: boolean;
  vwapConfirmation: boolean;
  volumeConfirmation: boolean;
  btcContextFilter: boolean;
  riskPerTradePct: number;
  dailyLossLimitPct: number;
  maxDrawdownPct: number;
  maxOpenPositions: number;
  maxLeverage: number;
  atrStopMultiplier: number;
  rewardRiskTarget: number;
  partialExitEnabled: boolean;
  trailingStopEnabled: boolean;
  takerFeeBps: number;
  slippageBps: number;
  spreadBps: number;
  maxHoldBars: number;
}

export const DEFAULT_GROK_ARENA_CONFIG: GrokArenaConfig = {
  executionMode: 'PAPER',
  enabledSetups: {
    catalyst_momentum: true,
    key_level_breakout: true,
    key_level_breakdown: true,
    vwap_reclaim: true,
    vwap_rejection: true,
    failed_breakout: false,
    failed_breakdown: false,
    momentum_continuation: true,
    failed_bounce: false,
    trend_reversal: false,
  },
  allowLong: true,
  allowShort: true,
  vwapConfirmation: true,
  volumeConfirmation: true,
  btcContextFilter: true,
  riskPerTradePct: 0.5,
  dailyLossLimitPct: 1.5,
  maxDrawdownPct: 10,
  maxOpenPositions: 3,
  maxLeverage: 1,
  atrStopMultiplier: 1.6,
  rewardRiskTarget: 2.3,
  partialExitEnabled: true,
  trailingStopEnabled: true,
  takerFeeBps: 6,
  slippageBps: 4,
  spreadBps: 2,
  maxHoldBars: 36,
};

export interface GrokArenaSignal {
  setupId: GrokArenaSetupId;
  side: 'LONG' | 'SHORT';
  regime: MarketRegime8;
  stopLossPct: number;
  takeProfitPct: number;
  partialTpPct: number;
  entryExplanation: string;
  invalidation: string;
}

function clampPct(v: number, min = 0.5, max = 14): number {
  return Math.max(min, Math.min(max, v));
}

export function evaluateGrokArenaBarSignal(
  candles: OhlcvCandle[],
  frame: CryptoIndicatorFrame,
  i: number,
  config: GrokArenaConfig,
  onlySetup?: GrokArenaSetupId,
  btcBias: 'BULL' | 'BEAR' | 'NEUTRAL' = 'NEUTRAL'
): GrokArenaSignal | null {
  if (i < 56 || i >= candles.length) return null;
  const c = candles[i];
  const prev = candles[i - 1];
  const vwap = frame.vwap24[i];
  const prevVwap = frame.vwap24[i - 1];
  const hi24 = frame.priorHigh24[i];
  const lo24 = frame.priorLow24[i];
  const e9 = frame.ema9[i];
  const e20 = frame.ema20[i];
  const e50 = frame.ema50[i];
  const atr = frame.atr14[i];
  const rsi = frame.rsi14[i];
  const rsiPrev = frame.rsi14[i - 1];
  const relVol = frame.relVol[i] ?? 0;
  const regime = frame.regimes[i];

  if (atr === null || vwap === null || prevVwap === null || c.close <= 0) return null;
  const range = Math.max(1e-9, c.high - c.low);
  const body = Math.abs(c.close - c.open);
  const closePos = (c.close - c.low) / range;
  const stopLossPct = clampPct(((atr * config.atrStopMultiplier) / c.close) * 100, 0.65, 7.0);
  const takeProfitPct = clampPct(stopLossPct * config.rewardRiskTarget, 1.2, 18);
  const partialTpPct = clampPct(stopLossPct * 1.2, 0.8, takeProfitPct * 0.75);

  const allow = (id: GrokArenaSetupId) => (onlySetup ? id === onlySetup : config.enabledSetups[id]);
  const sideOk = (side: 'LONG' | 'SHORT') => {
    if (side === 'LONG' && !config.allowLong) return false;
    if (side === 'SHORT' && !config.allowShort) return false;
    if (!onlySetup && config.btcContextFilter) {
      if (side === 'LONG' && btcBias === 'BEAR') return false;
      if (side === 'SHORT' && btcBias === 'BULL') return false;
    }
    return true;
  };
  const volOk = (min: number) => !config.volumeConfirmation || relVol >= min;

  // 1. Catalyst-driven momentum (crypto RVOL + ATR expansion impulse)
  if (allow('catalyst_momentum') && range >= atr * 1.35 && body >= range * 0.55 && volOk(1.6)) {
    if (c.close > c.open && (!config.vwapConfirmation || c.close > vwap) && sideOk('LONG')) {
      return {
        setupId: 'catalyst_momentum',
        side: 'LONG',
        regime,
        stopLossPct,
        takeProfitPct,
        partialTpPct,
        entryExplanation: `Catalyst-style impulse up: range ${(range / atr).toFixed(2)}x ATR, relVol ${relVol.toFixed(2)}x, above 24h VWAP.`,
        invalidation: 'Lose VWAP or impulse midpoint stop.',
      };
    }
    if (c.close < c.open && (!config.vwapConfirmation || c.close < vwap) && sideOk('SHORT')) {
      return {
        setupId: 'catalyst_momentum',
        side: 'SHORT',
        regime,
        stopLossPct,
        takeProfitPct,
        partialTpPct,
        entryExplanation: `Catalyst-style impulse down: range ${(range / atr).toFixed(2)}x ATR, relVol ${relVol.toFixed(2)}x, below 24h VWAP.`,
        invalidation: 'Reclaim VWAP or impulse midpoint stop.',
      };
    }
  }

  // 2. Key-level breakout (crypto 24h high)
  if (allow('key_level_breakout') && hi24 !== null && c.close > hi24 && closePos >= 0.6 && volOk(1.2)) {
    if ((!config.vwapConfirmation || c.close > vwap) && sideOk('LONG')) {
      return {
        setupId: 'key_level_breakout',
        side: 'LONG',
        regime,
        stopLossPct,
        takeProfitPct,
        partialTpPct,
        entryExplanation: `Key-level breakout above 24h high (${hi24.toFixed(2)}) with relVol ${relVol.toFixed(2)}x.`,
        invalidation: `Close back below broken level ${hi24.toFixed(2)}.`,
      };
    }
  }

  // 3. Key-level breakdown (crypto 24h low)
  if (allow('key_level_breakdown') && lo24 !== null && c.close < lo24 && closePos <= 0.4 && volOk(1.2)) {
    if ((!config.vwapConfirmation || c.close < vwap) && sideOk('SHORT')) {
      return {
        setupId: 'key_level_breakdown',
        side: 'SHORT',
        regime,
        stopLossPct,
        takeProfitPct,
        partialTpPct,
        entryExplanation: `Key-level breakdown below 24h low (${lo24.toFixed(2)}) with relVol ${relVol.toFixed(2)}x.`,
        invalidation: `Reclaim back above broken level ${lo24.toFixed(2)}.`,
      };
    }
  }

  // 4. Failed breakout (trap fade)
  if (allow('failed_breakout') && hi24 !== null && c.high > hi24 && c.close < hi24 && c.close < c.open && volOk(1.1)) {
    if (sideOk('SHORT')) {
      return {
        setupId: 'failed_breakout',
        side: 'SHORT',
        regime,
        stopLossPct: clampPct(stopLossPct * 0.85, 0.55, 5.5),
        takeProfitPct: clampPct(stopLossPct * 1.8, 1.0, 12),
        partialTpPct: clampPct(stopLossPct, 0.7, 6),
        entryExplanation: `Failed breakout trap: swept above 24h high (${hi24.toFixed(2)}) and rejected back inside range.`,
        invalidation: 'Acceptance back above sweep wick high.',
      };
    }
  }

  // 5. Failed breakdown (sweep reclaim)
  if (allow('failed_breakdown') && lo24 !== null && c.low < lo24 && c.close > lo24 && c.close > c.open && volOk(1.1)) {
    if (sideOk('LONG')) {
      return {
        setupId: 'failed_breakdown',
        side: 'LONG',
        regime,
        stopLossPct: clampPct(stopLossPct * 0.85, 0.55, 5.5),
        takeProfitPct: clampPct(stopLossPct * 1.8, 1.0, 12),
        partialTpPct: clampPct(stopLossPct, 0.7, 6),
        entryExplanation: `Failed breakdown reclaim: swept below 24h low (${lo24.toFixed(2)}) and closed back inside range.`,
        invalidation: 'Break back below sweep wick low.',
      };
    }
  }

  // 6. VWAP reclaim
  if (allow('vwap_reclaim') && prev.close <= prevVwap && c.close > vwap && c.close > c.open && volOk(1.0)) {
    if (e20 !== null && c.close >= e20 * 0.996 && sideOk('LONG')) {
      return {
        setupId: 'vwap_reclaim',
        side: 'LONG',
        regime,
        stopLossPct,
        takeProfitPct,
        partialTpPct,
        entryExplanation: `VWAP reclaim above ${vwap.toFixed(2)} with bullish close and relVol ${relVol.toFixed(2)}x.`,
        invalidation: 'Close back below 24h VWAP.',
      };
    }
  }

  // 7. VWAP rejection
  if (allow('vwap_rejection') && c.high >= vwap * 0.999 && c.close < vwap && c.close < c.open && e50 !== null && c.close < e50 && volOk(1.0)) {
    if (sideOk('SHORT')) {
      return {
        setupId: 'vwap_rejection',
        side: 'SHORT',
        regime,
        stopLossPct,
        takeProfitPct,
        partialTpPct,
        entryExplanation: `VWAP rejection at ${vwap.toFixed(2)} below EMA(50) with bearish close.`,
        invalidation: 'Clean reclaim above 24h VWAP.',
      };
    }
  }

  // 8. Momentum continuation (hold & retest of EMA-9 / VWAP)
  if (allow('momentum_continuation') && e9 !== null && e20 !== null && e50 !== null) {
    if (e20 > e50 && c.low <= e9 * 1.003 && c.close > e9 && c.close > vwap && c.close > c.open && sideOk('LONG')) {
      return {
        setupId: 'momentum_continuation',
        side: 'LONG',
        regime,
        stopLossPct: clampPct(stopLossPct * 0.9, 0.6, 6.0),
        takeProfitPct,
        partialTpPct,
        entryExplanation: 'Momentum continuation: controlled retest of EMA(9) above VWAP inside uptrend.',
        invalidation: 'Lose EMA(20) trend support.',
      };
    }
    if (e20 < e50 && c.high >= e9 * 0.997 && c.close < e9 && c.close < vwap && c.close < c.open && sideOk('SHORT')) {
      return {
        setupId: 'momentum_continuation',
        side: 'SHORT',
        regime,
        stopLossPct: clampPct(stopLossPct * 0.9, 0.6, 6.0),
        takeProfitPct,
        partialTpPct,
        entryExplanation: 'Momentum continuation: controlled retest of EMA(9) below VWAP inside downtrend.',
        invalidation: 'Reclaim EMA(20) resistance.',
      };
    }
  }

  // 9. Failed bounce (short)
  if (allow('failed_bounce') && e20 !== null && prev.close > prev.open && prev.close < vwap && c.close < prev.low && c.close < e20 && sideOk('SHORT')) {
    return {
      setupId: 'failed_bounce',
      side: 'SHORT',
      regime,
      stopLossPct,
      takeProfitPct,
      partialTpPct,
      entryExplanation: 'Failed bounce below VWAP and EMA(20) breaking prior bar low.',
      invalidation: 'Break above bounce high.',
    };
  }

  // 10. Trend reversal (confirmed)
  if (allow('trend_reversal') && rsi !== null && rsiPrev !== null && volOk(1.15)) {
    if (rsiPrev <= 34 && rsi > 36 && c.close > vwap && sideOk('LONG')) {
      return {
        setupId: 'trend_reversal',
        side: 'LONG',
        regime,
        stopLossPct,
        takeProfitPct: clampPct(stopLossPct * 1.9, 1.2, 14),
        partialTpPct,
        entryExplanation: `Confirmed reversal: RSI crossed up from ${rsiPrev.toFixed(1)} to ${rsi.toFixed(1)} reclaiming VWAP.`,
        invalidation: 'Drop back below exhaustion low.',
      };
    }
    if (rsiPrev >= 66 && rsi < 64 && c.close < vwap && sideOk('SHORT')) {
      return {
        setupId: 'trend_reversal',
        side: 'SHORT',
        regime,
        stopLossPct,
        takeProfitPct: clampPct(stopLossPct * 1.9, 1.2, 14),
        partialTpPct,
        entryExplanation: `Confirmed reversal: RSI crossed down from ${rsiPrev.toFixed(1)} to ${rsi.toFixed(1)} losing VWAP.`,
        invalidation: 'Break back above exhaustion high.',
      };
    }
  }

  return null;
}

export interface GrokArenaTrade {
  id: string;
  split: 'TRAIN' | 'VALIDATION' | 'HOLDOUT';
  setupId: GrokArenaSetupId;
  regime: MarketRegime8;
  side: 'LONG' | 'SHORT';
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  exitPrice: number;
  notionalUsd: number;
  partialTaken: boolean;
  grossPnlUsd: number;
  totalCostsUsd: number;
  netPnlUsd: number;
  exitReason: 'STOP_LOSS' | 'TAKE_PROFIT' | 'TRAILING_STOP' | 'MAX_HOLD' | 'END_OF_SPLIT';
  entryExplanation: string;
  barsHeld: number;
}

export interface GrokArenaBacktestReport {
  id: string;
  engine: 'grok_arena_crypto';
  symbol: string;
  interval: MarketInterval;
  candleCount: number;
  startingCapitalUsd: number;
  riskPerTradePct: number;
  ranAt: string;
  splits: {
    train: ReturnType<typeof computeTradeStats> & { bars: number; split: 'TRAIN' };
    validation: ReturnType<typeof computeTradeStats> & { bars: number; split: 'VALIDATION' };
    holdout: ReturnType<typeof computeTradeStats> & { bars: number; split: 'HOLDOUT' };
  };
  overall: ReturnType<typeof computeTradeStats>;
  walkForward: Array<{
    window: number;
    startIso: string;
    endIso: string;
    trades: number;
    winRatePct: number;
    netPnlUsd: number;
    profitFactor: number | null;
    maxDrawdownPct: number;
  }>;
  bySetup: Record<string, { trades: number; winRatePct: number; netPnlUsd: number; expectancyUsd: number }>;
  byRegime: Record<string, { trades: number; winRatePct: number; netPnlUsd: number; expectancyUsd: number }>;
  bootstrapRisk: MonteCarloRiskReport | { ok: false; error: string };
  blockBootstrapRisk: MonteCarloRiskReport | { ok: false; error: string };
  equityCurve: Array<{ timestamp: number; equityUsd: number; drawdownPct: number; split: string }>;
  trades: GrokArenaTrade[];
}

export function runGrokArenaBacktest(opts: {
  symbol: string;
  interval: MarketInterval;
  candles: OhlcvCandle[];
  btcCandles?: OhlcvCandle[];
  config?: Partial<GrokArenaConfig>;
  startingCapitalUsd?: number;
  onlySetup?: GrokArenaSetupId;
}): GrokArenaBacktestReport {
  const closed = opts.candles.filter((c) => c.closed !== false);
  if (closed.length < 120) {
    throw new Error('At least 120 closed candles are required for Grok Arena Crypto backtesting.');
  }

  const config: GrokArenaConfig = {
    ...DEFAULT_GROK_ARENA_CONFIG,
    ...(opts.config ?? {}),
    enabledSetups: {
      ...DEFAULT_GROK_ARENA_CONFIG.enabledSetups,
      ...(opts.config?.enabledSetups ?? {}),
    },
  };

  const startingCapital = opts.startingCapitalUsd ?? 10_000;
  const oneWayCostRate = (config.takerFeeBps + config.slippageBps + config.spreadBps * 0.5) / 10_000;
  const frame = buildCryptoIndicatorFrame(closed, 24);
  const btcMap = opts.btcCandles ? buildBtcContextMap(opts.btcCandles) : null;

  const trainEnd = Math.floor(closed.length * 0.6);
  const valEnd = Math.floor(closed.length * 0.8);
  const splitFor = (idx: number): 'TRAIN' | 'VALIDATION' | 'HOLDOUT' =>
    idx < trainEnd ? 'TRAIN' : idx < valEnd ? 'VALIDATION' : 'HOLDOUT';

  let equity = startingCapital;
  let peak = startingCapital;
  const trades: GrokArenaTrade[] = [];
  const equityCurve: GrokArenaBacktestReport['equityCurve'] = [];

  let active: {
    side: 'LONG' | 'SHORT';
    split: 'TRAIN' | 'VALIDATION' | 'HOLDOUT';
    setupId: GrokArenaSetupId;
    regime: MarketRegime8;
    entryIdx: number;
    entryTime: number;
    entryPrice: number;
    notionalUsd: number;
    remainingQty: number;
    entryCostUsd: number;
    realizedGross: number;
    realizedExitCost: number;
    slPrice: number;
    tp1Price: number;
    tp2Price: number;
    partialTaken: boolean;
    peakPrice: number;
    entryExplanation: string;
  } | null = null;

  const closeActive = (exitPrice: number, exitTime: number, exitIdx: number, reason: GrokArenaTrade['exitReason']) => {
    if (!active) return;
    const rawDiff = active.side === 'LONG' ? exitPrice - active.entryPrice : active.entryPrice - exitPrice;
    const legGross = rawDiff * active.remainingQty;
    const legExitCost = active.remainingQty * exitPrice * oneWayCostRate;
    const grossPnlUsd = active.realizedGross + legGross;
    const totalCostsUsd = active.entryCostUsd + active.realizedExitCost + legExitCost;
    const netPnlUsd = grossPnlUsd - totalCostsUsd;
    equity += netPnlUsd;
    if (equity > peak) peak = equity;

    trades.push({
      id: `grok-arena-${trades.length + 1}`,
      split: active.split,
      setupId: active.setupId,
      regime: active.regime,
      side: active.side,
      entryTime: active.entryTime,
      exitTime,
      entryPrice: active.entryPrice,
      exitPrice,
      notionalUsd: Number(active.notionalUsd.toFixed(2)),
      partialTaken: active.partialTaken,
      grossPnlUsd: Number(grossPnlUsd.toFixed(4)),
      totalCostsUsd: Number(totalCostsUsd.toFixed(4)),
      netPnlUsd: Number(netPnlUsd.toFixed(4)),
      exitReason: reason,
      entryExplanation: active.entryExplanation,
      barsHeld: exitIdx - active.entryIdx,
    });
    active = null;
  };

  for (let i = 57; i < closed.length; i++) {
    const bar = closed[i];
    const barSplit = splitFor(i);

    if (active) {
      if (active.side === 'LONG') {
        if (bar.high > active.peakPrice) active.peakPrice = bar.high;
        if (bar.low <= active.slPrice) {
          closeActive(active.slPrice, bar.openTime, i, active.partialTaken && config.trailingStopEnabled ? 'TRAILING_STOP' : 'STOP_LOSS');
        } else if (config.partialExitEnabled && !active.partialTaken && bar.high >= active.tp1Price) {
          const sellQty = active.remainingQty * 0.5;
          active.realizedGross += (active.tp1Price - active.entryPrice) * sellQty;
          active.realizedExitCost += sellQty * active.tp1Price * oneWayCostRate;
          active.remainingQty -= sellQty;
          active.partialTaken = true;
          active.slPrice = Math.max(active.slPrice, active.entryPrice * 1.0012);
        }
        if (active && bar.high >= active.tp2Price) {
          closeActive(active.tp2Price, bar.openTime, i, 'TAKE_PROFIT');
        } else if (active && active.partialTaken && config.trailingStopEnabled) {
          const atr = frame.atr14[i - 1] ?? active.entryPrice * 0.01;
          active.slPrice = Math.max(active.slPrice, active.peakPrice - atr * 1.5);
        }
      } else {
        if (bar.low < active.peakPrice) active.peakPrice = bar.low;
        if (bar.high >= active.slPrice) {
          closeActive(active.slPrice, bar.openTime, i, active.partialTaken && config.trailingStopEnabled ? 'TRAILING_STOP' : 'STOP_LOSS');
        } else if (config.partialExitEnabled && !active.partialTaken && bar.low <= active.tp1Price) {
          const sellQty = active.remainingQty * 0.5;
          active.realizedGross += (active.entryPrice - active.tp1Price) * sellQty;
          active.realizedExitCost += sellQty * active.tp1Price * oneWayCostRate;
          active.remainingQty -= sellQty;
          active.partialTaken = true;
          active.slPrice = Math.min(active.slPrice, active.entryPrice * 0.9988);
        }
        if (active && bar.low <= active.tp2Price) {
          closeActive(active.tp2Price, bar.openTime, i, 'TAKE_PROFIT');
        } else if (active && active.partialTaken && config.trailingStopEnabled) {
          const atr = frame.atr14[i - 1] ?? active.entryPrice * 0.01;
          active.slPrice = Math.min(active.slPrice, active.peakPrice + atr * 1.5);
        }
      }

      if (active && i - active.entryIdx >= config.maxHoldBars) {
        closeActive(bar.close, bar.openTime, i, 'MAX_HOLD');
      } else if (active && barSplit !== active.split) {
        closeActive(bar.open, bar.openTime, i, 'END_OF_SPLIT');
      }
    }

    if (!active && equity > 100 && i < closed.length - 1) {
      const btcBias = btcMap?.get(closed[i - 1].openTime) ?? 'NEUTRAL';
      const sig = evaluateGrokArenaBarSignal(closed, frame, i - 1, config, opts.onlySetup, btcBias);
      if (sig) {
        const notionalUsd = computeRiskBasedPositionUsd({
          equityUsd: equity,
          riskPerTradePct: config.riskPerTradePct,
          stopDistancePct: sig.stopLossPct,
          maxLeverage: config.maxLeverage,
          maxPositionPct: 35,
        });
        if (notionalUsd >= 25) {
          const entryPrice = bar.open;
          const qty = notionalUsd / entryPrice;
          const entryCostUsd = notionalUsd * oneWayCostRate;
          const slPrice = sig.side === 'LONG' ? entryPrice * (1 - sig.stopLossPct / 100) : entryPrice * (1 + sig.stopLossPct / 100);
          const tp1Price = sig.side === 'LONG' ? entryPrice * (1 + sig.partialTpPct / 100) : entryPrice * (1 - sig.partialTpPct / 100);
          const tp2Price = sig.side === 'LONG' ? entryPrice * (1 + sig.takeProfitPct / 100) : entryPrice * (1 - sig.takeProfitPct / 100);

          active = {
            side: sig.side,
            split: barSplit,
            setupId: sig.setupId,
            regime: sig.regime,
            entryIdx: i,
            entryTime: bar.openTime,
            entryPrice,
            notionalUsd,
            remainingQty: qty,
            entryCostUsd,
            realizedGross: 0,
            realizedExitCost: 0,
            slPrice,
            tp1Price,
            tp2Price,
            partialTaken: false,
            peakPrice: entryPrice,
            entryExplanation: sig.entryExplanation,
          };
        }
      }
    }

    let mtm = equity;
    if (active) {
      const diff = active.side === 'LONG' ? bar.close - active.entryPrice : active.entryPrice - bar.close;
      mtm = equity + active.realizedGross + diff * active.remainingQty - active.entryCostUsd - active.realizedExitCost;
    }
    if (mtm > peak) peak = mtm;
    const ddPct = peak > 0 ? Math.max(0, ((peak - mtm) / peak) * 100) : 0;
    equityCurve.push({ timestamp: bar.openTime, equityUsd: Number(mtm.toFixed(2)), drawdownPct: Number(ddPct.toFixed(3)), split: barSplit });
  }

  if (active) {
    const last = closed[closed.length - 1];
    closeActive(last.close, last.openTime, closed.length - 1, 'END_OF_SPLIT');
  }

  const barsPerYear = opts.interval === '4h' ? 2190 : opts.interval === '1d' ? 365 : 8760;
  const maxDdFor = (arr: Array<{ drawdownPct: number }>) => arr.reduce((m, p) => Math.max(m, p.drawdownPct), 0);

  const trainTrades = trades.filter((t) => t.split === 'TRAIN');
  const valTrades = trades.filter((t) => t.split === 'VALIDATION');
  const holdTrades = trades.filter((t) => t.split === 'HOLDOUT');

  const wfWindows: GrokArenaBacktestReport['walkForward'] = [];
  const winSize = Math.floor((closed.length - 57) / 4);
  if (winSize >= 30) {
    for (let w = 0; w < 4; w++) {
      const startIdx = 57 + w * winSize;
      const endIdx = w === 3 ? closed.length - 1 : Math.min(closed.length - 1, startIdx + winSize - 1);
      const tStart = closed[startIdx].openTime;
      const tEnd = closed[endIdx].openTime;
      const wTrades = trades.filter((t) => t.entryTime >= tStart && t.entryTime <= tEnd);
      const wCurve = equityCurve.filter((p) => p.timestamp >= tStart && p.timestamp <= tEnd);
      const st = computeTradeStats(wTrades.map((t) => t.netPnlUsd), startingCapital, maxDdFor(wCurve), wTrades.reduce((a, t) => a + t.totalCostsUsd, 0), barsPerYear);
      wfWindows.push({
        window: w + 1,
        startIso: new Date(tStart).toISOString().slice(0, 10),
        endIso: new Date(tEnd).toISOString().slice(0, 10),
        trades: st.trades,
        winRatePct: st.winRatePct,
        netPnlUsd: st.netPnlUsd,
        profitFactor: st.profitFactor,
        maxDrawdownPct: st.maxDrawdownPct,
      });
    }
  }

  const groupStats = (keyFn: (t: GrokArenaTrade) => string) => {
    const map: Record<string, { trades: number; winRatePct: number; netPnlUsd: number; expectancyUsd: number }> = {};
    const buckets = new Map<string, number[]>();
    for (const t of trades) {
      const k = keyFn(t);
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k)!.push(t.netPnlUsd);
    }
    for (const [k, pnls] of buckets.entries()) {
      const wins = pnls.filter((p) => p > 0).length;
      const net = pnls.reduce((a, b) => a + b, 0);
      map[k] = {
        trades: pnls.length,
        winRatePct: Number(((wins / pnls.length) * 100).toFixed(1)),
        netPnlUsd: Number(net.toFixed(2)),
        expectancyUsd: Number((net / pnls.length).toFixed(2)),
      };
    }
    return map;
  };

  const pnls = trades.map((t) => t.netPnlUsd);
  let bootstrapRisk: GrokArenaBacktestReport['bootstrapRisk'] = { ok: false, error: 'At least 2 trades required.' };
  let blockBootstrapRisk: GrokArenaBacktestReport['blockBootstrapRisk'] = { ok: false, error: 'At least 2 trades required.' };
  if (pnls.length >= 2) {
    try {
      bootstrapRisk = runMonteCarloRisk({ tradePnlsUsd: pnls, startingEquity: startingCapital, simulations: 1000, resamplingMethod: 'iid', seed: 42 });
    } catch (e) {
      bootstrapRisk = { ok: false, error: e instanceof Error ? e.message : 'IID bootstrap failed' };
    }
    try {
      blockBootstrapRisk = runMonteCarloRisk({ tradePnlsUsd: pnls, startingEquity: startingCapital, simulations: 1000, resamplingMethod: 'moving-block', seed: 42 });
    } catch (e) {
      blockBootstrapRisk = { ok: false, error: e instanceof Error ? e.message : 'Block bootstrap failed' };
    }
  }

  return {
    id: `grok-arena-bt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    engine: 'grok_arena_crypto',
    symbol: opts.symbol,
    interval: opts.interval,
    candleCount: closed.length,
    startingCapitalUsd: startingCapital,
    riskPerTradePct: config.riskPerTradePct,
    ranAt: new Date().toISOString(),
    splits: {
      train: {
        split: 'TRAIN',
        bars: trainEnd,
        ...computeTradeStats(trainTrades.map((t) => t.netPnlUsd), startingCapital, maxDdFor(equityCurve.filter((p) => p.split === 'TRAIN')), trainTrades.reduce((a, t) => a + t.totalCostsUsd, 0), barsPerYear),
      },
      validation: {
        split: 'VALIDATION',
        bars: valEnd - trainEnd,
        ...computeTradeStats(valTrades.map((t) => t.netPnlUsd), startingCapital, maxDdFor(equityCurve.filter((p) => p.split === 'VALIDATION')), valTrades.reduce((a, t) => a + t.totalCostsUsd, 0), barsPerYear),
      },
      holdout: {
        split: 'HOLDOUT',
        bars: closed.length - valEnd,
        ...computeTradeStats(holdTrades.map((t) => t.netPnlUsd), startingCapital, maxDdFor(equityCurve.filter((p) => p.split === 'HOLDOUT')), holdTrades.reduce((a, t) => a + t.totalCostsUsd, 0), barsPerYear),
      },
    },
    overall: computeTradeStats(pnls, startingCapital, maxDdFor(equityCurve), trades.reduce((a, t) => a + t.totalCostsUsd, 0), barsPerYear),
    walkForward: wfWindows,
    bySetup: groupStats((t) => t.setupId),
    byRegime: groupStats((t) => t.regime),
    bootstrapRisk,
    blockBootstrapRisk,
    equityCurve: equityCurve.slice(-400),
    trades: trades.slice(-150),
  };
}

export function evaluateGrokArenaComponentsIndependently(opts: {
  symbol: string;
  interval: MarketInterval;
  candles: OhlcvCandle[];
  btcCandles?: OhlcvCandle[];
  config?: Partial<GrokArenaConfig>;
}) {
  return GROK_ARENA_METHODOLOGY_MATRIX.map((spec) => {
    const r = runGrokArenaBacktest({
      symbol: opts.symbol,
      interval: opts.interval,
      candles: opts.candles,
      btcCandles: opts.btcCandles,
      config: opts.config,
      onlySetup: spec.setupId,
    });
    return {
      setupId: spec.setupId,
      name: spec.name,
      confidence: spec.confidence,
      overall: r.overall,
      holdout: r.splits.holdout,
    };
  });
}

export interface GrokArenaWatchlistItem {
  symbol: string;
  source?: string;
  lastClose: number;
  vwap24: number | null;
  distanceFromVwapPct: number | null;
  priorHigh24: number | null;
  priorLow24: number | null;
  relVol: number;
  atrExpansion: number;
  catalystScore: number;
  regime: MarketRegime8;
  btcBias: 'BULL' | 'BEAR' | 'NEUTRAL';
  bias: 'LONG' | 'SHORT' | 'TWO_WAY' | 'NO_TRADE';
  longTrigger: string;
  shortTrigger: string;
  invalidation: string;
  suggestedNotionalUsd: number | null;
  signal: GrokArenaSignal | null;
}

/**
 * Generates a causal catalyst-driven crypto watchlist for Grok Bot Trading
 * using relative volume, ATR expansion, rolling 24h VWAP, prior 24h levels,
 * BTC directional context, and all enabled Arena-adapted crypto setups.
 */
export function buildGrokArenaWatchlist(opts: {
  entries: Array<{ symbol: string; source?: string; candles: OhlcvCandle[] }>;
  btcCandles?: OhlcvCandle[];
  config?: Partial<GrokArenaConfig>;
  equityUsd?: number;
}): GrokArenaWatchlistItem[] {
  const config: GrokArenaConfig = {
    ...DEFAULT_GROK_ARENA_CONFIG,
    ...(opts.config ?? {}),
    enabledSetups: {
      ...DEFAULT_GROK_ARENA_CONFIG.enabledSetups,
      ...(opts.config?.enabledSetups ?? {}),
    },
  };
  const equityUsd = opts.equityUsd ?? 10_000;
  const btcMap = opts.btcCandles ? buildBtcContextMap(opts.btcCandles) : null;
  const items: GrokArenaWatchlistItem[] = [];

  for (const entry of opts.entries) {
    const closed = entry.candles.filter((c) => c.closed !== false);
    if (closed.length < 60) continue;
    const frame = buildCryptoIndicatorFrame(closed, 24);
    const i = closed.length - 1;
    const c = closed[i];
    const vwap = frame.vwap24[i];
    const hi24 = frame.priorHigh24[i];
    const lo24 = frame.priorLow24[i];
    const atr = frame.atr14[i];
    const relVol = Number((frame.relVol[i] ?? 0).toFixed(2));
    const range = Math.max(1e-9, c.high - c.low);
    const atrExpansion = atr && atr > 0 ? Number((range / atr).toFixed(2)) : 1;
    const distanceFromVwapPct =
      vwap && vwap > 0 ? Number((((c.close - vwap) / vwap) * 100).toFixed(2)) : null;

    const btcBias = btcMap?.get(c.openTime) ?? 'NEUTRAL';
    const regime = frame.regimes[i];
    const sig = evaluateGrokArenaBarSignal(closed, frame, i, config, undefined, btcBias);

    // Catalyst score blends RVOL surge, range/ATR expansion, and proximity to key 24h levels (0–100)
    const levelBonus =
      (hi24 !== null && Math.abs(c.close - hi24) / Math.max(c.close, 1e-9) < 0.008) ||
      (lo24 !== null && Math.abs(c.close - lo24) / Math.max(c.close, 1e-9) < 0.008)
        ? 15
        : 0;
    const catalystScore = Math.max(
      0,
      Math.min(100, Math.round(relVol * 28 + atrExpansion * 20 + levelBonus))
    );

    const e20 = frame.ema20[i];
    const e50 = frame.ema50[i];
    let bias: GrokArenaWatchlistItem['bias'] = 'NO_TRADE';
    if (sig) {
      bias = sig.side;
    } else if (vwap !== null && e20 !== null && e50 !== null) {
      const aboveVwap = c.close > vwap;
      const trendUp = e20 > e50;
      const trendDown = e20 < e50;
      if (aboveVwap && trendUp && btcBias !== 'BEAR' && relVol >= 0.85) {
        bias = 'LONG';
      } else if (!aboveVwap && trendDown && btcBias !== 'BULL' && relVol >= 0.85) {
        bias = 'SHORT';
      } else if (hi24 !== null && lo24 !== null && relVol >= 1.1) {
        bias = 'TWO_WAY';
      }
    }

    const longTrigger = hi24 !== null
      ? `Reclaim/break > ${hi24.toFixed(2)} above VWAP (${vwap?.toFixed(2) ?? '—'})`
      : `Reclaim 24h VWAP (${vwap?.toFixed(2) ?? '—'})`;
    const shortTrigger = lo24 !== null
      ? `Lose/break < ${lo24.toFixed(2)} below VWAP (${vwap?.toFixed(2) ?? '—'})`
      : `Reject 24h VWAP (${vwap?.toFixed(2) ?? '—'})`;

    const suggestedNotionalUsd = sig
      ? Number(
          computeRiskBasedPositionUsd({
            equityUsd,
            riskPerTradePct: config.riskPerTradePct,
            stopDistancePct: sig.stopLossPct,
            maxLeverage: config.maxLeverage,
            maxPositionPct: 35,
          }).toFixed(2)
        )
      : null;

    items.push({
      symbol: entry.symbol,
      source: entry.source,
      lastClose: c.close,
      vwap24: vwap !== null ? Number(vwap.toFixed(4)) : null,
      distanceFromVwapPct,
      priorHigh24: hi24 !== null ? Number(hi24.toFixed(4)) : null,
      priorLow24: lo24 !== null ? Number(lo24.toFixed(4)) : null,
      relVol,
      atrExpansion,
      catalystScore,
      regime,
      btcBias,
      bias,
      longTrigger,
      shortTrigger,
      invalidation: sig?.invalidation ?? (vwap !== null ? `Lose/reclaim 24h VWAP (${vwap.toFixed(2)})` : 'ATR stop invalidation'),
      suggestedNotionalUsd,
      signal: sig,
    });
  }

  return items.sort((a, b) => Number(Boolean(b.signal)) - Number(Boolean(a.signal)) || b.catalystScore - a.catalystScore);
}

