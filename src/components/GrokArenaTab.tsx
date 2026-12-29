import { useEffect, useMemo, useState } from 'react';
import { Activity, RefreshCw, TrendingDown, TrendingUp, Database, AlertCircle } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { fetchGrokDataset, fetchGrokStatus, syncGrokDataset, type GrokDataset, type GrokTrade, type GrokFeedItem } from '../services/grokArenaClient';
import { KpiCard, PageHeader, Panel, StatusBadge } from './ui';

function money(value: number) {
  return value.toLocaleString(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
}
function percent(value: number) { return (value >= 0 ? '+' : '') + value.toFixed(2) + '%'; }
function analyze(trades: GrokTrade[]) {
  const sorted = [...trades].sort((a, b) => a.exited_at.localeCompare(b.exited_at));
  const wins = sorted.filter(t => t.pnl_usd > 0);
  const losses = sorted.filter(t => t.pnl_usd < 0);
  const grossWins = wins.reduce((sum, t) => sum + t.pnl_usd, 0);
  const grossLosses = Math.abs(losses.reduce((sum, t) => sum + t.pnl_usd, 0));
  const pnl = sorted.reduce((sum, t) => sum + t.pnl_usd, 0);
  const average = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
  let equity = 100000;
  let peak = equity;
  let maxDrawdown = 0;
  const curve = sorted.map(t => {
    equity += t.pnl_usd;
    peak = Math.max(peak, equity);
    maxDrawdown = Math.max(maxDrawdown, peak > 0 ? (peak - equity) / peak * 100 : 0);
    return { time: t.exited_at, equity, drawdown: peak > 0 ? (equity / peak - 1) * 100 : 0 };
  });
  const direction = (side: 'long' | 'short') => {
    const rows = sorted.filter(t => t.side === side);
    return { count: rows.length, pnl: rows.reduce((sum, t) => sum + t.pnl_usd, 0), winRate: rows.length ? rows.filter(t => t.pnl_usd > 0).length / rows.length * 100 : 0 };
  };
  return {
    sorted, curve, count: sorted.length, wins: wins.length, losses: losses.length, pnl,
    winRate: sorted.length ? wins.length / sorted.length * 100 : 0,
    profitFactor: grossLosses ? grossWins / grossLosses : grossWins ? Infinity : 0,
    averageWin: average(wins.map(t => t.pnl_usd)), averageLoss: average(losses.map(t => t.pnl_usd)),
    expectancy: sorted.length ? pnl / sorted.length : 0, maxDrawdown,
    long: direction('long'), short: direction('short'),
  };
}

export function GrokArenaTab() {
  const [dataset, setDataset] = useState<GrokDataset | null>(null);
  const [status, setStatus] = useState<Record<string, any> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [side, setSide] = useState<'all' | 'long' | 'short'>('all');
  const [symbol, setSymbol] = useState('');

  const refresh = async () => {
    setBusy(true); setError('');
    try {
      const [data, state] = await Promise.all([fetchGrokDataset(), fetchGrokStatus()]);
      setDataset(data); setStatus(state);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  const sync = async () => {
    setBusy(true); setError('');
    try {
      const data = await syncGrokDataset();
      setDataset(data);
      setStatus(await fetchGrokStatus());
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  useEffect(() => { void refresh(); }, []);

  const trades = dataset?.trades ?? [];
  const stats = useMemo(() => analyze(trades), [trades]);
  const filtered = useMemo(() => stats.sorted.filter(t =>
    (side === 'all' || t.side === side) && (!symbol || t.symbol.toLowerCase().includes(symbol.toLowerCase()))
  ), [stats.sorted, side, symbol]);
  const sessions = Array.isArray(dataset?.model?.sessions) ? dataset?.model?.sessions as Array<Record<string, any>> : [];
  const modelSummary = (dataset?.model?.summary ?? dataset?.model ?? {}) as Record<string, any>;
  const feed = [...(dataset?.feed ?? [])].sort((a, b) => b.time.localeCompare(a.time)).slice(0, 15);

  return <div className="space-y-5">
    <PageHeader title="Grok Arena Research" subtitle="Historical audit of Grok's published Tradytics Arena trades. Separate US-equities research module; crypto arbitrage remains unchanged."
      actions={<div className="flex gap-2">
        <button type="button" onClick={() => void refresh()} disabled={busy} className="inline-flex items-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-200"><RefreshCw className="h-3.5 w-3.5" />Refresh</button>
        <button type="button" onClick={() => void sync()} disabled={busy || !status?.configured} className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"><Database className="h-3.5 w-3.5" />{busy ? 'Syncing…' : 'Sync Tradytics'}</button>
      </div>} />
    {error && <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-200"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}</div>}
    {!status?.configured && <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-100"><b>Tradytics API key required.</b> Add <code>TRADYTICS_API_KEY</code> to the server environment with the <code>fund</code> scope. Keep it server-side; never use a browser-exposed VITE_ variable.</div>}
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      <KpiCard label="Closed trades" value={String(stats.count)} meta="Grok Arena ledger" />
      <KpiCard label="Net realized P&L" value={money(stats.pnl)} meta={percent(stats.pnl / 100000 * 100) + ' on $100k baseline'} tone={stats.pnl >= 0 ? 'positive' : 'negative'} />
      <KpiCard label="Win rate" value={percent(stats.winRate)} meta={stats.wins + ' wins · ' + stats.losses + ' losses'} />
      <KpiCard label="Profit factor" value={Number.isFinite(stats.profitFactor) ? stats.profitFactor.toFixed(2) : '∞'} meta={'Max drawdown ' + stats.maxDrawdown.toFixed(2) + '%'} />
    </div>
    <Panel className="p-4">
      <div className="mb-3 flex items-center justify-between"><div><h3 className="text-sm font-semibold text-white">Tradytics reported Arena stats</h3><p className="text-xs text-slate-500">Source-reported model summary · separate from our ledger reconstruction</p></div><StatusBadge label={modelSummary.status || 'Cached snapshot'} tone="info" /></div>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <KpiCard label="Arena equity" value={typeof modelSummary.equity_usd === 'number' ? money(modelSummary.equity_usd) : '—'} meta={typeof modelSummary.total_return_pct === 'number' ? percent(modelSummary.total_return_pct) + ' total return' : 'Not available'} />
        <KpiCard label="Arena win rate" value={typeof modelSummary.win_rate_pct === 'number' ? percent(modelSummary.win_rate_pct) : '—'} meta={typeof modelSummary.closed_trades === 'number' ? modelSummary.closed_trades + ' closed trades' : 'Not available'} />
        <KpiCard label="Arena profit factor" value={typeof modelSummary.profit_factor === 'number' ? modelSummary.profit_factor.toFixed(2) : '—'} meta="Reported by Tradytics" />
        <KpiCard label="Arena max drawdown" value={typeof modelSummary.max_drawdown_pct === 'number' ? percent(-Math.abs(modelSummary.max_drawdown_pct)) : '—'} meta="Reported by Tradytics" tone="negative" />
      </div>
    </Panel>
    <div className="grid grid-cols-1 gap-3 xl:grid-cols-3">
      <Panel className="p-4 xl:col-span-2">
        <div className="mb-3 flex items-center justify-between"><div><h3 className="text-sm font-semibold text-white">Reconstructed equity curve</h3><p className="text-xs text-slate-500">Chronological realized trade P&L · $100,000 start</p></div><StatusBadge label={trades.length ? 'Calculated' : 'No data'} tone={trades.length ? 'positive' : 'neutral'} /></div>
        <div className="h-64">{stats.curve.length ? <ResponsiveContainer width="100%" height="100%"><AreaChart data={stats.curve}><defs><linearGradient id="grokArenaEquity" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#38bdf8" stopOpacity={0.28} /><stop offset="95%" stopColor="#38bdf8" stopOpacity={0} /></linearGradient></defs><CartesianGrid stroke="#243247" strokeDasharray="3 3" /><XAxis dataKey="time" tickFormatter={v => new Date(v).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} stroke="#64748b" tick={{ fontSize: 10 }} /><YAxis domain={['auto', 'auto']} tickFormatter={v => '$' + Math.round(v / 1000) + 'k'} stroke="#64748b" tick={{ fontSize: 10 }} /><Tooltip formatter={(v: any) => money(Number(v))} labelFormatter={v => new Date(String(v)).toLocaleString()} /><Area type="monotone" dataKey="equity" stroke="#38bdf8" fill="url(#grokArenaEquity)" strokeWidth={2} /></AreaChart></ResponsiveContainer> : <div className="grid h-full place-items-center text-sm text-slate-500">Sync Arena data to build the curve.</div>}</div>
      </Panel>
      <Panel className="space-y-4 p-4">
        <h3 className="text-sm font-semibold text-white">Trade diagnostics</h3>
        <div className="grid grid-cols-2 gap-3 text-xs">
          <div><p className="text-slate-500">Average win</p><p className="mt-1 font-mono text-lg text-emerald-300">{money(stats.averageWin)}</p></div>
          <div><p className="text-slate-500">Average loss</p><p className="mt-1 font-mono text-lg text-rose-300">{money(stats.averageLoss)}</p></div>
          <div><p className="text-slate-500">Expectancy / trade</p><p className="mt-1 font-mono text-lg text-white">{money(stats.expectancy)}</p></div>
          <div><p className="text-slate-500">Sessions</p><p className="mt-1 font-mono text-lg text-white">{sessions.length || '—'}</p></div>
        </div>
        <div className="space-y-2 border-t border-slate-800 pt-3"><p className="text-xs font-semibold text-slate-300">Direction breakdown</p>
          <div className="flex justify-between text-xs"><span className="flex gap-1 text-slate-400"><TrendingUp className="h-3.5 w-3.5 text-emerald-400" />Long · {stats.long.count}</span><b className="text-white">{money(stats.long.pnl)} · {percent(stats.long.winRate)}</b></div>
          <div className="flex justify-between text-xs"><span className="flex gap-1 text-slate-400"><TrendingDown className="h-3.5 w-3.5 text-rose-400" />Short · {stats.short.count}</span><b className="text-white">{money(stats.short.pnl)} · {percent(stats.short.winRate)}</b></div>
        </div>
        <p className="text-[11px] text-slate-500">Last sync: {dataset?.lastSyncedAt ? new Date(dataset.lastSyncedAt).toLocaleString() : 'Never'}</p>
      </Panel>
    </div>
    <Panel className="p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-sm font-semibold text-white">Closed trade ledger</h3><p className="text-xs text-slate-500">Published entries, exits, risk and realized results</p></div>
        <div className="flex gap-2"><input value={symbol} onChange={e => setSymbol(e.target.value)} placeholder="Ticker" className="w-24 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-white" /><select value={side} onChange={e => setSide(e.target.value as any)} className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-white"><option value="all">All sides</option><option value="long">Long</option><option value="short">Short</option></select></div>
      </div>
      <div className="overflow-x-auto"><table className="w-full text-xs"><thead className="border-b border-slate-800 text-slate-500"><tr>{['Date', 'Ticker', 'Side', 'Entry', 'Exit', 'Shares', 'P&L', 'R', 'MFE / MAE', 'Hold', 'Exit reason'].map(h => <th key={h} className="whitespace-nowrap px-2 py-2 text-left font-medium">{h}</th>)}</tr></thead><tbody>
        {filtered.slice(0, 300).map(t => <tr key={t.id} className="border-b border-slate-900 hover:bg-white/[0.02]"><td className="whitespace-nowrap px-2 py-2 text-slate-400">{t.date}</td><td className="px-2 py-2 font-semibold text-white">{t.symbol}</td><td className={'px-2 py-2 uppercase ' + (t.side === 'long' ? 'text-emerald-300' : 'text-rose-300')}>{t.side}</td><td className="px-2 py-2 font-mono">{money(t.entry_price)}</td><td className="px-2 py-2 font-mono">{money(t.exit_price)}</td><td className="px-2 py-2 font-mono">{t.shares}</td><td className={'px-2 py-2 font-mono ' + (t.pnl_usd >= 0 ? 'text-emerald-300' : 'text-rose-300')}>{money(t.pnl_usd)}</td><td className="px-2 py-2 font-mono">{t.pnl_r == null ? '—' : t.pnl_r.toFixed(2)}</td><td className="px-2 py-2 font-mono">{t.mfe_r == null ? '—' : t.mfe_r.toFixed(2)} / {t.mae_r == null ? '—' : t.mae_r.toFixed(2)}</td><td className="px-2 py-2">{t.hold_minutes == null ? '—' : t.hold_minutes + 'm'}</td><td className="px-2 py-2 text-slate-400">{t.exit_reason ?? '—'}</td></tr>)}
      </tbody></table>{!filtered.length && <div className="py-8 text-center text-sm text-slate-500">No cached Grok trades. Configure the API key and sync.</div>}</div>
      <p className="mt-2 text-[11px] text-slate-500">Showing up to 300 of {filtered.length} matching trades. Metrics use all cached closed trades.</p>
    </Panel>
    <Panel className="p-4"><div className="mb-3 flex items-center gap-2"><Activity className="h-4 w-4 text-sky-400" /><h3 className="text-sm font-semibold text-white">Grok desk feed</h3></div><div className="space-y-3">
      {feed.map((item: GrokFeedItem) => <article key={item.id} className="border-l-2 border-slate-700 pl-3"><div className="flex gap-2 text-[10px] text-slate-500"><span>{item.date} · {item.time_et || new Date(item.time).toLocaleTimeString()}</span><span className="uppercase">{item.kind}</span>{item.symbol && <b className="text-slate-300">{item.symbol}</b>}</div>{item.title && <p className="mt-1 text-xs font-semibold text-slate-200">{item.title}</p>}<p className="line-clamp-4 whitespace-pre-wrap text-xs text-slate-400">{(item.markdown || '').replace(/[#*_\\\`]/g, '').slice(0, 700)}</p></article>)}
      {!feed.length && <p className="text-xs text-slate-500">No feed history cached yet.</p>}
    </div></Panel>
    <p className="text-[11px] text-slate-600">Research only. This reconstructs realized trade P&L, not tick-by-tick intratrade execution. The equity curve uses published closed-trade results; it does not invent missing fills, borrow fees or market impact.</p>
  </div>;
}
