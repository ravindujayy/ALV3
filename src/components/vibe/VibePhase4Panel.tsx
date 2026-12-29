import { useCallback, useEffect, useState } from 'react';
import { Play, RefreshCw } from 'lucide-react';
import type { MarketInterval } from '../../aiTypes';
import {
  fetchPhase4State,
  runPhase4Research,
  syncPhase4DeepHistory,
  type HistoricalDatasetMeta,
  type Phase4State,
  type Phase4StrategyResult,
} from '../../services/vibeClient';
import { fmtUsdPlain, fmtUsdSigned, KpiCard, Panel } from '../ui';

const PHASE4_TFS: MarketInterval[] = ['1d', '4h', '1h', '15m'];

export function VibePhase4Panel() {
  const [phase4, setPhase4] = useState<Phase4State | null>(null);
  const [datasets, setDatasets] = useState<Array<HistoricalDatasetMeta & { spanDays?: number; retriesUsed?: number }>>([]);
  const [timeframe, setTimeframe] = useState<MarketInterval>('4h');
  const [kindFilter, setKindFilter] = useState<'ALL' | 'FACTOR' | 'COMBINATION'>('ALL');
  const [selected, setSelected] = useState<Phase4StrategyResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchPhase4State();
      setPhase4(res.phase4);
      setDatasets(res.cachedDatasets.length > 0 ? res.cachedDatasets : res.phase4.datasets);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Phase 4 state.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRun = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await runPhase4Research({ timeframe });
      setPhase4(res.phase4);
      setDatasets(res.cachedDatasets);
      const r = res.phase4.runs[0];
      if (r) {
        setNotice(
          `Completed ${r.timeframe} deep research (${r.factorsTested} factors + ${r.combosTested} combinations = ${r.totalHypotheses} hypotheses): ${r.passedCount} passed, ${r.rejectedCount} rejected, ${r.insufficientDataCount} insufficient data.`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Phase 4 deep research run failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeepSync = async () => {
    setSyncing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await syncPhase4DeepHistory({ timeframes: [timeframe] });
      setDatasets(res.datasets);
      setNotice(`Deep-synced ${timeframe} Binance history across BTC/ETH/BNB/SOL.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Deep sync failed.');
    } finally {
      setSyncing(false);
    }
  };

  const results = (phase4?.results ?? []).filter((r) => kindFilter === 'ALL' || r.kind === kindFilter);
  const latestRun = phase4?.runs[0] ?? null;
  const passed = phase4?.results.filter((r) => r.validationStatus === 'PASSED').length ?? 0;
  const rejected = phase4?.results.filter((r) => r.validationStatus === 'REJECTED').length ?? 0;
  const insuff = phase4?.results.filter((r) => r.validationStatus === 'INSUFFICIENT_DATA').length ?? 0;
  const combosCount = phase4?.results.filter((r) => r.kind === 'COMBINATION').length ?? 0;
  const factorsCount = phase4?.results.filter((r) => r.kind === 'FACTOR').length ?? 0;
  const corr = phase4?.correlationMatrix ?? null;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="Hypotheses Evaluated"
          value={phase4 ? String(phase4.results.length) : '0'}
          meta={`${factorsCount} factors · ${combosCount} nested combos`}
          tone="info"
        />
        <KpiCard
          label="Validation Outcomes"
          value={`${passed} / ${rejected}`}
          meta={`${insuff} insufficient data · strict BH-FDR`}
          tone={passed > 0 ? 'positive' : 'neutral'}
        />
        <KpiCard
          label="Cached Datasets"
          value={String(datasets.length)}
          meta="Real Binance paginated OHLCV"
          tone="neutral"
        />
        <KpiCard
          label="Quarantined Ranges"
          value={String(phase4?.holdoutRegistry.consumedRanges.length ?? 1)}
          meta={`${phase4?.holdoutRegistry.frozenHoldouts.length ?? 0} frozen holdouts active`}
          tone="warning"
        />
      </div>

      {/* Controls */}
      <Panel className="p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-slate-100">Deep Historical Research &amp; Nested Combinations</h3>
            <p className="text-xs text-slate-400">
              Evaluates 72 verified executable formulas + nested multi-factor ensembles under 7 causal regimes, quarantined Phase 3 holdout protection, combined BH-FDR correction, and 1.0x / 1.5x / 2.0x cost stress tests.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Phase 4 timeframe"
              value={timeframe}
              onChange={(e) => setTimeframe(e.target.value as MarketInterval)}
              className="rounded-lg bg-[#090e1a] border border-slate-700/80 px-2.5 py-2 text-xs font-mono text-slate-100"
            >
              {PHASE4_TFS.map((tf) => (
                <option key={tf} value={tf}>
                  {tf}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={syncing || busy}
              onClick={() => void handleDeepSync()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700/80 bg-[#090e1a] hover:bg-[#141f35] disabled:opacity-45 text-xs font-medium text-slate-200 whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              {syncing ? 'Syncing…' : 'Deep Sync'}
            </button>
            <button
              type="button"
              disabled={busy || loading}
              onClick={() => void handleRun()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1d4ed8] hover:bg-[#2563eb] disabled:opacity-45 text-xs font-medium text-white whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              {busy ? 'Running Phase 4…' : 'Run Deep Research'}
            </button>
          </div>
        </div>
        {latestRun && (
          <div className="text-[11px] font-mono text-slate-400 border-t border-slate-800/70 pt-2">
            Latest: {latestRun.id} · {latestRun.timeframe} · {latestRun.totalUsableBarsPerSymbol} usable bars/sym ·{' '}
            {latestRun.quarantinedBarsPerSymbol} quarantined · {(latestRun.durationMs / 1000).toFixed(1)}s
            {latestRun.holdoutStartIso ? ` · Holdout ${latestRun.holdoutStartIso.slice(0, 10)} → ${latestRun.holdoutEndIso?.slice(0, 10)}` : ''}
          </div>
        )}
        {error && <p className="text-xs text-rose-400">{error}</p>}
        {notice && !error && <p className="text-xs text-emerald-400">{notice}</p>}
      </Panel>

      {/* Research Comparison Table */}
      <Panel className="overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-400">Compare:</span>
            {(['ALL', 'FACTOR', 'COMBINATION'] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setKindFilter(k)}
                className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                  kindFilter === k ? 'bg-[#182540] text-[#afddff]' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {k === 'ALL' ? 'All' : k === 'FACTOR' ? 'Factors' : 'Combinations'}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-slate-500">Click row for 7-regime breakdown &amp; stress tests</span>
        </div>

        {results.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-400">
            {loading ? 'Loading Phase 4 research…' : 'No deep research results yet. Click Run Deep Research above.'}
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[460px] overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#090e1a] text-slate-400 sticky top-0 border-b border-slate-800/80">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Strategy</th>
                  <th className="px-2 py-2 text-left font-medium">Type</th>
                  <th className="px-2 py-2 text-left font-medium">TF</th>
                  <th className="px-2 py-2 text-right font-medium">OOS Trades</th>
                  <th className="px-2 py-2 text-right font-medium">OOS Exp.</th>
                  <th className="px-2 py-2 text-right font-medium">Holdout Exp.</th>
                  <th className="px-2 py-2 text-right font-medium">Sharpe</th>
                  <th className="px-2 py-2 text-right font-medium">Max DD</th>
                  <th className="px-2 py-2 text-right font-medium">95% CI</th>
                  <th className="px-2 py-2 text-right font-medium">BH q</th>
                  <th className="px-2 py-2 text-right font-medium">Regimes+</th>
                  <th className="px-2 py-2 text-right font-medium">1.5x Stress</th>
                  <th className="px-3 py-2 text-left font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/50 font-mono tabular-nums">
                {results.slice(0, 60).map((r) => {
                  const s15 = r.costStress.find((s) => s.level === 'STRESS_1_5X');
                  return (
                    <tr
                      key={r.id}
                      onClick={() => setSelected(selected?.id === r.id ? null : r)}
                      className={`cursor-pointer transition-colors ${
                        selected?.id === r.id ? 'bg-[#182540]/70' : 'hover:bg-[#141f35]/50'
                      }`}
                    >
                      <td className="px-3 py-2">
                        <div className="text-slate-100">{r.name}</div>
                        <div className="text-[10px] text-slate-500">
                          {r.sourceLibrary} · p={r.paramCount} (-{r.complexityPenalty.toFixed(1)})
                        </div>
                      </td>
                      <td className="px-2 py-2 text-[11px] text-slate-400">{r.kind === 'COMBINATION' ? 'COMBO' : 'FACTOR'}</td>
                      <td className="px-2 py-2 text-slate-300">{r.timeframe}</td>
                      <td className="px-2 py-2 text-right text-slate-300">{r.combinedOosTrades}</td>
                      <td className={`px-2 py-2 text-right ${r.combinedOosExpectancyUsd > 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {fmtUsdSigned(r.combinedOosExpectancyUsd, 2)}
                      </td>
                      <td className={`px-2 py-2 text-right ${r.holdoutExpectancyUsd > 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {fmtUsdSigned(r.holdoutExpectancyUsd, 2)}
                      </td>
                      <td className="px-2 py-2 text-right text-slate-300">{r.combinedOosSharpe.toFixed(2)}</td>
                      <td className="px-2 py-2 text-right text-slate-300">-{r.combinedOosMaxDdPct.toFixed(1)}%</td>
                      <td className="px-2 py-2 text-right text-slate-400 whitespace-nowrap">
                        {r.bootstrapCiLower !== null && r.bootstrapCiUpper !== null
                          ? `[${r.bootstrapCiLower.toFixed(2)}, ${r.bootstrapCiUpper.toFixed(2)}]`
                          : '—'}
                      </td>
                      <td className="px-2 py-2 text-right text-slate-300">{r.bhAdjustedQValue.toFixed(3)}</td>
                      <td className="px-2 py-2 text-right text-slate-300">{r.positiveTrendRegimes}/5</td>
                      <td className={`px-2 py-2 text-right ${s15?.survives ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {s15 ? fmtUsdSigned(s15.netExpectancyUsd, 2) : '—'}
                      </td>
                      <td
                        className={`px-3 py-2 text-[11px] font-semibold ${
                          r.validationStatus === 'PASSED'
                            ? 'text-emerald-400'
                            : r.validationStatus === 'REJECTED'
                              ? 'text-rose-400'
                              : 'text-amber-300'
                        }`}
                      >
                        {r.validationStatus === 'INSUFFICIENT_DATA' ? 'INSUFFICIENT' : r.validationStatus}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Selected Strategy 7-Regime & Stress Detail */}
      {selected && (
        <Panel className="p-5 space-y-4">
          <div className="border-b border-slate-800/70 pb-3">
            <h4 className="text-sm font-semibold font-mono text-slate-100">
              {selected.name} ({selected.timeframe}) · {selected.validationStatus}
            </h4>
            <p className="text-xs text-slate-400 mt-0.5">{selected.description}</p>
            {selected.rejectionReasons.length > 0 && (
              <ul className="mt-2 list-disc pl-4 space-y-0.5 text-xs text-rose-300">
                {selected.rejectionReasons.map((msg, i) => (
                  <li key={i}>{msg}</li>
                ))}
              </ul>
            )}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="space-y-2">
              <h5 className="text-xs font-semibold text-slate-200">7-Regime Performance Breakdown</h5>
              <table className="w-full text-xs font-mono tabular-nums">
                <thead className="text-slate-400 border-b border-slate-800/70">
                  <tr>
                    <th className="py-1 text-left font-medium">Regime</th>
                    <th className="py-1 text-right font-medium">Trades</th>
                    <th className="py-1 text-right font-medium">Win %</th>
                    <th className="py-1 text-right font-medium">Exp.</th>
                    <th className="py-1 text-right font-medium">Net P&amp;L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/50">
                  {selected.regimeBreakdown.map((rb) => (
                    <tr key={rb.regime}>
                      <td className="py-1.5 text-slate-200 text-[11px]">{rb.regime}</td>
                      <td className="py-1.5 text-right text-slate-300">{rb.trades}</td>
                      <td className="py-1.5 text-right text-slate-300">{rb.winRatePct.toFixed(1)}%</td>
                      <td className={`py-1.5 text-right ${rb.netExpectancyUsd > 0 ? 'text-emerald-400' : rb.netExpectancyUsd < 0 ? 'text-rose-400' : 'text-slate-400'}`}>
                        {fmtUsdSigned(rb.netExpectancyUsd, 2)}
                      </td>
                      <td className={`py-1.5 text-right ${rb.netPnlUsd > 0 ? 'text-emerald-400' : rb.netPnlUsd < 0 ? 'text-rose-400' : 'text-slate-400'}`}>
                        {fmtUsdSigned(rb.netPnlUsd, 2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="space-y-2">
              <h5 className="text-xs font-semibold text-slate-200">Transaction-Cost Stress Sensitivity</h5>
              <table className="w-full text-xs font-mono tabular-nums">
                <thead className="text-slate-400 border-b border-slate-800/70">
                  <tr>
                    <th className="py-1 text-left font-medium">Level</th>
                    <th className="py-1 text-right font-medium">Trades</th>
                    <th className="py-1 text-right font-medium">Costs</th>
                    <th className="py-1 text-right font-medium">Exp.</th>
                    <th className="py-1 text-right font-medium">Net P&amp;L</th>
                    <th className="py-1 text-right font-medium">DD</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/50">
                  {selected.costStress.map((cs) => (
                    <tr key={cs.level}>
                      <td className="py-1.5 text-slate-200">{cs.level}</td>
                      <td className="py-1.5 text-right text-slate-300">{cs.trades}</td>
                      <td className="py-1.5 text-right text-slate-400">{fmtUsdPlain(cs.totalCostsUsd, 2)}</td>
                      <td className={`py-1.5 text-right ${cs.netExpectancyUsd > 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {fmtUsdSigned(cs.netExpectancyUsd, 2)}
                      </td>
                      <td className={`py-1.5 text-right ${cs.netPnlUsd > 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {fmtUsdSigned(cs.netPnlUsd, 2)}
                      </td>
                      <td className="py-1.5 text-right text-slate-300">-{cs.maxDrawdownPct.toFixed(1)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </Panel>
      )}

      {/* Factor Correlation Matrix */}
      {corr && corr.factorIds.length > 1 && (
        <Panel className="p-5 space-y-3 overflow-x-auto">
          <h4 className="text-xs font-semibold text-slate-200">Top Factor Pairwise Correlation Matrix</h4>
          <table className="w-full text-[11px] font-mono tabular-nums">
            <thead>
              <tr>
                <th className="py-1 px-2 text-left text-slate-400 font-medium">Factor</th>
                {corr.factorIds.map((id) => (
                  <th key={id} className="py-1 px-1.5 text-right text-slate-400 font-medium">
                    {id.replace('alpha101_', 'a').replace('gtja191_', 'g').replace('qlib158_', 'q_').replace('academic_', 'ac_')}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/40">
              {corr.factorIds.map((id, i) => (
                <tr key={id}>
                  <td className="py-1 px-2 text-slate-300 whitespace-nowrap">{id}</td>
                  {corr.values[i].map((v, j) => (
                    <td
                      key={j}
                      className={`py-1 px-1.5 text-right ${
                        i === j
                          ? 'text-slate-500'
                          : Math.abs(v) >= 0.7
                            ? 'text-amber-300'
                            : v >= 0.3
                              ? 'text-[#afddff]'
                              : v <= -0.3
                                ? 'text-rose-300'
                                : 'text-slate-400'
                      }`}
                    >
                      {v.toFixed(2)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}

      {/* Holdout Freeze Registry & Deep Historical Coverage */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel className="p-5 space-y-3">
          <h4 className="text-xs font-semibold text-slate-200">Holdout Freeze &amp; Consumed Ranges</h4>
          <div className="space-y-2 text-xs">
            {(phase4?.holdoutRegistry.consumedRanges ?? []).map((c) => (
              <div key={c.id} className="rounded-lg bg-[#090e1a] border border-amber-500/30 p-2.5 space-y-0.5">
                <div className="font-mono text-amber-300 font-semibold">{c.label}</div>
                <div className="font-mono text-[11px] text-slate-400">
                  {c.timeframe} · {c.startIso.slice(0, 10)} → {c.endIso.slice(0, 10)}
                </div>
                <div className="text-[11px] text-slate-400">{c.reason}</div>
              </div>
            ))}
            {(phase4?.holdoutRegistry.frozenHoldouts ?? []).map((h) => (
              <div key={h.id} className="rounded-lg bg-[#090e1a] border border-slate-800/70 p-2.5 space-y-0.5">
                <div className="font-mono text-[#afddff]">{h.id} · {h.status}</div>
                <div className="font-mono text-[11px] text-slate-400">
                  {h.timeframe} · {h.startIso.slice(0, 10)} → {h.endIso.slice(0, 10)} · evals: {h.evaluationCount}
                </div>
              </div>
            ))}
          </div>
        </Panel>

        <Panel className="p-5 space-y-3 overflow-x-auto">
          <h4 className="text-xs font-semibold text-slate-200">Validation Run History</h4>
          {(phase4?.runs ?? []).length === 0 ? (
            <p className="text-xs text-slate-500">No Phase 4 runs recorded yet.</p>
          ) : (
            <table className="w-full text-[11px] font-mono tabular-nums">
              <thead className="text-slate-400 border-b border-slate-800/70">
                <tr>
                  <th className="py-1 text-left font-medium">Run</th>
                  <th className="py-1 text-left font-medium">TF</th>
                  <th className="py-1 text-right font-medium">Bars</th>
                  <th className="py-1 text-right font-medium">Tests</th>
                  <th className="py-1 text-right font-medium">Pass/Rej</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/40">
                {(phase4?.runs ?? []).slice(0, 12).map((r) => (
                  <tr key={r.id}>
                    <td className="py-1 text-slate-300">{r.id}</td>
                    <td className="py-1 text-slate-300">{r.timeframe}</td>
                    <td className="py-1 text-right text-slate-300">{r.totalUsableBarsPerSymbol}</td>
                    <td className="py-1 text-right text-slate-300">{r.totalHypotheses}</td>
                    <td className="py-1 text-right text-slate-300">
                      {r.passedCount}/{r.rejectedCount}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      </div>
    </div>
  );
}
