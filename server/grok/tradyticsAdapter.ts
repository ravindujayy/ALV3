/**
 * Server-side Tradytics Arena / TradeRank Arena adapter for Grok reference data.
 *
 * IMPORTANT MARKET DISTINCTION:
 * Tradytics Arena (https://tradytics.com/arena/grok) documents Grok's intraday US stock
 * trading simulation, NOT cryptocurrency trading. Data synced here is used strictly as
 * methodology evidence — never as direct crypto trade signals and never fabricated.
 */

export interface ArenaTradeSummary {
  id: string;
  symbol: string;
  side: string;
  entryPrice: number | null;
  exitPrice: number | null;
  pnlUsd: number | null;
  returnPct: number | null;
  entryTime: string | null;
  exitTime: string | null;
  rationale: string | null;
  exitReason: string | null;
}

export interface ArenaFeedEntry {
  id: string;
  timestamp: string | null;
  kind: 'watchlist' | 'commentary' | 'decision' | 'review' | 'trade';
  text: string;
}

export interface ArenaSyncResult {
  ok: boolean;
  source: 'tradytics_api' | 'traderank_public' | 'unconfigured' | 'error';
  referenceUrl: string;
  marketWarning: string;
  apiKeyConfigured: boolean;
  fetchedAt: string;
  modelSummary: {
    modelId: string | null;
    equityUsd: number | null;
    returnPct: number | null;
    winRatePct: number | null;
    tradesCount: number | null;
  } | null;
  trades: ArenaTradeSummary[];
  feed: ArenaFeedEntry[];
  error: string | null;
}

const REFERENCE_URL = 'https://tradytics.com/arena/grok';
const MARKET_WARNING =
  'Tradytics Arena tracks Grok trading simulated US stocks intraday (not cryptocurrency). Observations are used solely as methodology research for the crypto adaptation.';

let cachedSync: { result: ArenaSyncResult; expiresAt: number } | null = null;

async function fetchJsonSafe(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = 7000
): Promise<{ ok: boolean; status: number; data: unknown; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'ALV3-ArenaAdapter/1.0',
        ...headers,
      },
    });
    if (res.status === 429) {
      return { ok: false, status: 429, data: null, error: 'Rate limit exceeded (HTTP 429).' };
    }
    if (!res.ok) {
      return { ok: false, status: res.status, data: null, error: `HTTP ${res.status} from ${new URL(url).hostname}` };
    }
    const data = await res.json();
    return { ok: true, status: res.status, data };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: err instanceof Error ? err.message : 'Network error',
    };
  } finally {
    clearTimeout(timer);
  }
}

function asArray(payload: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(payload)) return payload.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    for (const key of ['data', 'trades', 'items', 'results', 'decisions', 'feed', 'models']) {
      if (Array.isArray(obj[key])) {
        return (obj[key] as unknown[]).filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
      }
    }
  }
  return [];
}

