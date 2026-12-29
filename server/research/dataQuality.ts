import fs from 'node:fs';
import path from 'node:path';
import type { MarketInterval, OhlcvCandle } from '../../src/aiTypes.ts';
import { DATA_DIR, writeJsonAtomic } from '../persistence.ts';

export const RESEARCH_HISTORY_DIR = path.join(DATA_DIR, 'research-history');

export const INTERVAL_MS: Record<MarketInterval, number> = {
  '1m': 60_000,
  '3m': 180_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
};

export interface CandleFreshness {
  latestCloseTimeMs: number | null;
  latestCloseIso: string | null;
  ageMinutes: number | null;
  staleThresholdMinutes: number;
  isStale: boolean;
}

export function evaluateCandleFreshness(
  candles: OhlcvCandle[],
  interval: MarketInterval,
  nowMs = Date.now(),
  staleMultiplier = 2.5
): CandleFreshness {
  const closed = candles.filter((c) => c.closed !== false);
  const stepMs = INTERVAL_MS[interval] ?? 3_600_000;
  const staleThresholdMinutes = (stepMs * staleMultiplier) / 60_000;
  if (closed.length === 0) {
    return {
      latestCloseTimeMs: null,
      latestCloseIso: null,
      ageMinutes: null,
      staleThresholdMinutes: Number(staleThresholdMinutes.toFixed(1)),
      isStale: true,
    };
  }
  const latest = closed[closed.length - 1];
  const closeMs = latest.closeTime || latest.openTime + stepMs - 1;
  const ageMinutes = Math.max(0, (nowMs - closeMs) / 60_000);
  return {
    latestCloseTimeMs: closeMs,
    latestCloseIso: new Date(closeMs).toISOString(),
    ageMinutes: Number(ageMinutes.toFixed(1)),
    staleThresholdMinutes: Number(staleThresholdMinutes.toFixed(1)),
    isStale: ageMinutes > staleThresholdMinutes,
  };
}

export interface DataQualityReport {
  symbol: string;
  interval: MarketInterval;
  candleCount: number;
  startIso: string;
  endIso: string;
  daysCovered: number;
  missingBarsCount: number;
  gapSegments: number;
  duplicateTimestamps: number;
  invalidOhlcCount: number;
  zeroVolumeCount: number;
  buyAndHoldPct: number;
  trainBuyAndHoldPct: number;
  valBuyAndHoldPct: number;
  holdoutBuyAndHoldPct: number;
  marketCycleLabel: 'BULL' | 'BEAR' | 'SIDEWAYS' | 'MIXED';
  sufficientForOos: boolean;
  warnings: string[];
  source: string;
}

