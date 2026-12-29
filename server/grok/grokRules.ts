import { computeADX, computeATR, computeEMA, computeRSI, computeSMA } from '../ai/indicators.ts';
import type { OhlcvCandle } from '../../src/aiTypes.ts';
import { computeAtrChannelSignals, type AtrChannelParams } from './grokValidationEngine.ts';

export type EpistemicCategory = 'VERIFIED' | 'INFERRED' | 'HYPOTHESIS' | 'UNAVAILABLE';

export type GrokExecutableStrategyId =
  | 'grok_trend_momentum'
  | 'grok_rsi_pullback'
  | 'grok_atr_breakout'
  | 'grok_atr_ema200'
  | 'grok_mean_reversion'
  | 'grok_200dma_rsi10';

export interface GrokRuleDefinition {
  id: string;
  name: string;
  category: EpistemicCategory;
  executable: boolean;
  strategyId?: GrokExecutableStrategyId;
  summary: string;
  evidenceNote: string;
  parameters?: Record<string, number>;
  defaultStopLossPct?: number;
  defaultTakeProfitPct?: number;
}

/**
 * Transparent epistemic catalog for Grok Bot Trading.
 * Explicitly distinguishes verified reproducible mechanics, inferred behavioral
 * patterns, experimental hypotheses, and unavailable private details.
 */
