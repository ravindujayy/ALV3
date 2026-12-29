import { useCallback, useEffect, useState } from 'react';
import { Pause, Play, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  approveForwardCandidate,
  controlForwardShadow,
  fetchForwardShadowState,
  triggerForwardShadowTick,
  type ForwardCandidateStatus,
  type ForwardCandidateView,
  type ForwardShadowPublicView,
} from '../../services/vibeClient';
import { fmtUsdPlain, fmtUsdSigned, KpiCard, Panel } from '../ui';

function statusColor(st: ForwardCandidateStatus): string {
  switch (st) {
    case 'VALIDATION COMPLETE':
      return 'text-emerald-400';
    case 'PROMISING — NOT VALIDATED':
      return 'text-[#afddff]';
    case 'UNDERPERFORMING':
    case 'REJECTED':
      return 'text-rose-400';
    case 'INSUFFICIENT SAMPLE':
      return 'text-amber-300';
    default:
      return 'text-slate-300';
  }
}

function fmtUtcShort(iso: string | null | undefined): string {
  if (!iso) return 'Pending';
  return `${iso.slice(5, 16).replace('T', ' ')}Z`;
}

export function VibeForwardPanel() {
  const [forward, setForward] = useState<ForwardShadowPublicView | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [approveCheck, setApproveCheck] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const st = await fetchForwardShadowState();
      setForward(st);
      if (!selectedId && st.candidates.length > 0) setSelectedId(st.candidates[0].config.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load forward validation state.');
    } finally {
      setLoading(false);
    }
  }, [selectedId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleTick = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await triggerForwardShadowTick();
      setForward(res.forward);
      setNotice(
        `Forward evaluation complete: ${res.result.signalsAdded} signals recorded, ${res.result.tradesClosed} trades closed${res.result.errors.length ? ` (${res.result.errors.length} feed warnings)` : ''}.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Forward tick failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleControl = async () => {
    if (!forward) return;
    setBusy(true);
    setError(null);
    try {
      const next = await controlForwardShadow(forward.paused ? 'resume' : 'pause');
      setForward(next.forward);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle forward scheduler.');
    } finally {
      setBusy(false);
    }
  };

  const handleApprove = async (cand: ForwardCandidateView) => {
    setBusy(true);
    setError(null);
    try {
      const next = await approveForwardCandidate(cand.config.id, true);
      setForward(next.forward);
      setApproveCheck(false);
      setNotice(`Approved ${cand.config.name} for manual transfer to main PAPER account.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approval rejected.');
    } finally {
      setBusy(false);
    }
  };

  const candidates = forward?.candidates ?? [];
  const selected = candidates.find((c) => c.config.id === selectedId) ?? candidates[0] ?? null;
  const totalSignals = candidates.reduce((s, c) => s + c.metrics.signalsObserved, 0);
  const totalTrades = candidates.reduce((s, c) => s + c.metrics.completedTrades, 0);
  const totalOpen = candidates.reduce((s, c) => s + c.metrics.openPositions, 0);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="Shadow Account"
          value="vibe-forward-shadow"
          meta="Isolated from vibe-paper-default & LIVE"
          tone="info"
        />
        <KpiCard
          label="Signals Observed"
          value={String(totalSignals)}
          meta={`${totalOpen} open positions · ${totalTrades} closed trades`}
          tone="neutral"
        />
        <KpiCard
          label="Watchlist Status"
          value={forward ? (forward.paused ? 'PAUSED' : 'OBSERVING') : '—'}
          meta={forward ? `${candidates.length} frozen configs · ${Math.round(forward.pollIntervalMs / 60_000)}m poll` : undefined}
          tone={forward?.paused ? 'warning' : 'positive'}
        />
        <KpiCard
          label="Last Tick"
          value={forward?.lastTickAt ? new Date(forward.lastTickAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Never'}
          meta="Real Binance closed bars only"
          tone="neutral"
        />
      </div>

      {/* Controls */}
      <Panel className="p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-slate-100">Prospective Forward PAPER Validation (Phase 5)</h3>
            <p className="text-xs text-slate-400">
              Observes 3 frozen Phase 4 candidates forward in time inside an isolated shadow account. No candidate is promoted or traded on <span className="font-mono text-slate-300">vibe-paper-default</span> without full validation and explicit approval.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || loading}
              onClick={() => void handleTick()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1d4ed8] hover:bg-[#2563eb] disabled:opacity-45 text-xs font-medium text-white whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              {busy ? 'Evaluating…' : 'Evaluate Now'}
            </button>
            <button
              type="button"
              disabled={busy || !forward}
              onClick={() => void handleControl()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700/80 bg-[#090e1a] hover:bg-[#141f35] disabled:opacity-45 text-xs font-medium text-slate-200 whitespace-nowrap"
            >
              {forward?.paused ? (
                <>
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                  Resume
                </>
              ) : (
                <>
                  <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                  Pause
                </>
              )}
            </button>
          </div>
        </div>
        {error && <p className="text-xs text-rose-400">{error}</p>}
        {notice && !error && <p className="text-xs text-emerald-400">{notice}</p>}
      </Panel>

      {/* Candidates Table */}
      <Panel className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#090e1a]/70 text-slate-400 border-b border-slate-800/80">
              <tr>
                <th className="px-4 py-2.5 text-left font-medium">Candidate</th>
                <th className="px-3 py-2.5 text-left font-medium">TF / Pol</th>
                <th className="px-3 py-2.5 text-left font-medium">First Obs.</th>
                <th className="px-3 py-2.5 text-right font-medium">Signals</th>
                <th className="px-3 py-2.5 text-right font-medium">Trades</th>
                <th className="px-3 py-2.5 text-right font-medium">Net P&amp;L</th>
                <th className="px-3 py-2.5 text-right font-medium">Exp.</th>
                <th className="px-3 py-2.5 text-right font-medium">DD</th>
                <th className="px-3 py-2.5 text-right font-medium">95% CI</th>
                <th className="px-3 py-2.5 text-left font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
              {candidates.map((c) => {
                const m = c.metrics;
                const active = selected?.config.id === c.config.id;
                return (
                  <tr
                    key={c.config.id}
                    onClick={() => setSelectedId(c.config.id)}
                    className={`cursor-pointer transition-colors ${active ? 'bg-[#182540]/70' : 'hover:bg-[#141f35]/50'}`}
                  >
                    <td className="px-4 py-2.5">
                      <div className="text-slate-100">{c.config.name}</div>
                      <div className="text-[10px] text-slate-500">sha256:{c.config.configHashSha256.slice(0, 10)}</div>
                    </td>
                    <td className="px-3 py-2.5 text-slate-300">
                      {c.config.timeframe} / {c.config.polarity > 0 ? '+1' : '-1'}
                    </td>
                    <td className="px-3 py-2.5 text-slate-400">
                      {c.firstObservationAt ? c.firstObservationAt.slice(0, 10) : 'Pending'}
                    </td>
                    <td className="px-3 py-2.5 text-right text-slate-300">{m.signalsObserved}</td>
                    <td className="px-3 py-2.5 text-right text-slate-300">{m.completedTrades}</td>
                    <td className={`px-3 py-2.5 text-right ${m.netPnlUsd > 0 ? 'text-emerald-400' : m.netPnlUsd < 0 ? 'text-rose-400' : 'text-slate-300'}`}>
                      {fmtUsdSigned(m.netPnlUsd, 2)}
                    </td>
                    <td className="px-3 py-2.5 text-right text-slate-300">
                      {m.netExpectancyUsd !== null ? fmtUsdSigned(m.netExpectancyUsd, 2) : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right text-slate-300">-{m.maxDrawdownPct.toFixed(2)}%</td>
                    <td className="px-3 py-2.5 text-right text-slate-400 whitespace-nowrap">
                      {m.ciLower !== null && m.ciUpper !== null ? `[${m.ciLower.toFixed(2)}, ${m.ciUpper.toFixed(2)}]` : 'n<10'}
                    </td>
                    <td className={`px-3 py-2.5 text-[11px] font-semibold whitespace-nowrap ${statusColor(m.status)}`}>
                      {m.status}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      {/* Control Baselines */}
      <Panel className="p-5 space-y-3">
        <h4 className="text-xs font-semibold text-slate-200">Control Baselines (Same Period, Symbols &amp; Costs)</h4>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {(forward?.baselines ?? []).map((b) => (
            <div key={b.id} className="rounded-lg bg-[#090e1a] border border-slate-800/70 p-3.5 space-y-1">
              <div className="text-xs font-medium text-slate-200">{b.label}</div>
              <div className="flex items-baseline justify-between font-mono tabular-nums">
                <span className="text-sm font-semibold text-slate-100">{fmtUsdPlain(b.equityUsd, 2)}</span>
                <span className={`text-xs ${b.netPnlUsd > 0 ? 'text-emerald-400' : b.netPnlUsd < 0 ? 'text-rose-400' : 'text-slate-400'}`}>
                  {b.returnPct >= 0 ? '+' : ''}{b.returnPct.toFixed(2)}%
                </span>
              </div>
              <div className="text-[11px] text-slate-500">
                DD -{b.maxDrawdownPct.toFixed(2)}% · {b.trades} trades · Costs {fmtUsdPlain(b.costsUsd, 2)}
              </div>
            </div>
          ))}
        </div>
      </Panel>

      {/* Monitoring & Reliability Telemetry */}
      {forward?.monitoring && (
        <Panel className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/70 pb-2.5">
            <div>
              <h4 className="text-xs font-semibold text-slate-200">Monitoring &amp; Reliability Telemetry</h4>
              <p className="text-[11px] text-slate-500">
                Exact-once closed-candle tracking, Binance freshness checks, duplicate guards, and restart recovery events.
              </p>
            </div>
            <span className={`text-[11px] font-mono font-semibold ${forward.monitoring.configHashesValid && forward.monitoring.duplicateProcessingCount === 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {forward.monitoring.configHashesValid ? 'SHA-256 VALID' : 'HASH MISMATCH'} · {forward.monitoring.schedulerActive ? 'SCHEDULER ACTIVE' : 'SCHEDULER PAUSED'}
            </span>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-2.5 text-xs">
            <div className="space-y-0.5">
              <div className="text-[11px] text-slate-500">Last Heartbeat</div>
              <div className="font-mono tabular-nums text-slate-200">{fmtUtcShort(forward.monitoring.lastHeartbeatAt)}</div>
            </div>
            <div className="space-y-0.5">
              <div className="text-[11px] text-slate-500">Last Binance Refresh</div>
              <div className="font-mono tabular-nums text-slate-200">{fmtUtcShort(forward.monitoring.lastDataRefreshAt)}</div>
            </div>
            <div className="space-y-0.5">
              <div className="text-[11px] text-slate-500">Missed / Delayed Bars</div>
              <div className={`font-mono tabular-nums ${forward.monitoring.missedOrDelayedCandleCount > 0 ? 'text-amber-300' : 'text-slate-200'}`}>
                {forward.monitoring.missedOrDelayedCandleCount}
              </div>
            </div>
            <div className="space-y-0.5">
              <div className="text-[11px] text-slate-500">Dup. Processed / Prevented</div>
              <div className={`font-mono tabular-nums ${forward.monitoring.duplicateProcessingCount > 0 ? 'text-rose-400' : 'text-slate-200'}`}>
                {forward.monitoring.duplicateProcessingCount} / {forward.monitoring.duplicatePreventedCount}
              </div>
            </div>
            <div className="space-y-0.5">
              <div className="text-[11px] text-slate-500">Scheduler Errors</div>
              <div className={`font-mono tabular-nums ${forward.monitoring.schedulerErrorCount > 0 ? 'text-amber-300' : 'text-slate-200'}`}>
                {forward.monitoring.schedulerErrorCount}
              </div>
            </div>
            <div className="space-y-0.5">
              <div className="text-[11px] text-slate-500">Restart Recoveries</div>
              <div className="font-mono tabular-nums text-slate-200">{forward.monitoring.recoveryEventCount}</div>
            </div>
            {Object.entries(forward.monitoring.nextExpectedCandleClose).map(([tf, iso]) => (
              <div key={tf} className="space-y-0.5">
                <div className="text-[11px] text-slate-500">Next {tf} Close</div>
                <div className="font-mono tabular-nums text-[#afddff]">{fmtUtcShort(iso)}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 pt-1 border-t border-slate-800/60">
            <div className="lg:col-span-2 overflow-x-auto">
              <table className="w-full text-[11px] font-mono tabular-nums">
                <thead className="text-slate-500 border-b border-slate-800/70">
                  <tr>
                    <th className="py-1.5 text-left font-medium">Symbol</th>
                    <th className="py-1.5 text-left font-medium">TF</th>
                    <th className="py-1.5 text-left font-medium">Last Closed Bar</th>
                    <th className="py-1.5 text-left font-medium">Source</th>
                    <th className="py-1.5 text-right font-medium">Close</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/40">
                  {forward.monitoring.lastProcessedCandle.map((cp) => (
                    <tr key={`${cp.symbol}:${cp.timeframe}`}>
                      <td className="py-1.5 text-slate-200">{cp.symbol}</td>
                      <td className="py-1.5 text-slate-400">{cp.timeframe}</td>
                      <td className="py-1.5 text-slate-300">{fmtUtcShort(new Date(cp.openTime).toISOString())}</td>
                      <td className="py-1.5 text-slate-400">{forward.monitoring?.lastDataSource[`${cp.symbol}:${cp.timeframe}`] ?? 'cached'}</td>
                      <td className="py-1.5 text-right text-slate-300">{cp.closePrice > 0 ? cp.closePrice.toFixed(2) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="space-y-2">
              <div className="text-[11px] font-medium text-slate-400">Signals / Skipped by Candidate</div>
              <div className="divide-y divide-slate-800/50 text-[11px] font-mono tabular-nums">
                {forward.monitoring.candidateCounters.map((cc) => (
                  <div key={cc.candidateId} className="py-1.5 flex justify-between gap-2">
                    <span className="text-slate-300 truncate">{cc.name} ({cc.timeframe})</span>
                    <span className="text-slate-400 whitespace-nowrap">{cc.signalsObserved} sig · {cc.skippedSignals} skip</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </Panel>
      )}

      {/* Selected Candidate Detail */}
      {selected && (
        <Panel className="p-5 space-y-4">
          <div className="border-b border-slate-800/70 pb-3 space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-sm font-semibold font-mono text-slate-100">
                {selected.config.name} ({selected.config.timeframe})
              </h4>
              <span className={`text-xs font-mono font-semibold ${statusColor(selected.metrics.status)}`}>
                {selected.metrics.status}
              </span>
            </div>
            <p className="text-xs text-slate-400">{selected.metrics.statusNote}</p>
            <p className="text-[11px] font-mono text-slate-500 break-all">
              Frozen {selected.config.frozenAt} · Hash {selected.config.configHashSha256.slice(0, 20)}… · {selected.config.description}
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="space-y-1.5 divide-y divide-slate-800/60">
              <div className="py-1 flex justify-between"><span className="text-slate-400">Cash / Equity</span><span className="font-mono tabular-nums text-slate-200">{fmtUsdPlain(selected.metrics.cashBalanceUsd, 2)} / {fmtUsdPlain(selected.metrics.equityUsd, 2)}</span></div>
              <div className="py-1 flex justify-between"><span className="text-slate-400">Win Rate / Profit Factor (n≥10)</span><span className="font-mono tabular-nums text-slate-200">{selected.metrics.winRatePct !== null ? `${selected.metrics.winRatePct.toFixed(1)}%` : 'Suppressed'} / {selected.metrics.profitFactor !== null ? selected.metrics.profitFactor.toFixed(2) : 'Suppressed'}</span></div>
              <div className="py-1 flex justify-between"><span className="text-slate-400">Sharpe / Sortino (n≥10)</span><span className="font-mono tabular-nums text-slate-200">{selected.metrics.sharpeRatio ?? 'Suppressed'} / {selected.metrics.sortinoRatio ?? 'Suppressed'}</span></div>
              <div className="py-1 flex justify-between"><span className="text-slate-400">Signals / Skipped</span><span className="font-mono tabular-nums text-slate-200">{selected.metrics.signalsObserved} / {selected.metrics.skippedSignals}</span></div>
              <div className="py-1 flex justify-between"><span className="text-slate-400">Total Costs / Turnover</span><span className="font-mono tabular-nums text-slate-200">{fmtUsdPlain(selected.metrics.totalCostsUsd, 2)} / {selected.metrics.turnoverX.toFixed(2)}x</span></div>
              <div className="py-1 flex justify-between"><span className="text-slate-400">Cost Sensitivity (1.0x / 1.5x / 2.0x)</span><span className="font-mono tabular-nums text-slate-200">{fmtUsdSigned(selected.metrics.costSensitivity.baseNetPnlUsd, 2)} / {fmtUsdSigned(selected.metrics.costSensitivity.stress15xNetPnlUsd, 2)} / {fmtUsdSigned(selected.metrics.costSensitivity.stress20xNetPnlUsd, 2)}</span></div>
            </div>

            <div className="space-y-2">
              <h5 className="font-semibold text-slate-200">Per-Symbol Forward Breakdown</h5>
              <div className="grid grid-cols-2 gap-2 font-mono tabular-nums text-[11px]">
                {selected.metrics.bySymbol.map((sb) => (
                  <div key={sb.symbol} className="rounded bg-[#090e1a] border border-slate-800/70 px-2.5 py-1.5 flex justify-between">
                    <span className="text-slate-300">{sb.symbol}</span>
                    <span className="text-slate-400">{sb.trades}t · {fmtUsdSigned(sb.netPnlUsd, 2)}</span>
                  </div>
                ))}
              </div>
              {selected.metrics.status === 'VALIDATION COMPLETE' && !selected.userApprovedForMainPaper && (
                <div className="pt-2 space-y-2">
                  <label className="flex items-start gap-2 text-xs text-slate-300">
                    <input type="checkbox" checked={approveCheck} onChange={(e) => setApproveCheck(e.target.checked)} className="mt-0.5" />
                    <span>Approve validated candidate for manual transfer to <span className="font-mono">vibe-paper-default</span>.</span>
                  </label>
                  <button
                    type="button"
                    disabled={busy || !approveCheck}
                    onClick={() => void handleApprove(selected)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-medium text-white"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    Approve for Main PAPER
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="pt-2 border-t border-slate-800/70 space-y-2">
            <h5 className="text-xs font-semibold text-slate-200">Recent Signals &amp; Audit Events</h5>
            {selected.recentSignals.length === 0 ? (
              <p className="text-xs text-slate-500">
                No forward qualifying signals recorded yet since configuration freeze ({selected.config.frozenAt.slice(0, 16).replace('T', ' ')} UTC). New signals record automatically on each closed bar.
              </p>
            ) : (
              <div className="overflow-x-auto max-h-48 overflow-y-auto">
                <table className="w-full text-[11px] font-mono tabular-nums">
                  <thead className="text-slate-400 border-b border-slate-800/70">
                    <tr>
                      <th className="py-1 text-left font-medium">Bar Close (UTC)</th>
                      <th className="py-1 text-left font-medium">Symbol</th>
                      <th className="py-1 text-left font-medium">Action</th>
                      <th className="py-1 text-right font-medium">Signal</th>
                      <th className="py-1 text-right font-medium">Price</th>
                      <th className="py-1 text-left font-medium">Regime</th>
                      <th className="py-1 text-left font-medium">Note</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/40">
                    {selected.recentSignals.map((sg) => (
                      <tr key={sg.id}>
                        <td className="py-1 text-slate-400 whitespace-nowrap">{fmtUtcShort(new Date(sg.barCloseTime ?? sg.barOpenTime).toISOString())}</td>
                        <td className="py-1 text-slate-200">{sg.symbol}</td>
                        <td className="py-1 text-slate-300">{sg.action}</td>
                        <td className="py-1 text-right text-slate-300">{sg.signalValue.toFixed(2)}</td>
                        <td className="py-1 text-right text-slate-300">{sg.marketPrice.toFixed(2)}</td>
                        <td className="py-1 text-slate-400">{sg.trendRegime}</td>
                        <td className="py-1 text-slate-500">{sg.skipReason ?? 'Recorded'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </Panel>
      )}
    </div>
  );
}
