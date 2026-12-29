import fs from 'node:fs';
import path from 'node:path';
import type { MarketInterval, OhlcvCandle } from '../../src/aiTypes.ts';
import { INTERVAL_MS, normalizeSymbol, validateCandles } from '../ai/marketData.ts';
import { DATA_DIR, writeJsonAtomic } from '../persistence.ts';

export const DISCOVERY_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT'] as const;
export const DISCOVERY_TIMEFRAMES: MarketInterval[] = ['5m', '15m', '1h', '4h', '1d'];
export const PHASE4_TIMEFRAMES: MarketInterval[] = ['15m', '1h', '4h', '1d'];

/**
 * Default deep historical bar targets for Phase 4 (up to ~2-3 years where feasible).
 *   1d:  1,095 bars (~3.0 years)
 *   4h:  5,475 bars (~2.5 years)
 *   1h: 17,520 bars (~2.0 years)
 *  15m: 17,520 bars (~6.0 months — extendable via targetBars up to 36,000)
 */
export const DEFAULT_DEEP_TARGETS: Record<MarketInterval, number> = {
  '1m': 2000,
  '3m': 3000,
  '5m': 4000,
  '15m': 17_520,
  '1h': 17_520,
  '4h': 5_475,
  '1d': 1_095,
};

const MAX_CACHE_BARS = 36_000;
const HISTORY_DIR = path.join(DATA_DIR, 'vibe-history');

export interface HistoricalDatasetMeta {
  symbol: string;
  interval: MarketInterval;
  source: 'binance' | 'binance_us' | 'cache';
  totalBars: number;
  closedBars: number;
  firstOpenTime: number | null;
  lastOpenTime: number | null;
  spanDays: number;
  expectedBarsInRange: number;
  coveragePct: number;
  gapCount: number;
  missingBars: number;
  duplicateCount: number;
  invalidCount: number;
  monotonic: boolean;
  updatedAt: number;
  retriesUsed?: number;
  tailRefreshError?: string;
}

export interface HistoricalDataset {
  meta: HistoricalDatasetMeta;
  candles: OhlcvCandle[];
}

interface PersistedHistoryFile {
  version: 1;
  symbol: string;
  interval: MarketInterval;
  source: 'binance' | 'binance_us';
  updatedAt: number;
  candles: OhlcvCandle[];
}

function cachePath(symbol: string, interval: MarketInterval): string {
  return path.join(HISTORY_DIR, `${symbol}_${interval}.json`);
}

