import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from './persistence.ts';

const API_ROOT = 'https://tradytics.com/api/public/v1';
const STORE_DIR = path.join(DATA_DIR, 'grok-arena');
const FILES = {
  trades: path.join(STORE_DIR, 'trades.json'),
  feed: path.join(STORE_DIR, 'feed.json'),
  model: path.join(STORE_DIR, 'model.json'),
  overview: path.join(STORE_DIR, 'overview.json'),
  synced: path.join(STORE_DIR, 'last-sync.json'),
};

export interface GrokTrade {
  id: string; model: string; date: string; symbol: string; side: 'long' | 'short';
  shares: number; entry_price: number; exit_price: number; initial_stop: number | null;
  pnl_usd: number; pnl_r: number | null; mfe_r: number | null; mae_r: number | null;
  hold_minutes: number | null; entered_at: string; exited_at: string;
  entered_at_et?: string; exited_at_et?: string; exit_reason?: string | null;
  exit_note?: string | null; thesis?: string | null; partial_exits?: Array<Record<string, unknown>>;
}
export interface GrokFeedItem {
  id: number; model: string; date: string; time: string; time_et?: string; kind: string;
  symbol?: string | null; title?: string | null; markdown?: string | null;
  trades?: Array<Record<string, unknown>>; watchlist?: Array<{symbol:string;note:string}>;
}
type Envelope<T> = { data?: T; next_cursor?: string | null; meta?: Record<string, unknown> };

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try { return JSON.parse(await fs.readFile(file, 'utf8')) as T; } catch { return fallback; }
}
async function writeJson(file: string, value: unknown): Promise<void> {
  await fs.mkdir(STORE_DIR, { recursive: true });
  await fs.writeFile(file, JSON.stringify(value, null, 2), 'utf8');
}
function getApiKey(): string {
  const key = process.env.TRADYTICS_API_KEY?.trim();
  if (!key) throw new Error('TRADYTICS_API_KEY is missing. Add it to the server environment; never expose it through VITE_.');
  return key;
}
async function request<T>(endpoint: string, params: Record<string, string | number | undefined> = {}): Promise<Envelope<T>> {
  const url = new URL(API_ROOT + endpoint);
  url.searchParams.set('apiKey', getApiKey());
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== '') url.searchParams.set(key, String(value));
  const response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(25000) });
  const body = await response.text();
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw new Error('Tradytics rejected the API key or its fund scope. Check TRADYTICS_API_KEY and enable fund scope.');
    throw new Error('Tradytics API returned HTTP ' + response.status + ': ' + body.slice(0, 400));
  }
  try { return JSON.parse(body) as Envelope<T>; } catch { throw new Error('Tradytics returned invalid JSON.'); }
}
async function fetchAll<T>(endpoint: string, params: Record<string, string | number | undefined>, maxPages = 100): Promise<T[]> {
  const rows: T[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < maxPages; page++) {
    const result = await request<T[]>(endpoint, { ...params, limit: endpoint.endsWith('/trades') ? 200 : 100, cursor });
    if (Array.isArray(result.data)) rows.push(...result.data);
    cursor = result.next_cursor || undefined;
    if (!cursor) break;
  }
  return rows;
}
export async function getGrokStatus() {
  const [trades, feed, model, overview, lastSyncedAt] = await Promise.all([
    readJson<GrokTrade[]>(FILES.trades, []), readJson<GrokFeedItem[]>(FILES.feed, []),
    readJson<Record<string, unknown> | null>(FILES.model, null),
    readJson<Record<string, unknown> | null>(FILES.overview, null),
    readJson<string | null>(FILES.synced, null),
  ]);
  return { configured: Boolean(process.env.TRADYTICS_API_KEY?.trim()), cachedTrades: trades.length, cachedFeedItems: feed.length, model, overview, lastSyncedAt };
}
export async function getGrokCachedData() {
  const [trades, feed, model, overview, lastSyncedAt] = await Promise.all([
    readJson<GrokTrade[]>(FILES.trades, []), readJson<GrokFeedItem[]>(FILES.feed, []),
    readJson<Record<string, unknown> | null>(FILES.model, null),
    readJson<Record<string, unknown> | null>(FILES.overview, null),
    readJson<string | null>(FILES.synced, null),
  ]);
  return { trades, feed, model, overview, lastSyncedAt };
}
export async function syncGrokArena() {
  const [modelResponse, overviewResponse, trades, feed] = await Promise.all([
    request<Record<string, unknown>>('/arena/models/grok'),
    request<Record<string, unknown>>('/arena', { timeframe: 'ALL' }),
    fetchAll<GrokTrade>('/arena/trades', { model: 'grok' }),
    fetchAll<GrokFeedItem>('/arena/feed', { model: 'grok', kind: 'all' }),
  ]);
  const model = modelResponse.data ?? {};
  const overview = overviewResponse.data ?? {};
  const cleanTrades = trades.filter(t => t && t.model === 'grok' && typeof t.pnl_usd === 'number' && typeof t.entry_price === 'number' && typeof t.exit_price === 'number');
  const cleanFeed = feed.filter(f => f && f.model === 'grok');
  const syncedAt = new Date().toISOString();
  await Promise.all([
    writeJson(FILES.trades, cleanTrades), writeJson(FILES.feed, cleanFeed),
    writeJson(FILES.model, model), writeJson(FILES.overview, overview), writeJson(FILES.synced, syncedAt),
  ]);
  return { trades: cleanTrades, feed: cleanFeed, model, overview, lastSyncedAt: syncedAt, syncedAt };
}
