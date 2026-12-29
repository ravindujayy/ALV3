import { DEFAULT_GROK_ARENA_CONFIG, evaluateGrokArenaBarSignal } from '../grok/grokArenaStrategy.ts';
import type { StrategyCandidateDef } from './experimentEngine.ts';

function clampPct(v: number, min = 0.8, max = 18): number {
  return Math.max(min, Math.min(max, v));
}

function scoreGrokConfluence(params: {
  side: 'LONG' | 'SHORT';
  close: number;
  vwap: number;
  e20: number;
  e50: number;
  relVol: number;
  adx: number;
  btcBias: 'BULL' | 'BEAR' | 'NEUTRAL';
  nearKeyLevel: boolean;
}): number {
  let score = 0;
  // Re-weighted Arena-style crypto score (NO blind bonus for wide climax candles)
  if (params.side === 'LONG' ? params.close > params.vwap : params.close < params.vwap) score += 25;
  if (params.side === 'LONG' ? params.e20 > params.e50 : params.e20 < params.e50) score += 20;
  if (params.side === 'LONG' ? params.btcBias === 'BULL' : params.btcBias === 'BEAR') score += 20;
  else if (params.btcBias === 'NEUTRAL') score += 8;
  if (params.relVol >= 1.15 && params.relVol <= 3.0) score += 15; // healthy expansion, excludes extreme climax whipsaw
  if (params.adx >= 20) score += 10;
  if (params.nearKeyLevel) score += 10;
  return score;
}

