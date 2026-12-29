import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import {
  EmptyState,
  KpiCard,
  PageHeader,
  Panel,
  StatusBadge,
  fmtUsdPlain,
  fmtUsdSigned,
} from './ui';
import { ResearchLabTab } from './ResearchLabTab';

interface CompareEngine {
  id: string;
  label: string;
  executionMode: string;
  paper: {
    equityUsd: number;
    netPnlUsd: number;
    returnPct: number;
    winRatePct: number;
    maxDrawdownPct: number;
    trades: number;
    costsUsd: number;
  };
  backtest: {
    symbol: string;
    interval: string;
    overall: {
      trades: number;
      winRatePct: number;
      netPnlUsd: number;
      returnPct: number;
      expectancyUsd: number;
      profitFactor: number | null;
      avgWinUsd: number;
      avgLossUsd: number;
      maxDrawdownPct: number;
      totalCostsUsd: number;
    };
    holdout: {
      trades: number;
      winRatePct: number;
      netPnlUsd: number;
      returnPct: number;
      maxDrawdownPct: number;
    };
    byRegime: Record<string, { trades: number; winRatePct: number; netPnlUsd: number }>;
  } | null;
}

export function StrategyComparisonTab() {
  const [view, setView] = useState<'compare' | 'research'>('research');
  const [engines, setEngines] = useState<CompareEngine[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/platform/compare');
      const data = await res.json();
      if (Array.isArray(data?.engines)) setEngines(data.engines);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="space-y-5 min-w-0">
      <PageHeader
        title="Vibe Trading vs Grok Bot Trading"
        subtitle="Strict separation between PAPER ledgers, historical backtests, validation results, and untouched out-of-sample research candidates. Zero shared strategy logic or risk authority."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-md border border-white/[0.1] bg-[#141921] p-0.5 text-[12px]">
              <button
                type="button"
                onClick={() => setView('research')}
                className={`px-3 py-1 rounded ${view === 'research' ? 'bg-[#2563eb] text-white' : 'text-[#8b95a5] hover:text-[#eceff4]'}`}
              >
                Phase 3 Research Lab
              </button>
              <button
                type="button"
                onClick={() => setView('compare')}
                className={`px-3 py-1 rounded ${view === 'compare' ? 'bg-[#2563eb] text-white' : 'text-[#8b95a5] hover:text-[#eceff4]'}`}
              >
                Paper vs Replay
              </button>
            </div>
            {view === 'compare' && (
              <button
                type="button"
                onClick={() => void load()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.08] text-[12px] text-[#eceff4]"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            )}
          </div>
        }
      />

      {view === 'research' ? (
        <ResearchLabTab />
      ) : engines.length === 0 ? (
        <Panel>
          <EmptyState title="Loading comparison…" description="Fetching isolated stats from Vibe Trading and Grok Bot Trading." />
        </Panel>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {engines.map((eng) => (
            <Panel key={eng.id} className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-[14px] font-semibold text-[#eceff4]">{eng.label}</h2>
                  <p className="text-[11px] font-mono text-[#5f6878] mt-0.5">Execution Mode: {eng.executionMode}</p>
                </div>
                <StatusBadge label={eng.executionMode} tone="info" />
              </div>

              <div className="space-y-2">
                <h3 className="text-[12px] font-semibold text-[#8b95a5]">Live PAPER Ledger</h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <KpiCard label="Equity" value={fmtUsdPlain(eng.paper.equityUsd, 2)} />
                  <KpiCard
                    label="Net P&L"
                    value={fmtUsdSigned(eng.paper.netPnlUsd, 2)}
                    tone={eng.paper.netPnlUsd > 0 ? 'positive' : eng.paper.netPnlUsd < 0 ? 'negative' : 'neutral'}
                  />
                  <KpiCard label="Win Rate" value={eng.paper.trades > 0 ? `${eng.paper.winRatePct.toFixed(1)}%` : '—'} meta={`${eng.paper.trades} trades`} />
                  <KpiCard label="Max DD" value={`${eng.paper.maxDrawdownPct.toFixed(2)}%`} meta={`Costs ${fmtUsdPlain(eng.paper.costsUsd, 2)}`} />
                </div>
              </div>

              <div className="pt-3 border-t border-white/[0.06] space-y-2">
                <h3 className="text-[12px] font-semibold text-[#8b95a5]">
                  Latest Causal Backtest {eng.backtest ? `(${eng.backtest.symbol} · ${eng.backtest.interval})` : ''}
                </h3>
                {!eng.backtest ? (
                  <EmptyState
                    title="No replay run yet"
                    description="Run a causal backtest inside this engine's tab to populate side-by-side OOS metrics."
                  />
                ) : (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[11px] font-mono">
                      <div className="bg-[#141921] rounded-md p-2.5">
                        <span className="text-[#5f6878] block">Overall P&amp;L</span>
                        <span className={eng.backtest.overall.netPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}>
                          {fmtUsdSigned(eng.backtest.overall.netPnlUsd, 2)}
                        </span>
                      </div>
                      <div className="bg-[#141921] rounded-md p-2.5">
                        <span className="text-[#5f6878] block">Holdout OOS</span>
                        <span className={eng.backtest.holdout.netPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}>
                          {fmtUsdSigned(eng.backtest.holdout.netPnlUsd, 2)}
                        </span>
                      </div>
                      <div className="bg-[#141921] rounded-md p-2.5">
                        <span className="text-[#5f6878] block">PF / Exp</span>
                        <span className="text-[#eceff4]">
                          {eng.backtest.overall.profitFactor !== null ? eng.backtest.overall.profitFactor.toFixed(2) : '∞'} / {fmtUsdSigned(eng.backtest.overall.expectancyUsd, 2)}
                        </span>
                      </div>
                      <div className="bg-[#141921] rounded-md p-2.5">
                        <span className="text-[#5f6878] block">Win / DD</span>
                        <span className="text-[#eceff4]">
                          {eng.backtest.overall.winRatePct.toFixed(1)}% / {eng.backtest.overall.maxDrawdownPct.toFixed(2)}%
                        </span>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5 text-[11px] font-mono text-[#8b95a5]">
                      <span>Avg Win: <strong className="text-[#34d399]">{fmtUsdPlain(eng.backtest.overall.avgWinUsd, 2)}</strong></span>
                      <span>Avg Loss: <strong className="text-[#f87171]">{fmtUsdPlain(eng.backtest.overall.avgLossUsd, 2)}</strong></span>
                      <span>Trades: <strong className="text-[#eceff4]">{eng.backtest.overall.trades}</strong></span>
                      <span>Fees+Slippage: <strong className="text-[#eceff4]">{fmtUsdPlain(eng.backtest.overall.totalCostsUsd, 2)}</strong></span>
                    </div>
                  </>
                )}
              </div>
            </Panel>
          ))}
        </div>
      )}
    </div>
  );
}
