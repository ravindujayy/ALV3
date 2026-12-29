import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { fetchVibePerformance, type VibePaperState, type VibePerformanceReport } from '../../services/vibeClient';
import { fmtUsdPlain, fmtUsdSigned, KpiCard, Panel } from '../ui';
import { DailyPnlBarChart, DrawdownChart, EquityLineChart } from './VibeCharts';

export function VibePerformanceSection({ vibeState }: { vibeState: VibePaperState | null }) {
  const [perf, setPerf] = useState<VibePerformanceReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchVibePerformance();
      setPerf(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [vibeState?.trades.length, vibeState?.lastTickAt]);

  const summary = perf?.summary ?? vibeState?.summary;
  const startingCap = summary?.startingCapitalUsd ?? 10_000;
  const curve = perf?.equityCurve ?? vibeState?.equityCurve ?? [];

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs text-slate-400">
          Simulated PAPER ledger analytics · Account {vibeState?.namespace.accountId ?? 'vibe-paper-default'}
        </p>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700/80 bg-[#0f1729] hover:bg-[#141f35] text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
          Refresh
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="Cumulative ROI"
          value={summary ? `${summary.totalReturnPct >= 0 ? '+' : ''}${summary.totalReturnPct.toFixed(2)}%` : '—'}
          meta={summary ? `${fmtUsdPlain(summary.totalEquityUsd, 2)} equity` : undefined}
          tone={!summary ? 'neutral' : summary.totalReturnPct > 0 ? 'positive' : summary.totalReturnPct < 0 ? 'negative' : 'neutral'}
        />
        <KpiCard
          label="Win Rate"
          value={summary && summary.closedTradesCount > 0 ? `${summary.winRatePct.toFixed(1)}%` : '—'}
          meta={`${summary?.closedTradesCount ?? 0} closed trades`}
          tone="info"
        />
        <KpiCard
          label="Profit Factor"
          value={summary?.profitFactor !== null && summary?.profitFactor !== undefined ? summary.profitFactor.toFixed(2) : '—'}
          meta={perf ? `Gross ${fmtUsdSigned(perf.grossProfitUsd, 2)} / ${fmtUsdSigned(perf.grossLossUsd, 2)}` : undefined}
        />
        <KpiCard
          label="Expectancy / Trade"
          value={summary?.expectancyUsd !== null && summary?.expectancyUsd !== undefined ? fmtUsdSigned(summary.expectancyUsd, 2) : '—'}
          meta={perf?.avgHoldMinutes !== null && perf?.avgHoldMinutes !== undefined ? `Avg hold ${perf.avgHoldMinutes} min` : 'No completed trades'}
        />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Panel className="p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-100">Equity Curve</h3>
            <span className="text-xs font-mono tabular-nums text-slate-400">
              Start {fmtUsdPlain(startingCap, 0)}
            </span>
          </div>
          <EquityLineChart points={curve} startingCapital={startingCap} />
        </Panel>

        <Panel className="p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-100">Drawdown</h3>
            <span className="text-xs font-mono tabular-nums text-slate-400">
              Current {summary ? `-${summary.currentDrawdownPct.toFixed(2)}%` : '—'}
            </span>
          </div>
          <DrawdownChart points={curve} />
        </Panel>
      </div>

      <Panel className="p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-100">Daily P&amp;L</h3>
          <span className="text-xs font-mono tabular-nums text-slate-400">
            Volume {perf ? fmtUsdPlain(perf.totalVolumeUsd, 0) : '$0'}
          </span>
        </div>
        <DailyPnlBarChart days={perf?.dailyPnl ?? []} />
      </Panel>

      <Panel className="overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-800/80 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-100">Summary Statistics</h3>
          <span className="text-xs text-slate-400">Fees, slippage, spread, and funding deducted</span>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x divide-slate-800/70 text-xs">
          <div className="p-4 space-y-1">
            <p className="text-slate-400">Average Win</p>
            <p className="font-mono tabular-nums text-sm text-emerald-400">
              {perf?.avgWinUsd !== null && perf?.avgWinUsd !== undefined ? fmtUsdSigned(perf.avgWinUsd, 2) : '—'}
            </p>
          </div>
          <div className="p-4 space-y-1">
            <p className="text-slate-400">Average Loss</p>
            <p className="font-mono tabular-nums text-sm text-rose-400">
              {perf?.avgLossUsd !== null && perf?.avgLossUsd !== undefined ? fmtUsdSigned(perf.avgLossUsd, 2) : '—'}
            </p>
          </div>
          <div className="p-4 space-y-1">
            <p className="text-slate-400">Total Costs Paid</p>
            <p className="font-mono tabular-nums text-sm text-slate-200">
              {summary ? fmtUsdPlain(summary.totalFeesAndCostsUsd, 2) : '$0.00'}
            </p>
          </div>
          <div className="p-4 space-y-1">
            <p className="text-slate-400">Peak Equity</p>
            <p className="font-mono tabular-nums text-sm text-slate-200">
              {summary ? fmtUsdPlain(summary.peakEquityUsd, 2) : fmtUsdPlain(startingCap, 2)}
            </p>
          </div>
        </div>
      </Panel>
    </div>
  );
}
