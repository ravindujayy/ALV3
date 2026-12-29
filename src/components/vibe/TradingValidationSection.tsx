import { useState } from 'react';
import {
  runVibeBacktest,
  validateVibeBacktest,
  type ForwardShadowPublicView,
  type Phase4State,
  type VibePaperState,
} from '../../services/vibeClient';
import { Collapsible, EmptyState, Panel, StatusBadge, fmtUsdPlain, fmtUsdSigned } from '../ui';
import { MonteCarloFanChart } from './VibeCharts';

type ValidationSub = 'statistical' | 'backtest' | 'holdout' | 'forward';

export function TradingValidationSection({
  state,
  phase4,
  forwardState,
  onStateChange,
}: {
  state: VibePaperState;
  phase4: Phase4State | null;
  forwardState: ForwardShadowPublicView | null;
  onStateChange: (next: VibePaperState) => void;
}) {
  const [sub, setSub] = useState<ValidationSub>('statistical');
  const [selectedBtId, setSelectedBtId] = useState(state.backtests[0]?.id ?? '');
  const [strategyId, setStrategyId] = useState(state.strategies[0]?.id ?? '');
  const [btLimit, setBtLimit] = useState('500');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selectedBt =
    state.backtests.find((b) => b.id === selectedBtId) ?? state.backtests[0] ?? null;
  const valReport = selectedBt ? state.validations?.[selectedBt.id] ?? null : null;
  const tooFewTrades = Boolean(selectedBt && selectedBt.metrics.totalTrades < 5);

  const handleRunBacktest = async () => {
    if (!strategyId) return;
    setBusy('bt');
    setError(null);
    try {
      const res = await runVibeBacktest({
        strategyId,
        limit: Number(btLimit) || 500,
        includeFunding: true,
      });
      onStateChange(res.state);
      setSelectedBtId(res.result.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Backtest failed.');
    } finally {
      setBusy(null);
    }
  };

  const handleValidate = async () => {
    if (!selectedBt) return;
    setBusy('val');
    setError(null);
    try {
      const res = await validateVibeBacktest(selectedBt.id, {
        nSimulations: 500,
        nBootstrap: 500,
        nWindows: 4,
      });
      onStateChange(res.state);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Validation failed.');
    } finally {
      setBusy(null);
    }
  };

  const tabs: Array<{ id: ValidationSub; label: string }> = [
    { id: 'statistical', label: 'Out-of-Sample Results' },
    { id: 'backtest', label: 'Historical Backtest' },
    { id: 'holdout', label: 'Holdout Results' },
    { id: 'forward', label: 'Forward PAPER Results' },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 overflow-x-auto thin-scrollbar">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSub(t.id)}
              className={`px-3 py-1.5 text-[12px] font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
                sub === t.id
                  ? 'bg-white/[0.08] text-[#eceff4]'
                  : 'text-[#8b95a5] hover:text-[#eceff4]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <span className="text-[11px] text-[#5f6878]">
          Holdout, training, validation, and forward-paper metrics are kept strictly separate.
        </span>
      </div>

      {error && (
        <div className="px-4 py-2.5 rounded-lg bg-[#f87171]/10 border border-[#f87171]/25 text-[12px] text-[#fca5a5]">
          {error}
        </div>
      )}

      {/* Out-of-Sample Results */}
      {sub === 'statistical' && (
        <div className="space-y-4">
          <Panel className="p-4 flex flex-wrap items-center justify-between gap-3 text-[12px]">
            <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[260px]">
              <select
                value={selectedBt?.id ?? ''}
                onChange={(e) => setSelectedBtId(e.target.value)}
                className="flex-1 min-w-[220px] max-w-md bg-[#090b0e] border border-white/[0.1] rounded-md px-3 py-2 text-[#eceff4]"
                aria-label="Select backtest run"
              >
                {state.backtests.length === 0 && (
                  <option value="">No backtest runs available</option>
                )}
                {state.backtests.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.strategyName} · {b.symbol} ({b.interval}) · {b.metrics.totalTrades} trades
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!selectedBt || busy === 'val'}
                onClick={() => void handleValidate()}
                className="px-4 py-2 rounded-md bg-[#2563eb] hover:bg-[#3b82f6] text-white font-semibold disabled:opacity-40 transition-colors whitespace-nowrap"
              >
                {busy === 'val' ? 'Validating…' : 'Run Validation'}
              </button>
            </div>
            <p className="text-[12px] text-[#8b95a5] max-w-xl">
              Evaluates drawdown tail risk, return stability, and window consistency using Monte Carlo, IID bootstrap, moving-block bootstrap, and walk-forward checks.
            </p>
          </Panel>

          {state.backtests.length === 0 ? (
            <Panel className="p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="space-y-1">
                <p className="text-[13px] font-semibold text-[#eceff4]">No backtest to validate yet</p>
                <p className="text-[12px] text-[#8b95a5]">
                  Run a historical backtest on any saved strategy first to unlock statistical robustness checks.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSub('backtest')}
                className="px-3.5 py-2 rounded-md bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.1] text-[12px] font-medium text-[#eceff4] whitespace-nowrap shrink-0"
              >
                Open Historical Backtest
              </button>
            </Panel>
          ) : tooFewTrades && !valReport ? (
            <Panel className="p-4 text-[12px] text-[#fcd34d] bg-[#fbbf24]/[0.06] border-[#fbbf24]/25">
              The selected backtest has only {selectedBt?.metrics.totalTrades ?? 0} trade(s). Statistical bootstrap and walk-forward checks require a larger sample size for meaningful estimates.
            </Panel>
          ) : !valReport ? (
            <Panel>
              <EmptyState
                title="Ready to validate"
                description={`Click Run Validation to evaluate ${selectedBt?.strategyName} (${selectedBt?.metrics.totalTrades} trades).`}
              />
            </Panel>
          ) : (
            <div className="space-y-3">
              {/* Key performance & risk summary shown first */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="bg-[#0f1318] border border-white/[0.08] rounded-lg px-4 py-3">
                  <p className="text-[11px] text-[#8b95a5]">IID Median / p95 DD</p>
                  <p className="font-mono text-[15px] font-semibold text-[#eceff4] mt-1 tabular-nums">
                    {valReport.bootstrapRisk?.ok
                      ? `-${valReport.bootstrapRisk.maxDrawdownPct.p50.toFixed(1)}% / -${valReport.bootstrapRisk.maxDrawdownPct.p95.toFixed(1)}%`
                      : 'Insufficient data'}
                  </p>
                </div>
                <div className="bg-[#0f1318] border border-white/[0.08] rounded-lg px-4 py-3">
                  <p className="text-[11px] text-[#8b95a5]">Block p95 DD</p>
                  <p className="font-mono text-[15px] font-semibold text-[#eceff4] mt-1 tabular-nums">
                    {valReport.blockBootstrapRisk?.ok
                      ? `-${valReport.blockBootstrapRisk.maxDrawdownPct.p95.toFixed(1)}%`
                      : 'Insufficient data'}
                  </p>
                </div>
                <div className="bg-[#0f1318] border border-white/[0.08] rounded-lg px-4 py-3">
                  <p className="text-[11px] text-[#8b95a5]">Walk-Forward Windows</p>
                  <p className="font-mono text-[15px] font-semibold text-[#eceff4] mt-1 tabular-nums">
                    {valReport.walkForward.ok
                      ? `${valReport.walkForward.profitableWindows}/${valReport.walkForward.nWindows} (${valReport.walkForward.consistencyRatePct.toFixed(0)}%)`
                      : 'Insufficient data'}
                  </p>
                </div>
                <div className="bg-[#0f1318] border border-white/[0.08] rounded-lg px-4 py-3">
                  <p className="text-[11px] text-[#8b95a5]">Prob. Sharpe &gt; 0</p>
                  <p className="font-mono text-[15px] font-semibold text-[#34d399] mt-1 tabular-nums">
                    {valReport.bootstrapSharpe.ok
                      ? `${(valReport.bootstrapSharpe.probPositive * 100).toFixed(1)}%`
                      : '—'}
                  </p>
                </div>
              </div>

              {/* Detailed statistical diagnostics inside expandable sections */}
              <Collapsible
                title="IID & Moving-Block Bootstrap Drawdown Risk"
                subtitle="Resampled drawdown distributions, breach probability, and risk of loss"
                defaultOpen={true}
              >
                <div className="p-4 sm:p-5 grid grid-cols-1 md:grid-cols-2 gap-4 text-[12px]">
                  <div className="bg-[#090b0e] border border-white/[0.06] rounded-md p-4 space-y-2">
                    <div className="flex items-baseline justify-between">
                      <h4 className="font-semibold text-[#eceff4]">Bootstrap Drawdown Risk (IID)</h4>
                      {valReport.bootstrapRisk?.ok && (
                        <span className="font-mono text-[11px] text-[#5f6878]">
                          {valReport.bootstrapRisk.simulations} runs
                        </span>
                      )}
                    </div>
                    {valReport.bootstrapRisk?.ok ? (
                      <dl className="space-y-1.5 divide-y divide-white/[0.05]">
                        <div className="pt-1 flex justify-between">
                          <dt className="text-[#8b95a5]">p50 / p90 / p95 Max DD</dt>
                          <dd className="font-mono tabular-nums text-[#eceff4]">
                            -{valReport.bootstrapRisk.maxDrawdownPct.p50.toFixed(1)}% / -
                            {valReport.bootstrapRisk.maxDrawdownPct.p90.toFixed(1)}% / -
                            {valReport.bootstrapRisk.maxDrawdownPct.p95.toFixed(1)}%
                          </dd>
                        </div>
                        <div className="pt-1.5 flex justify-between">
                          <dt className="text-[#8b95a5]">
                            Prob. DD ≥ {valReport.bootstrapRisk.drawdownThresholdPct}%
                          </dt>
                          <dd className="font-mono tabular-nums text-[#fbbf24]">
                            {valReport.bootstrapRisk.probabilityOfDrawdownBreachPct.toFixed(1)}%
                          </dd>
                        </div>
                        <div className="pt-1.5 flex justify-between">
                          <dt className="text-[#8b95a5]">Probability of Loss</dt>
                          <dd className="font-mono tabular-nums text-[#f87171]">
                            {valReport.bootstrapRisk.probabilityOfLossPct.toFixed(1)}%
                          </dd>
                        </div>
                        <div className="pt-1.5 flex justify-between">
                          <dt className="text-[#8b95a5]">Ending Equity (p5 / med / p95)</dt>
                          <dd className="font-mono tabular-nums text-[#eceff4]">
                            {fmtUsdPlain(valReport.bootstrapRisk.endingEquity.p5, 0)} /{' '}
                            {fmtUsdPlain(valReport.bootstrapRisk.endingEquity.median, 0)} /{' '}
                            {fmtUsdPlain(valReport.bootstrapRisk.endingEquity.p95, 0)}
                          </dd>
                        </div>
                      </dl>
                    ) : (
                      <p className="text-[#5f6878]">
                        {valReport.bootstrapRisk?.ok === false
                          ? valReport.bootstrapRisk.error
                          : 'Not yet calculated.'}
                      </p>
                    )}
                  </div>

                  <div className="bg-[#090b0e] border border-white/[0.06] rounded-md p-4 space-y-2">
                    <div className="flex items-baseline justify-between">
                      <h4 className="font-semibold text-[#eceff4]">Moving-Block Drawdown Risk</h4>
                      {valReport.blockBootstrapRisk?.ok && (
                        <span className="font-mono text-[11px] text-[#5f6878]">
                          block {valReport.blockBootstrapRisk.blockLength}
                        </span>
                      )}
                    </div>
                    {valReport.blockBootstrapRisk?.ok ? (
                      <dl className="space-y-1.5 divide-y divide-white/[0.05]">
                        <div className="pt-1 flex justify-between">
                          <dt className="text-[#8b95a5]">p50 / p90 / p95 Max DD</dt>
                          <dd className="font-mono tabular-nums text-[#eceff4]">
                            -{valReport.blockBootstrapRisk.maxDrawdownPct.p50.toFixed(1)}% / -
                            {valReport.blockBootstrapRisk.maxDrawdownPct.p90.toFixed(1)}% / -
                            {valReport.blockBootstrapRisk.maxDrawdownPct.p95.toFixed(1)}%
                          </dd>
                        </div>
                        <div className="pt-1.5 flex justify-between">
                          <dt className="text-[#8b95a5]">
                            Prob. DD ≥ {valReport.blockBootstrapRisk.drawdownThresholdPct}%
                          </dt>
                          <dd className="font-mono tabular-nums text-[#fbbf24]">
                            {valReport.blockBootstrapRisk.probabilityOfDrawdownBreachPct.toFixed(1)}%
                          </dd>
                        </div>
                        <div className="pt-1.5 flex justify-between">
                          <dt className="text-[#8b95a5]">Probability of Loss</dt>
                          <dd className="font-mono tabular-nums text-[#f87171]">
                            {valReport.blockBootstrapRisk.probabilityOfLossPct.toFixed(1)}%
                          </dd>
                        </div>
                        <div className="pt-1.5 flex justify-between">
                          <dt className="text-[#8b95a5]">Ending Equity (p5 / med / p95)</dt>
                          <dd className="font-mono tabular-nums text-[#eceff4]">
                            {fmtUsdPlain(valReport.blockBootstrapRisk.endingEquity.p5, 0)} /{' '}
                            {fmtUsdPlain(valReport.blockBootstrapRisk.endingEquity.median, 0)} /{' '}
                            {fmtUsdPlain(valReport.blockBootstrapRisk.endingEquity.p95, 0)}
                          </dd>
                        </div>
                      </dl>
                    ) : (
                      <p className="text-[#5f6878]">
                        {valReport.blockBootstrapRisk?.ok === false
                          ? valReport.blockBootstrapRisk.error
                          : 'Not yet calculated.'}
                      </p>
                    )}
                  </div>
                </div>
              </Collapsible>

              <Collapsible
                title="Monte Carlo Equity Fan & Sharpe Confidence Interval"
                subtitle="Permutation bands and bootstrap Sharpe ratio bounds"
              >
                <div className="p-4 sm:p-5 grid grid-cols-1 xl:grid-cols-3 gap-4">
                  <div className="xl:col-span-2">
                    {valReport.monteCarlo.ok ? (
                      <MonteCarloFanChart report={valReport.monteCarlo} height={210} />
                    ) : (
                      <p className="text-[12px] text-[#5f6878]">{valReport.monteCarlo.error}</p>
                    )}
                  </div>
                  <div className="text-[12px] space-y-2">
                    <h4 className="font-semibold text-[#eceff4]">Bootstrap Sharpe CI</h4>
                    {valReport.bootstrapSharpe.ok ? (
                      <dl className="divide-y divide-white/[0.05]">
                        <div className="py-1.5 flex justify-between">
                          <dt className="text-[#8b95a5]">Observed</dt>
                          <dd className="font-mono text-[#eceff4]">
                            {valReport.bootstrapSharpe.observedSharpe.toFixed(2)}
                          </dd>
                        </div>
                        <div className="py-1.5 flex justify-between">
                          <dt className="text-[#8b95a5]">
                            {Math.round(valReport.bootstrapSharpe.confidence * 100)}% CI
                          </dt>
                          <dd className="font-mono text-[#eceff4]">
                            [{valReport.bootstrapSharpe.ciLower.toFixed(2)},{' '}
                            {valReport.bootstrapSharpe.ciUpper.toFixed(2)}]
                          </dd>
                        </div>
                        <div className="py-1.5 flex justify-between">
                          <dt className="text-[#8b95a5]">Observations</dt>
                          <dd className="font-mono text-[#8b95a5]">
                            {valReport.bootstrapSharpe.nObservations}
                          </dd>
                        </div>
                        {valReport.monteCarlo.ok && (
                          <div className="py-1.5 flex justify-between">
                            <dt className="text-[#8b95a5]">MC p-value (Sharpe)</dt>
                            <dd className="font-mono text-[#8b95a5]">
                              {valReport.monteCarlo.pValueSharpe.toFixed(3)}
                            </dd>
                          </div>
                        )}
                      </dl>
                    ) : (
                      <p className="text-[#5f6878]">{valReport.bootstrapSharpe.error}</p>
                    )}
                  </div>
                </div>
              </Collapsible>

              <Collapsible
                title="Walk-Forward Window Consistency"
                subtitle="Sequential out-of-sample window performance"
              >
                {valReport.walkForward.ok ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-[13px]">
                      <thead>
                        <tr className="border-b border-white/[0.06] text-[11px] uppercase tracking-[0.04em] text-[#5f6878]">
                          <th className="py-2.5 px-5 text-left font-medium">Window</th>
                          <th className="py-2.5 px-3 text-left font-medium">Period</th>
                          <th className="py-2.5 px-3 text-right font-medium">Return</th>
                          <th className="py-2.5 px-3 text-right font-medium">Sharpe</th>
                          <th className="py-2.5 px-3 text-right font-medium">Max DD</th>
                          <th className="py-2.5 px-5 text-right font-medium">Trades / Win %</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05]">
                        {valReport.walkForward.windows.map((w) => (
                          <tr key={w.window}>
                            <td className="py-2.5 px-5 font-mono text-[#eceff4]">#{w.window}</td>
                            <td className="py-2.5 px-3 font-mono text-[12px] text-[#8b95a5]">
                              {new Date(w.startTime).toLocaleDateString()} →{' '}
                              {new Date(w.endTime).toLocaleDateString()}
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-mono tabular-nums ${
                                w.returnPct >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'
                              }`}
                            >
                              {w.returnPct >= 0 ? '+' : ''}
                              {w.returnPct.toFixed(2)}%
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#eceff4]">
                              {w.sharpe.toFixed(2)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#8b95a5]">
                              -{w.maxDdPct.toFixed(2)}%
                            </td>
                            <td className="py-2.5 px-5 text-right font-mono tabular-nums text-[#8b95a5]">
                              {w.trades} · {w.winRatePct.toFixed(0)}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="p-4 text-[12px] text-[#5f6878]">{valReport.walkForward.error}</p>
                )}
              </Collapsible>
            </div>
          )}
        </div>
      )}

      {/* Historical Backtest */}
      {sub === 'backtest' && (
        <div className="space-y-4">
          <Panel className="p-4 flex flex-wrap items-end gap-3 text-[12px]">
            <label className="min-w-[200px] flex-1 max-w-sm space-y-1">
              <span className="text-[#8b95a5]">Strategy</span>
              <select
                value={strategyId}
                onChange={(e) => setStrategyId(e.target.value)}
                className="w-full bg-[#090b0e] border border-white/[0.1] rounded-md px-3 py-2 text-[#eceff4]"
              >
                {state.strategies.length === 0 && (
                  <option value="">No saved strategies</option>
                )}
                {state.strategies.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.config.name} ({st.config.symbol} · {st.config.timeframe})
                  </option>
                ))}
              </select>
            </label>
            <label className="w-28 space-y-1">
              <span className="text-[#8b95a5]">Candles</span>
              <input
                type="number"
                min={100}
                max={1500}
                value={btLimit}
                onChange={(e) => setBtLimit(e.target.value)}
                className="w-full bg-[#090b0e] border border-white/[0.1] rounded-md px-3 py-2 font-mono text-[#eceff4]"
              />
            </label>
            <button
              type="button"
              disabled={!strategyId || busy === 'bt'}
              onClick={() => void handleRunBacktest()}
              className="px-4 py-2 rounded-md bg-[#2563eb] hover:bg-[#3b82f6] text-white font-semibold disabled:opacity-40 transition-colors whitespace-nowrap"
            >
              {busy === 'bt' ? 'Running…' : 'Run Backtest'}
            </button>
          </Panel>

          <Panel className="overflow-hidden">
            {state.backtests.length === 0 ? (
              <EmptyState
                title="No historical backtests recorded"
                description="Select a saved strategy to evaluate historical net P&L after fees, slippage, and funding costs."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="border-b border-white/[0.06] text-[11px] uppercase tracking-[0.04em] text-[#5f6878]">
                      <th className="py-2.5 px-5 text-left font-medium">Strategy</th>
                      <th className="py-2.5 px-3 text-left font-medium">Market / TF</th>
                      <th className="py-2.5 px-3 text-right font-medium">Net P&amp;L</th>
                      <th className="py-2.5 px-3 text-right font-medium">Costs</th>
                      <th className="py-2.5 px-3 text-right font-medium">Max DD</th>
                      <th className="py-2.5 px-3 text-right font-medium">Win %</th>
                      <th className="py-2.5 px-5 text-right font-medium">Trades</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {state.backtests.map((b) => (
                      <tr key={b.id} className="hover:bg-white/[0.02]">
                        <td className="py-2.5 px-5 font-medium text-[#eceff4]">{b.strategyName}</td>
                        <td className="py-2.5 px-3 font-mono text-[12px] text-[#8b95a5]">
                          {b.symbol} · {b.interval}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums ${
                            b.metrics.netProfitUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'
                          }`}
                        >
                          {fmtUsdSigned(b.metrics.netProfitUsd, 2)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#8b95a5]">
                          {fmtUsdPlain(b.metrics.totalCostsUsd, 2)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#8b95a5]">
                          -{b.metrics.maxDrawdownPct.toFixed(2)}%
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#eceff4]">
                          {b.metrics.winRatePct.toFixed(1)}%
                        </td>
                        <td className="py-2.5 px-5 text-right font-mono tabular-nums text-[#8b95a5]">
                          {b.metrics.totalTrades}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </div>
      )}

      {/* Holdout Results (strictly isolated) */}
      {sub === 'holdout' && (
        <Panel className="overflow-hidden">
          <div className="px-4 sm:px-5 py-3 border-b border-white/[0.08]">
            <h3 className="text-[14px] font-semibold text-[#eceff4]">Quarantined Holdout Results</h3>
            <p className="text-[12px] text-[#8b95a5] mt-0.5">
              Holdout windows are isolated from training and parameter search.
            </p>
          </div>
          {!phase4 || phase4.results.length === 0 ? (
            <EmptyState
              title="No holdout evaluations recorded"
              description="Run Deep Research Phase 4 in Research Lab Technical Details to evaluate strategies on quarantined holdout data."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-white/[0.06] text-[11px] uppercase tracking-[0.04em] text-[#5f6878]">
                    <th className="py-2.5 px-5 text-left font-medium">Strategy</th>
                    <th className="py-2.5 px-3 text-left font-medium">TF</th>
                    <th className="py-2.5 px-3 text-left font-medium">Status</th>
                    <th className="py-2.5 px-3 text-right font-medium">Holdout P&amp;L</th>
                    <th className="py-2.5 px-3 text-right font-medium">Holdout DD</th>
                    <th className="py-2.5 px-3 text-right font-medium">Sharpe</th>
                    <th className="py-2.5 px-5 text-right font-medium">q-value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {phase4.results.map((r) => (
                    <tr key={r.id} className="hover:bg-white/[0.02]">
                      <td className="py-2.5 px-5 font-medium text-[#eceff4]">{r.name}</td>
                      <td className="py-2.5 px-3 font-mono text-[12px] text-[#8b95a5]">
                        {r.timeframe}
                      </td>
                      <td className="py-2.5 px-3">
                        <StatusBadge
                          label={r.validationStatus}
                          tone={
                            r.validationStatus === 'PASSED'
                              ? 'positive'
                              : r.validationStatus === 'REJECTED'
                                ? 'negative'
                                : 'neutral'
                          }
                        />
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums ${
                          r.holdoutNetPnlUsd >= 0 ? 'text-[#eceff4]' : 'text-[#f87171]'
                        }`}
                      >
                        {fmtUsdSigned(r.holdoutNetPnlUsd, 2)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#8b95a5]">
                        -{r.holdoutMaxDdPct.toFixed(2)}%
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#eceff4]">
                        {r.holdoutSharpe.toFixed(2)}
                      </td>
                      <td className="py-2.5 px-5 text-right font-mono tabular-nums text-[#8b95a5]">
                        {r.bhAdjustedQValue.toFixed(3)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      {/* Forward PAPER Results */}
      {sub === 'forward' && (
        <Panel className="overflow-hidden">
          <div className="px-4 sm:px-5 py-3 border-b border-white/[0.08]">
            <h3 className="text-[14px] font-semibold text-[#eceff4]">Forward PAPER Results</h3>
            <p className="text-[12px] text-[#8b95a5] mt-0.5">
              Live forward-shadow observations recorded on real closed candles with frozen configurations.
            </p>
          </div>
          {!forwardState || forwardState.candidates.length === 0 ? (
            <EmptyState
              title="No forward-shadow candidates active"
              description="Forward observations appear here once Phase 5 candidates are initialized."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-white/[0.06] text-[11px] uppercase tracking-[0.04em] text-[#5f6878]">
                    <th className="py-2.5 px-5 text-left font-medium">Candidate</th>
                    <th className="py-2.5 px-3 text-left font-medium">Status</th>
                    <th className="py-2.5 px-3 text-right font-medium">Trades</th>
                    <th className="py-2.5 px-3 text-right font-medium">Net P&amp;L</th>
                    <th className="py-2.5 px-3 text-right font-medium">Max DD</th>
                    <th className="py-2.5 px-5 text-right font-medium">Costs</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {forwardState.candidates.map((c) => (
                    <tr key={c.config.id} className="hover:bg-white/[0.02]">
                      <td className="py-2.5 px-5">
                        <p className="font-medium text-[#eceff4]">{c.config.name}</p>
                        <p className="text-[11px] font-mono text-[#5f6878]">
                          {c.config.timeframe} · {c.metrics.signalsObserved} signals
                        </p>
                      </td>
                      <td className="py-2.5 px-3">
                        <StatusBadge
                          label={c.metrics.status}
                          tone={
                            c.metrics.status === 'VALIDATION COMPLETE'
                              ? 'positive'
                              : c.metrics.status === 'REJECTED' ||
                                  c.metrics.status === 'UNDERPERFORMING'
                                ? 'negative'
                                : 'neutral'
                          }
                        />
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#eceff4]">
                        {c.metrics.completedTrades}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums ${
                          c.metrics.netPnlUsd >= 0 ? 'text-[#eceff4]' : 'text-[#f87171]'
                        }`}
                      >
                        {fmtUsdSigned(c.metrics.netPnlUsd, 2)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#8b95a5]">
                        -{c.metrics.maxDrawdownPct.toFixed(2)}%
                      </td>
                      <td className="py-2.5 px-5 text-right font-mono tabular-nums text-[#8b95a5]">
                        {fmtUsdPlain(c.metrics.totalCostsUsd, 2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}
    </div>
  );
}
