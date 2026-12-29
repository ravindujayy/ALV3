import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import type { VibePaperState } from '../../services/vibeClient';
import type { PaperTrade } from '../../types';
import { EmptyState, Panel, StatusBadge, fmtUsdPlain, fmtUsdSigned } from '../ui';

interface HistoryRow {
  id: string;
  bot: 'Trading Bot' | 'Arbitrage';
  mode: 'PAPER' | 'LIVE';
  accountId: string;
  pair: string;
  direction: string;
  entryPrice: number | null;
  exitPrice: number | null;
  netPnlUsd: number | null;
  feesUsd: number | null;
  status: 'OPEN' | 'CLOSED' | string;
  timestamp: number;
  detail: string;
}

type StatusFilter = 'all' | 'open' | 'closed' | 'winning' | 'losing';

export function TradingHistorySection({
  vibeState,
  arbTrades,
}: {
  vibeState: VibePaperState | null;
  arbTrades: PaperTrade[];
}) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [botScope, setBotScope] = useState<'all' | 'bot' | 'arbitrage'>('all');

  const rows = useMemo<HistoryRow[]>(() => {
    const openBot: HistoryRow[] = (vibeState?.positions ?? []).map((p) => ({
      id: p.id,
      bot: 'Trading Bot',
      mode: 'PAPER',
      accountId: p.namespace?.accountId ?? 'vibe-paper-default',
      pair: p.symbol,
      direction: p.side,
      entryPrice: p.entryPrice,
      exitPrice: null,
      netPnlUsd: p.unrealizedPnlUsd,
      feesUsd: p.entryFeeUsd + p.entrySlippageUsd + p.entrySpreadUsd,
      status: 'OPEN',
      timestamp: p.openedAt,
      detail: p.strategyName,
    }));

    const closedBot: HistoryRow[] = (vibeState?.trades ?? []).map((t) => ({
      id: t.id,
      bot: 'Trading Bot',
      mode: 'PAPER',
      accountId: t.namespace?.accountId ?? 'vibe-paper-default',
      pair: t.symbol,
      direction: t.side,
      entryPrice: t.entryPrice,
      exitPrice: t.exitPrice,
      netPnlUsd: t.netPnlUsd,
      feesUsd: t.totalCostsUsd,
      status: 'CLOSED',
      timestamp: t.closedAt,
      detail: `${t.strategyName} · ${t.exitReason}`,
    }));

    const arb: HistoryRow[] = arbTrades.map((t) => ({
      id: t.id,
      bot: 'Arbitrage',
      mode: 'PAPER',
      accountId: 'arb-paper-default',
      pair: `WETH/USDC`,
      direction: t.directionLabel ?? `${t.tierA}→${t.tierB}`,
      entryPrice: null,
      exitPrice: null,
      netPnlUsd: t.realisedNetUsdc,
      feesUsd: t.totalEstimatedCostsUsdc ?? null,
      status: 'CLOSED',
      timestamp: t.timestamp,
      detail: `${t.sizeWeth} WETH · ${t.status}`,
    }));

    return [...openBot, ...closedBot, ...arb]
      .filter((r) => {
        if (botScope === 'bot' && r.bot !== 'Trading Bot') return false;
        if (botScope === 'arbitrage' && r.bot !== 'Arbitrage') return false;
        if (statusFilter === 'open') return r.status === 'OPEN';
        if (statusFilter === 'closed') return r.status === 'CLOSED';
        if (statusFilter === 'winning') return (r.netPnlUsd ?? 0) > 0;
        if (statusFilter === 'losing') return (r.netPnlUsd ?? 0) < 0;
        return true;
      })
      .sort((a, b) => b.timestamp - a.timestamp);
  }, [vibeState?.positions, vibeState?.trades, arbTrades, statusFilter, botScope]);

  const exportFile = (format: 'json' | 'csv') => {
    let content: string;
    let mime: string;
    if (format === 'json') {
      content = JSON.stringify(rows, null, 2);
      mime = 'application/json';
    } else {
      const headers = [
        'id',
        'bot',
        'mode',
        'accountId',
        'pair',
        'direction',
        'entryPrice',
        'exitPrice',
        'netPnlUsd',
        'feesUsd',
        'status',
        'timestamp',
        'detail',
      ];
      const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      content = [
        headers.join(','),
        ...rows.map((r) =>
          headers.map((h) => esc(r[h as keyof HistoryRow])).join(',')
        ),
      ].join('\n');
      mime = 'text/csv';
    }
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `alv3-trade-history-${new Date().toISOString().slice(0, 10)}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1">
            {(
              [
                ['all', 'All'],
                ['open', 'Open'],
                ['closed', 'Closed'],
                ['winning', 'Winning'],
                ['losing', 'Losing'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setStatusFilter(id)}
                className={`px-2.5 py-1 text-[12px] font-medium rounded transition-colors ${
                  statusFilter === id
                    ? 'bg-white/[0.08] text-[#eceff4]'
                    : 'text-[#8b95a5] hover:text-[#eceff4]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <select
            value={botScope}
            onChange={(e) => setBotScope(e.target.value as 'all' | 'bot' | 'arbitrage')}
            className="bg-[#0f1318] border border-white/[0.1] rounded-md px-2.5 py-1 text-[12px] text-[#eceff4]"
          >
            <option value="all">All bots</option>
            <option value="bot">Trading Bot only</option>
            <option value="arbitrage">Arbitrage only</option>
          </select>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => exportFile('csv')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-[12px] font-medium text-[#eceff4]"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            CSV
          </button>
          <button
            type="button"
            onClick={() => exportFile('json')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-[12px] font-medium text-[#eceff4]"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            JSON
          </button>
        </div>
      </div>

      <Panel className="overflow-hidden">
        {rows.length === 0 ? (
          <EmptyState
            title="No trades match the selected filters"
            description="Adjust the status or bot filter to inspect recorded PAPER executions."
          />
        ) : (
          <>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-white/[0.06] text-[11px] uppercase tracking-[0.04em] text-[#5f6878]">
                    <th className="py-2.5 px-5 text-left font-medium">Pair</th>
                    <th className="py-2.5 px-3 text-left font-medium">Direction</th>
                    <th className="py-2.5 px-3 text-right font-medium">Entry</th>
                    <th className="py-2.5 px-3 text-right font-medium">Exit</th>
                    <th className="py-2.5 px-3 text-right font-medium">Net P&amp;L</th>
                    <th className="py-2.5 px-3 text-right font-medium">Fees</th>
                    <th className="py-2.5 px-3 text-left font-medium">Status</th>
                    <th className="py-2.5 px-3 text-left font-medium">Source</th>
                    <th className="py-2.5 px-5 text-right font-medium">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {rows.map((r) => (
                    <tr key={`${r.bot}-${r.id}`} className="hover:bg-white/[0.02] transition-colors">
                      <td className="py-3 px-5 font-mono text-[#eceff4] whitespace-nowrap">
                        {r.pair}
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span
                          className={`text-[12px] font-medium ${
                            r.direction === 'LONG'
                              ? 'text-[#34d399]'
                              : r.direction === 'SHORT'
                                ? 'text-[#f87171]'
                                : 'text-[#8b95a5]'
                          }`}
                        >
                          {r.direction}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#8b95a5]">
                        {r.entryPrice !== null ? fmtUsdPlain(r.entryPrice, 2) : '—'}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#8b95a5]">
                        {r.exitPrice !== null ? fmtUsdPlain(r.exitPrice, 2) : '—'}
                      </td>
                      <td
                        className={`py-3 px-3 text-right font-mono tabular-nums font-medium ${
                          r.netPnlUsd === null
                            ? 'text-[#8b95a5]'
                            : r.netPnlUsd > 0
                              ? 'text-[#34d399]'
                              : r.netPnlUsd < 0
                                ? 'text-[#f87171]'
                                : 'text-[#8b95a5]'
                        }`}
                      >
                        {r.netPnlUsd !== null ? fmtUsdSigned(r.netPnlUsd, 2) : '—'}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#5f6878]">
                        {r.feesUsd !== null ? fmtUsdPlain(r.feesUsd, 2) : '—'}
                      </td>
                      <td className="py-3 px-3">
                        <StatusBadge
                          label={r.status}
                          tone={r.status === 'OPEN' ? 'info' : 'neutral'}
                        />
                      </td>
                      <td className="py-3 px-3 text-[12px] text-[#8b95a5] whitespace-nowrap">
                        {r.bot} · {r.mode}
                      </td>
                      <td className="py-3 px-5 text-right font-mono text-[12px] text-[#5f6878] whitespace-nowrap">
                        {new Date(r.timestamp).toLocaleString([], {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile compact cards */}
            <div className="md:hidden divide-y divide-white/[0.06]">
              {rows.map((r) => (
                <div key={`${r.bot}-${r.id}`} className="p-4 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[13px] font-medium text-[#eceff4]">
                        {r.pair}
                      </span>
                      <span className="text-[11px] text-[#8b95a5]">{r.direction}</span>
                      <span className="text-[11px] text-[#5f6878]">{r.status}</span>
                    </div>
                    <p className="text-[11px] text-[#5f6878] mt-0.5 truncate">
                      {r.bot} · {new Date(r.timestamp).toLocaleDateString()}
                    </p>
                  </div>
                  <span
                    className={`font-mono tabular-nums text-[13px] font-semibold shrink-0 ${
                      r.netPnlUsd === null
                        ? 'text-[#8b95a5]'
                        : r.netPnlUsd > 0
                          ? 'text-[#34d399]'
                          : r.netPnlUsd < 0
                            ? 'text-[#f87171]'
                            : 'text-[#8b95a5]'
                    }`}
                  >
                    {r.netPnlUsd !== null ? fmtUsdSigned(r.netPnlUsd, 2) : '—'}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
      </Panel>
    </div>
  );
}
