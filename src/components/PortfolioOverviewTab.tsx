import { useEffect, useState } from 'react';
import { ArrowRight, RefreshCw } from 'lucide-react';
import {
  fetchPlatformPortfolioSummary,
  type PlatformPortfolioEngine,
  type PlatformPortfolioSummary,
} from '../services/grokClient';
import { PageHeader, Panel, StatusBadge, fmtUsdPlain, fmtUsdSigned } from './ui';

type NavTarget = 'vibe' | 'arbitrage' | 'grok';

export function PortfolioOverviewTab({
  onNavigate,
}: {
  onNavigate: (target: NavTarget) => void;
}) {
  const [data, setData] = useState<PlatformPortfolioSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchPlatformPortfolioSummary();
      setData(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load portfolio summary.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 10_000);
    return () => window.clearInterval(timer);
  }, []);

  const navForEngine = (id: PlatformPortfolioEngine['id']): NavTarget =>
    id === 'vibe_trading' ? 'vibe' : id === 'arbitrage' ? 'arbitrage' : 'grok';

  const statusTone = (status: string): 'positive' | 'warning' | 'negative' | 'neutral' =>
    status === 'running'
      ? 'positive'
      : status === 'paused'
        ? 'warning'
        : status === 'emergency_stopped'
          ? 'negative'
          : 'neutral';

  return (
    <div className="space-y-5 min-w-0">
      <PageHeader
        title="Portfolio Overview"
        subtitle="Read-only side-by-side view across all three independent cryptocurrency trading engines. Ledgers, balances, and risk limits remain strictly isolated."
        actions={
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.08] text-[12px] text-[#eceff4]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        }
      />

      {error && (
        <div className="px-4 py-2.5 rounded-lg border border-[#f87171]/30 bg-[#f87171]/10 text-[12px] text-[#fecaca]">
          {error}
        </div>
      )}

      {!data ? (
        <Panel className="p-8 text-center text-[13px] text-[#8b95a5]">
          Loading isolated engine summaries…
        </Panel>
      ) : (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {data.engines.map((eng) => {
              const isUsd = eng.unit === 'USD';
              const pnlTone =
                eng.netPnl > 0 ? 'text-[#34d399]' : eng.netPnl < 0 ? 'text-[#f87171]' : 'text-[#eceff4]';
              return (
                <Panel key={eng.id} className="p-5 flex flex-col justify-between gap-4">
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h2 className="text-[14px] font-semibold text-[#eceff4]">{eng.label}</h2>
                        <p className="text-[11px] font-mono text-[#5f6878] mt-0.5">
                          {eng.namespace.accountId} · {eng.mode}
                        </p>
                      </div>
                      <StatusBadge
                        label={eng.status.replace('_', ' ').toUpperCase()}
                        tone={statusTone(eng.status)}
                      />
                    </div>

                    <div className="pt-2 border-t border-white/[0.06]">
                      <span className="text-[11px] text-[#8b95a5]">Paper Equity</span>
                      <p className="text-2xl font-semibold font-mono text-[#eceff4] mt-0.5">
                        {isUsd ? fmtUsdPlain(eng.equity, 2) : `${eng.equity.toFixed(5)} WETH`}
                      </p>
                      <p className={`text-[12px] font-mono mt-0.5 ${pnlTone}`}>
                        {isUsd
                          ? `${fmtUsdSigned(eng.netPnl, 2)} (${eng.returnPct >= 0 ? '+' : ''}${eng.returnPct.toFixed(2)}%)`
                          : `${eng.netPnl >= 0 ? '+' : ''}${eng.netPnl.toFixed(5)} WETH${
                              eng.netPnlUsdApprox !== null && eng.netPnlUsdApprox !== undefined
                                ? ` (~${fmtUsdSigned(eng.netPnlUsdApprox, 2)})`
                                : ''
                            }`}
                      </p>
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-white/[0.06] text-[11px] font-mono">
                      <div>
                        <span className="block text-[#5f6878]">Win Rate</span>
                        <span className="text-[#eceff4]">
                          {eng.closedTrades > 0 ? `${eng.winRatePct.toFixed(1)}%` : '—'}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[#5f6878]">Drawdown</span>
                        <span className="text-[#eceff4]">
                          {eng.drawdownPct !== null ? `${eng.drawdownPct.toFixed(2)}%` : '—'}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[#5f6878]">Trades</span>
                        <span className="text-[#eceff4]">
                          {eng.closedTrades}
                          {eng.openPositions > 0 ? ` (${eng.openPositions} open)` : ''}
                        </span>
                      </div>
                    </div>

                    <p className="text-[11px] text-[#8b95a5]">{eng.note}</p>
                  </div>

                  <button
                    type="button"
                    onClick={() => onNavigate(navForEngine(eng.id))}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.08] text-[12px] font-medium text-[#eceff4] transition-colors"
                  >
                    Open {eng.label}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </Panel>
              );
            })}
          </div>

          <Panel className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#8b95a5]">
            <span>
              Engine isolation active: balances, positions, trade histories, and risk circuit breakers are never merged across engines.
            </span>
            <span className="font-mono text-[#5f6878]">
              Updated {new Date(data.generatedAt).toLocaleTimeString()}
            </span>
          </Panel>
        </>
      )}
    </div>
  );
}
