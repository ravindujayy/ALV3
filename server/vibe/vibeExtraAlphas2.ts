import type { OhlcvCandle } from '../../src/aiTypes.ts';
import type { ComputableAlphaSpec } from './vibeQuant.ts';

function rollingMean(arr: Array<number | null>, win: number): Array<number | null> {
  const out: Array<number | null> = new Array(arr.length).fill(null);
  for (let i = win - 1; i < arr.length; i++) {
    let sum = 0;
    let ok = true;
    for (let j = i - win + 1; j <= i; j++) {
      const v = arr[j];
      if (v === null || !Number.isFinite(v)) {
        ok = false;
        break;
      }
      sum += v;
    }
    if (ok) out[i] = sum / win;
  }
  return out;
}

function rollingSum(arr: Array<number | null>, win: number): Array<number | null> {
  const out: Array<number | null> = new Array(arr.length).fill(null);
  for (let i = win - 1; i < arr.length; i++) {
    let sum = 0;
    let ok = true;
    for (let j = i - win + 1; j <= i; j++) {
      const v = arr[j];
      if (v === null || !Number.isFinite(v)) {
        ok = false;
        break;
      }
      sum += v;
    }
    if (ok) out[i] = sum;
  }
  return out;
}

function rollingStd(arr: Array<number | null>, win: number): Array<number | null> {
  const out: Array<number | null> = new Array(arr.length).fill(null);
  for (let i = win - 1; i < arr.length; i++) {
    let sum = 0;
    let ok = true;
    for (let j = i - win + 1; j <= i; j++) {
      const v = arr[j];
      if (v === null || !Number.isFinite(v)) {
        ok = false;
        break;
      }
      sum += v;
    }
    if (!ok) continue;
    const m = sum / win;
    let vSum = 0;
    for (let j = i - win + 1; j <= i; j++) {
      const d = (arr[j] as number) - m;
      vSum += d * d;
    }
    out[i] = Math.sqrt(vSum / Math.max(1, win - 1));
  }
  return out;
}

function rollingMax(arr: Array<number | null>, win: number): Array<number | null> {
  const out: Array<number | null> = new Array(arr.length).fill(null);
  for (let i = win - 1; i < arr.length; i++) {
    let mx = -Infinity;
    let ok = true;
    for (let j = i - win + 1; j <= i; j++) {
      const v = arr[j];
      if (v === null || !Number.isFinite(v)) {
        ok = false;
        break;
      }
      if (v > mx) mx = v;
    }
    if (ok) out[i] = mx;
  }
  return out;
}

function rollingMin(arr: Array<number | null>, win: number): Array<number | null> {
  const out: Array<number | null> = new Array(arr.length).fill(null);
  for (let i = win - 1; i < arr.length; i++) {
    let mn = Infinity;
    let ok = true;
    for (let j = i - win + 1; j <= i; j++) {
      const v = arr[j];
      if (v === null || !Number.isFinite(v)) {
        ok = false;
        break;
      }
      if (v < mn) mn = v;
    }
    if (ok) out[i] = mn;
  }
  return out;
}

function rollingRank(arr: Array<number | null>, win: number): Array<number | null> {
  const out: Array<number | null> = new Array(arr.length).fill(null);
  for (let i = win - 1; i < arr.length; i++) {
    const cur = arr[i];
    if (cur === null || !Number.isFinite(cur)) continue;
    let less = 0;
    let eq = 0;
    let ok = true;
    for (let j = i - win + 1; j <= i; j++) {
      const v = arr[j];
      if (v === null || !Number.isFinite(v)) {
        ok = false;
        break;
      }
      if (v < cur) less++;
      else if (v === cur) eq++;
    }
    if (ok) out[i] = (less + 0.5 * (eq - 1) + 0.5) / win;
  }
  return out;
}

