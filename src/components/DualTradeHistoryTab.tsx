import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import type { VibePaperState } from '../services/vibeClient';
import type { PaperTrade } from '../types';
import { fmtUsdPlain, fmtUsdSigned, PageHeader, Panel } from './ui';

interface UnifiedHistoryRow {
  id: string;
  bot: 'Arbitrage' | 'Vibe-Trading';
  mode: 'PAPER' | 'LIVE';
  accountId: string;
  timestamp: number;
  instrument: string;
  sideOrRoute: string;
  costsUsd: number | null;
  netUsd: number | null;
  status: string;
  detail: string;
}

interface DualTradeHistoryTabProps {
  arbTrades: PaperTrade[];
  vibeState: VibePaperState | null;
}

export function DualTradeHistoryTab({ arbTrades, vibeState }: DualTradeHistoryTabProps) {
  const [botFilter, setBotFilter] = useState<'all' | 'arbitrage' | 'vibe'>('all');
  const [modeFilter, setModeFilter] = useState<'all' | 'PAPER' | 'LIVE'>('all');

  const rows = useMemo<UnifiedHistoryRow[]>(() => {
    const arbRows: UnifiedHistoryRow[] = arbTrades.map((t) => ({
      id: t.id,
      bot: 'Arbitrage',
      mode: 'PAPER',
      accountId: 'arb-paper-default',
      timestamp: t.timestamp,
      instrument: `WETH/USDC (${t.sizeWeth} WETH)`,
      sideOrRoute: t.directionLabel ?? `${t.tierA} → ${t.tierB}`,
      costsUsd: t.totalEstimatedCostsUsdc ?? null,
      netUsd: t.realisedNetUsdc,
      status: t.status,
      detail: t.note,
    }));

    const vibeRows: UnifiedHistoryRow[] = (vibeState?.trades ?? []).map((t) => ({
      id: t.id,
      bot: 'Vibe-Trading',
      mode: 'PAPER',
      accountId: t.namespace?.accountId ?? 'vibe-paper-default',
      timestamp: t.closedAt,
      instrument: `${t.symbol} (${t.interval})`,
      sideOrRoute: `${t.side} · ${t.strategyName}`,
      costsUsd: t.totalCostsUsd,
      netUsd: t.netPnlUsd,
      status: t.exitReason,
      detail: `In ${t.entryPrice.toFixed(2)} → Out ${t.exitPrice.toFixed(2)}`,
    }));

    return [...arbRows, ...vibeRows]
      .filter((r) => {
        if (botFilter === 'arbitrage' && r.bot !== 'Arbitrage') return false;
        if (botFilter === 'vibe' && r.bot !== 'Vibe-Trading') return false;
        if (modeFilter !== 'all' && r.mode !== modeFilter) return false;
        return true;
      })
      .sort((a, b) => b.timestamp - a.timestamp);
  }, [arbTrades, vibeState?.trades, botFilter, modeFilter]);

  const exportFile = (format: 'json' | 'csv') => {
    let content: string;
    let mime: string;
    if (format === 'json') {
      content = JSON.stringify(rows, null, 2);
      mime = 'application/json';
    } else {
      const headers = ['id', 'bot', 'mode', 'accountId', 'timestamp', 'instrument', 'sideOrRoute', 'costsUsd', 'netUsd', 'status', 'detail'];
      const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      content = [
        headers.join(','),
        ...rows.map((r) => headers.map((h) => esc(r[h as keyof UnifiedHistoryRow])).join(',')),
      ].join('\n');
      mime = 'text/csv';
    }
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `arb-lab-history-${new Date().toISOString().slice(0, 10)}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Trade History"
        subtitle="Unified execution log tagging every record with its bot, trading mode (PAPER/LIVE), and account namespace."
        actions={
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => exportFile('json')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700/80 bg-[#0f1729] hover:bg-[#141f35] text-xs font-medium text-slate-200"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              JSON
            </button>
            <button
              type="button"
              onClick={() => exportFile('csv')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700/80 bg-[#0f1729] hover:bg-[#141f35] text-xs font-medium text-slate-200"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              CSV
            </button>
          </div>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <div className="flex gap-1 bg-[#0f1729] border border-slate-800/80 rounded-lg p-1">
          {(
            [
              ['all', `All Bots (${arbTrades.length + (vibeState?.trades.length ?? 0)})`],
              ['arbitrage', `Arbitrage (${arbTrades.length})`],
              ['vibe', `Vibe-Trading (${vibeState?.trades.length ?? 0})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setBotFilter(id)}
              className={`px-3 py-1.5 rounded text-xs font-medium ${
                botFilter === id ? 'bg-[#182540] text-[#afddff]' : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <select
          value={modeFilter}
          onChange={(e) => setModeFilter(e.target.value as 'all' | 'PAPER' | 'LIVE')}
          className="bg-[#0f1729] border border-slate-800/80 rounded-lg px-3 py-2 text-xs text-slate-200"
        >
          <option value="all">All Modes</option>
          <option value="PAPER">PAPER only</option>
          <option value="LIVE">LIVE only</option>
        </select>
      </div>

      <Panel className="overflow-hidden">
        {rows.length === 0 ? (
          <p className="p-8 text-xs text-slate-500 text-center">
            No trades match the selected bot and mode filters.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-b border-slate-800/80 text-slate-400">
                <tr>
                  <th className="py-2.5 px-4 text-left font-medium">Time</th>
                  <th className="py-2.5 px-3 text-left font-medium">Bot</th>
                  <th className="py-2.5 px-3 text-left font-medium">Mode</th>
                  <th className="py-2.5 px-3 text-left font-medium">Account</th>
                  <th className="py-2.5 px-3 text-left font-medium">Instrument</th>
                  <th className="py-2.5 px-3 text-right font-medium">Costs</th>
                  <th className="py-2.5 px-3 text-right font-medium">Net P&L</th>
                  <th className="py-2.5 px-4 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono">
                {rows.map((r) => (
                  <tr key={`${r.bot}-${r.id}`} className="h-10 hover:bg-[#141f35]/50">
                    <td className="py-2 px-4 text-slate-400 whitespace-nowrap">
                      {new Date(r.timestamp).toLocaleString()}
                    </td>
                    <td className="py-2 px-3 font-sans text-slate-200 whitespace-nowrap">{r.bot}</td>
                    <td className={`py-2 px-3 whitespace-nowrap ${r.mode === 'PAPER' ? 'text-blue-300' : 'text-amber-300'}`}>
                      {r.mode}
                    </td>
                    <td className="py-2 px-3 text-slate-400 whitespace-nowrap">{r.accountId}</td>
                    <td className="py-2 px-3 text-slate-200 whitespace-nowrap">{r.instrument}</td>
                    <td className="py-2 px-3 text-right tabular-nums text-slate-400 whitespace-nowrap">
                      {r.costsUsd !== null ? fmtUsdPlain(r.costsUsd, 2) : '—'}
                    </td>
                    <td
                      className={`py-2 px-3 text-right tabular-nums whitespace-nowrap ${
                        r.netUsd === null ? 'text-slate-400' : r.netUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {r.netUsd !== null ? fmtUsdSigned(r.netUsd, 2) : '—'}
                    </td>
                    <td className="py-2 px-4 text-right text-slate-300 whitespace-nowrap">{r.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
