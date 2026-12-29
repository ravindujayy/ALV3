import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import {
  fetchVibeRegime,
  toggleVibeAlphaRule,
  type RegimeReport,
  type VibePaperState,
} from '../../services/vibeClient';
import { fmtUsdPlain, fmtUsdSigned, Panel } from '../ui';

function UtilBar({ label, valueLabel, pct, warnAt = 75 }: { label: string; valueLabel: string; pct: number; warnAt?: number }) {
  const clamped = Math.max(0, Math.min(100, pct));
  const color = clamped >= 95 ? 'bg-rose-500' : clamped >= warnAt ? 'bg-amber-400' : 'bg-[#afddff]';
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs gap-2">
        <span className="text-slate-300">{label}</span>
        <span className="font-mono tabular-nums text-slate-200">{valueLabel}</span>
      </div>
      <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${clamped}%` }} />
      </div>
    </div>
  );
}

export function VibePortfolioSection({
  vibeState,
  onUpdateVibeState,
}: {
  vibeState: VibePaperState | null;
  onUpdateVibeState: (next: VibePaperState) => void;
}) {
  const [regime, setRegime] = useState<RegimeReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const summary = vibeState?.summary;
  const risk = vibeState?.risk;
  const equity = Math.max(1, summary?.totalEquityUsd ?? 10_000);
  const maxExpUsd = equity * ((risk?.maxTotalExposurePct ?? 60) / 100);
  const expPct = maxExpUsd > 0 ? ((summary?.openNotionalUsd ?? 0) / maxExpUsd) * 100 : 0;
  const maxDailyUsd = (risk?.startingCapitalUsd ?? 10_000) * ((risk?.maxDailyLossPct ?? 5) / 100);
  const dailyPct = maxDailyUsd > 0 ? ((summary?.dailyLossUsd ?? 0) / maxDailyUsd) * 100 : 0;
  const ddPct = (risk?.maxDrawdownPct ?? 15) > 0 ? ((summary?.currentDrawdownPct ?? 0) / (risk?.maxDrawdownPct ?? 15)) * 100 : 0;
  const posPct = (risk?.maxSimultaneousPositions ?? 4) > 0
    ? ((summary?.openPositionsCount ?? 0) / (risk?.maxSimultaneousPositions ?? 4)) * 100
    : 0;

  // Group open notional by asset symbol
  const bySymbol = new Map<string, { notional: number; pnl: number; count: number }>();
  for (const p of vibeState?.positions ?? []) {
    const cur = bySymbol.get(p.symbol) ?? { notional: 0, pnl: 0, count: 0 };
    cur.notional += p.notionalUsd;
    cur.pnl += p.unrealizedPnlUsd;
    cur.count += 1;
    bySymbol.set(p.symbol, cur);
  }
  const allocations = Array.from(bySymbol.entries()).sort((a, b) => b[1].notional - a[1].notional);

  const handleCheckRegime = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await fetchVibeRegime({
        symbols: vibeState?.symbols.slice(0, 4),
        interval: risk?.defaultTimeframe ?? '1h',
      });
      setRegime(r);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel className="p-5 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">Risk Utilization</h3>
            <p className="text-xs text-slate-400">Circuit breakers pause PAPER execution automatically when hit.</p>
          </div>
          <UtilBar
            label="Total Exposure"
            valueLabel={`${fmtUsdPlain(summary?.openNotionalUsd ?? 0, 0)} / ${fmtUsdPlain(maxExpUsd, 0)}`}
            pct={expPct}
          />
          <UtilBar
            label="Daily Loss Limit"
            valueLabel={`${fmtUsdPlain(summary?.dailyLossUsd ?? 0, 2)} / ${fmtUsdPlain(maxDailyUsd, 2)}`}
            pct={dailyPct}
          />
          <UtilBar
            label="Drawdown Limit"
            valueLabel={`${(summary?.currentDrawdownPct ?? 0).toFixed(2)}% / ${risk?.maxDrawdownPct ?? 15}%`}
            pct={ddPct}
          />
          <UtilBar
            label="Open Positions"
            valueLabel={`${summary?.openPositionsCount ?? 0} / ${risk?.maxSimultaneousPositions ?? 4}`}
            pct={posPct}
          />
        </Panel>

        <Panel className="p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">Correlation Regime Snapshot</h3>
              <p className="text-xs text-slate-400">Upstream regime.py Schmitt-trigger hysteresis</p>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleCheckRegime()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700/80 bg-[#090e1a] hover:bg-[#141f35] text-xs font-medium text-slate-200 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              {busy ? 'Computing…' : 'Compute Regime'}
            </button>
          </div>
          {err && <p className="text-xs text-rose-300">{err}</p>}
          {!regime ? (
            <p className="text-xs text-slate-500">
              Click Compute Regime to measure live pairwise return correlations across tracked markets.
            </p>
          ) : (
            <div className="space-y-3 text-xs">
              <div className="flex items-baseline justify-between gap-2 border-b border-slate-800/70 pb-2">
                <span className="text-slate-400">Current State</span>
                <span
                  className={`font-mono font-semibold ${
                    regime.currentState === 'FUSED'
                      ? 'text-amber-300'
                      : regime.currentState === 'DECOUPLED'
                        ? 'text-emerald-400'
                        : 'text-slate-400'
                  }`}
                >
                  {regime.currentState}
                </span>
              </div>
              <p className="text-slate-400 font-mono tabular-nums">
                Density {regime.latestSmoothed?.toFixed(2) ?? '—'} · Fused {regime.fusedBarPct.toFixed(1)}% of bars
              </p>
              <div className="divide-y divide-slate-800/60">
                {regime.pairCorrelations.slice(0, 6).map((p) => (
                  <div key={p.pair} className="py-1.5 flex justify-between font-mono tabular-nums">
                    <span className="text-slate-300">{p.pair}</span>
                    <span className="text-slate-200">{p.correlation.toFixed(3)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Panel>
      </div>

      <Panel className="overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-800/80 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-100">Asset Allocation</h3>
          <span className="text-xs font-mono tabular-nums text-slate-400">
            Cash {fmtUsdPlain(summary?.cashBalanceUsd ?? 0, 2)} (
            {(((summary?.cashBalanceUsd ?? 0) / equity) * 100).toFixed(1)}%)
          </span>
        </div>
        {allocations.length === 0 ? (
          <p className="p-5 text-xs text-slate-500">100% in simulated USD cash. Open positions appear here grouped by symbol.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-b border-slate-800/80 text-slate-400">
                <tr>
                  <th className="py-2.5 px-4 text-left font-medium">Asset</th>
                  <th className="py-2.5 px-3 text-right font-medium">Positions</th>
                  <th className="py-2.5 px-3 text-right font-medium">Notional</th>
                  <th className="py-2.5 px-3 text-right font-medium">% of Equity</th>
                  <th className="py-2.5 px-4 text-right font-medium">Unrealized</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {allocations.map(([sym, data]) => (
                  <tr key={sym} className="h-10 hover:bg-[#141f35]/50">
                    <td className="py-2 px-4 font-mono text-slate-100">{sym}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-300">{data.count}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-200">
                      {fmtUsdPlain(data.notional, 2)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-300">
                      {((data.notional / equity) * 100).toFixed(1)}%
                    </td>
                    <td
                      className={`py-2 px-4 text-right font-mono tabular-nums ${
                        data.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {fmtUsdSigned(data.pnl, 2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel className="overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-800/80 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-100">Active Alpha Zoo Rules</h3>
          <span className="text-xs text-slate-400">Disabled by default until explicitly turned on</span>
        </div>
        <div className="divide-y divide-slate-800/60 text-xs">
          {(vibeState?.alphaRules ?? []).map((rule) => (
            <div key={`${rule.alphaId}-${rule.symbol}`} className="px-5 py-3 flex items-center justify-between gap-3">
              <div>
                <p className="font-mono text-slate-100">
                  {rule.alphaId} · {rule.symbol} · {rule.interval}
                </p>
                <p className="text-[11px] text-slate-500">
                  {rule.direction} · |z| &ge; {rule.zEntryThreshold} · SL {rule.stopLossPct}% / TP {rule.takeProfitPct}%
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  void toggleVibeAlphaRule({
                    alphaId: rule.alphaId,
                    symbol: rule.symbol,
                    interval: rule.interval,
                    enabled: !rule.enabled,
                  }).then((r) => onUpdateVibeState(r.state))
                }
                className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  rule.enabled
                    ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                    : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                }`}
              >
                {rule.enabled ? 'Enabled' : 'Disabled'}
              </button>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
}
