import {
  computeADX,
  computeATR,
  computeBollingerBands,
  computeEMA,
  computeMACD,
  computeRSI,
  computeSMA,
  computeSuperTrend,
} from './indicators.ts';
import type { OhlcvCandle } from '../../src/aiTypes.ts';

export type MarketRegime8 =
  | 'STRONG_BULL'
  | 'WEAK_BULL'
  | 'SIDEWAYS'
  | 'WEAK_BEAR'
  | 'STRONG_BEAR'
  | 'HIGH_VOL'
  | 'LOW_VOL'
  | 'UNCERTAIN';

export interface RepoResearchEntry {
  repo: string;
  url: string;
  license: string;
  compatibility: 'ADOPTED_PATTERN' | 'PARTIAL_REFERENCE' | 'NOT_DIRECTLY_COMPATIBLE';
  reusableComponents: string[];
  integrationNote: string;
}

/**
 * Factual research & license audit for repositories supplied for ALV3.
 * No source code is blindly copied; only compatible concepts/patterns are implemented
 * natively in TypeScript inside ALV3's causal engine.
 */
export const REPO_RESEARCH_CATALOG: RepoResearchEntry[] = [
  {
    repo: 'ccxt/ccxt',
    url: 'https://github.com/ccxt/ccxt',
    license: 'MIT',
    compatibility: 'PARTIAL_REFERENCE',
    reusableComponents: ['Unified REST/OHLCV/ticker normalization', 'Rate-limit & timestamp validation concepts'],
    integrationNote: 'Permissive MIT license. ALV3 uses native Node/fetch multi-exchange adapters (Binance/OKX/Bybit) with REST fallback; CCXT can be added when authenticated multi-exchange LIVE routing is enabled.',
  },
  {
    repo: 'dcajasn/Riskfolio-Lib',
    url: 'https://github.com/dcajasn/Riskfolio-Lib',
    license: 'BSD-3-Clause',
    compatibility: 'ADOPTED_PATTERN',
    reusableComponents: ['Inverse-volatility & risk-parity weighting concepts', 'Drawdown & CVaR/tail-risk evaluation'],
    integrationNote: 'Python/cvxpy library; cannot run directly inside Node runtime. Its risk-parity & volatility-scaled position sizing principles are implemented natively alongside existing server/vibe/vibeQuant.ts portfolio optimizer.',
  },
  {
    repo: 'freqtrade/freqtrade',
    url: 'https://github.com/freqtrade/freqtrade',
    license: 'GPL-3.0',
    compatibility: 'PARTIAL_REFERENCE',
    reusableComponents: ['Dry-run/paper separation', 'Lookahead-bias discipline', 'Walk-forward & ROI/trailing stop patterns'],
    integrationNote: 'Strong copyleft GPL-3.0 Python bot — code is NOT copied into ALV3. Conceptual ideas (strict closed-candle evaluation, fee-adjusted dry-run simulation, trailing stop rules) are independently implemented in TypeScript.',
  },
  {
    repo: '51bitquant/howtrader',
    url: 'https://github.com/51bitquant/howtrader',
    license: 'MIT',
    compatibility: 'ADOPTED_PATTERN',
    reusableComponents: ['Event-driven crypto bar execution concepts', 'Risk-per-trade stop sizing', 'Spot/perp separation'],
    integrationNote: 'MIT-licensed Python/vn.py crypto fork. Architectural ideas for clean crypto event loops and stop-distance position sizing are implemented natively in TypeScript.',
  },
  {
    repo: 'je-suis-tm/quant-trading',
    url: 'https://github.com/je-suis-tm/quant-trading',
    license: 'Apache-2.0',
    compatibility: 'ADOPTED_PATTERN',
    reusableComponents: ['RSI/Bollinger/MACD setups', 'Breakout channel mechanics', 'Monte Carlo simulation diagnostics'],
    integrationNote: 'Apache-2.0 Python research scripts. Classical breakout, mean-reversion, and Monte Carlo drawdown concepts are implemented cleanly in ALV3 TypeScript modules.',
  },
  {
    repo: 'EliteQuant/EliteQuant',
    url: 'https://github.com/EliteQuant/EliteQuant',
    license: 'Apache-2.0',
    compatibility: 'PARTIAL_REFERENCE',
    reusableComponents: ['Multi-engine separation', 'Order/risk gateway layering', 'Independent ledger accounting'],
    integrationNote: 'Apache-2.0 C++/Python framework. Adopted its strict separation between signal generation, risk validation, and execution accounting across Vibe, Grok, and Arbitrage.',
  },
  {
    repo: 'StockSharp/StockSharp',
    url: 'https://github.com/StockSharp/StockSharp',
    license: 'Custom Proprietary EULA',
    compatibility: 'NOT_DIRECTLY_COMPATIBLE',
    reusableComponents: ['High-level strategy lifecycle state machine (stopped/running/paused/emergency)'],
    integrationNote: 'Custom proprietary C# license — no code reused. Only standard lifecycle state concepts inform ALV3 engine controls.',
  },
  {
    repo: 'quant-science/sunday-quant-scientist',
    url: 'https://github.com/quant-science/sunday-quant-scientist',
    license: 'No explicit license',
    compatibility: 'PARTIAL_REFERENCE',
    reusableComponents: ['Systematic OOS validation workflow', 'Regime-aware research checklist'],
    integrationNote: 'Educational content without an explicit license file — no code copied. Used purely as research workflow inspiration.',
  },
  {
    repo: 'cybergeekgyan/Quant-Developers-Resources',
    url: 'https://github.com/cybergeekgyan/Quant-Developers-Resources',
    license: 'MIT',
    compatibility: 'PARTIAL_REFERENCE',
    reusableComponents: ['Curated references for execution realism, Sharpe/Sortino, and slippage modeling'],
    integrationNote: 'Curated reference index; informed metrics selection (Sortino, expectancy, profit factor, consecutive losses).',
  },
  {
    repo: 'HKUDS/Vibe-Trading',
    url: 'https://github.com/HKUDS/Vibe-Trading',
    license: 'Project Reference (existing adapter)',
    compatibility: 'ADOPTED_PATTERN',
    reusableComponents: ['Existing server/vibe/* factor discovery, holdout registry, forward shadow pipeline'],
    integrationNote: 'Already integrated in ALV3 via server/vibe/*; preserved intact alongside the new unified Vibe Strategy engine.',
  },
  {
    repo: 'TradingAgents & AutoHedge',
    url: 'https://github.com/TauricResearch/TradingAgents',
    license: 'Research Reference',
    compatibility: 'PARTIAL_REFERENCE',
    reusableComponents: ['Structured bull/bear thesis separation', 'Independent risk-officer veto before execution'],
    integrationNote: 'Conceptual separation between thesis generation and server-side hard risk gating implemented inside Vibe and Grok engines.',
  },
];

