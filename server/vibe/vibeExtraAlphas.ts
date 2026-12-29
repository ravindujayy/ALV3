import type { OhlcvCandle } from '../../src/aiTypes.ts';
import type { ComputableAlphaSpec } from './vibeQuant.ts';

function mean(arr: number[]): number {
  if (arr.length === 0) return 0;
  let s = 0;
  for (let i = 0; i < arr.length; i++) s += arr[i];
  return s / arr.length;
}

function stdPop(arr: number[]): number {
  if (arr.length === 0) return 0;
  const m = mean(arr);
  let s = 0;
  for (let i = 0; i < arr.length; i++) {
    const d = arr[i] - m;
    s += d * d;
  }
  return Math.sqrt(s / arr.length);
}

function pearson(x: number[], y: number[]): number | null {
  if (x.length !== y.length || x.length < 3) return null;
  const mx = mean(x);
  const my = mean(y);
  let num = 0;
  let dx2 = 0;
  let dy2 = 0;
  for (let i = 0; i < x.length; i++) {
    const dx = x[i] - mx;
    const dy = y[i] - my;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  const den = Math.sqrt(dx2 * dy2);
  return den <= 1e-12 ? null : num / den;
}

function tsRank(arr: Array<number | null>, idx: number, window: number): number | null {
  if (idx + 1 < window) return null;
  const vals: number[] = [];
  for (let k = idx + 1 - window; k <= idx; k++) {
    const v = arr[k];
    if (v === null || !Number.isFinite(v)) return null;
    vals.push(v);
  }
  const cur = vals[vals.length - 1];
  let lt = 0;
  let eq = 0;
  for (const v of vals) {
    if (v < cur) lt++;
    else if (v === cur) eq++;
  }
  return (lt + 0.5 * eq) / window;
}

function ewmAlpha(series: Array<number | null>, alpha: number): Array<number | null> {
  const out = new Array<number | null>(series.length).fill(null);
  let prev: number | null = null;
  for (let i = 0; i < series.length; i++) {
    const v = series[i];
    if (v === null || !Number.isFinite(v)) {
      out[i] = prev;
      continue;
    }
    prev = prev === null ? v : alpha * v + (1 - alpha) * prev;
    out[i] = prev;
  }
  return out;
}

function safeDiv(a: number, b: number): number | null {
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(b) <= 1e-12) return null;
  return a / b;
}