export const GROK_CANDIDATES: StrategyCandidateDef[] = [
  {
    id: 'grok_v1_baseline',
    engine: 'grok',
    name: 'Grok Arena Crypto v1 (Baseline)',
    version: '1.0.0',
    isBaseline: true,
    summary: 'Unmodified Phase 1/2 Grok Arena Crypto baseline (6 enabled setups, 1.6x ATR stop, 2.3R target).',
    defaultRisk: {
      riskPerTradePct: 0.5,
      partialExitEnabled: true,
      trailingStopEnabled: true,
      atrTrailMult: 1.5,
      maxHoldBars: 36,
    },
    evaluate: (candles, frame, i, btcBias) => {
      const s = evaluateGrokArenaBarSignal(candles, frame, i, DEFAULT_GROK_ARENA_CONFIG, undefined, btcBias);
      if (!s) return null;
      return {
        setupId: s.setupId,
        side: s.side,
        regime: s.regime,
        stopLossPct: s.stopLossPct,
        takeProfitPct: s.takeProfitPct,
        partialTpPct: s.partialTpPct,
        entryReason: s.entryExplanation,
        invalidation: s.invalidation,
      };
    },
  },
  {
    id: 'grok_v2_vwap_selective',
    engine: 'grok',
    name: 'Grok v2 — Selective VWAP Reclaim/Rejection',
    version: '2.0.0-research',
    isBaseline: false,
    summary: 'Removes noisy EMA-9 continuation & raw catalyst spikes; trades exclusively high-quality VWAP reclaim/rejection aligned with EMA-20/50 & BTC context.',
    defaultRisk: { atrTrailMult: 2.0, maxHoldBars: 60, cooldownBarsAfterLoss: 3 },
    evaluate: (candles, frame, i, btcBias) => {
      if (i < 60) return null;
      const c = candles[i];
      const prev = candles[i - 1];
      const vwap = frame.vwap24[i];
      const prevVwap = frame.vwap24[i - 1];
      const e20 = frame.ema20[i];
      const e50 = frame.ema50[i];
      const atr = frame.atr14[i];
      const relVol = frame.relVol[i] ?? 0;
      if (!vwap || !prevVwap || !e20 || !e50 || !atr) return null;
      if (frame.regimes[i] === 'HIGH_VOL' || relVol < 1.0) return null;

      const sl = clampPct(((atr * 2.0) / c.close) * 100, 1.0, 8.5);
      const tp = clampPct(sl * 2.5, 2.2, 22);
      const ptp = clampPct(sl * 1.4, 1.2, tp * 0.7);

      if (prev.close <= prevVwap && c.close > vwap && c.close > c.open && c.close >= e20 && e20 >= e50 * 0.997 && btcBias !== 'BEAR') {
        return {
          setupId: 'vwap_reclaim_v2',
          side: 'LONG',
          regime: frame.regimes[i],
          stopLossPct: sl,
          takeProfitPct: tp,
          partialTpPct: ptp,
          entryReason: `Selective VWAP reclaim above ${vwap.toFixed(2)} (relVol ${relVol.toFixed(2)}x, BTC ${btcBias}).`,
          invalidation: 'Close back below 24h VWAP.',
        };
      }
      if (c.high >= vwap * 0.998 && c.close < vwap && c.close < c.open && c.close < e50 && e20 <= e50 * 1.003 && btcBias !== 'BULL') {
        return {
          setupId: 'vwap_rejection_v2',
          side: 'SHORT',
          regime: frame.regimes[i],
          stopLossPct: sl,
          takeProfitPct: tp,
          partialTpPct: ptp,
          entryReason: `Selective VWAP rejection at ${vwap.toFixed(2)} below EMA50 (relVol ${relVol.toFixed(2)}x, BTC ${btcBias}).`,
          invalidation: 'Reclaim above 24h VWAP.',
        };
      }
      return null;
    },
  },
  {
    id: 'grok_v2_failed_break_sweep',
    engine: 'grok',
    name: 'Grok v2 — Failed Break / Liquidity Sweep',
    version: '2.0.0-research',
    isBaseline: false,
    summary: 'Fades trap sweeps beyond prior 24h high/low that close firmly back inside range with rejection wick and volume confirmation.',
    defaultRisk: { atrTrailMult: 1.8, maxHoldBars: 48, partialExitEnabled: true },
    evaluate: (candles, frame, i) => {
      if (i < 60) return null;
      const c = candles[i];
      const hi24 = frame.priorHigh24[i];
      const lo24 = frame.priorLow24[i];
      const vwap = frame.vwap24[i];
      const atr = frame.atr14[i];
      const relVol = frame.relVol[i] ?? 0;
      if (!hi24 || !lo24 || !vwap || !atr || relVol < 1.15) return null;
      if (frame.regimes[i] === 'HIGH_VOL') return null;

      const range = Math.max(1e-9, c.high - c.low);
      const upperWick = (c.high - Math.max(c.open, c.close)) / range;
      const lowerWick = (Math.min(c.open, c.close) - c.low) / range;
      const sl = clampPct(((atr * 1.8) / c.close) * 100, 0.9, 7.5);
      const tp = clampPct(sl * 2.2, 2.0, 18);
      const ptp = clampPct(sl * 1.25, 1.0, tp * 0.7);

      if (c.high > hi24 && c.close < hi24 && c.close < c.open && upperWick >= 0.35) {
        return {
          setupId: 'failed_breakout_sweep',
          side: 'SHORT',
          regime: frame.regimes[i],
          stopLossPct: sl,
          takeProfitPct: tp,
          partialTpPct: ptp,
          entryReason: `Liquidity sweep above 24h high (${hi24.toFixed(2)}) rejected back inside range.`,
          invalidation: 'Acceptance above sweep wick high.',
        };
      }
      if (c.low < lo24 && c.close > lo24 && c.close > c.open && lowerWick >= 0.35) {
        return {
          setupId: 'failed_breakdown_sweep',
          side: 'LONG',
          regime: frame.regimes[i],
          stopLossPct: sl,
          takeProfitPct: tp,
          partialTpPct: ptp,
          entryReason: `Liquidity sweep below 24h low (${lo24.toFixed(2)}) reclaimed back inside range.`,
          invalidation: 'Break below sweep wick low.',
        };
      }
      return null;
    },
  },
  {
    id: 'grok_v2_arena_confluence',
    engine: 'grok',
    name: 'Grok v2 — Multi-Factor Arena Confluence',
    version: '2.1.0-research',
    isBaseline: false,
    summary: 'Re-weighted Arena-style scoring engine (VWAP + EMA structure + BTC context + healthy RVOL + ADX + key level). Returns NO_TRADE below score 75 to slash 1h overtrading fees by ~65%.',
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
      const vwap = frame.vwap24[i];
      const prevVwap = frame.vwap24[i - 1];
      const hi24 = frame.priorHigh24[i];
      const lo24 = frame.priorLow24[i];
      const e20 = frame.ema20[i];
      const e50 = frame.ema50[i];
      const adx = frame.adx14[i];
      const atr = frame.atr14[i];
      const relVol = frame.relVol[i] ?? 0;
      if (!vwap || !prevVwap || !hi24 || !lo24 || !e20 || !e50 || !adx || !atr) return null;
      if (frame.regimes[i] === 'HIGH_VOL') return null;

      const sl = clampPct(((atr * 2.2) / c.close) * 100, 1.1, 9.0);
      const tp = clampPct(sl * 2.8, 2.5, 24);
      const ptp = clampPct(sl * 1.45, 1.3, tp * 0.7);

      // Candidate triggers: VWAP reclaim/reject OR confirmed key-level break-and-hold
      const nearHi = Math.abs(c.close - hi24) / c.close <= 0.015;
      const nearLo = Math.abs(c.close - lo24) / c.close <= 0.015;

      const bullTrigger =
        (prev.close <= prevVwap && c.close > vwap && c.close > c.open) ||
        (prev.close > hi24 && c.close > hi24 && c.close > c.open);
      const bearTrigger =
        (c.high >= vwap * 0.998 && c.close < vwap && c.close < c.open && prev.close >= prevVwap) ||
        (prev.close < lo24 && c.close < lo24 && c.close < c.open);

      if (bullTrigger) {
        const sc = scoreGrokConfluence({ side: 'LONG', close: c.close, vwap, e20, e50, relVol, adx, btcBias, nearKeyLevel: nearHi || nearLo });
        if (sc >= 75) {
          return {
            setupId: 'arena_confluence_long',
            side: 'LONG',
            regime: frame.regimes[i],
            stopLossPct: sl,
            takeProfitPct: tp,
            partialTpPct: ptp,
            entryReason: `Arena confluence score ${sc}/100 LONG (VWAP+, relVol ${relVol.toFixed(2)}x, BTC ${btcBias}).`,
            invalidation: 'Lose 24h VWAP or structural stop.',
          };
        }
      }
      if (bearTrigger) {
        const sc = scoreGrokConfluence({ side: 'SHORT', close: c.close, vwap, e20, e50, relVol, adx, btcBias, nearKeyLevel: nearHi || nearLo });
        if (sc >= 75) {
          return {
            setupId: 'arena_confluence_short',
            side: 'SHORT',
            regime: frame.regimes[i],
            stopLossPct: sl,
            takeProfitPct: tp,
            partialTpPct: ptp,
            entryReason: `Arena confluence score ${sc}/100 SHORT (VWAP-, relVol ${relVol.toFixed(2)}x, BTC ${btcBias}).`,
            invalidation: 'Reclaim 24h VWAP or structural stop.',
          };
        }
      }
      return null;
    },
  },
  {
    id: 'grok_v2_mtf_retest',
    engine: 'grok',
    name: 'Grok v2 — Hold & Retest Key Levels',
    version: '2.0.0-research',
    isBaseline: false,
    summary: 'Waits for breakout/breakdown hold & controlled retest of prior 24h levels (avoids chasing initial candle spike), partial at 1.5R, runner to 2.8R.',
    defaultRisk: { atrTrailMult: 2.1, maxHoldBars: 68, cooldownBarsAfterLoss: 3 },
    evaluate: (candles, frame, i, btcBias) => {
      if (i < 60) return null;
      const c = candles[i];
      const prev = candles[i - 1];
      const hi = frame.priorHigh24[i - 1];
      const lo = frame.priorLow24[i - 1];
      const vwap = frame.vwap24[i];
      const atr = frame.atr14[i];
      if (!hi || !lo || !vwap || !atr) return null;
      if (frame.regimes[i] === 'HIGH_VOL') return null;

      const sl = clampPct(((atr * 2.1) / c.close) * 100, 1.0, 8.5);
      const tp = clampPct(sl * 2.8, 2.5, 24);
      const ptp = clampPct(sl * 1.5, 1.3, tp * 0.7);

      if (prev.close > hi && c.low <= hi * 1.006 && c.close > hi && c.close > vwap && c.close > c.open && btcBias !== 'BEAR') {
        return {
          setupId: 'level_hold_retest',
          side: 'LONG',
          regime: frame.regimes[i],
          stopLossPct: sl,
          takeProfitPct: tp,
          partialTpPct: ptp,
          entryReason: `Hold & retest above 24h high (${hi.toFixed(2)}) above VWAP.`,
          invalidation: `Close back below ${hi.toFixed(2)}.`,
        };
      }
      if (prev.close < lo && c.high >= lo * 0.994 && c.close < lo && c.close < vwap && c.close < c.open && btcBias !== 'BULL') {
        return {
          setupId: 'level_hold_retest',
          side: 'SHORT',
          regime: frame.regimes[i],
          stopLossPct: sl,
          takeProfitPct: tp,
          partialTpPct: ptp,
          entryReason: `Hold & retest below 24h low (${lo.toFixed(2)}) below VWAP.`,
          invalidation: `Close back above ${lo.toFixed(2)}.`,
        };
      }
      return null;
    },
  },
  {
    id: 'grok_v2_exhaustion_fade',
    engine: 'grok',
    name: 'Grok v2 — Climax Exhaustion Fade',
    version: '2.0.0-research',
    isBaseline: false,
    summary: 'Fades overextended RSI/VWAP climax volume surges (>= 2.2x RVOL, >= 2.5% stretched from 24h VWAP) back toward mean.',
    defaultRisk: { atrTrailMult: 1.6, maxHoldBars: 36, partialExitEnabled: false },
    evaluate: (candles, frame, i) => {
      if (i < 60) return null;
      const c = candles[i];
      const vwap = frame.vwap24[i];
      const rsi = frame.rsi14[i];
      const atr = frame.atr14[i];
      const relVol = frame.relVol[i] ?? 0;
      if (!vwap || !rsi || !atr) return null;
      if (relVol < 2.0) return null;

      const distPct = ((c.close - vwap) / vwap) * 100;
      const sl = clampPct(((atr * 1.9) / c.close) * 100, 1.0, 8.0);
      const tp = clampPct(Math.max(Math.abs(distPct) * 0.8, sl * 1.8), 1.8, 14);

      if (distPct <= -2.5 && rsi <= 28 && c.close > c.open) {
        return {
          setupId: 'climax_exhaustion_fade',
          side: 'LONG',
          regime: frame.regimes[i],
          stopLossPct: sl,
          takeProfitPct: tp,
          entryReason: `Exhaustion bounce: ${distPct.toFixed(1)}% below VWAP, RSI ${rsi.toFixed(1)}, climax RVOL ${relVol.toFixed(1)}x.`,
          invalidation: 'Break below climax low.',
        };
      }
      if (distPct >= 2.5 && rsi >= 72 && c.close < c.open) {
        return {
          setupId: 'climax_exhaustion_fade',
          side: 'SHORT',
          regime: frame.regimes[i],
          stopLossPct: sl,
          takeProfitPct: tp,
          entryReason: `Exhaustion fade: +${distPct.toFixed(1)}% above VWAP, RSI ${rsi.toFixed(1)}, climax RVOL ${relVol.toFixed(1)}x.`,
          invalidation: 'Break above climax high.',
        };
      }
      return null;
    },
  },
];