export function analyzeCandleQuality(
  symbol: string,
  interval: MarketInterval,
  candles: OhlcvCandle[],
  source = 'cache'
): DataQualityReport {
  const closed = candles.filter((c) => c.closed !== false);
  const stepMs = INTERVAL_MS[interval] ?? 3_600_000;
  let missingBarsCount = 0;
  let gapSegments = 0;
  let duplicateTimestamps = 0;
  let invalidOhlcCount = 0;
  let zeroVolumeCount = 0;

  for (let i = 0; i < closed.length; i++) {
    const c = closed[i];
    if (
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close) ||
      c.low <= 0 ||
      c.high < Math.max(c.open, c.close) ||
      c.low > Math.min(c.open, c.close)
    ) {
      invalidOhlcCount++;
    }
    if (!Number.isFinite(c.volume) || c.volume <= 0) {
      zeroVolumeCount++;
    }
    if (i > 0) {
      const diff = c.openTime - closed[i - 1].openTime;
      if (diff <= 0) {
        duplicateTimestamps++;
      } else if (diff > stepMs * 1.1) {
        gapSegments++;
        missingBarsCount += Math.max(0, Math.round(diff / stepMs) - 1);
      }
    }
  }

  const pct = (a: number, b: number) => (a > 0 ? ((b - a) / a) * 100 : 0);
  const n = closed.length;
  const trainEnd = Math.floor(n * 0.6);
  const valEnd = Math.floor(n * 0.8);
  const bh = n >= 2 ? pct(closed[0].close, closed[n - 1].close) : 0;
  const bhTrain = trainEnd >= 2 ? pct(closed[0].close, closed[trainEnd - 1].close) : 0;
  const bhVal = valEnd > trainEnd + 1 ? pct(closed[trainEnd].open, closed[valEnd - 1].close) : 0;
  const bhHold = n > valEnd + 1 ? pct(closed[valEnd].open, closed[n - 1].close) : 0;

  const daysCovered = n >= 2 ? (closed[n - 1].openTime - closed[0].openTime) / 86_400_000 : 0;
  const signs = [bhTrain, bhVal, bhHold].map((v) => (v > 8 ? 1 : v < -8 ? -1 : 0));
  const hasBull = signs.includes(1);
  const hasBear = signs.includes(-1);
  const marketCycleLabel: DataQualityReport['marketCycleLabel'] =
    hasBull && hasBear ? 'MIXED' : bh > 12 ? 'BULL' : bh < -12 ? 'BEAR' : 'SIDEWAYS';

  const warnings: string[] = [];
  if (gapSegments > 0) warnings.push(`${gapSegments} gap segment(s) (${missingBarsCount} missing bars) detected — not synthetically filled.`);
  if (duplicateTimestamps > 0) warnings.push(`${duplicateTimestamps} duplicate timestamp(s) detected.`);
  if (invalidOhlcCount > 0) warnings.push(`${invalidOhlcCount} invalid OHLC bar(s) detected.`);
  if (daysCovered < 90) warnings.push(`Only ${daysCovered.toFixed(0)} days covered; results reflect a limited market cycle.`);
  if (marketCycleLabel === 'BEAR') warnings.push('Sample is predominantly bearish; long/short asymmetry is likely skewed.');
  if (marketCycleLabel === 'BULL') warnings.push('Sample is predominantly bullish; short setups may appear weaker than full-cycle norm.');

  return {
    symbol,
    interval,
    candleCount: n,
    startIso: n > 0 ? new Date(closed[0].openTime).toISOString().slice(0, 10) : '',
    endIso: n > 0 ? new Date(closed[n - 1].openTime).toISOString().slice(0, 10) : '',
    daysCovered: Number(daysCovered.toFixed(1)),
    missingBarsCount,
    gapSegments,
    duplicateTimestamps,
    invalidOhlcCount,
    zeroVolumeCount,
    buyAndHoldPct: Number(bh.toFixed(2)),
    trainBuyAndHoldPct: Number(bhTrain.toFixed(2)),
    valBuyAndHoldPct: Number(bhVal.toFixed(2)),
    holdoutBuyAndHoldPct: Number(bhHold.toFixed(2)),
    marketCycleLabel,
    sufficientForOos: n >= 500 && invalidOhlcCount === 0 && duplicateTimestamps === 0 && daysCovered >= 90,
    warnings,
    source,
  };
}

function researchCacheFile(symbol: string, interval: MarketInterval): string {
  return path.join(RESEARCH_HISTORY_DIR, `${symbol.toUpperCase()}_${interval}.json`);
}

export function loadResearchCandlesFromDisk(
  symbol: string,
  interval: MarketInterval
): { candles: OhlcvCandle[]; source: string } | null {
  const candidates = [
    { file: researchCacheFile(symbol, interval), source: 'research-cache' },
    { file: path.join(DATA_DIR, 'vibe-history', `${symbol.toUpperCase()}_${interval}.json`), source: 'vibe-history-cache' },
  ];
  for (const c of candidates) {
    if (!fs.existsSync(c.file)) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(c.file, 'utf8'));
      const arr = Array.isArray(raw) ? raw : Array.isArray(raw?.candles) ? raw.candles : [];
      if (arr.length >= 100) {
        return { candles: arr as OhlcvCandle[], source: c.source };
      }
    } catch {
      // try next candidate
    }
  }
  return null;
}

/**
 * Fetches strictly closed, chronologically deduplicated historical candles from
 * public Binance market-data endpoints into /data/research-history/ (never alters
 * existing /data/vibe-history/ files or fabricates missing bars).
 */