function ensureHistoryDir(): void {
  if (!fs.existsSync(HISTORY_DIR)) {
    fs.mkdirSync(HISTORY_DIR, { recursive: true });
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function auditHistoricalCandles(
  rawCandles: OhlcvCandle[],
  symbol: string,
  interval: MarketInterval,
  source: 'binance' | 'binance_us' | 'cache',
  nowMs = Date.now(),
  retriesUsed = 0
): HistoricalDataset {
  const { candles, validation } = validateCandles(rawCandles, interval, nowMs);
  const closed = candles.filter((c) => c.closed);
  const stepMs = INTERVAL_MS[interval];

  let monotonic = true;
  for (let i = 1; i < closed.length; i++) {
    if (closed[i].openTime <= closed[i - 1].openTime) {
      monotonic = false;
      break;
    }
  }

  const firstOpenTime = closed.length > 0 ? closed[0].openTime : null;
  const lastOpenTime = closed.length > 0 ? closed[closed.length - 1].openTime : null;
  const expectedBarsInRange =
    firstOpenTime !== null && lastOpenTime !== null && lastOpenTime >= firstOpenTime
      ? Math.floor((lastOpenTime - firstOpenTime) / stepMs) + 1
      : closed.length;
  const coveragePct =
    expectedBarsInRange > 0 ? Number(Math.min(100, (closed.length / expectedBarsInRange) * 100).toFixed(2)) : 0;
  const spanDays =
    firstOpenTime !== null && lastOpenTime !== null && lastOpenTime >= firstOpenTime
      ? Number(((lastOpenTime - firstOpenTime + stepMs) / 86_400_000).toFixed(1))
      : 0;

  return {
    candles: closed,
    meta: {
      symbol,
      interval,
      source,
      totalBars: candles.length,
      closedBars: closed.length,
      firstOpenTime,
      lastOpenTime,
      spanDays,
      expectedBarsInRange,
      coveragePct,
      gapCount: validation.gapCount,
      missingBars: validation.missingIntervals,
      duplicateCount: validation.duplicateCount,
      invalidCount: validation.invalidCandleCount,
      monotonic,
      updatedAt: nowMs,
      retriesUsed,
    },
  };
}

export async function fetchBinancePageWithRetry(params: {
  symbol: string;
  interval: MarketInterval;
  limit: number;
  startTime?: number;
  endTime?: number;
  host: 'api.binance.com' | 'api.binance.us';
  maxRetries?: number;
  baseBackoffMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<{ candles: OhlcvCandle[]; retries: number }> {
  const maxRetries = params.maxRetries ?? 3;
  const baseBackoffMs = params.baseBackoffMs ?? 300;
  const f = params.fetchImpl ?? fetch;

  const qs = new URLSearchParams({
    symbol: params.symbol,
    interval: params.interval,
    limit: String(Math.max(1, Math.min(1000, params.limit))),
  });
  if (params.startTime !== undefined) qs.set('startTime', String(Math.floor(params.startTime)));
  if (params.endTime !== undefined) qs.set('endTime', String(Math.floor(params.endTime)));
  const url = `https://${params.host}/api/v3/klines?${qs.toString()}`;

  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);
    try {
      const res = await f(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json', 'User-Agent': 'ArbLab-VibeHistory/2.0' },
      });
      if (res.status === 429 || res.status === 418 || res.status >= 500) {
        const retryAfterSec = Number(res.headers.get('retry-after') ?? 0);
        const waitMs =
          retryAfterSec > 0
            ? Math.min(8000, retryAfterSec * 1000)
            : Math.min(5000, baseBackoffMs * Math.pow(2, attempt));
        lastErr = new Error(`HTTP ${res.status} from ${params.host}`);
        if (attempt < maxRetries) {
          await sleep(waitMs);
          continue;
        }
        throw lastErr;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} from ${params.host}`);
      }
      const rows = (await res.json()) as unknown[];
      if (!Array.isArray(rows)) {
        throw new Error(`Malformed kline payload from ${params.host}`);
      }
      const nowMs = Date.now();
      const candles = rows.map((r) => {
        const a = r as [number, string, string, string, string, string, number];
        const closeTime = Number(a[6]);
        return {
          openTime: Number(a[0]),
          open: Number(a[1]),
          high: Number(a[2]),
          low: Number(a[3]),
          close: Number(a[4]),
          volume: Number(a[5]),
          closeTime,
          closed: closeTime <= nowMs,
        };
      });
      return { candles, retries: attempt };
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries) {
        await sleep(Math.min(4000, baseBackoffMs * Math.pow(2, attempt)));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

function readCachedFile(symbol: string, interval: MarketInterval): PersistedHistoryFile | null {
  try {
    const p = cachePath(symbol, interval);
    if (!fs.existsSync(p)) return null;
    const raw = JSON.parse(fs.readFileSync(p, 'utf8')) as PersistedHistoryFile;
    if (!raw || !Array.isArray(raw.candles)) return null;
    return raw;
  } catch {
    return null;
  }
}

export function listCachedHistoryMeta(): HistoricalDatasetMeta[] {
  ensureHistoryDir();
  const files = fs.readdirSync(HISTORY_DIR).filter((f) => f.endsWith('.json'));
  const out: HistoricalDatasetMeta[] = [];
  for (const f of files) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(HISTORY_DIR, f), 'utf8')) as PersistedHistoryFile;
      if (!raw || !Array.isArray(raw.candles)) continue;
      out.push(auditHistoricalCandles(raw.candles, raw.symbol, raw.interval, 'cache', raw.updatedAt).meta);
    } catch {
      // skip corrupt cache file
    }
  }
  return out.sort((a, b) => a.symbol.localeCompare(b.symbol) || a.interval.localeCompare(b.interval));
}

/**
 * Paginated real Binance historical kline loader with disk caching,
 * incremental tail updates, exponential backoff retries (respecting 429/418),
 * rate-limit pacing, deduplication, timestamp validation, and gap detection.
 * Never fabricates or forward-fills missing bars.
 */
export async function loadHistoricalDataset(
  rawSymbol: string,
  interval: MarketInterval,
  opts?: { targetBars?: number; forceRefresh?: boolean; maxCacheAgeMs?: number; pageDelayMs?: number }
): Promise<HistoricalDataset> {
  const symbol = normalizeSymbol(rawSymbol);
  const targetBars = Math.max(200, Math.min(MAX_CACHE_BARS, Math.round(opts?.targetBars ?? 1500)));
  const stepMs = INTERVAL_MS[interval];
  const maxCacheAgeMs = opts?.maxCacheAgeMs ?? Math.max(5 * 60_000, stepMs * 0.75);
  const pageDelayMs = opts?.pageDelayMs ?? 60;
  const nowMs = Date.now();

  const cached = !opts?.forceRefresh ? readCachedFile(symbol, interval) : null;
  if (cached && cached.candles.length >= targetBars && nowMs - cached.updatedAt <= maxCacheAgeMs) {
    const audited = auditHistoricalCandles(
      cached.candles.slice(-targetBars - 20),
      symbol,
      interval,
      cached.source,
      cached.updatedAt
    );
    const sliced = audited.candles.slice(-targetBars);
    const first = sliced[0]?.openTime ?? null;
    const last = sliced[sliced.length - 1]?.openTime ?? null;
    const expected = first !== null && last !== null && last >= first ? Math.floor((last - first) / stepMs) + 1 : sliced.length;
    return {
      candles: sliced,
      meta: {
        ...audited.meta,
        closedBars: sliced.length,
        firstOpenTime: first,
        lastOpenTime: last,
        expectedBarsInRange: expected,
        coveragePct: expected > 0 ? Number(Math.min(100, (sliced.length / expected) * 100).toFixed(2)) : 0,
        spanDays: first !== null && last !== null ? Number(((last - first + stepMs) / 86_400_000).toFixed(1)) : 0,
      },
    };
  }

  let activeHost: 'api.binance.com' | 'api.binance.us' =
    cached?.source === 'binance_us' ? 'api.binance.us' : 'api.binance.com';
  const collected: OhlcvCandle[] = cached ? [...cached.candles] : [];
  let sourceUsed: 'binance' | 'binance_us' = cached?.source ?? 'binance';
  const hosts: Array<'api.binance.com' | 'api.binance.us'> = ['api.binance.com', 'api.binance.us'];
  let totalRetries = 0;

  const fetchPageWithFallback = async (params: { limit: number; startTime?: number; endTime?: number }) => {
    const order = activeHost === 'api.binance.us' ? ['api.binance.us' as const, 'api.binance.com' as const] : hosts;
    let lastErr: unknown;
    for (const h of order) {
      try {
        const res = await fetchBinancePageWithRetry({ symbol, interval, ...params, host: h });
        activeHost = h;
        sourceUsed = h === 'api.binance.us' ? 'binance_us' : 'binance';
        totalRetries += res.retries;
        return res.candles;
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  };

  // Incremental tail update: pull newer closed bars after cached tail
  let tailRefreshError: string | undefined;
  if (collected.length > 0 && !opts?.forceRefresh) {
    let lastOpen = collected[collected.length - 1].openTime;
    let tailPages = 0;
    while (lastOpen + stepMs < nowMs && tailPages < 20) {
      tailPages++;
      try {
        const newer = await fetchPageWithFallback({ startTime: lastOpen + stepMs, limit: 1000 });
        if (newer.length === 0) break;
        collected.push(...newer);
        const newestOpen = newer[newer.length - 1].openTime;
        if (newestOpen <= lastOpen) break;
        lastOpen = newestOpen;
        if (newer.length < 1000) break;
        if (pageDelayMs > 0) await sleep(pageDelayMs);
      } catch (err) {
        tailRefreshError = err instanceof Error ? err.message : String(err);
        break;
      }
    }
  }

  // Backward pagination until we reach targetBars
  const maxPages = Math.min(40, Math.ceil(targetBars / 950) + 2);
  let guard = 0;
  let oldestSeen = collected.length > 0 ? Math.min(...collected.map((c) => c.openTime)) : undefined;
  while (collected.length < targetBars && guard < maxPages) {
    guard++;
    const needed = Math.min(1000, targetBars - collected.length + 25);
    const page = await fetchPageWithFallback(
      oldestSeen !== undefined ? { endTime: oldestSeen - 1, limit: needed } : { limit: needed }
    );
    if (page.length === 0) break;
    const pageOldest = page[0].openTime;
    if (oldestSeen !== undefined && pageOldest >= oldestSeen) break; // no backward progress
    oldestSeen = pageOldest;
    collected.unshift(...page);
    if (page.length < Math.min(needed, 100)) break; // exchange history exhausted
    if (pageDelayMs > 0) await sleep(pageDelayMs);
  }

  const effectiveUpdatedAt = tailRefreshError && cached ? cached.updatedAt : nowMs;
  const audited = auditHistoricalCandles(collected, symbol, interval, sourceUsed, effectiveUpdatedAt, totalRetries);
  if (audited.candles.length === 0) {
    throw new Error(`No valid historical candles available for ${symbol} ${interval}.`);
  }

  // Only overwrite cache timestamp when we successfully refreshed (or had no cache yet)
  ensureHistoryDir();
  const persisted = audited.candles.slice(-MAX_CACHE_BARS);
  const payload: PersistedHistoryFile = {
    version: 1,
    symbol,
    interval,
    source: sourceUsed,
    updatedAt: effectiveUpdatedAt,
    candles: persisted,
  };
  writeJsonAtomic(cachePath(symbol, interval), payload);

  const sliced = persisted.slice(-targetBars);
  const first = sliced[0]?.openTime ?? null;
  const last = sliced[sliced.length - 1]?.openTime ?? null;
  const expected =
    first !== null && last !== null && last >= first ? Math.floor((last - first) / stepMs) + 1 : sliced.length;
  return {
    candles: sliced,
    meta: {
      ...audited.meta,
      closedBars: sliced.length,
      firstOpenTime: first,
      lastOpenTime: last,
      expectedBarsInRange: expected,
      coveragePct: expected > 0 ? Number(Math.min(100, (sliced.length / expected) * 100).toFixed(2)) : 0,
      spanDays: first !== null && last !== null ? Number(((last - first + stepMs) / 86_400_000).toFixed(1)) : 0,
      ...(tailRefreshError ? { tailRefreshError } : {}),
    },
  };
}