export const GROK_RULE_CATALOG: GrokRuleDefinition[] = [
  {
    id: 'rule_crypto_only_universe',
    name: 'Cryptocurrency-Only Universe Enforcement',
    category: 'VERIFIED',
    executable: false,
    summary: 'All signals, backtests, evidence imports, and PAPER orders are restricted strictly to cryptocurrency pairs.',
    evidenceNote: 'Verified requirement enforced deterministically by server/grok/grokCryptoGuard.ts.',
  },
  {
    id: 'rule_cost_and_holdout_quarantine',
    name: 'Cost-Adjusted Execution & Holdout Quarantine',
    category: 'VERIFIED',
    executable: false,
    summary: 'Every backtest deducts taker fees, slippage, and spread; holdout windows are tracked in a one-time consumption registry.',
    evidenceNote: 'Verified inside server/grok/grokBacktester.ts. Signals evaluate strictly on closed candle t and execute at bar t+1 open.',
  },
  {
    id: 'rule_risk_bounded_sizing',
    name: 'Hard Risk Caps & Drawdown Circuit Breaker',
    category: 'VERIFIED',
    executable: false,
    summary: 'Per-position cap, total exposure cap, daily loss limit, max simultaneous positions, and max drawdown halt are enforced on every PAPER order.',
    evidenceNote: 'Verified inside server/grok/grokStore.ts independently of Vibe Trading and Arbitrage Trading.',
  },
  {
    id: 'grok_trend_momentum',
    name: 'EMA-20 / EMA-50 Trend Momentum',
    category: 'INFERRED',
    executable: true,
    strategyId: 'grok_trend_momentum',
    summary: 'Enters LONG when EMA(20) crosses above or holds above EMA(50) with RSI(14) > 52 and volume above 20-bar average; SHORT on mirror breakdown.',
    evidenceNote: 'Inferred from observable trend-following behavior in public crypto arena trading logs. Requires independent backtest verification.',
    parameters: { fastEma: 20, slowEma: 50, rsiPeriod: 14, volPeriod: 20 },
    defaultStopLossPct: 2.2,
    defaultTakeProfitPct: 4.5,
  },
  {
    id: 'grok_rsi_pullback',
    name: 'RSI Pullback in Primary Trend',
    category: 'INFERRED',
    executable: true,
    strategyId: 'grok_rsi_pullback',
    summary: 'Buys oversold pullbacks (RSI crosses back above 38) while close remains above EMA(50); shorts overbought rallies below EMA(50).',
    evidenceNote: 'Inferred from dip-buying / bounce-selling entries observed in public LLM trading evaluations.',
    parameters: { trendEma: 50, rsiPeriod: 14, rsiLong: 38, rsiShort: 62 },
    defaultStopLossPct: 2.0,
    defaultTakeProfitPct: 3.8,
  },
  {
    id: 'grok_atr_breakout',
    name: 'Volatility-Expansion Channel Breakout',
    category: 'HYPOTHESIS',
    executable: true,
    strategyId: 'grok_atr_breakout',
    summary: 'Enters when price breaks the prior 20-bar high/low accompanied by an ATR(14) expansion relative to its 30-bar baseline.',
    evidenceNote: 'Experimental hypothesis designed to test whether breakout momentum persists after crypto perp/spot taker fees.',
    parameters: { channelPeriod: 20, atrPeriod: 14 },
    defaultStopLossPct: 2.5,
    defaultTakeProfitPct: 5.0,
  },
  {
    id: 'grok_atr_ema200',
    name: 'ATR Channel Breakdown + EMA200',
    category: 'HYPOTHESIS',
    executable: true,
    strategyId: 'grok_atr_ema200',
    summary: 'Higher-frequency ATR channel breakouts: price aligned with EMA200 and EMA200 slope, EMA20/50 momentum alignment, ADX(14) >= 18 with directional DI confirmation, ATR expansion, and breakout close at least 0.05 ATR beyond the 20-bar channel. Risk remains 0.5% per trade; experimental pending walk-forward validation.',
    evidenceNote: 'Uses the same causal ATR validation engine as Research Lab variant atr_ema200_trend. Historical validation is not a profitability guarantee.',
    parameters: { channelPeriod: 20, atrPeriod: 14, atrBasePeriod: 30, emaFast: 20, emaMedium: 50, emaTrend: 200, emaSlopeLookback: 10, adxPeriod: 14, adxMin: 18, breakoutAtrBuffer: 0.05, atrExpansion: 1.05, stopAtrMultiple: 2, riskPerTradePct: 0.5 },
    defaultStopLossPct: 2.5,
    defaultTakeProfitPct: 5.0,
  },
  {
    id: 'grok_mean_reversion',
    name: 'Short-Horizon SMA Z-Score Reversion',
    category: 'HYPOTHESIS',
    executable: true,
    strategyId: 'grok_mean_reversion',
    summary: 'Fades extreme deviations exceeding ±2.0 standard deviations from SMA(20) back toward the rolling mean.',
    evidenceNote: 'Experimental hypothesis to test whether range-bound reversion complements trend-following rules in sideways regimes.',
    parameters: { period: 20, zEntry: 2.0 },
    defaultStopLossPct: 1.8,
    defaultTakeProfitPct: 3.0,
  },
  {
    id: 'grok_200dma_rsi10',
    name: '200-DMA + RSI(10) Mean Reversion',
    category: 'HYPOTHESIS',
    executable: true,
    strategyId: 'grok_200dma_rsi10',
    summary: 'Long-only mean reversion: enter when daily close is above SMA(200) and RSI(10) < 30; exit when RSI(10) crosses above 40 or after 10 daily bars. Crypto adaptation requires independent validation.',
    evidenceNote: 'Inspired by a reported S&P 500 study; its historical result is not assumed to transfer to crypto. This implementation is an unvalidated crypto hypothesis.',
    parameters: { dmaPeriod: 200, rsiPeriod: 10, entryRsi: 30, exitRsi: 40, maxHoldBars: 10 },
    defaultStopLossPct: 2.5,
    defaultTakeProfitPct: 5.0,
  },
  {
    id: 'unavail_private_system_prompt',
    name: 'Grok Private System Instructions',
    category: 'UNAVAILABLE',
    executable: false,
    summary: 'Grok’s internal system prompts, private decision weights, and non-public reasoning templates are not accessible.',
    evidenceNote: 'Explicitly marked unavailable. ALV3 never fabricates private model instructions.',
  },
  {
    id: 'unavail_proprietary_x_stream',
    name: 'Proprietary Real-Time X Sentiment Feed',
    category: 'UNAVAILABLE',
    executable: false,
    summary: 'Live private X/social sentiment signals used by xAI products are not exposed without a dedicated authorized API integration.',
    evidenceNote: 'Unavailable in this environment. Only verifiable exchange OHLCV data and user-imported observable trade logs are used.',
  },
  {
    id: 'unavail_discretionary_overrides',
    name: 'Undisclosed Discretionary Timing Overrides',
    category: 'UNAVAILABLE',
    executable: false,
    summary: 'Any human or hidden post-hoc overrides made during external arena competitions cannot be independently reconstructed.',
    evidenceNote: 'Unavailable. ALV3 reproduces only explicit causal rules and reports actual statistical outcomes.',
  },
];