export async function fetchAndCacheResearchCandles(
  symbol: string,
  interval: MarketInterval,
  targetBars = 1500
): Promise<{ candles: OhlcvCandle[]; source: string; quality: DataQualityReport }> {
  const sym = symbol.toUpperCase();
  const capped = Math.max(200, Math.min(20_000, Math.round(targetBars)));
  const hosts = ['https://data-api.binance.vision', 'https://api.binance.com'];

  const collected: OhlcvCandle[] = [];
  let endTime: number | undefined;
  let usedHost = '';
  const now = Date.now();

  while (collected.length < capped) {
    const batchSize = Math.min(1000, capped - collected.length);
    const qs = `symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(interval)}&limit=${batchSize}${
      endTime !== undefined ? `&endTime=${endTime}` : ''
    }`;
    let rows: unknown = null;
    for (const host of hosts) {
      try {
        const res = await fetch(`${host}/api/v3/klines?${qs}`, {
          signal: AbortSignal.timeout(8_000),
          headers: { Accept: 'application/json' },
        });
        if (!res.ok) continue;
        rows = await res.json();
        usedHost = host.includes('vision') ? 'binance-vision' : 'binance-spot';
        break;
      } catch {
        continue;
      }
    }
    if (!Array.isArray(rows) || rows.length === 0) break;

    const batch: OhlcvCandle[] = [];
    for (const r of rows) {
      if (!Array.isArray(r) || r.length < 7) continue;
      const openTime = Number(r[0]);
      const closeTime = Number(r[6]);
      if (closeTime > now) continue; // strictly closed candles only
      const candle: OhlcvCandle = {
        openTime,
        closeTime,
        open: Number(r[1]),
        high: Number(r[2]),
        low: Number(r[3]),
        close: Number(r[4]),
        volume: Number(r[5]),
        closed: true,
      };
      if (candle.low > 0 && Number.isFinite(candle.close)) {
        batch.push(candle);
      }
    }
    if (batch.length === 0) break;
    collected.unshift(...batch);
    const earliest = Number(rows[0][0]);
    if (!Number.isFinite(earliest) || earliest <= 0 || rows.length < batchSize) break;
    endTime = earliest - 1;
  }

  // Deduplicate strictly by openTime and sort chronologically ascending
  const map = new Map<number, OhlcvCandle>();
  for (const c of collected) map.set(c.openTime, c);
  const deduped = [...map.values()].sort((a, b) => a.openTime - b.openTime);

  if (deduped.length < 100) {
    const fallback = loadResearchCandlesFromDisk(sym, interval);
    if (fallback) {
      return {
        ...fallback,
        quality: analyzeCandleQuality(sym, interval, fallback.candles, fallback.source),
      };
    }
    throw new Error(`Unable to fetch sufficient historical candles for ${sym} ${interval}.`);
  }

  fs.mkdirSync(RESEARCH_HISTORY_DIR, { recursive: true });
  writeJsonAtomic(researchCacheFile(sym, interval), {
    symbol: sym,
    interval,
    source: usedHost || 'binance-public',
    fetchedAt: new Date().toISOString(),
    candles: deduped,
  });

  const quality = analyzeCandleQuality(sym, interval, deduped, usedHost || 'binance-public');
  return { candles: deduped, source: usedHost || 'binance-public', quality };
}

export function listAllResearchDatasets(): DataQualityReport[] {
  const reports: DataQualityReport[] = [];
  const seen = new Set<string>();
  const dirs = [
    { dir: RESEARCH_HISTORY_DIR, src: 'research-cache' },
    { dir: path.join(DATA_DIR, 'vibe-history'), src: 'vibe-history-cache' },
  ];
  for (const d of dirs) {
    if (!fs.existsSync(d.dir)) continue;
    for (const file of fs.readdirSync(d.dir).sort()) {
      if (!file.endsWith('.json')) continue;
      const m = file.match(/^([A-Z0-9]+)_(1m|3m|5m|15m|1h|4h|1d)\.json$/);
      if (!m) continue;
      const key = `${m[1]}_${m[2]}`;
      if (seen.has(key)) continue;
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(d.dir, file), 'utf8'));
        const arr = Array.isArray(raw) ? raw : Array.isArray(raw?.candles) ? raw.candles : [];
        if (arr.length < 50) continue;
        seen.add(key);
        reports.push(analyzeCandleQuality(m[1], m[2] as MarketInterval, arr, raw?.source || d.src));
      } catch {
        // skip unreadable cache file
      }
    }
  }
  return reports;
}
