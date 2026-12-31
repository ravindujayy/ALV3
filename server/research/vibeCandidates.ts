import { DEFAULT_VIBE_UNIFIED_CONFIG, evaluateVibeBarSignal } from '../vibe/vibeUnifiedStrategy.ts';
import type { StrategyCandidateDef } from './experimentEngine.ts';

function clampPct(v: number, min = 0.8, max = 18): number {
  return Math.max(min, Math.min(max, v));
}

export const VIBE_CANDIDATES: StrategyCandidateDef[] = [
  {
    id: 'vibe_v1_baseline',
    engine: 'vibe',
    name: 'Vibe Unified v1 (Baseline)',
    version: '1.0.0',
    isBaseline: true,
    summary: 'Unmodified Phase 1/2 Vibe Unified baseline across all 6 setups with 1.8x ATR stop and 2.2R target.',
    defaultRisk: {
      riskPerTradePct: 0.5,
      partialExitEnabled: true,
      trailingStopEnabled: true,
      atrTrailMult: 1.6,
      maxHoldBars: 48,
    },
    evaluate: (candles, frame, i, btcBias) => {
      const s = evaluateVibeBarSignal(candles, frame, i, DEFAULT_VIBE_UNIFIED_CONFIG, undefined, btcBias);
      if (!s) return null;
      return {
        setupId: s.setupId,
        side: s.side,
        regime: s.regime,
        stopLossPct: s.stopLossPct,
        takeProfitPct: s.takeProfitPct,
        partialTpPct: s.partialTpPct,
        entryReason: s.entryReason,
        invalidation: s.invalidation,
      };
    },
  },
  {
    id: 'vibe_v2_trend_pullback',
    engine: 'vibe',
    name: 'Vibe v2 — Macro Trend Pullback',
    version: '2.0.0-research',
    isBaseline: false,
    summary: 'HTF EMA-200 & SuperTrend aligned pullback to EMA-20 with ADX >= 22, VWAP support, and wider 2.2x ATR stop to reduce noise stops.',
    defaultRisk: { atrTrailMult: 2.2, maxHoldBars: 72 },
    evaluate: (candles, frame, i, btcBias) => {
      if (i < 60) return null;
      const c = candles[i];
      const e20 = frame.ema20[i];
      const e50 = frame.ema50[i];
      const e200 = frame.ema200[i] ?? frame.ema50[i];
      const adx = frame.adx14[i];
      const atr = frame.atr14[i];
      const rsi = frame.rsi14[i];
      const rsiPrev = frame.rsi14[i - 1];
      const vwap = frame.vwap24[i];
      const st = frame.supertrendDir[i];
      if (!e20 || !e50 || !e200 || !adx || !atr || !rsi || !rsiPrev || !vwap) return null;
      if (adx < 22 || frame.regimes[i] === 'HIGH_VOL') return null;

      const sl = clampPct(((atr * 2.2) / c.close) * 100, 1.0, 9.0);
      const tp = clampPct(sl * 2.6, 2.2, 22);
      const ptp = clampPct(sl * 1.4, 1.2, tp * 0.7);

      if (e20 > e50 && c.close > e200 && st === 1 && c.low <= e20 * 1.005 && c.close > e20 && c.close > vwap && rsiPrev < 52 && rsi > rsiPrev && rsi < 66 && btcBias !== 'BEAR') {
        return {
          setupId: 'macro_trend_pullback',
          side: 'LONG',
          regime: frame.regimes[i],
          stopLossPct: sl,
          takeProfitPct: tp,
          partialTpPct: ptp,
          entryReason: `HTF bull pullback reclaim above EMA20/VWAP (ADX ${adx.toFixed(1)}, RSI ${rsi.toFixed(1)}).`,
          invalidation: 'Lose EMA50 or SuperTrend flip.',
        };
      }
      if (e20 < e50 && c.close < e200 && st === -1 && c.high >= e20 * 0.995 && c.close < e20 && c.close < vwap && rsiPrev > 48 && rsi < rsiPrev && rsi > 34 && btcBias !== 'BULL') {
        return {
          setupId: 'macro_trend_pullback',
          side: 'SHORT',
          regime: frame.regimes[i],
          stopLossPct: sl,
          takeProfitPct: tp,
          partialTpPct: ptp,
          entryReason: `HTF bear pullback rejection below EMA20/VWAP (ADX ${adx.toFixed(1)}, RSI ${rsi.toFixed(1)}).`,
          invalidation: 'Reclaim EMA50 or SuperTrend flip.',
        };
      }
      return null;
    },
  },
  {
    id: 'vibe_v2_momentum_breakout',
    engine: 'vibe',
    name: 'Vibe v2 — Retest Breakout',
    version: '2.0.0-research',
    isBaseline: false,
    summary: 'Breakout & hold confirmation beyond prior 24-bar high/low with ADX >= 20, strong close location, and relVol >= 1.35x.',
    defaultRisk: { atrTrailMult: 2.0, maxHoldBars: 64 },
    evaluate: (candles, frame, i, btcBias) => {
      if (i < 60) return null;
      const c = candles[i];
      const prev = candles[i - 1];
      const hi = frame.priorHigh24[i - 1];
      const lo = frame.priorLow24[i - 1];
      const atr = frame.atr14[i];
      const adx = frame.adx14[i];
      const e50 = frame.ema50[i];
      const relVol = frame.relVol[i] ?? 0;
      if (!hi || !lo || !atr || !adx || !e50) return null;
      if (adx < 20 || frame.regimes[i] === 'HIGH_VOL') return null;

      const sl = clampPct(((atr * 2.0) / c.close) * 100, 1.0, 8.5);
      const tp = clampPct(sl * 2.8, 2.5, 24);
      const ptp = clampPct(sl * 1.5, 1.2, tp * 0.7);

      // Hold-and-confirm: prior bar broke level, current bar holds above & resumes with volume
      if (prev.close > hi && c.low <= hi * 1.008 && c.close > hi && c.close > e50 && c.close > c.open && relVol >= 1.0 && btcBias !== 'BEAR') {
        return {
          setupId: 'retest_breakout',
          side: 'LONG',
          regime: frame.regimes[i],
          stopLossPct: sl,
          takeProfitPct: tp,
          partialTpPct: ptp,
          entryReason: `Confirmed breakout & retest hold above ${hi.toFixed(2)} (ADX ${adx.toFixed(1)}).`,
          invalidation: `Close back below ${hi.toFixed(2)}.`,
        };
      }
      if (prev.close < lo && c.high >= lo * 0.992 && c.close < lo && c.close < e50 && c.close < c.open && relVol >= 1.0 && btcBias !== 'BULL') {
        return {
          setupId: 'retest_breakout',
          side: 'SHORT',
          regime: frame.regimes[i],
          stopLossPct: sl,
          takeProfitPct: tp,
          partialTpPct: ptp,
          entryReason: `Confirmed breakdown & retest hold below ${lo.toFixed(2)} (ADX ${adx.toFixed(1)}).`,
          invalidation: `Close back above ${lo.toFixed(2)}.`,
        };
      }
      return null;
    },
  },
  {
    id: 'vibe_v2_vol_expansion',
    engine: 'vibe',
    name: 'Vibe v2 — Volatility Squeeze Expansion',
    version: '2.0.0-research',
    isBaseline: false,
    summary: 'Focuses strictly on Bollinger compression release aligned with EMA-20/50 trend and volume expansion (top Phase 2 component).',
    defaultRisk: { atrTrailMult: 2.1, maxHoldBars: 64, partialExitEnabled: true },
    evaluate: (candles, frame, i, btcBias) => {
      if (i < 60) return null;
      const c = candles[i];
      const prev = candles[i - 1];
      const bbW = frame.bbWidthPct[i];
      const prevBbW = frame.bbWidthPct[i - 1];
      const bbWAvg = frame.bbWidthAvg[i];
      const mid = frame.bbMiddle[i];
      const atr = frame.atr14[i];
      const e20 = frame.ema20[i];
      const e50 = frame.ema50[i];
      const relVol = frame.relVol[i] ?? 0;
      if (!bbW || !prevBbW || !bbWAvg || !mid || !atr || !e20 || !e50) return null;
      if (frame.regimes[i] === 'HIGH_VOL') return null;
      if (!(prevBbW <= bbWAvg * 0.9 && bbW > prevBbW && relVol >= 1.15)) return null;

      const sl = clampPct(((atr * 2.1) / c.close) * 100, 1.0, 8.5);
      const tp = clampPct(sl * 2.6, 2.2, 22);
      const ptp = clampPct(sl * 1.35, 1.2, tp * 0.7);

      if (c.close > mid && c.close > prev.high && e20 >= e50 * 0.998 && btcBias !== 'BEAR') {
        return {
          setupId: 'squeeze_expansion',
          side: 'LONG',
          regime: frame.regimes[i],
          stopLossPct: sl,
          takeProfitPct: tp,
          partialTpPct: ptp,
          entryReason: `Squeeze release up (${bbW.toFixed(2)}% > ${prevBbW.toFixed(2)}%, relVol ${relVol.toFixed(2)}x).`,
          invalidation: 'Close back below BB midline.',
        };
      }
      if (c.close < mid && c.close < prev.low && e20 <= e50 * 1.002 && btcBias !== 'BULL') {
        return {
          setupId: 'squeeze_expansion',
          side: 'SHORT',
          regime: frame.regimes[i],
          stopLossPct: sl,
          takeProfitPct: tp,
          partialTpPct: ptp,
          entryReason: `Squeeze release down (${bbW.toFixed(2)}% > ${prevBbW.toFixed(2)}%, relVol ${relVol.toFixed(2)}x).`,
          invalidation: 'Close back above BB midline.',
        };
      }
      return null;
    },
  },
  {
    id: 'vibe_v2_range_reversion',
    engine: 'vibe',
    name: 'Vibe v2 — Strict Range Mean-Reversion',
    version: '2.0.0-research',
    isBaseline: false,
    summary: 'Trades extreme Bollinger/RSI reversals strictly inside confirmed low-ADX ranging regimes (ADX < 20).',
    defaultRisk: { atrTrailMult: 1.5, maxHoldBars: 36, partialExitEnabled: false },
    evaluate: (candles, frame, i) => {
      if (i < 60) return null;
      const c = candles[i];
      const adx = frame.adx14[i];
      const pctB = frame.bbPctB[i];
      const rsi = frame.rsi14[i];
      const rsiPrev = frame.rsi14[i - 1];
      const atr = frame.atr14[i];
      const reg = frame.regimes[i];
      if (!adx || pctB === null || !rsi || !rsiPrev || !atr) return null;
      if (!['SIDEWAYS', 'LOW_VOL'].includes(reg) || adx >= 20) return null;

      const sl = clampPct(((atr * 1.6) / c.close) * 100, 0.9, 6.0);
      const tp = clampPct(sl * 1.9, 1.5, 11);

      if (pctB <= 0.05 && rsiPrev <= 30 && rsi > rsiPrev && c.close > c.open) {
        return {
          setupId: 'range_bb_fade',
          side: 'LONG',
          regime: reg,
          stopLossPct: sl,
          takeProfitPct: tp,
          entryReason: `Low-ADX (${adx.toFixed(1)}) lower BB bounce (%B ${pctB.toFixed(2)}, RSI turn ${rsi.toFixed(1)}).`,
          invalidation: 'Trend expansion below lower band.',
        };
      }
      if (pctB >= 0.95 && rsiPrev >= 70 && rsi < rsiPrev && c.close < c.open) {
        return {
          setupId: 'range_bb_fade',
          side: 'SHORT',
          regime: reg,
          stopLossPct: sl,
          takeProfitPct: tp,
          entryReason: `Low-ADX (${adx.toFixed(1)}) upper BB fade (%B ${pctB.toFixed(2)}, RSI turn ${rsi.toFixed(1)}).`,
          invalidation: 'Trend expansion above upper band.',
        };
      }
      return null;
    },
  },
  {
    id: 'vibe_v2_vwap_structure',
    engine: 'vibe',
    name: 'Vibe v2 — VWAP + Market Structure',
    version: '2.0.0-research',
    isBaseline: false,
    summary: 'VWAP reclaim/rejection aligned with MACD histogram turn & EMA-20/50 trend structure.',
    defaultRisk: { atrTrailMult: 2.0, maxHoldBars: 60 },
    evaluate: (candles, frame, i, btcBias) => {
      if (i < 60) return null;
      const c = candles[i];
      const prev = candles[i - 1];
      const vwap = frame.vwap24[i];
      const prevVwap = frame.vwap24[i - 1];
      const e20 = frame.ema20[i];
      const e50 = frame.ema50[i];
      const hist = frame.macdHist[i];
      const histPrev = frame.macdHist[i - 1];
      const atr = frame.atr14[i];
      const relVol = frame.relVol[i] ?? 0;
      if (!vwap || !prevVwap || !e20 || !e50 || hist === null || histPrev === null || !atr) return null;
      if (frame.regimes[i] === 'HIGH_VOL' || relVol < 1.0) return null;

      const sl = clampPct(((atr * 2.0) / c.close) * 100, 1.0, 8.5);
      const tp = clampPct(sl * 2.5, 2.2, 20);
      const ptp = clampPct(sl * 1.35, 1.2, tp * 0.7);

      if (prev.close <= prevVwap && c.close > vwap && e20 > e50 && hist > histPrev && c.close > c.open && btcBias !== 'BEAR') {
        return {
          setupId: 'vwap_structure',
          side: 'LONG',
          regime: frame.regimes[i],
          stopLossPct: sl,
          takeProfitPct: tp,
          partialTpPct: ptp,
          entryReason: `VWAP reclaim + rising MACD histogram inside bull EMA structure.`,
          invalidation: 'Lose 24h VWAP.',
        };
      }
      if (prev.close >= prevVwap && c.close < vwap && e20 < e50 && hist < histPrev && c.close < c.open && btcBias !== 'BULL') {
        return {
          setupId: 'vwap_structure',
          side: 'SHORT',
          regime: frame.regimes[i],
          stopLossPct: sl,
          takeProfitPct: tp,
          partialTpPct: ptp,
          entryReason: `VWAP rejection + falling MACD histogram inside bear EMA structure.`,
          invalidation: 'Reclaim 24h VWAP.',
        };
      }
      return null;
    },
  },
  {
    id: 'vibe_v2_adaptive_swing',
    engine: 'vibe',
    name: 'Vibe v2 — Regime-Adaptive Swing',
    version: '2.1.0-research',
    isBaseline: false,
    summary: 'Combines top diagnostic components only: volatility squeeze expansion, ADX/SuperTrend trend continuation, and strict sideways BB reversion — drops noisy breakouts & pullbacks to slash fee drag.',
    defaultRisk: {
      riskPerTradePct: 0.5,
      atrTrailMult: 2.2,
      maxHoldBars: 72,
      cooldownBarsAfterLoss: 4,
      volatilityScaledSizing: true,
    },
    evaluate: (candles, frame, i, btcBias) => {
      if (i < 60) return null;
      const c = candles[i];
      const prev = candles[i - 1];
      const reg = frame.regimes[i];
      if (reg === 'HIGH_VOL' || reg === 'UNCERTAIN') return null;

      const atr = frame.atr14[i];
      const e20 = frame.ema20[i];
      const e50 = frame.ema50[i];
      const adx = frame.adx14[i];
      const rsi = frame.rsi14[i];
      const rsiPrev = frame.rsi14[i - 1];
      const hist = frame.macdHist[i];
      const histPrev = frame.macdHist[i - 1];
      const st = frame.supertrendDir[i];
      const relVol = frame.relVol[i] ?? 0;
      const bbW = frame.bbWidthPct[i];
      const prevBbW = frame.bbWidthPct[i - 1];
      const bbWAvg = frame.bbWidthAvg[i];
      const mid = frame.bbMiddle[i];
      const pctB = frame.bbPctB[i];
      if (!atr || !e20 || !e50 || !adx || !rsi || !rsiPrev || hist === null || histPrev === null) return null;

      const sl = clampPct(((atr * 2.2) / c.close) * 100, 1.1, 9.0);
      const tp = clampPct(sl * 2.7, 2.4, 24);
      const ptp = clampPct(sl * 1.4, 1.3, tp * 0.7);

      // Regime 1: Compression release (best Phase 2 component across 3/4 coins)
      if (bbW && prevBbW && bbWAvg && mid && prevBbW <= bbWAvg * 0.9 && bbW > prevBbW && relVol >= 1.15) {
        if (c.close > mid && c.close > prev.high && e20 >= e50 && btcBias !== 'BEAR') {
          return {
            setupId: 'adaptive_squeeze',
            side: 'LONG',
            regime: reg,
            stopLossPct: sl,
            takeProfitPct: tp,
            partialTpPct: ptp,
            entryReason: `Adaptive squeeze breakout up (relVol ${relVol.toFixed(2)}x, ${reg}).`,
            invalidation: 'Close below BB midline.',
          };
        }
        if (c.close < mid && c.close < prev.low && e20 <= e50 && btcBias !== 'BULL') {
          return {
            setupId: 'adaptive_squeeze',
            side: 'SHORT',
            regime: reg,
            stopLossPct: sl,
            takeProfitPct: tp,
            partialTpPct: ptp,
            entryReason: `Adaptive squeeze breakdown down (relVol ${relVol.toFixed(2)}x, ${reg}).`,
            invalidation: 'Close above BB midline.',
          };
        }
      }

      // Regime 2: Strong/weak trend momentum flip (MACD cross + SuperTrend + ADX >= 22)
      if (['STRONG_BULL', 'STRONG_BEAR', 'WEAK_BULL', 'WEAK_BEAR'].includes(reg) && adx >= 22 && relVol >= 0.95) {
        if (histPrev <= 0 && hist > 0 && e20 > e50 && st === 1 && rsi > 48 && rsi < 68 && btcBias !== 'BEAR') {
          return {
            setupId: 'adaptive_trend_macd',
            side: 'LONG',
            regime: reg,
            stopLossPct: sl,
            takeProfitPct: tp,
            partialTpPct: ptp,
            entryReason: `Trend-aligned MACD flip long (ADX ${adx.toFixed(1)}, ST bull).`,
            invalidation: 'MACD negative or ST flip.',
          };
        }
        if (histPrev >= 0 && hist < 0 && e20 < e50 && st === -1 && rsi < 52 && rsi > 32 && btcBias !== 'BULL') {
          return {
            setupId: 'adaptive_trend_macd',
            side: 'SHORT',
            regime: reg,
            stopLossPct: sl,
            takeProfitPct: tp,
            partialTpPct: ptp,
            entryReason: `Trend-aligned MACD flip short (ADX ${adx.toFixed(1)}, ST bear).`,
            invalidation: 'MACD positive or ST flip.',
          };
        }
      }

      // Regime 3: Strict sideways/low-vol extreme reversion
      if (['SIDEWAYS', 'LOW_VOL'].includes(reg) && adx < 19 && pctB !== null) {
        if (pctB <= 0.05 && rsiPrev <= 30 && rsi > rsiPrev && c.close > c.open) {
          return {
            setupId: 'adaptive_range_fade',
            side: 'LONG',
            regime: reg,
            stopLossPct: clampPct(sl * 0.85, 0.9, 6.5),
            takeProfitPct: clampPct(sl * 1.8, 1.8, 12),
            entryReason: `Low-ADX (${adx.toFixed(1)}) range extreme fade long.`,
            invalidation: 'Trend breakdown below band.',
          };
        }
        if (pctB >= 0.95 && rsiPrev >= 70 && rsi < rsiPrev && c.close < c.open) {
          return {
            setupId: 'adaptive_range_fade',
            side: 'SHORT',
            regime: reg,
            stopLossPct: clampPct(sl * 0.85, 0.9, 6.5),
            takeProfitPct: clampPct(sl * 1.8, 1.8, 12),
            entryReason: `Low-ADX (${adx.toFixed(1)}) range extreme fade short.`,
            invalidation: 'Trend breakout above band.',
          };
        }
      }
      return null;
    },
  },
  {
    id: 'vibe_v2_cost_aware_macro',
    engine: 'vibe',
    name: 'Vibe v2 — Cost-Aware Macro Trend',
    version: '2.1.0-research',
    isBaseline: false,
    summary: 'Ultra-selective trend entry on EMA-20/50 + SuperTrend + ADX >= 25 slope flip with wide 2.5x ATR stop and 3.0R runner to keep transaction costs < 20% of gross.',
    defaultRisk: {
      riskPerTradePct: 0.5,
      partialExitEnabled: false,
      trailingStopEnabled: true,
      atrTrailMult: 2.5,
      maxHoldBars: 120,
      cooldownBarsAfterLoss: 6,
    },
    evaluate: (candles, frame, i, btcBias) => {
      if (i < 60) return null;
      const c = candles[i];
      const e20 = frame.ema20[i];
      const e50 = frame.ema50[i];
      const e20Prev = frame.ema20[i - 1];
      const e50Prev = frame.ema50[i - 1];
      const st = frame.supertrendDir[i];
      const stPrev = frame.supertrendDir[i - 1];
      const adx = frame.adx14[i];
      const atr = frame.atr14[i];
      const rsi = frame.rsi14[i];
      if (!e20 || !e50 || !e20Prev || !e50Prev || !adx || !atr || !rsi) return null;
      if (adx < 24 || frame.regimes[i] === 'HIGH_VOL') return null;

      const sl = clampPct(((atr * 2.5) / c.close) * 100, 1.5, 11.0);
      const tp = clampPct(sl * 3.0, 4.0, 30.0);

      const bullFlip = (e20 > e50 && st === 1 && (stPrev === -1 || e20Prev <= e50Prev)) && rsi > 50 && rsi < 74;
      const bearFlip = (e20 < e50 && st === -1 && (stPrev === 1 || e20Prev >= e50Prev)) && rsi < 50 && rsi > 26;

      if (bullFlip && btcBias !== 'BEAR') {
        return {
          setupId: 'macro_trend_flip',
          side: 'LONG',
          regime: frame.regimes[i],
          stopLossPct: sl,
          takeProfitPct: tp,
          entryReason: `Macro trend flip bull (EMA20/50 + SuperTrend + ADX ${adx.toFixed(1)}).`,
          invalidation: 'SuperTrend flip bearish.',
        };
      }
      if (bearFlip && btcBias !== 'BULL') {
        return {
          setupId: 'macro_trend_flip',
          side: 'SHORT',
          regime: frame.regimes[i],
          stopLossPct: sl,
          takeProfitPct: tp,
          entryReason: `Macro trend flip bear (EMA20/50 + SuperTrend + ADX ${adx.toFixed(1)}).`,
          invalidation: 'SuperTrend flip bullish.',
        };
      }
      return null;
    },
  },

  {
    id: 'adaptive_ema_a_9_21',
    engine: 'vibe',
    name: 'Adaptive EMA A — 9/21 Momentum Pullback',
    version: '1.0.0-research',
    isBaseline: false,
    summary: 'Fast EMA9/21 directional filter with a pullback/reclaim trigger, RSI/ADX/relative-volume confirmation, and 1.5 ATR stop with 1.2R target.',
    defaultRisk: {
      riskPerTradePct: 0.5,
      dailyLossLimitPct: 2,
      maxPositionPct: 20,
      maxConsecutiveLossesPause: 3,
      cooldownBarsAfterLoss: 2,
      partialExitEnabled: false,
      trailingStopEnabled: false,
      atrTrailMult: 1.5,
      maxHoldBars: 48,
    },
    evaluate: (candles, frame, i) => {
      if (i < 55) return null;
      const c = candles[i];
      const prev = candles[i - 1];
      const e9 = frame.ema9[i];
      const e21 = frame.ema21[i];
      const e9Prev = frame.ema9[i - 1];
      const e21Prev = frame.ema21[i - 1];
      const rsi = frame.rsi14[i];
      const rsiPrev = frame.rsi14[i - 1];
      const adx = frame.adx14[i];
      const atr = frame.atr14[i];
      const relVol = frame.relVol[i] ?? 0;
      if (e9 === null || e21 === null || e9Prev === null || e21Prev === null || rsi === null || rsiPrev === null || adx === null || atr === null || atr <= 0) return null;
      if (adx < 18 || relVol < 1.0 || frame.regimes[i] === 'HIGH_VOL') return null;
      const stop = (atr * 1.5 / c.close) * 100;
      const sl = clampPct(stop, 0.2, 8);
      const tp = clampPct(sl * 1.2, 0.24, 9.6);
      if (e9 > e21 && e9 >= e9Prev && prev.low <= e9Prev * 1.004 && c.close > e9 && c.close > prev.high && rsi > 50 && rsi > rsiPrev) {
        return { setupId: 'adaptive_ema_a_long', side: 'LONG', regime: frame.regimes[i], stopLossPct: sl, takeProfitPct: tp, entryReason: 'EMA9/21 bullish structure; EMA9 pullback reclaimed with RSI, ADX and volume confirmation.', invalidation: 'Close below structural ATR stop or EMA21 trend failure.' };
      }
      if (e9 < e21 && e9 <= e9Prev && prev.high >= e9Prev * 0.996 && c.close < e9 && c.close < prev.low && rsi < 50 && rsi < rsiPrev) {
        return { setupId: 'adaptive_ema_a_short', side: 'SHORT', regime: frame.regimes[i], stopLossPct: sl, takeProfitPct: tp, entryReason: 'EMA9/21 bearish structure; EMA9 pullback rejected with RSI, ADX and volume confirmation.', invalidation: 'Close above structural ATR stop or EMA21 trend failure.' };
      }
      return null;
    },
  },
  {
    id: 'adaptive_ema_b_20_50',
    engine: 'vibe',
    name: 'Adaptive EMA B — 20/50 Trend Pullback',
    version: '1.0.0-research',
    isBaseline: false,
    summary: 'EMA20/50 trend filter with EMA20 pullback and momentum recovery; 1.5 ATR stop and 1.2R target.',
    defaultRisk: {
      riskPerTradePct: 0.5, dailyLossLimitPct: 2, maxPositionPct: 20,
      maxConsecutiveLossesPause: 3, cooldownBarsAfterLoss: 2,
      partialExitEnabled: false, trailingStopEnabled: false, atrTrailMult: 1.5, maxHoldBars: 48,
    },
    evaluate: (candles, frame, i) => {
      if (i < 55) return null;
      const c = candles[i], prev = candles[i - 1];
      const e20 = frame.ema20[i], e50 = frame.ema50[i], e50Prev5 = frame.ema50[i - 5];
      const rsi = frame.rsi14[i], rsiPrev = frame.rsi14[i - 1];
      const adx = frame.adx14[i], atr = frame.atr14[i], relVol = frame.relVol[i] ?? 0;
      if (e20 === null || e50 === null || e50Prev5 === null || rsi === null || rsiPrev === null || adx === null || atr === null || atr <= 0) return null;
      if (adx < 18 || relVol < 1 || frame.regimes[i] === 'HIGH_VOL') return null;
      const sl = clampPct((atr * 1.5 / c.close) * 100, 0.2, 8);
      const tp = clampPct(sl * 1.2, 0.24, 9.6);
      if (e20 > e50 && e50 > e50Prev5 && prev.low <= e20 * 1.006 && c.close > e20 && c.close > prev.high && rsi > 50 && rsi > rsiPrev) {
        return { setupId: 'adaptive_ema_b_long', side: 'LONG', regime: frame.regimes[i], stopLossPct: sl, takeProfitPct: tp, entryReason: 'Rising EMA20/50 bullish trend; EMA20 pullback reclaimed with RSI, ADX and volume confirmation.', invalidation: 'ATR stop or EMA50 trend failure.' };
      }
      if (e20 < e50 && e50 < e50Prev5 && prev.high >= e20 * 0.994 && c.close < e20 && c.close < prev.low && rsi < 50 && rsi < rsiPrev) {
        return { setupId: 'adaptive_ema_b_short', side: 'SHORT', regime: frame.regimes[i], stopLossPct: sl, takeProfitPct: tp, entryReason: 'Falling EMA20/50 bearish trend; EMA20 pullback rejected with RSI, ADX and volume confirmation.', invalidation: 'ATR stop or EMA50 trend failure.' };
      }
      return null;
    },
  },
  {
    id: 'adaptive_ema_c_hybrid',
    engine: 'vibe',
    name: 'Adaptive EMA C — 20/50 Trend + 9/21 Trigger',
    version: '1.0.0-research',
    isBaseline: false,
    summary: 'Hybrid: EMA20/50 sets trend direction, EMA9/21 confirms a pullback/reclaim; RSI/ADX/relative-volume filters; 1.5 ATR stop and 1.2R target.',
    defaultRisk: {
      riskPerTradePct: 0.5, dailyLossLimitPct: 2, maxPositionPct: 20,
      maxConsecutiveLossesPause: 3, cooldownBarsAfterLoss: 2,
      partialExitEnabled: false, trailingStopEnabled: false, atrTrailMult: 1.5, maxHoldBars: 48,
    },
    evaluate: (candles, frame, i) => {
      if (i < 55) return null;
      const c = candles[i], prev = candles[i - 1];
      const e9 = frame.ema9[i], e21 = frame.ema21[i], e9Prev = frame.ema9[i - 1], e21Prev = frame.ema21[i - 1];
      const e20 = frame.ema20[i], e50 = frame.ema50[i], e50Prev5 = frame.ema50[i - 5];
      const rsi = frame.rsi14[i], rsiPrev = frame.rsi14[i - 1];
      const adx = frame.adx14[i], atr = frame.atr14[i], relVol = frame.relVol[i] ?? 0;
      if ([e9,e21,e9Prev,e21Prev,e20,e50,e50Prev5,rsi,rsiPrev,atr].some(v => v === null) || adx === null || atr === null || atr <= 0) return null;
      if (adx < 18 || relVol < 1 || frame.regimes[i] === 'HIGH_VOL') return null;
      const sl = clampPct((atr * 1.5 / c.close) * 100, 0.2, 8);
      const tp = clampPct(sl * 1.2, 0.24, 9.6);
      if (e20! > e50! && e50! > e50Prev5! && e9! > e21! && e9! >= e9Prev! && prev.low <= e21! * 1.006 && c.close > e9! && c.close > prev.high && rsi! > 50 && rsi! > rsiPrev!) {
        return { setupId: 'adaptive_ema_c_long', side: 'LONG', regime: frame.regimes[i], stopLossPct: sl, takeProfitPct: tp, entryReason: 'EMA20/50 rising trend with EMA9/21 pullback reclaim, RSI, ADX and volume confirmation.', invalidation: 'ATR stop or EMA50 trend failure.' };
      }
      if (e20! < e50! && e50! < e50Prev5! && e9! < e21! && e9! <= e9Prev! && prev.high >= e21! * 0.994 && c.close < e9! && c.close < prev.low && rsi! < 50 && rsi! < rsiPrev!) {
        return { setupId: 'adaptive_ema_c_short', side: 'SHORT', regime: frame.regimes[i], stopLossPct: sl, takeProfitPct: tp, entryReason: 'EMA20/50 falling trend with EMA9/21 pullback rejection, RSI, ADX and volume confirmation.', invalidation: 'ATR stop or EMA50 trend failure.' };
      }
      return null;
    },
  },


  {
    id: 'adaptive_donchian_ema200_breakout',
    engine: 'vibe',
    name: 'Adaptive D — EMA200 + 24-Bar Breakout',
    version: '1.0.0-research',
    isBaseline: false,
    summary: 'Long-only trend continuation: EMA20/50/200 alignment, rising EMA50, confirmed 24-bar closing breakout, rising ADX, relative-volume and RSI strength. Wider ATR risk and trailing runner target.',
    defaultRisk: {
      riskPerTradePct: 0.5,
      dailyLossLimitPct: 2,
      maxPositionPct: 20,
      maxConsecutiveLossesPause: 3,
      cooldownBarsAfterLoss: 3,
      partialExitEnabled: false,
      trailingStopEnabled: true,
      atrTrailMult: 2.8,
      maxHoldBars: 96,
    },
    evaluate: (candles, frame, i, btcBias) => {
      if (i < 220) return null;
      const c = candles[i];
      const prev = candles[i - 1];
      const priorHigh = frame.priorHigh24[i];
      const priorHighPrev = frame.priorHigh24[i - 1];
      const e20 = frame.ema20[i];
      const e50 = frame.ema50[i];
      const e50Prev8 = frame.ema50[i - 8];
      const e200 = frame.ema200[i];
      const adx = frame.adx14[i];
      const adxPrev = frame.adx14[i - 2];
      const rsi = frame.rsi14[i];
      const atr = frame.atr14[i];
      const relVol = frame.relVol[i] ?? 0;
      if ([priorHigh, priorHighPrev, e20, e50, e50Prev8, e200, adx, adxPrev, rsi, atr].some(v => v === null) || atr === null || atr <= 0) return null;
      if (btcBias === 'BEAR' || e20! <= e50! || e50! <= e50Prev8! || e50! <= e200! || c.close <= e200!) return null;
      if (adx! < 22 || adx! <= adxPrev! || relVol < 1.1 || rsi! < 54 || rsi! > 72) return null;
      const atrPct = (atr / c.close) * 100;
      if (atrPct < 0.25 || atrPct > 4.5) return null;
      const breakout = c.close > priorHigh! && prev.close <= priorHighPrev!;
      if (!breakout || c.close <= c.open) return null;
      const sl = clampPct((atr * 2.2 / c.close) * 100, 0.6, 9.0);
      const tp = clampPct(sl * 3.2, 2.0, 28.0);
      return {
        setupId: 'ema200_donchian_breakout_long',
        side: 'LONG',
        regime: frame.regimes[i],
        stopLossPct: sl,
        takeProfitPct: tp,
        entryReason: `EMA20/50/200 bullish alignment; confirmed 24-bar breakout with rising ADX ${adx!.toFixed(1)}, RSI ${rsi!.toFixed(1)} and relative volume ${relVol.toFixed(2)}x.`,
        invalidation: 'Close below the ATR stop or sustained loss of EMA50 trend structure.',
      };
    },
  },
];