export type GrokBarSignal = 'LONG' | 'SHORT' | null;

function computeRollingAtr(candles: OhlcvCandle[], period = 14): Array<number | null> {
  const out: Array<number | null> = new Array(candles.length).fill(null);
  if (candles.length < period + 1) return out;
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
 * Generates strictly causal bar signals (computed from bars <= i with zero look-ahead).
 */
export function computeGrokSignals(
  strategyId: GrokExecutableStrategyId,
  candles: OhlcvCandle[]
): GrokBarSignal[] {
  const n = candles.length;
  const signals: GrokBarSignal[] = new Array(n).fill(null);
  if (n < 60) return signals;

  const closes = candles.map((c) => c.close);
  const volumes = candles.map((c) => c.volume);

  if (strategyId === 'grok_trend_momentum') {
    const ema20 = computeEMA(closes, 20);
    const ema50 = computeEMA(closes, 50);
    const rsi14 = computeRSI(closes, 14);
    const volSma = computeSMA(volumes, 20);

    for (let i = 51; i < n; i++) {
      const e20 = ema20[i];
      const e50 = ema50[i];
      const e20Prev = ema20[i - 1];
      const e50Prev = ema50[i - 1];
      const r = rsi14[i];
      const vs = volSma[i];
      if (e20 === null || e50 === null || e20Prev === null || e50Prev === null || r === null || vs === null) {
        continue;
      }
      const volOk = volumes[i] >= vs * 0.9;
      if (volOk && e20 > e50 && (e20Prev <= e50Prev || candles[i].close > candles[i - 1].high) && r > 52 && r < 74) {
        signals[i] = 'LONG';
      } else if (volOk && e20 < e50 && (e20Prev >= e50Prev || candles[i].close < candles[i - 1].low) && r < 48 && r > 26) {
        signals[i] = 'SHORT';
      }
    }
    return signals;
  }

  if (strategyId === 'grok_rsi_pullback') {
    const ema50 = computeEMA(closes, 50);
    const rsi14 = computeRSI(closes, 14);
    for (let i = 52; i < n; i++) {
      const e50 = ema50[i];
      const r = rsi14[i];
      const rPrev = rsi14[i - 1];
      if (e50 === null || r === null || rPrev === null) continue;
      if (closes[i] > e50 && rPrev <= 38 && r > 38) {
        signals[i] = 'LONG';
      } else if (closes[i] < e50 && rPrev >= 62 && r < 62) {
        signals[i] = 'SHORT';
      }
    }
    return signals;
  }

  if (strategyId === 'grok_atr_ema200') {
    const params: AtrChannelParams = {
      label: 'ATR Channel + EMA200 Quality Trend',
      atrPeriod: 14, atrBasePeriod: 30,
      atrExpansionMult: 1.03, channelPeriod: 20, entryConfirm: 'CLOSE_BREAK',
      stopLossPct: 2.5, takeProfitPct: 5, trailingAtrMult: 0, maxHoldBars: 48,
      sizingMode: 'RISK_PCT', positionPct: 20, riskPerTradePct: 0.5,
      trendFilter: 'EMA200', volFilter: 'EXPANSION_105', allowLong: true, allowShort: true,
    };
    const channelSignals = computeAtrChannelSignals(candles, params);
    const closes = candles.map((c) => c.close);
    const ema20 = computeEMA(closes, 20);
    const ema50 = computeEMA(closes, 50);
    const ema200 = computeEMA(closes, 200);
    const adx = computeADX(candles, 14);
    const atr = computeATR(candles, 14);
    return channelSignals.map((signal, i) => {
      const slopeLookback = 10;
      if (!signal || i < slopeLookback || ema20[i] === null || ema50[i] === null ||
          ema200[i] === null || ema200[i - slopeLookback] === null ||
          adx.adx[i] === null || atr[i] === null) return null;
      // Lower ADX threshold increases opportunity count while retaining a minimum trend-strength gate.
      if (adx.adx[i]! < 18) return null;
      const ema200Rising = ema200[i]! > ema200[i - slopeLookback]!;
      const ema200Falling = ema200[i]! < ema200[i - slopeLookback]!;
      const priorHigh = Math.max(...candles.slice(i - 20, i).map((bar) => bar.high));
      const priorLow = Math.min(...candles.slice(i - 20, i).map((bar) => bar.low));
      const breakoutBuffer = atr[i]! * 0.05;
      if (signal === 'LONG' &&
          !(closes[i] > ema200[i]! && ema20[i]! > ema50[i]! && ema200Rising &&
            adx.plusDi[i]! > adx.minusDi[i]! && closes[i] >= priorHigh + breakoutBuffer)) return null;
      if (signal === 'SHORT' &&
          !(closes[i] < ema200[i]! && ema20[i]! < ema50[i]! && ema200Falling &&
            adx.minusDi[i]! > adx.plusDi[i]! && closes[i] <= priorLow - breakoutBuffer)) return null;
      return signal;
    });
  }

  if (strategyId === 'grok_atr_breakout') {
    const atr = computeRollingAtr(candles, 14);
    const atrBase = computeSMA(
      atr.map((v) => v ?? 0),
      30
    );
    for (let i = 45; i < n; i++) {
      const curAtr = atr[i];
      const baseAtr = atrBase[i];
      if (curAtr === null || baseAtr === null || baseAtr <= 0) continue;
      if (curAtr < baseAtr * 1.05) continue;

      let priorHigh = -Infinity;
      let priorLow = Infinity;
      for (let j = i - 20; j < i; j++) {
        if (candles[j].high > priorHigh) priorHigh = candles[j].high;
        if (candles[j].low < priorLow) priorLow = candles[j].low;
      }
      if (closes[i] > priorHigh) signals[i] = 'LONG';
      else if (closes[i] < priorLow) signals[i] = 'SHORT';
    }
    return signals;
  }

  if (strategyId === 'grok_200dma_rsi10') {
    const sma200 = computeSMA(closes, 200);
    const rsi10 = computeRSI(closes, 10);
    for (let i = 200; i < n; i++) {
      const trend = sma200[i];
      const rsi = rsi10[i];
      const prevRsi = rsi10[i - 1];
      if (trend === null || rsi === null || prevRsi === null) continue;
      if (closes[i] > trend && rsi < 30) {
        signals[i] = 'LONG';
      } else if (prevRsi <= 40 && rsi > 40) {
        // SHORT is an exit cue for an open long, never an entry cue for this strategy.
        signals[i] = 'SHORT';
      }
    }
    return signals;
  }

  // grok_mean_reversion
  const sma20 = computeSMA(closes, 20);
  for (let i = 25; i < n; i++) {
    const mean = sma20[i];
    if (mean === null) continue;
    let sq = 0;
    for (let j = i - 19; j <= i; j++) {
      const d = closes[j] - mean;
      sq += d * d;
    }
    const std = Math.sqrt(sq / 20);
    if (std <= 0) continue;
    const z = (closes[i] - mean) / std;
    if (z <= -2.0) signals[i] = 'LONG';
    else if (z >= 2.0) signals[i] = 'SHORT';
  }
  return signals;
}

export function getGrokRuleByStrategyId(id: GrokExecutableStrategyId): GrokRuleDefinition {
  const found = GROK_RULE_CATALOG.find((r) => r.strategyId === id);
  if (!found) throw new Error(`Unknown Grok strategy: ${id}`);
  return found;
}