function numOrNull(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function strOrNull(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

export function getTradyticsConfigStatus() {
  const baseUrl = (process.env.TRADYTICS_API_BASE_URL || '').trim();
  const apiKey = (process.env.TRADYTICS_API_KEY || '').trim();
  return {
    referenceUrl: REFERENCE_URL,
    tradyticsBaseConfigured: Boolean(baseUrl),
    apiKeyConfigured: Boolean(apiKey),
    marketWarning: MARKET_WARNING,
    lastSyncAt: cachedSync?.result.fetchedAt ?? null,
    lastSource: cachedSync?.result.source ?? 'unconfigured',
  };
}

export async function syncTradyticsArenaGrok(force = false): Promise<ArenaSyncResult> {
  if (!force && cachedSync && Date.now() < cachedSync.expiresAt) {
    return cachedSync.result;
  }

  const baseUrl = (process.env.TRADYTICS_API_BASE_URL || '').trim().replace(/\/+$/, '');
  const apiKey = (process.env.TRADYTICS_API_KEY || '').trim();
  const nowIso = new Date().toISOString();
  const errors: string[] = [];

  // 1) Official authenticated Tradytics Arena API if configured in server environment
  if (baseUrl && apiKey) {
    const authHeaders = { Authorization: `Bearer ${apiKey}` };
    const [modelRes, tradesRes, feedRes] = await Promise.all([
      fetchJsonSafe(`${baseUrl}/arena/models/grok`, authHeaders),
      fetchJsonSafe(`${baseUrl}/arena/trades?model=grok&limit=50`, authHeaders),
      fetchJsonSafe(`${baseUrl}/arena/feed?model=grok&limit=30`, authHeaders),
    ]);

    if (modelRes.ok || tradesRes.ok || feedRes.ok) {
      const mObj = (modelRes.data && typeof modelRes.data === 'object' ? modelRes.data : {}) as Record<string, unknown>;
      const rawTrades = asArray(tradesRes.data);
      const rawFeed = asArray(feedRes.data);

      const result: ArenaSyncResult = {
        ok: true,
        source: 'tradytics_api',
        referenceUrl: REFERENCE_URL,
        marketWarning: MARKET_WARNING,
        apiKeyConfigured: true,
        fetchedAt: nowIso,
        modelSummary: {
          modelId: strOrNull(mObj.id) ?? 'grok',
          equityUsd: numOrNull(mObj.equity ?? mObj.portfolioValue),
          returnPct: numOrNull(mObj.returnPct ?? mObj.totalReturnPct),
          winRatePct: numOrNull(mObj.winRate ?? mObj.winRatePct),
          tradesCount: numOrNull(mObj.tradesCount ?? mObj.totalTrades) ?? rawTrades.length,
        },
        trades: rawTrades.slice(0, 50).map((t, i) => ({
          id: strOrNull(t.id) ?? `tradytics-${i}`,
          symbol: strOrNull(t.symbol ?? t.ticker) ?? 'UNKNOWN',
          side: (strOrNull(t.side ?? t.direction) ?? 'UNKNOWN').toUpperCase(),
          entryPrice: numOrNull(t.entryPrice ?? t.entry),
          exitPrice: numOrNull(t.exitPrice ?? t.exit),
          pnlUsd: numOrNull(t.pnl ?? t.pnlUsd ?? t.netPnl),
          returnPct: numOrNull(t.returnPct ?? t.pnlPct),
          entryTime: strOrNull(t.entryTime ?? t.openedAt ?? t.timestamp),
          exitTime: strOrNull(t.exitTime ?? t.closedAt),
          rationale: strOrNull(t.rationale ?? t.thesis ?? t.reason),
          exitReason: strOrNull(t.exitReason),
        })),
        feed: rawFeed.slice(0, 30).map((f, i) => ({
          id: strOrNull(f.id) ?? `feed-${i}`,
          timestamp: strOrNull(f.timestamp ?? f.createdAt),
          kind: (strOrNull(f.kind ?? f.type) as ArenaFeedEntry['kind']) || 'commentary',
          text: strOrNull(f.text ?? f.content ?? f.summary ?? f.message) ?? '',
        })).filter((f) => f.text.length > 0),
        error: null,
      };
      cachedSync = { result, expiresAt: Date.now() + 60_000 };
      return result;
    }
    errors.push(
      `Tradytics API failed (${modelRes.error || tradesRes.error || feedRes.error || 'no data'})`
    );
  }

  // 2) Public TradeRank Arena fallback (read-only, no API key required)
  const lbRes = await fetchJsonSafe('https://api.traderank.ai/api/arena/leaderboard');
  if (lbRes.ok) {
    const models = asArray(lbRes.data);
    const grokEntry = models.find((m) =>
      String(m.id ?? m.modelId ?? m.name ?? '').toLowerCase().includes('grok')
    );
    if (grokEntry) {
      const modelId = String(grokEntry.id ?? grokEntry.modelId ?? 'grok');
      const [trRes, decRes] = await Promise.all([
        fetchJsonSafe(`https://api.traderank.ai/api/arena/models/${encodeURIComponent(modelId)}/trades`),
        fetchJsonSafe(`https://api.traderank.ai/api/arena/models/${encodeURIComponent(modelId)}/decisions`),
      ]);
      const rawTrades = trRes.ok ? asArray(trRes.data) : [];
      const rawFeed = decRes.ok ? asArray(decRes.data) : [];

      const result: ArenaSyncResult = {
        ok: true,
        source: 'traderank_public',
        referenceUrl: REFERENCE_URL,
        marketWarning: MARKET_WARNING,
        apiKeyConfigured: Boolean(apiKey),
        fetchedAt: nowIso,
        modelSummary: {
          modelId,
          equityUsd: numOrNull(grokEntry.equity ?? grokEntry.portfolioValue ?? grokEntry.accountValue),
          returnPct: numOrNull(grokEntry.returnPct ?? grokEntry.totalReturnPct ?? grokEntry.pnlPct),
          winRatePct: numOrNull(grokEntry.winRate ?? grokEntry.winRatePct),
          tradesCount: numOrNull(grokEntry.tradesCount ?? grokEntry.totalTrades) ?? rawTrades.length,
        },
        trades: rawTrades.slice(0, 50).map((t, i) => ({
          id: strOrNull(t.id) ?? `tr-${i}`,
          symbol: strOrNull(t.symbol ?? t.ticker) ?? 'UNKNOWN',
          side: (strOrNull(t.side ?? t.action ?? t.direction) ?? 'UNKNOWN').toUpperCase(),
          entryPrice: numOrNull(t.entryPrice ?? t.entry),
          exitPrice: numOrNull(t.exitPrice ?? t.exit),
          pnlUsd: numOrNull(t.pnl ?? t.pnlUsd ?? t.realizedPnl),
          returnPct: numOrNull(t.returnPct ?? t.pnlPct),
          entryTime: strOrNull(t.entryTime ?? t.timestamp ?? t.createdAt),
          exitTime: strOrNull(t.exitTime ?? t.closedAt),
          rationale: strOrNull(t.rationale ?? t.reasoning ?? t.thesis),
          exitReason: strOrNull(t.exitReason),
        })),
        feed: rawFeed.slice(0, 30).map((f, i) => ({
          id: strOrNull(f.id) ?? `dec-${i}`,
          timestamp: strOrNull(f.timestamp ?? f.createdAt),
          kind: 'decision' as const,
          text: strOrNull(f.reasoning ?? f.summary ?? f.text ?? f.decision) ?? '',
        })).filter((f) => f.text.length > 0),
        error: null,
      };
      cachedSync = { result, expiresAt: Date.now() + 60_000 };
      return result;
    }
    errors.push('Public Arena leaderboard responded but did not list a Grok entry.');
  } else {
    errors.push(`Public Arena endpoint unavailable (${lbRes.error ?? 'error'})`);
  }

  // Honest unconfigured/error state — NEVER fabricate trades or commentary
  const result: ArenaSyncResult = {
    ok: false,
    source: apiKey && baseUrl ? 'error' : 'unconfigured',
    referenceUrl: REFERENCE_URL,
    marketWarning: MARKET_WARNING,
    apiKeyConfigured: Boolean(apiKey),
    fetchedAt: nowIso,
    modelSummary: null,
    trades: [],
    feed: [],
    error: !apiKey
      ? `TRADYTICS_API_KEY not configured on server; ${errors.join(' · ')}. You can still import observable records manually in Rules & Evidence.`
      : errors.join(' · '),
  };
  cachedSync = { result, expiresAt: Date.now() + 20_000 };
  return result;
}