export interface CryptoIndicatorFrame {
  closes: number[];
  volumes: number[];
  sma20: Array<number | null>;
  ema9: Array<number | null>;
  ema21: Array<number | null>;
  ema20: Array<number | null>;
  ema50: Array<number | null>;
  ema200: Array<number | null>;
  rsi14: Array<number | null>;
  macd: Array<number | null>;
  macdSignal: Array<number | null>;
  macdHist: Array<number | null>;
  atr14: Array<number | null>;
  atrBaseline: Array<number | null>;
  adx14: Array<number | null>;
  plusDi14: Array<number | null>;
  minusDi14: Array<number | null>;
  supertrendDir: Array<number | null>;
  bbUpper: Array<number | null>;
  bbMiddle: Array<number | null>;
  bbLower: Array<number | null>;
  bbPctB: Array<number | null>;
  bbWidthPct: Array<number | null>;
  bbWidthAvg: Array<number | null>;
  volSma20: Array<number | null>;
  relVol: Array<number | null>;
  vwap24: Array<number | null>;
  priorHigh24: Array<number | null>;
  priorLow24: Array<number | null>;
  regimes: MarketRegime8[];
}

export function computeRollingVWAP(candles: OhlcvCandle[], window = 24): Array<number | null> {
  const out: Array<number | null> = new Array(candles.length).fill(null);
  if (window <= 0 || candles.length === 0) return out;
  let pvSum = 0;
  let vSum = 0;
  for (let i = 0; i < candles.length; i++) {
    const typical = (candles[i].high + candles[i].low + candles[i].close) / 3;
    const v = Math.max(0, candles[i].volume);
    pvSum += typical * v;
    vSum += v;
    if (i >= window) {
      const oldTypical = (candles[i - window].high + candles[i - window].low + candles[i - window].close) / 3;
      const oldV = Math.max(0, candles[i - window].volume);
      pvSum -= oldTypical * oldV;
      vSum -= oldV;
    }
    if (i >= Math.min(window - 1, 5) && vSum > 0) {
      out[i] = pvSum / vSum;
    }
  }
  return out;
}

/**
 * Strictly causal prior window high/low (uses bars [i - lookback, i - 1] ONLY — never includes bar i).
 */