export const EXTRA_COMPUTABLE_ALPHAS: ComputableAlphaSpec[] = [
  // Alpha101 additions (3)
  {
    id: 'alpha101_009',
    zoo: 'alpha101',
    nickname: 'Kakushadze Alpha #9',
    theme: 'momentum / reversal',
    formula: 'if ts_min(delta(c,1),5)>0: d1 elif ts_max(delta(c,1),5)<0: d1 else -d1',
    relativePath: 'agent/src/factors/zoo/alpha101/alpha_009.py',
    minWarmupBars: 6,
    singleAssetNote: 'Exact piecewise formula from upstream (single-asset OHLCV).',
  },
  {
    id: 'alpha101_010',
    zoo: 'alpha101',
    nickname: 'Kakushadze Alpha #10 (TS form)',
    theme: 'momentum / reversal',
    formula: 'if ts_min(delta(c,1),4)>0: d1 elif ts_max(delta(c,1),4)<0: d1 else -d1',
    relativePath: 'agent/src/factors/zoo/alpha101/alpha_010.py',
    minWarmupBars: 5,
    singleAssetNote: 'Inner signal with causal rolling z-score (upstream applies cross-sectional rank).',
  },
  {
    id: 'alpha101_023',
    zoo: 'alpha101',
    nickname: 'Kakushadze Alpha #23',
    theme: 'reversal / breakout',
    formula: 'if ts_mean(high,20) < high: -delta(high,2) else 0',
    relativePath: 'agent/src/factors/zoo/alpha101/alpha_023.py',
    minWarmupBars: 20,
    singleAssetNote: 'Exact formula from upstream (single-asset OHLCV).',
  },
  // GTJA191 additions (11)
  {
    id: 'gtja191_002',
    zoo: 'gtja191',
    nickname: 'GTJA #2 (CLV Delta)',
    theme: 'reversal / microstructure',
    formula: '-1 * delta(((c - l) - (h - c)) / (h - l), 1)',
    relativePath: 'agent/src/factors/zoo/gtja191/alpha_002.py',
    minWarmupBars: 2,
    singleAssetNote: 'Exact formula from upstream.',
  },
  {
    id: 'gtja191_005',
    zoo: 'gtja191',
    nickname: 'GTJA #5 (Vol-High Rank Corr)',
    theme: 'volume / reversal',
    formula: '-1 * ts_max(ts_corr(ts_rank(v,5), ts_rank(h,5), 5), 3)',
    relativePath: 'agent/src/factors/zoo/gtja191/alpha_005.py',
    minWarmupBars: 11,
    singleAssetNote: 'Exact formula from upstream.',
  },
  {
    id: 'gtja191_015',
    zoo: 'gtja191',
    nickname: 'GTJA #15 (Open Gap)',
    theme: 'momentum / gap',
    formula: '(open / delay(close, 1)) - 1',
    relativePath: 'agent/src/factors/zoo/gtja191/alpha_015.py',
    minWarmupBars: 2,
    singleAssetNote: 'Exact formula from upstream.',
  },
  {
    id: 'gtja191_018',
    zoo: 'gtja191',
    nickname: 'GTJA #18 (5-Bar Price Ratio)',
    theme: 'momentum',
    formula: 'close / delay(close, 5)',
    relativePath: 'agent/src/factors/zoo/gtja191/alpha_018.py',
    minWarmupBars: 6,
    singleAssetNote: 'Exact formula from upstream.',
  },
  {
    id: 'gtja191_020',
    zoo: 'gtja191',
    nickname: 'GTJA #20 (6-Bar Return %)',
    theme: 'momentum',
    formula: '(close - delay(close, 6)) / delay(close, 6) * 100',
    relativePath: 'agent/src/factors/zoo/gtja191/alpha_020.py',
    minWarmupBars: 7,
    singleAssetNote: 'Exact formula from upstream.',
  },
  {
    id: 'gtja191_022',
    zoo: 'gtja191',
    nickname: 'GTJA #22 (Smoothed Mean-Dev Accel)',
    theme: 'momentum / mean-reversion',
    formula: 'SMA(z - delay(z,3), 12, 1), z = (c - ma6) / ma6',
    relativePath: 'agent/src/factors/zoo/gtja191/alpha_022.py',
    minWarmupBars: 9,
    singleAssetNote: 'Exact formula from upstream (EWM alpha=1/12).',
  },
  {
    id: 'gtja191_024',
    zoo: 'gtja191',
    nickname: 'GTJA #24 (Smoothed 5-Bar Delta)',
    theme: 'momentum',
    formula: 'SMA(delta(close, 5), 5, 1)',
    relativePath: 'agent/src/factors/zoo/gtja191/alpha_024.py',
    minWarmupBars: 6,
    singleAssetNote: 'Exact formula from upstream (EWM alpha=1/5).',
  },
  {
    id: 'gtja191_038',
    zoo: 'gtja191',
    nickname: 'GTJA #38 (High Breakout Reversal)',
    theme: 'reversal / breakout',
    formula: 'if ts_mean(high,20) < high: -delta(high,2) else 0',
    relativePath: 'agent/src/factors/zoo/gtja191/alpha_038.py',
    minWarmupBars: 20,
    singleAssetNote: 'Exact formula from upstream.',
  },
  {
    id: 'gtja191_053',
    zoo: 'gtja191',
    nickname: 'GTJA #53 (12-Bar Up Frequency)',
    theme: 'momentum',
    formula: 'count(close > delay(close,1), 12) / 12 * 100',
    relativePath: 'agent/src/factors/zoo/gtja191/alpha_053.py',
    minWarmupBars: 13,
    singleAssetNote: 'Exact formula from upstream.',
  },
  {
    id: 'gtja191_057',
    zoo: 'gtja191',
    nickname: 'GTJA #57 (Smoothed Stochastic K)',
    theme: 'momentum / oscillator',
    formula: 'SMA((c - ts_min(l,9)) / (ts_max(h,9) - ts_min(l,9)) * 100, 3, 1)',
    relativePath: 'agent/src/factors/zoo/gtja191/alpha_057.py',
    minWarmupBars: 9,
    singleAssetNote: 'Exact formula from upstream (EWM alpha=1/3).',
  },
  {
    id: 'gtja191_060',
    zoo: 'gtja191',
    nickname: 'GTJA #60 (20-Bar Chaikin Flow)',
    theme: 'volume / money-flow',
    formula: 'ts_sum(((c - l) - (h - c)) / (h - l) * volume, 20)',
    relativePath: 'agent/src/factors/zoo/gtja191/alpha_060.py',
    minWarmupBars: 20,
    singleAssetNote: 'Exact formula from upstream.',
  },
  // Qlib158 additions (20)
  {
    id: 'qlib158_roc5',
    zoo: 'qlib158',
    nickname: 'Qlib ROC5',
    theme: 'momentum / reversal',
    formula: 'delay(close, 5) / close',
    relativePath: 'agent/src/factors/zoo/qlib158/roc5.py',
    minWarmupBars: 6,
    singleAssetNote: 'Exact Qlib158 formula from upstream.',
  },
  {
    id: 'qlib158_roc10',
    zoo: 'qlib158',
    nickname: 'Qlib ROC10',
    theme: 'momentum / reversal',
    formula: 'delay(close, 10) / close',
    relativePath: 'agent/src/factors/zoo/qlib158/roc10.py',
    minWarmupBars: 11,
    singleAssetNote: 'Exact Qlib158 formula from upstream.',
  },
  {
    id: 'qlib158_roc20',
    zoo: 'qlib158',
    nickname: 'Qlib ROC20',
    theme: 'momentum / reversal',
    formula: 'delay(close, 20) / close',
    relativePath: 'agent/src/factors/zoo/qlib158/roc20.py',
    minWarmupBars: 21,
    singleAssetNote: 'Exact Qlib158 formula from upstream.',
  },
  {
    id: 'qlib158_roc60',
    zoo: 'qlib158',
    nickname: 'Qlib ROC60',
    theme: 'momentum / reversal',
    formula: 'delay(close, 60) / close',
    relativePath: 'agent/src/factors/zoo/qlib158/roc60.py',
    minWarmupBars: 61,
    singleAssetNote: 'Exact Qlib158 formula from upstream.',
  },
  {
    id: 'qlib158_rsv5',
    zoo: 'qlib158',
    nickname: 'Qlib RSV5',
    theme: 'oscillator / reversal',
    formula: '(close - ts_min(low, 5)) / (ts_max(high, 5) - ts_min(low, 5))',
    relativePath: 'agent/src/factors/zoo/qlib158/rsv5.py',
    minWarmupBars: 5,
    singleAssetNote: 'Exact Qlib158 formula from upstream.',
  },
  {
    id: 'qlib158_rsv20',
    zoo: 'qlib158',
    nickname: 'Qlib RSV20',
    theme: 'oscillator / reversal',
    formula: '(close - ts_min(low, 20)) / (ts_max(high, 20) - ts_min(low, 20))',
    relativePath: 'agent/src/factors/zoo/qlib158/rsv20.py',
    minWarmupBars: 20,
    singleAssetNote: 'Exact Qlib158 formula from upstream.',
  },
  {
    id: 'qlib158_ma5',
    zoo: 'qlib158',
    nickname: 'Qlib MA5 Ratio',
    theme: 'momentum / mean-reversion',
    formula: 'ts_mean(close, 5) / close',
    relativePath: 'agent/src/factors/zoo/qlib158/ma5.py',
    minWarmupBars: 5,
    singleAssetNote: 'Exact Qlib158 formula from upstream.',
  },
  {
    id: 'qlib158_ma20',
    zoo: 'qlib158',
    nickname: 'Qlib MA20 Ratio',
    theme: 'momentum / mean-reversion',
    formula: 'ts_mean(close, 20) / close',
    relativePath: 'agent/src/factors/zoo/qlib158/ma20.py',
    minWarmupBars: 20,
    singleAssetNote: 'Exact Qlib158 formula from upstream.',
  },
  {
    id: 'qlib158_std20',
    zoo: 'qlib158',
    nickname: 'Qlib STD20',
    theme: 'volatility',
    formula: 'ts_std(close, 20) / close',
    relativePath: 'agent/src/factors/zoo/qlib158/std20.py',
    minWarmupBars: 20,
    singleAssetNote: 'Exact Qlib158 formula from upstream.',
  },
  {
    id: 'qlib158_kmid',
    zoo: 'qlib158',
    nickname: 'Qlib KMID',
    theme: 'microstructure / candle',
    formula: '(close - open) / open',
    relativePath: 'agent/src/factors/zoo/qlib158/kmid.py',
    minWarmupBars: 1,
    singleAssetNote: 'Exact Qlib158 formula from upstream.',
  },
  {
    id: 'qlib158_klen',
    zoo: 'qlib158',
    nickname: 'Qlib KLEN',
    theme: 'volatility / candle',
    formula: '(high - low) / open',
    relativePath: 'agent/src/factors/zoo/qlib158/klen.py',
    minWarmupBars: 1,
    singleAssetNote: 'Exact Qlib158 formula from upstream.',
  },
  {
    id: 'qlib158_kup',
    zoo: 'qlib158',
    nickname: 'Qlib KUP',
    theme: 'microstructure / candle',
    formula: '(high - max(open, close)) / open',
    relativePath: 'agent/src/factors/zoo/qlib158/kup.py',
    minWarmupBars: 1,
    singleAssetNote: 'Exact Qlib158 formula from upstream.',
  },
  {
    id: 'qlib158_klow',
    zoo: 'qlib158',
    nickname: 'Qlib KLOW',
    theme: 'microstructure / candle',
    formula: '(min(open, close) - low) / open',
    relativePath: 'agent/src/factors/zoo/qlib158/klow.py',
    minWarmupBars: 1,
    singleAssetNote: 'Exact Qlib158 formula from upstream.',
  },
  {
    id: 'qlib158_corr20',
    zoo: 'qlib158',
    nickname: 'Qlib CORR20',
    theme: 'volume / correlation',
    formula: 'ts_corr(close, log(volume + 1), 20)',
    relativePath: 'agent/src/factors/zoo/qlib158/corr20.py',
    minWarmupBars: 20,
    singleAssetNote: 'Exact Qlib158 formula from upstream.',
  },
  {
    id: 'qlib158_cord20',
    zoo: 'qlib158',
    nickname: 'Qlib CORD20',
    theme: 'volume / correlation',
    formula: 'ts_corr(close/close_prev, log(vol/vol_prev + 1), 20)',
    relativePath: 'agent/src/factors/zoo/qlib158/cord20.py',
    minWarmupBars: 21,
    singleAssetNote: 'Exact Qlib158 formula from upstream.',
  },
  {
    id: 'qlib158_cntp20',
    zoo: 'qlib158',
    nickname: 'Qlib CNTP20',
    theme: 'momentum',
    formula: 'ts_mean(1[close > close_prev], 20)',
    relativePath: 'agent/src/factors/zoo/qlib158/cntp20.py',
    minWarmupBars: 21,
    singleAssetNote: 'Exact Qlib158 formula from upstream.',
  },
  {
    id: 'qlib158_sump20',
    zoo: 'qlib158',
    nickname: 'Qlib SUMP20',
    theme: 'momentum',
    formula: 'ts_sum(max(dClose, 0), 20) / ts_sum(|dClose|, 20)',
    relativePath: 'agent/src/factors/zoo/qlib158/sump20.py',
    minWarmupBars: 21,
    singleAssetNote: 'Exact Qlib158 formula from upstream.',
  },
  {
    id: 'qlib158_wvma20',
    zoo: 'qlib158',
    nickname: 'Qlib WVMA20',
    theme: 'volume / volatility',
    formula: 'ts_std(|ret| * volume, 20) / ts_mean(|ret| * volume, 20)',
    relativePath: 'agent/src/factors/zoo/qlib158/wvma20.py',
    minWarmupBars: 21,
    singleAssetNote: 'Exact Qlib158 formula from upstream.',
  },
  {
    id: 'qlib158_vma20',
    zoo: 'qlib158',
    nickname: 'Qlib VMA20',
    theme: 'volume',
    formula: 'ts_mean(volume, 20) / (volume + 1e-12)',
    relativePath: 'agent/src/factors/zoo/qlib158/vma20.py',
    minWarmupBars: 20,
    singleAssetNote: 'Exact Qlib158 formula from upstream.',
  },
  {
    id: 'qlib158_vstd20',
    zoo: 'qlib158',
    nickname: 'Qlib VSTD20',
    theme: 'volume / volatility',
    formula: 'ts_std(volume, 20) / (volume + 1e-12)',
    relativePath: 'agent/src/factors/zoo/qlib158/vstd20.py',
    minWarmupBars: 20,
    singleAssetNote: 'Exact Qlib158 formula from upstream.',
  },
];