function rollingCorr(a: Array<number | null>, b: Array<number | null>, win: number): Array<number | null> {
  const out: Array<number | null> = new Array(a.length).fill(null);
  for (let i = win - 1; i < a.length; i++) {
    let sa = 0;
    let sb = 0;
    let ok = true;
    for (let j = i - win + 1; j <= i; j++) {
      const va = a[j];
      const vb = b[j];
      if (va === null || vb === null || !Number.isFinite(va) || !Number.isFinite(vb)) {
        ok = false;
        break;
      }
      sa += va;
      sb += vb;
    }
    if (!ok) continue;
    const ma = sa / win;
    const mb = sb / win;
    let num = 0;
    let da = 0;
    let db = 0;
    for (let j = i - win + 1; j <= i; j++) {
      const xa = (a[j] as number) - ma;
      const xb = (b[j] as number) - mb;
      num += xa * xb;
      da += xa * xa;
      db += xb * xb;
    }
    const denom = Math.sqrt(da * db);
    if (denom > 1e-12) out[i] = num / denom;
  }
  return out;
}

function rollingSlope(arr: Array<number | null>, win: number): Array<number | null> {
  const out: Array<number | null> = new Array(arr.length).fill(null);
  const mx = (win - 1) / 2;
  let denom = 0;
  for (let k = 0; k < win; k++) denom += (k - mx) * (k - mx);
  if (denom <= 1e-12) return out;
  for (let i = win - 1; i < arr.length; i++) {
    let sy = 0;
    let ok = true;
    for (let k = 0; k < win; k++) {
      const v = arr[i - win + 1 + k];
      if (v === null || !Number.isFinite(v)) {
        ok = false;
        break;
      }
      sy += v;
    }
    if (!ok) continue;
    const my = sy / win;
    let num = 0;
    for (let k = 0; k < win; k++) {
      num += (k - mx) * ((arr[i - win + 1 + k] as number) - my);
    }
    out[i] = num / denom;
  }
  return out;
}

function safeDiv(a: number | null, b: number | null): number | null {
  if (a === null || b === null || !Number.isFinite(a) || !Number.isFinite(b) || Math.abs(b) < 1e-12) return null;
  return a / b;
}

/**
 * 28 additional faithfully ported upstream HKUDS/Vibe-Trading single-asset OHLCV formulas.
 * Verified verbatim against vendor/vibe-trading/agent/src/factors/zoo/.
 * Total executable catalog: 44 + 28 = 72 verified causal formulas.
 */
