export interface GrokTrade {
  id: string; date: string; symbol: string; side: 'long' | 'short'; shares: number;
  entry_price: number; exit_price: number; initial_stop: number | null; pnl_usd: number;
  pnl_r: number | null; mfe_r: number | null; mae_r: number | null; hold_minutes: number | null;
  entered_at: string; exited_at: string; entered_at_et?: string; exited_at_et?: string;
  exit_reason?: string | null; thesis?: string | null; exit_note?: string | null;
}
export interface GrokFeedItem {
  id: number; date: string; time: string; time_et?: string; kind: string;
  symbol?: string | null; title?: string | null; markdown?: string | null;
}
export interface GrokDataset {
  trades: GrokTrade[]; feed: GrokFeedItem[]; model: Record<string, any> | null;
  overview: Record<string, any> | null; lastSyncedAt: string | null;
}
async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || 'Request failed (' + response.status + ')');
  return body as T;
}
export const fetchGrokDataset = () => call<GrokDataset>('/api/grok-arena/data');
export const fetchGrokStatus = () => call<Record<string, any>>('/api/grok-arena/status');
export const syncGrokDataset = () => call<GrokDataset>('/api/grok-arena/sync', { method: 'POST' });