export function computePriorLevels(
  candles: OhlcvCandle[],
  lookback = 24
): { high: Array<number | null>; low: Array<number | null> } {
  const high: Array<number | null> = new Array(candles.length).fill(null);
  const low: Array<number | null> = new Array(candles.length).fill(null);
  for (let i = lookback; i < candles.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - lookback; j < i; j++) {
      if (candles[j].high > hi) hi = candles[j].high;
      if (candles[j].low < lo) lo = candles[j].low;
    }
    high[i] = hi;
    low[i] = lo;
  }
  return { high, low };
}

export function buildCryptoIndicatorFrame(candles: OhlcvCandle[], lookback = 24): CryptoIndicatorFrame {
  const closes = candles.map((c) => c.close);
  const volumes = candles.map((c) => c.volume);
  const sma20 = computeSMA(closes, 20);
  const ema9 = computeEMA(closes, 9);
  const ema21 = computeEMA(closes, 21);
  const ema20 = computeEMA(closes, 20);
  const ema50 = computeEMA(closes, 50);
  const ema200 = computeEMA(closes, 200);
  const rsi14 = computeRSI(closes, 14);
  const macdObj = computeMACD(closes, 12, 26, 9);
  const atr14 = computeATR(candles, 14);
  const atrBaseline = computeSMA(
    atr14.map((v) => v ?? 0),
    30
  );
  const adxObj = computeADX(candles, 14);
  const st = computeSuperTrend(candles, 10, 3);
  const bb = computeBollingerBands(closes, 20, 2);
  const bbWidthPct = bb.middle.map((m, i) => {
    const u = bb.upper[i];
    const l = bb.lower[i];
    if (m === null || u === null || l === null || m <= 0) return null;
    return ((u - l) / m) * 100;
  });
  const bbWidthAvg = computeSMA(
    bbWidthPct.map((v) => v ?? 0),
    30
  );
  const volSma20 = computeSMA(volumes, 20);
  const relVol = volumes.map((v, i) => {
    const avg = volSma20[i];
    return avg !== null && avg > 0 ? v / avg : null;
  });
  const vwap24 = computeRollingVWAP(candles, 24);
  const prior = computePriorLevels(candles, lookback);

  const regimes: MarketRegime8[] = candles.map((c, i) => {
    const atr = atr14[i];
    const adx = adxObj.adx[i];
    const e20 = ema20[i];
    const e50 = ema50[i];
    const pdi = adxObj.plusDi[i] ?? 0;
    const mdi = adxObj.minusDi[i] ?? 0;
    if (i < 55 || atr === null || adx === null || e20 === null || e50 === null || c.close <= 0) {
      return 'UNCERTAIN';
    }
    const atrPct = (atr / c.close) * 100;
    const atrBase = atrBaseline[i];
    const isHighVol = atrPct >= 3.2 || (atrBase !== null && atrBase > 0 && atr >= atrBase * 1.65);
    if (isHighVol) return 'HIGH_VOL';

    const upStack = c.close > e20 && e20 > e50;
    const downStack = c.close < e20 && e20 < e50;
    if (adx >= 24 && upStack && pdi > mdi) return 'STRONG_BULL';
    if (adx >= 24 && downStack && mdi > pdi) return 'STRONG_BEAR';
    if (adx >= 17 && upStack) return 'WEAK_BULL';
    if (adx >= 17 && downStack) return 'WEAK_BEAR';
    if (atrPct <= 0.65 && adx < 18) return 'LOW_VOL';
    if (adx < 18) return 'SIDEWAYS';
    return 'UNCERTAIN';
  });

  return {
    closes,
    volumes,
    sma20,
    ema9,
    ema21,
    ema20,
    ema50,
    ema200,
    rsi14,
    macd: macdObj.macd,
    macdSignal: macdObj.signal,
    macdHist: macdObj.histogram,
    atr14,
    atrBaseline,
    adx14: adxObj.adx,
    plusDi14: adxObj.plusDi,
    minusDi14: adxObj.minusDi,
    supertrendDir: st.direction,
    bbUpper: bb.upper,
    bbMiddle: bb.middle,
    bbLower: bb.lower,
    bbPctB: bb.pctB,
    bbWidthPct,
    bbWidthAvg,
    volSma20,
    relVol,
    vwap24,
    priorHigh24: prior.high,
    priorLow24: prior.low,
    regimes,
  };
}

/**
 * Computes strictly causal BTC directional bias aligned onto target candle openTimes.
 */