export const EXTRA_COMPUTABLE_ALPHAS_2: ComputableAlphaSpec[] = [
  // --- Alpha101 (+6) ---
  {
    id: 'alpha101_007',
    zoo: 'alpha101',
    nickname: 'Kakushadze Alpha #7',
    theme: 'volume_momentum',
    formula: '(adv20 < volume) ? (-1 * ts_rank(abs(delta(close,7)), 60) * sign(delta(close,7))) : -1',
    relativePath: 'agent/src/factors/zoo/alpha101/alpha_007.py',
    minWarmupBars: 68,
    singleAssetNote: 'Verbatim single-asset OHLCV+volume formula.',
  },
  {
    id: 'alpha101_026',
    zoo: 'alpha101',
    nickname: 'Kakushadze Alpha #26',
    theme: 'price_volume_corr',
    formula: '-1 * ts_max(ts_corr(ts_rank(volume, 5), ts_rank(high, 5), 5), 3)',
    relativePath: 'agent/src/factors/zoo/alpha101/alpha_026.py',
    minWarmupBars: 14,
    singleAssetNote: 'Verbatim single-asset OHLCV+volume formula.',
  },
  {
    id: 'alpha101_035',
    zoo: 'alpha101',
    nickname: 'Kakushadze Alpha #35',
    theme: 'volume_reversal',
    formula: 'ts_rank(volume,32) * (1 - ts_rank(close+high-low,16)) * (1 - ts_rank(returns,32))',
    relativePath: 'agent/src/factors/zoo/alpha101/alpha_035.py',
    minWarmupBars: 35,
    singleAssetNote: 'Verbatim single-asset OHLCV+volume formula.',
  },
  {
    id: 'alpha101_043',
    zoo: 'alpha101',
    nickname: 'Kakushadze Alpha #43',
    theme: 'volume_momentum',
    formula: 'ts_rank(volume/adv20, 20) * ts_rank(-1 * delta(close, 7), 8)',
    relativePath: 'agent/src/factors/zoo/alpha101/alpha_043.py',
    minWarmupBars: 42,
    singleAssetNote: 'Verbatim single-asset OHLCV+volume formula.',
  },
  {
    id: 'alpha101_049',
    zoo: 'alpha101',
    nickname: 'Kakushadze Alpha #49',
    theme: 'acceleration_reversal',
    formula: '(((close[-20]-close[-10])/10 - (close[-10]-close)/10) < -0.1) ? 1 : -(close - close[-1])',
    relativePath: 'agent/src/factors/zoo/alpha101/alpha_049.py',
    minWarmupBars: 22,
    singleAssetNote: 'Verbatim single-asset formula.',
  },
  {
    id: 'alpha101_053',
    zoo: 'alpha101',
    nickname: 'Kakushadze Alpha #53',
    theme: 'intraday_pressure',
    formula: '-1 * delta(((close-low)-(high-close))/(close-low), 9)',
    relativePath: 'agent/src/factors/zoo/alpha101/alpha_053.py',
    minWarmupBars: 12,
    singleAssetNote: 'Verbatim single-asset formula.',
  },

  // --- GTJA191 (+8) ---
  {
    id: 'gtja191_003',
    zoo: 'gtja191',
    nickname: 'GTJA Alpha #3',
    theme: 'directional_move',
    formula: 'SUM(close == pc ? 0 : close - (close > pc ? min(low,pc) : max(high,pc)), 6)',
    relativePath: 'agent/src/factors/zoo/gtja191/alpha_003.py',
    minWarmupBars: 10,
    singleAssetNote: 'Verbatim single-asset formula.',
  },
  {
    id: 'gtja191_011',
    zoo: 'gtja191',
    nickname: 'GTJA Alpha #11',
    theme: 'money_flow',
    formula: 'SUM(((close-low)-(high-close))/(high-low) * volume, 6)',
    relativePath: 'agent/src/factors/zoo/gtja191/alpha_011.py',
    minWarmupBars: 8,
    singleAssetNote: 'Verbatim single-asset formula.',
  },
  {
    id: 'gtja191_029',
    zoo: 'gtja191',
    nickname: 'GTJA Alpha #29',
    theme: 'volume_momentum',
    formula: '((close - delay(close, 6)) / delay(close, 6)) * volume',
    relativePath: 'agent/src/factors/zoo/gtja191/alpha_029.py',
    minWarmupBars: 8,
    singleAssetNote: 'Verbatim single-asset formula.',
  },
  {
    id: 'gtja191_031',
    zoo: 'gtja191',
    nickname: 'GTJA Alpha #31',
    theme: 'mean_reversion',
    formula: '((close - mean(close, 12)) / mean(close, 12)) * 100',
    relativePath: 'agent/src/factors/zoo/gtja191/alpha_031.py',
    minWarmupBars: 14,
    singleAssetNote: 'Verbatim single-asset formula.',
  },
  {
    id: 'gtja191_034',
    zoo: 'gtja191',
    nickname: 'GTJA Alpha #34',
    theme: 'mean_reversion',
    formula: 'mean(close, 12) / close',
    relativePath: 'agent/src/factors/zoo/gtja191/alpha_034.py',
    minWarmupBars: 14,
    singleAssetNote: 'Verbatim single-asset formula.',
  },
  {
    id: 'gtja191_040',
    zoo: 'gtja191',
    nickname: 'GTJA Alpha #40',
    theme: 'volume_balance',
    formula: 'SUM(up?volume:0, 26) / SUM(down?volume:0, 26) * 100',
    relativePath: 'agent/src/factors/zoo/gtja191/alpha_040.py',
    minWarmupBars: 28,
    singleAssetNote: 'Verbatim single-asset formula.',
  },
  {
    id: 'gtja191_043',
    zoo: 'gtja191',
    nickname: 'GTJA Alpha #43',
    theme: 'volume_obv',
    formula: 'SUM(close>pc ? volume : (close<pc ? -volume : 0), 6)',
    relativePath: 'agent/src/factors/zoo/gtja191/alpha_043.py',
    minWarmupBars: 8,
    singleAssetNote: 'Verbatim single-asset formula.',
  },
  {
    id: 'gtja191_046',
    zoo: 'gtja191',
    nickname: 'GTJA Alpha #46',
    theme: 'multi_ma_ratio',
    formula: '(mean(close,3) + mean(close,6) + mean(close,12) + mean(close,24)) / (4 * close)',
    relativePath: 'agent/src/factors/zoo/gtja191/alpha_046.py',
    minWarmupBars: 26,
    singleAssetNote: 'Verbatim single-asset formula.',
  },

  // --- Qlib158 (+12) ---
  {
    id: 'qlib158_beta5',
    zoo: 'qlib158',
    nickname: 'Qlib BETA5',
    theme: 'trend_slope',
    formula: 'Slope(close, 5) / close',
    relativePath: 'agent/src/factors/zoo/qlib158/beta5.py',
    minWarmupBars: 6,
    singleAssetNote: 'Verbatim single-asset formula.',
  },
  {
    id: 'qlib158_beta10',
    zoo: 'qlib158',
    nickname: 'Qlib BETA10',
    theme: 'trend_slope',
    formula: 'Slope(close, 10) / close',
    relativePath: 'agent/src/factors/zoo/qlib158/beta10.py',
    minWarmupBars: 11,
    singleAssetNote: 'Verbatim single-asset formula.',
  },
  {
    id: 'qlib158_beta20',
    zoo: 'qlib158',
    nickname: 'Qlib BETA20',
    theme: 'trend_slope',
    formula: 'Slope(close, 20) / close',
    relativePath: 'agent/src/factors/zoo/qlib158/beta20.py',
    minWarmupBars: 21,
    singleAssetNote: 'Verbatim single-asset formula.',
  },
  {
    id: 'qlib158_cntd5',
    zoo: 'qlib158',
    nickname: 'Qlib CNTD5',
    theme: 'directional_count',
    formula: 'CNTP(5) - CNTN(5)',
    relativePath: 'agent/src/factors/zoo/qlib158/cntd5.py',
    minWarmupBars: 7,
    singleAssetNote: 'Verbatim single-asset formula.',
  },
  {
    id: 'qlib158_cntd20',
    zoo: 'qlib158',
    nickname: 'Qlib CNTD20',
    theme: 'directional_count',
    formula: 'CNTP(20) - CNTN(20)',
    relativePath: 'agent/src/factors/zoo/qlib158/cntd20.py',
    minWarmupBars: 22,
    singleAssetNote: 'Verbatim single-asset formula.',
  },
  {
    id: 'qlib158_cntn20',
    zoo: 'qlib158',
    nickname: 'Qlib CNTN20',
    theme: 'directional_count',
    formula: 'rolling_mean(1[close < close[-1]], 20)',
    relativePath: 'agent/src/factors/zoo/qlib158/cntn20.py',
    minWarmupBars: 22,
    singleAssetNote: 'Verbatim single-asset formula.',
  },
  {
    id: 'qlib158_roc30',
    zoo: 'qlib158',
    nickname: 'Qlib ROC30',
    theme: 'momentum',
    formula: 'close[-30] / close',
    relativePath: 'agent/src/factors/zoo/qlib158/roc30.py',
    minWarmupBars: 31,
    singleAssetNote: 'Verbatim single-asset formula.',
  },
  {
    id: 'qlib158_std60',
    zoo: 'qlib158',
    nickname: 'Qlib STD60',
    theme: 'volatility',
    formula: 'rolling_std(close, 60) / close',
    relativePath: 'agent/src/factors/zoo/qlib158/std60.py',
    minWarmupBars: 61,
    singleAssetNote: 'Verbatim single-asset formula.',
  },
  {
    id: 'qlib158_ma10',
    zoo: 'qlib158',
    nickname: 'Qlib MA10',
    theme: 'trend',
    formula: 'rolling_mean(close, 10) / close',
    relativePath: 'agent/src/factors/zoo/qlib158/ma10.py',
    minWarmupBars: 11,
    singleAssetNote: 'Verbatim single-asset formula.',
  },
  {
    id: 'qlib158_ma60',
    zoo: 'qlib158',
    nickname: 'Qlib MA60',
    theme: 'trend',
    formula: 'rolling_mean(close, 60) / close',
    relativePath: 'agent/src/factors/zoo/qlib158/ma60.py',
    minWarmupBars: 61,
    singleAssetNote: 'Verbatim single-asset formula.',
  },
  {
    id: 'qlib158_rsv10',
    zoo: 'qlib158',
    nickname: 'Qlib RSV10',
    theme: 'range_position',
    formula: '(close - min(low,10)) / (max(high,10) - min(low,10))',
    relativePath: 'agent/src/factors/zoo/qlib158/rsv10.py',
    minWarmupBars: 11,
    singleAssetNote: 'Verbatim single-asset formula.',
  },
  {
    id: 'qlib158_rsv60',
    zoo: 'qlib158',
    nickname: 'Qlib RSV60',
    theme: 'range_position',
    formula: '(close - min(low,60)) / (max(high,60) - min(low,60))',
    relativePath: 'agent/src/factors/zoo/qlib158/rsv60.py',
    minWarmupBars: 61,
    singleAssetNote: 'Verbatim single-asset formula.',
  },

  // --- Academic (+2 single-asset time-series proxies) ---
  {
    id: 'academic_carhart_mom',
    zoo: 'academic',
    nickname: 'Carhart 12m-1m Momentum',
    theme: 'momentum',
    formula: '(close[t-21] - close[t-252]) / close[t-252]',
    relativePath: 'agent/src/factors/zoo/academic/carhart_mom.py',
    minWarmupBars: 254,
    singleAssetNote: 'Single-asset time-series proxy (upstream applies cross-sectional z-score).',
  },
  {
    id: 'academic_rmw',
    zoo: 'academic',
    nickname: 'FF2015 RMW (Low-Vol Proxy)',
    theme: 'low_volatility',
    formula: '-1 * ts_std((close - close[-1]) / close[-1], 60)',
    relativePath: 'agent/src/factors/zoo/academic/rmw.py',
    minWarmupBars: 62,
    singleAssetNote: 'Single-asset time-series proxy (upstream applies cross-sectional z-score).',
  },
];