export function computeExtraAlphaSeries(alphaId: string, candles: OhlcvCandle[]): Array<number | null> | null {
  const n = candles.length;
  const open = candles.map((c) => c.open);
  const high = candles.map((c) => c.high);
  const low = candles.map((c) => c.low);
  const close = candles.map((c) => c.close);
  const volume = candles.map((c) => c.volume);
  const out = new Array<number | null>(n).fill(null);

  switch (alphaId) {
    case 'alpha101_009': {
      const d1 = close.map((c, i) => (i > 0 ? c - close[i - 1] : null));
      for (let i = 5; i < n; i++) {
        const w = d1.slice(i - 4, i + 1);
        if (w.some((v) => v === null)) continue;
        const vals = w as number[];
        const mn = Math.min(...vals);
        const mx = Math.max(...vals);
        out[i] = mn > 0 || mx < 0 ? d1[i]! : -d1[i]!;
      }
      return out;
    }
    case 'alpha101_010': {
      const d1 = close.map((c, i) => (i > 0 ? c - close[i - 1] : null));
      for (let i = 4; i < n; i++) {
        const w = d1.slice(i - 3, i + 1);
        if (w.some((v) => v === null)) continue;
        const vals = w as number[];
        const mn = Math.min(...vals);
        const mx = Math.max(...vals);
        out[i] = mn > 0 || mx < 0 ? d1[i]! : -d1[i]!;
      }
      return out;
    }
    case 'alpha101_023': {
      for (let i = 19; i < n; i++) {
        const mh = mean(high.slice(i - 19, i + 1));
        out[i] = mh < high[i] ? -(high[i] - high[i - 2]) : 0;
      }
      return out;
    }
    case 'gtja191_002': {
      const clv = close.map((c, i) => safeDiv(c - low[i] - (high[i] - c), high[i] - low[i]));
      for (let i = 1; i < n; i++) {
        if (clv[i] !== null && clv[i - 1] !== null) out[i] = -(clv[i]! - clv[i - 1]!);
      }
      return out;
    }
    case 'gtja191_005': {
      const vr = volume.map((_, i) => tsRank(volume, i, 5));
      const hr = high.map((_, i) => tsRank(high, i, 5));
      const corr = new Array<number | null>(n).fill(null);
      for (let i = 8; i < n; i++) {
        const a = vr.slice(i - 4, i + 1);
        const b = hr.slice(i - 4, i + 1);
        if (a.some((v) => v === null) || b.some((v) => v === null)) continue;
        corr[i] = pearson(a as number[], b as number[]);
      }
      for (let i = 10; i < n; i++) {
        const w = corr.slice(i - 2, i + 1);
        if (w.some((v) => v === null)) continue;
        out[i] = -Math.max(...(w as number[]));
      }
      return out;
    }
    case 'gtja191_015':
      for (let i = 1; i < n; i++) {
        const v = safeDiv(open[i], close[i - 1]);
        out[i] = v === null ? null : v - 1;
      }
      return out;
    case 'gtja191_018':
      for (let i = 5; i < n; i++) out[i] = safeDiv(close[i], close[i - 5]);
      return out;
    case 'gtja191_020':
      for (let i = 6; i < n; i++) {
        const v = safeDiv(close[i] - close[i - 6], close[i - 6]);
        out[i] = v === null ? null : v * 100;
      }
      return out;
    case 'gtja191_022': {
      const z = new Array<number | null>(n).fill(null);
      for (let i = 5; i < n; i++) {
        const m6 = mean(close.slice(i - 5, i + 1));
        z[i] = safeDiv(close[i] - m6, m6);
      }
      const diff = new Array<number | null>(n).fill(null);
      for (let i = 8; i < n; i++) {
        if (z[i] !== null && z[i - 3] !== null) diff[i] = z[i]! - z[i - 3]!;
      }
      return ewmAlpha(diff, 1 / 12);
    }
    case 'gtja191_024': {
      const d5 = close.map((c, i) => (i >= 5 ? c - close[i - 5] : null));
      return ewmAlpha(d5, 1 / 5);
    }
    case 'gtja191_038':
      for (let i = 19; i < n; i++) {
        const m20 = mean(high.slice(i - 19, i + 1));
        out[i] = m20 < high[i] ? -(high[i] - high[i - 2]) : 0;
      }
      return out;
    case 'gtja191_053': {
      const up = close.map((c, i) => (i > 0 ? (c > close[i - 1] ? 1 : 0) : null));
      for (let i = 12; i < n; i++) {
        const w = up.slice(i - 11, i + 1);
        if (w.some((v) => v === null)) continue;
        out[i] = ((w as number[]).reduce((a, b) => a + b, 0) / 12) * 100;
      }
      return out;
    }
    case 'gtja191_057': {
      const raw = new Array<number | null>(n).fill(null);
      for (let i = 8; i < n; i++) {
        const lo9 = Math.min(...low.slice(i - 8, i + 1));
        const hi9 = Math.max(...high.slice(i - 8, i + 1));
        const r = safeDiv(close[i] - lo9, hi9 - lo9);
        raw[i] = r === null ? null : r * 100;
      }
      return ewmAlpha(raw, 1 / 3);
    }
    case 'gtja191_060': {
      const mfmv = close.map((c, i) => {
        const mfm = safeDiv(c - low[i] - (high[i] - c), high[i] - low[i]);
        return mfm === null ? null : mfm * volume[i];
      });
      for (let i = 19; i < n; i++) {
        const w = mfmv.slice(i - 19, i + 1);
        if (w.some((v) => v === null)) continue;
        out[i] = (w as number[]).reduce((a, b) => a + b, 0);
      }
      return out;
    }
    case 'qlib158_roc5':
      for (let i = 5; i < n; i++) out[i] = safeDiv(close[i - 5], close[i]);
      return out;
    case 'qlib158_roc10':
      for (let i = 10; i < n; i++) out[i] = safeDiv(close[i - 10], close[i]);
      return out;
    case 'qlib158_roc20':
      for (let i = 20; i < n; i++) out[i] = safeDiv(close[i - 20], close[i]);
      return out;
    case 'qlib158_roc60':
      for (let i = 60; i < n; i++) out[i] = safeDiv(close[i - 60], close[i]);
      return out;
    case 'qlib158_rsv5':
      for (let i = 4; i < n; i++) {
        const ll = Math.min(...low.slice(i - 4, i + 1));
        const hh = Math.max(...high.slice(i - 4, i + 1));
        out[i] = safeDiv(close[i] - ll, hh - ll);
      }
      return out;
    case 'qlib158_rsv20':
      for (let i = 19; i < n; i++) {
        const ll = Math.min(...low.slice(i - 19, i + 1));
        const hh = Math.max(...high.slice(i - 19, i + 1));
        out[i] = safeDiv(close[i] - ll, hh - ll);
      }
      return out;
    case 'qlib158_ma5':
      for (let i = 4; i < n; i++) out[i] = safeDiv(mean(close.slice(i - 4, i + 1)), close[i]);
      return out;
    case 'qlib158_ma20':
      for (let i = 19; i < n; i++) out[i] = safeDiv(mean(close.slice(i - 19, i + 1)), close[i]);
      return out;
    case 'qlib158_std20':
      for (let i = 19; i < n; i++) out[i] = safeDiv(stdPop(close.slice(i - 19, i + 1)), close[i]);
      return out;
    case 'qlib158_kmid':
      for (let i = 0; i < n; i++) out[i] = safeDiv(close[i] - open[i], open[i]);
      return out;
    case 'qlib158_klen':
      for (let i = 0; i < n; i++) out[i] = safeDiv(high[i] - low[i], open[i]);
      return out;
    case 'qlib158_kup':
      for (let i = 0; i < n; i++) out[i] = safeDiv(high[i] - Math.max(open[i], close[i]), open[i]);
      return out;
    case 'qlib158_klow':
      for (let i = 0; i < n; i++) out[i] = safeDiv(Math.min(open[i], close[i]) - low[i], open[i]);
      return out;
    case 'qlib158_corr20': {
      const logv = volume.map((v) => Math.log1p(Math.max(0, v)));
      for (let i = 19; i < n; i++) out[i] = pearson(close.slice(i - 19, i + 1), logv.slice(i - 19, i + 1));
      return out;
    }
    case 'qlib158_cord20': {
      const cr = close.map((c, i) => (i > 0 ? safeDiv(c, close[i - 1]) : null));
      const lvr = volume.map((v, i) => {
        if (i === 0) return null;
        const r = safeDiv(v, volume[i - 1]);
        return r === null || r < -0.999 ? null : Math.log(r + 1);
      });
      for (let i = 20; i < n; i++) {
        const a = cr.slice(i - 19, i + 1);
        const b = lvr.slice(i - 19, i + 1);
        if (a.some((v) => v === null) || b.some((v) => v === null)) continue;
        out[i] = pearson(a as number[], b as number[]);
      }
      return out;
    }
    case 'qlib158_cntp20': {
      const up = close.map((c, i) => (i > 0 ? (c > close[i - 1] ? 1 : 0) : null));
      for (let i = 20; i < n; i++) {
        const w = up.slice(i - 19, i + 1);
        if (w.some((v) => v === null)) continue;
        out[i] = mean(w as number[]);
      }
      return out;
    }
    case 'qlib158_sump20': {
      const diff = close.map((c, i) => (i > 0 ? c - close[i - 1] : null));
      for (let i = 20; i < n; i++) {
        const w = diff.slice(i - 19, i + 1);
        if (w.some((v) => v === null)) continue;
        const vals = w as number[];
        let pos = 0;
        let abs = 0;
        for (const v of vals) {
          if (v > 0) pos += v;
          abs += Math.abs(v);
        }
        out[i] = safeDiv(pos, abs);
      }
      return out;
    }
    case 'qlib158_wvma20': {
      const arv = close.map((c, i) => {
        if (i === 0) return null;
        const r = safeDiv(c, close[i - 1]);
        return r === null ? null : Math.abs(r - 1) * volume[i];
      });
      for (let i = 20; i < n; i++) {
        const w = arv.slice(i - 19, i + 1);
        if (w.some((v) => v === null)) continue;
        const vals = w as number[];
        out[i] = safeDiv(stdPop(vals), mean(vals));
      }
      return out;
    }
    case 'qlib158_vma20':
      for (let i = 19; i < n; i++) out[i] = safeDiv(mean(volume.slice(i - 19, i + 1)), volume[i] + 1e-12);
      return out;
    case 'qlib158_vstd20':
      for (let i = 19; i < n; i++) out[i] = safeDiv(stdPop(volume.slice(i - 19, i + 1)), volume[i] + 1e-12);
      return out;
    default:
      return null;
  }
}