export function buildBtcContextMap(btcCandles: OhlcvCandle[]): Map<number, 'BULL' | 'BEAR' | 'NEUTRAL'> {
  const out = new Map<number, 'BULL' | 'BEAR' | 'NEUTRAL'>();
  if (btcCandles.length < 60) return out;
  const closes = btcCandles.map((c) => c.close);
  const ema20 = computeEMA(closes, 20);
  const ema50 = computeEMA(closes, 50);
  for (let i = 0; i < btcCandles.length; i++) {
    const e20 = ema20[i];
    const e50 = ema50[i];
    if (e20 === null || e50 === null) {
      out.set(btcCandles[i].openTime, 'NEUTRAL');
    } else if (closes[i] > e20 && e20 > e50) {
      out.set(btcCandles[i].openTime, 'BULL');
    } else if (closes[i] < e20 && e20 < e50) {
      out.set(btcCandles[i].openTime, 'BEAR');
    } else {
      out.set(btcCandles[i].openTime, 'NEUTRAL');
    }
  }
  return out;
}

export function computeRiskBasedPositionUsd(params: {
  equityUsd: number;
  riskPerTradePct: number;
  stopDistancePct: number;
  maxLeverage: number;
  maxPositionPct?: number;
}): number {
  const { equityUsd, riskPerTradePct, stopDistancePct, maxLeverage, maxPositionPct = 35 } = params;
  if (!Number.isFinite(equityUsd) || equityUsd <= 0) return 0;
  const safeStopPct = Math.max(0.25, stopDistancePct);
  const riskUsd = equityUsd * (Math.max(0.05, riskPerTradePct) / 100);
  const rawNotional = riskUsd / (safeStopPct / 100);
  const leverageCap = equityUsd * Math.max(0.1, maxLeverage);
  const posCap = equityUsd * (maxPositionPct / 100);
  return Math.max(0, Math.min(rawNotional, leverageCap, posCap));
}

export function computeTradeStats(
  pnls: number[],
  startingCapital: number,
  maxDrawdownPct: number,
  totalCostsUsd: number,
  barsPerYear = 8760
) {
  const wins = pnls.filter((p) => p > 0);
  const losses = pnls.filter((p) => p < 0);
  const netPnlUsd = pnls.reduce((a, b) => a + b, 0);
  const grossWin = wins.reduce((a, b) => a + b, 0);
  const grossLoss = Math.abs(losses.reduce((a, b) => a + b, 0));
  const avgWinUsd = wins.length > 0 ? grossWin / wins.length : 0;
  const avgLossUsd = losses.length > 0 ? grossLoss / losses.length : 0;
  const expectancyUsd = pnls.length > 0 ? netPnlUsd / pnls.length : 0;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? null : 0;
  const avgRewardRisk = avgLossUsd > 0 ? avgWinUsd / avgLossUsd : null;

  let maxConsecutiveLosses = 0;
  let streak = 0;
  for (const p of pnls) {
    if (p < 0) {
      streak++;
      if (streak > maxConsecutiveLosses) maxConsecutiveLosses = streak;
    } else {
      streak = 0;
    }
  }

  let sharpeRatio = 0;
  let sortinoRatio = 0;
  if (pnls.length >= 2) {
    const rets = pnls.map((p) => p / Math.max(1, startingCapital));
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const varAll = rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (pnls.length - 1);
    const stdAll = Math.sqrt(varAll);
    const annualize = Math.sqrt(Math.min(Math.max(pnls.length, 4), Math.max(12, Math.sqrt(barsPerYear))));
    if (stdAll > 1e-12) sharpeRatio = (mean / stdAll) * annualize;

    const downRets = rets.filter((r) => r < 0);
    if (downRets.length > 0) {
      const downVar = downRets.reduce((a, b) => a + b ** 2, 0) / downRets.length;
      const downStd = Math.sqrt(downVar);
      if (downStd > 1e-12) sortinoRatio = (mean / downStd) * annualize;
    }
  }

  return {
    trades: pnls.length,
    winRatePct: pnls.length > 0 ? Number(((wins.length / pnls.length) * 100).toFixed(2)) : 0,
    netPnlUsd: Number(netPnlUsd.toFixed(4)),
    returnPct: Number(((netPnlUsd / Math.max(1, startingCapital)) * 100).toFixed(4)),
    expectancyUsd: Number(expectancyUsd.toFixed(4)),
    profitFactor: profitFactor !== null ? Number(profitFactor.toFixed(3)) : null,
    avgWinUsd: Number(avgWinUsd.toFixed(4)),
    avgLossUsd: Number(avgLossUsd.toFixed(4)),
    avgRewardRisk: avgRewardRisk !== null ? Number(avgRewardRisk.toFixed(3)) : null,
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(4)),
    maxConsecutiveLosses,
    sharpeRatio: Number(sharpeRatio.toFixed(3)),
    sortinoRatio: Number(sortinoRatio.toFixed(3)),
    totalCostsUsd: Number(totalCostsUsd.toFixed(4)),
  };
}