export function computeExtraAlphaSeries2(alphaId: string, candles: OhlcvCandle[]): Array<number | null> | null {
  const n = candles.length;
  const o = candles.map((c) => c.open);
  const h = candles.map((c) => c.high);
  const l = candles.map((c) => c.low);
  const c = candles.map((x) => x.close);
  const v = candles.map((x) => x.volume);
  const ret: Array<number | null> = c.map((x, i) => (i > 0 && c[i - 1] > 0 ? (x - c[i - 1]) / c[i - 1] : null));
  const out: Array<number | null> = new Array(n).fill(null);

  switch (alphaId) {
    case 'alpha101_007': {
      const adv20 = rollingMean(v, 20);
      const d7: Array<number | null> = c.map((x, i) => (i >= 7 ? x - c[i - 7] : null));
      const absD7 = d7.map((x) => (x === null ? null : Math.abs(x)));
      const tr = rollingRank(absD7, 60);
      for (let i = 0; i < n; i++) {
        if (adv20[i] === null || d7[i] === null || tr[i] === null) continue;
        out[i] = (adv20[i] as number) < v[i] ? -1 * (tr[i] as number) * Math.sign(d7[i] as number) : -1;
      }
      return out;
    }
    case 'alpha101_026': {
      const rv = rollingRank(v, 5);
      const rh = rollingRank(h, 5);
      const corr = rollingCorr(rv, rh, 5);
      const mx = rollingMax(corr, 3);
      return mx.map((x) => (x === null ? null : -x));
    }
    case 'alpha101_035': {
      const rv32 = rollingRank(v, 32);
      const chl = c.map((x, i) => x + h[i] - l[i]);
      const rChl16 = rollingRank(chl, 16);
      const rRet32 = rollingRank(ret, 32);
      for (let i = 0; i < n; i++) {
        if (rv32[i] !== null && rChl16[i] !== null && rRet32[i] !== null) {
          out[i] = (rv32[i] as number) * (1 - (rChl16[i] as number)) * (1 - (rRet32[i] as number));
        }
      }
      return out;
    }
    case 'alpha101_043': {
      const adv20 = rollingMean(v, 20);
      const vRatio = v.map((x, i) => safeDiv(x, adv20[i]));
      const rv = rollingRank(vRatio, 20);
      const negD7 = c.map((x, i) => (i >= 7 ? -(x - c[i - 7]) : null));
      const rd = rollingRank(negD7, 8);
      for (let i = 0; i < n; i++) {
        if (rv[i] !== null && rd[i] !== null) out[i] = (rv[i] as number) * (rd[i] as number);
      }
      return out;
    }
    case 'alpha101_049': {
      for (let i = 20; i < n; i++) {
        const x = (c[i - 20] - c[i - 10]) / 10 - (c[i - 10] - c[i]) / 10;
        out[i] = x < -0.1 ? 1 : -(c[i] - c[i - 1]);
      }
      return out;
    }
    case 'alpha101_053': {
      const x = c.map((val, i) => safeDiv((val - l[i]) - (h[i] - val), val - l[i]));
      for (let i = 9; i < n; i++) {
        if (x[i] !== null && x[i - 9] !== null) out[i] = -((x[i] as number) - (x[i - 9] as number));
      }
      return out;
    }
    case 'gtja191_003': {
      const move: Array<number | null> = new Array(n).fill(null);
      for (let i = 1; i < n; i++) {
        const pc = c[i - 1];
        if (c[i] > pc) move[i] = c[i] - Math.min(l[i], pc);
        else if (c[i] < pc) move[i] = c[i] - Math.max(h[i], pc);
        else move[i] = 0;
      }
      return rollingSum(move, 6);
    }
    case 'gtja191_011': {
      const mfv = c.map((val, i) => {
        const mfm = safeDiv((val - l[i]) - (h[i] - val), h[i] - l[i]);
        return mfm === null ? null : mfm * v[i];
      });
      return rollingSum(mfv, 6);
    }
    case 'gtja191_029': {
      for (let i = 6; i < n; i++) {
        const r = safeDiv(c[i] - c[i - 6], c[i - 6]);
        if (r !== null) out[i] = r * v[i];
      }
      return out;
    }
    case 'gtja191_031': {
      const m12 = rollingMean(c, 12);
      for (let i = 0; i < n; i++) {
        const d = safeDiv(m12[i] !== null ? c[i] - (m12[i] as number) : null, m12[i]);
        if (d !== null) out[i] = d * 100;
      }
      return out;
    }
    case 'gtja191_034': {
      const m12 = rollingMean(c, 12);
      return m12.map((m, i) => safeDiv(m, c[i]));
    }
    case 'gtja191_040': {
      const upV: Array<number | null> = new Array(n).fill(null);
      const dnV: Array<number | null> = new Array(n).fill(null);
      for (let i = 1; i < n; i++) {
        if (c[i] > c[i - 1]) {
          upV[i] = v[i];
          dnV[i] = 0;
        } else {
          upV[i] = 0;
          dnV[i] = v[i];
        }
      }
      const sUp = rollingSum(upV, 26);
      const sDn = rollingSum(dnV, 26);
      for (let i = 0; i < n; i++) {
        const r = safeDiv(sUp[i], sDn[i]);
        if (r !== null) out[i] = r * 100;
      }
      return out;
    }
    case 'gtja191_043': {
      const signed: Array<number | null> = new Array(n).fill(null);
      for (let i = 1; i < n; i++) {
        signed[i] = c[i] > c[i - 1] ? v[i] : c[i] < c[i - 1] ? -v[i] : 0;
      }
      return rollingSum(signed, 6);
    }
    case 'gtja191_046': {
      const m3 = rollingMean(c, 3);
      const m6 = rollingMean(c, 6);
      const m12 = rollingMean(c, 12);
      const m24 = rollingMean(c, 24);
      for (let i = 0; i < n; i++) {
        if (m3[i] !== null && m6[i] !== null && m12[i] !== null && m24[i] !== null) {
          out[i] = safeDiv((m3[i] as number) + (m6[i] as number) + (m12[i] as number) + (m24[i] as number), 4 * c[i]);
        }
      }
      return out;
    }
    case 'qlib158_beta5': {
      const sl = rollingSlope(c, 5);
      return sl.map((s, i) => safeDiv(s, c[i]));
    }
    case 'qlib158_beta10': {
      const sl = rollingSlope(c, 10);
      return sl.map((s, i) => safeDiv(s, c[i]));
    }
    case 'qlib158_beta20': {
      const sl = rollingSlope(c, 20);
      return sl.map((s, i) => safeDiv(s, c[i]));
    }
    case 'qlib158_cntd5': {
      const diff: Array<number | null> = new Array(n).fill(null);
      for (let i = 1; i < n; i++) diff[i] = c[i] > c[i - 1] ? 1 : c[i] < c[i - 1] ? -1 : 0;
      return rollingMean(diff, 5);
    }
    case 'qlib158_cntd20': {
      const diff: Array<number | null> = new Array(n).fill(null);
      for (let i = 1; i < n; i++) diff[i] = c[i] > c[i - 1] ? 1 : c[i] < c[i - 1] ? -1 : 0;
      return rollingMean(diff, 20);
    }
    case 'qlib158_cntn20': {
      const dn: Array<number | null> = new Array(n).fill(null);
      for (let i = 1; i < n; i++) dn[i] = c[i] < c[i - 1] ? 1 : 0;
      return rollingMean(dn, 20);
    }
    case 'qlib158_roc30': {
      for (let i = 30; i < n; i++) out[i] = safeDiv(c[i - 30], c[i]);
      return out;
    }
    case 'qlib158_std60': {
      const sd = rollingStd(c, 60);
      return sd.map((s, i) => safeDiv(s, c[i]));
    }
    case 'qlib158_ma10': {
      const m = rollingMean(c, 10);
      return m.map((s, i) => safeDiv(s, c[i]));
    }
    case 'qlib158_ma60': {
      const m = rollingMean(c, 60);
      return m.map((s, i) => safeDiv(s, c[i]));
    }
    case 'qlib158_rsv10': {
      const mn = rollingMin(l, 10);
      const mx = rollingMax(h, 10);
      for (let i = 0; i < n; i++) {
        if (mn[i] !== null && mx[i] !== null) out[i] = safeDiv(c[i] - (mn[i] as number), (mx[i] as number) - (mn[i] as number));
      }
      return out;
    }
    case 'qlib158_rsv60': {
      const mn = rollingMin(l, 60);
      const mx = rollingMax(h, 60);
      for (let i = 0; i < n; i++) {
        if (mn[i] !== null && mx[i] !== null) out[i] = safeDiv(c[i] - (mn[i] as number), (mx[i] as number) - (mn[i] as number));
      }
      return out;
    }
    case 'academic_carhart_mom': {
      for (let i = 252; i < n; i++) {
        out[i] = safeDiv(c[i - 21] - c[i - 252], c[i - 252]);
      }
      return out;
    }
    case 'academic_rmw': {
      const sd = rollingStd(ret, 60);
      return sd.map((s) => (s === null ? null : -s));
    }
    default:
      void o;
      return null;
  }
}
