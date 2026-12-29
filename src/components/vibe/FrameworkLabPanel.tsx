import { useState } from 'react';
import { Lock } from 'lucide-react';
import type {
  DiscoveryState,
  ForwardShadowPublicView,
  Phase4State,
  VibeRepoStatus,
} from '../../services/vibeClient';
import { EmptyState, Panel, StatusBadge, fmtUsdPlain, fmtUsdSigned } from '../ui';

type LabStage = 'sources' | 'reproducibility' | 'replay';

export function FrameworkLabPanel({
  vibeStatus,
  discovery,
  phase4,
  forwardState,
}: {
  vibeStatus: VibeRepoStatus | null;
  discovery: DiscoveryState | null;
  phase4: Phase4State | null;
  forwardState: ForwardShadowPublicView | null;
}) {
  const [stage, setStage] = useState<LabStage>('sources');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const stageTabs: Array<{ id: LabStage; label: string }> = [
    { id: 'sources', label: '1. Research Sources' },
    { id: 'reproducibility', label: '2. Reproducibility' },
    { id: 'replay', label: '3. Independent Replay' },
  ];

  const phase4Results = phase4?.results ?? [];
  const selectedResult =
    phase4Results.find((r) => r.id === selectedId) ?? phase4Results[0] ?? null;

  const lastRun = phase4?.runs?.[0] ?? null;
  const frozenHoldouts = phase4?.holdoutRegistry.frozenHoldouts ?? [];
  const consumedRanges = phase4?.holdoutRegistry.consumedRanges ?? [];
  const forwardCandidates = forwardState?.candidates ?? [];
  const configHashesValid = forwardState?.monitoring?.configHashesValid ?? null;

  return (
    <Panel className="overflow-hidden">
      <div className="px-4 sm:px-5 py-4 border-b border-white/[0.08] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h3 className="text-[14px] font-semibold text-[#eceff4]">Framework Lab</h3>
          <p className="text-[12px] text-[#8b95a5] mt-0.5">
            Verify research sources, snapshot reproducibility, and quarantined split results. Read-only — no promotion or execution controls.
          </p>
        </div>
        <div className="flex items-center gap-1 overflow-x-auto thin-scrollbar">
          {stageTabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setStage(t.id)}
              className={`px-3 py-1.5 text-[12px] font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
                stage === t.id
                  ? 'bg-white/[0.08] text-[#eceff4]'
                  : 'text-[#8b95a5] hover:text-[#eceff4]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Stage 1: Research Sources */}
      {stage === 'sources' && (
        <div className="p-4 sm:p-5 space-y-4">
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-white/[0.06] text-[11px] uppercase tracking-[0.04em] text-[#5f6878]">
                  <th className="py-2 pr-4 text-left font-medium">Source</th>
                  <th className="py-2 px-3 text-left font-medium">Status</th>
                  <th className="py-2 px-3 text-right font-medium">Catalog</th>
                  <th className="py-2 pl-3 text-left font-medium">Coverage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                <tr>
                  <td className="py-3 pr-4 font-medium text-[#eceff4]">Vibe-Trading</td>
                  <td className="py-3 px-3">
                    <StatusBadge
                      label={vibeStatus?.repoInstalled ? `INSTALLED (${vibeStatus.version})` : 'UNAVAILABLE'}
                      tone={vibeStatus?.repoInstalled ? 'positive' : 'negative'}
                    />
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-[#eceff4]">
                    {vibeStatus ? `${vibeStatus.totalAlphas} alphas` : '—'}
                  </td>
                  <td className="py-3 pl-3 text-[#8b95a5] text-[12px]">
                    {discovery
                      ? `${discovery.catalogCoverage.executableCount} executable · ${discovery.catalogCoverage.missingInputCount} missing inputs · ${discovery.catalogCoverage.crossSectionalCount} cross-sectional`
                      : 'Active research backend'}
                  </td>
                </tr>
                <tr>
                  <td className="py-3 pr-4 font-medium text-[#eceff4]">TradingAgents</td>
                  <td className="py-3 px-3">
                    <StatusBadge label="NOT INSTALLED" tone="neutral" />
                  </td>
                  <td className="py-3 px-3 text-right font-mono text-[#5f6878]">—</td>
                  <td className="py-3 pl-3 text-[#5f6878] text-[12px]">
                    No runtime adapter configured in this workspace.
                  </td>
                </tr>
                <tr>
                  <td className="py-3 pr-4 font-medium text-[#eceff4]">AutoHedge</td>
                  <td className="py-3 px-3">
                    <StatusBadge label="NOT INSTALLED" tone="neutral" />
                  </td>
                  <td className="py-3 px-3 text-right font-mono text-[#5f6878]">—</td>
                  <td className="py-3 pl-3 text-[#5f6878] text-[12px]">
                    No runtime adapter configured in this workspace.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="text-[12px] text-[#5f6878]">
            Proposal generation and execution are isolated from this panel. All sources listed reflect verified backend state only.
          </p>
        </div>
      )}

      {/* Stage 2: Reproducibility */}
      {stage === 'reproducibility' && (
        <div className="p-4 sm:p-5 space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-[12px]">
            <div className="bg-[#090b0e] border border-white/[0.06] rounded-md p-3.5">
              <p className="text-[#8b95a5]">Frozen Config Hashes</p>
              <p className="font-mono text-[15px] font-semibold mt-1 text-[#eceff4]">
                {configHashesValid === true
                  ? 'Verified'
                  : configHashesValid === false
                    ? 'Mismatch'
                    : 'Not active'}
              </p>
              <p className="text-[11px] text-[#5f6878] mt-1">
                {forwardCandidates.length} frozen forward configs
              </p>
            </div>
            <div className="bg-[#090b0e] border border-white/[0.06] rounded-md p-3.5">
              <p className="text-[#8b95a5]">Cached Datasets</p>
              <p className="font-mono tabular-nums text-[15px] font-semibold mt-1 text-[#eceff4]">
                {phase4?.datasets.length ?? discovery?.datasets.length ?? 0}
              </p>
              <p className="text-[11px] text-[#5f6878] mt-1">
                Verified monotonic OHLCV series
              </p>
            </div>
            <div className="bg-[#090b0e] border border-white/[0.06] rounded-md p-3.5">
              <p className="text-[#8b95a5]">Frozen Holdouts</p>
              <p className="font-mono tabular-nums text-[15px] font-semibold mt-1 text-[#eceff4]">
                {frozenHoldouts.length}
              </p>
              <p className="text-[11px] text-[#5f6878] mt-1">
                Quarantined evaluation windows
              </p>
            </div>
            <div className="bg-[#090b0e] border border-white/[0.06] rounded-md p-3.5">
              <p className="text-[#8b95a5]">Consumed Ranges</p>
              <p className="font-mono tabular-nums text-[15px] font-semibold mt-1 text-[#fbbf24]">
                {consumedRanges.length}
              </p>
              <p className="text-[11px] text-[#5f6878] mt-1">
                One-time holdout protection active
              </p>
            </div>
          </div>

          {forwardCandidates.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-[12px] font-semibold text-[#eceff4]">Frozen Strategy Snapshots</h4>
              <div className="overflow-x-auto">
                <table className="w-full text-[12px]">
                  <thead>
                    <tr className="border-b border-white/[0.06] text-[11px] text-[#5f6878]">
                      <th className="py-2 pr-3 text-left font-medium">Candidate</th>
                      <th className="py-2 px-3 text-left font-medium">TF</th>
                      <th className="py-2 px-3 text-left font-medium">Frozen At</th>
                      <th className="py-2 pl-3 text-right font-medium">SHA-256</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {forwardCandidates.map((c) => (
                      <tr key={c.config.id}>
                        <td className="py-2 pr-3 text-[#eceff4] font-medium">{c.config.name}</td>
                        <td className="py-2 px-3 font-mono text-[#8b95a5]">{c.config.timeframe}</td>
                        <td className="py-2 px-3 font-mono text-[#8b95a5]">
                          {new Date(c.config.frozenAt).toLocaleDateString()}
                        </td>
                        <td className="py-2 pl-3 text-right font-mono text-[#5f6878]">
                          {c.config.configHashSha256.slice(0, 12)}…
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {consumedRanges.length > 0 && (
            <div className="flex items-start gap-2.5 p-3 rounded-md bg-[#fbbf24]/8 border border-[#fbbf24]/20 text-[12px] text-[#fcd34d]">
              <Lock className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                One-time holdout consumption protection is active. {consumedRanges.length} historical range
                {consumedRanges.length === 1 ? ' is' : 's are'} permanently recorded as consumed and excluded from fresh holdout claims.
              </span>
            </div>
          )}
        </div>
      )}

      {/* Stage 3: Independent Replay */}
      {stage === 'replay' && (
        <div className="p-4 sm:p-5 space-y-4">
          {phase4Results.length === 0 ? (
            <EmptyState
              title="No independent split replay recorded yet"
              description="Run a Deep Research Phase 4 evaluation in Research Lab to generate separated Training, Validation, and quarantined Holdout metrics."
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-[12px] text-[#8b95a5]">
                  <span>Strategy</span>
                  <select
                    value={selectedResult?.id ?? ''}
                    onChange={(e) => setSelectedId(e.target.value)}
                    className="bg-[#090b0e] border border-white/[0.1] rounded-md px-2.5 py-1.5 text-[12px] text-[#eceff4]"
                  >
                    {phase4Results.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} ({r.timeframe} · {r.validationStatus})
                      </option>
                    ))}
                  </select>
                </label>

                {selectedResult && (
                  <span className="text-[11px] font-mono text-[#5f6878]">
                    {selectedResult.symbols.join(', ')} · {selectedResult.timeframe} · Base cost stress:{' '}
                    {selectedResult.costStress.find((c) => c.level === 'BASE')
                      ? fmtUsdPlain(
                          selectedResult.costStress.find((c) => c.level === 'BASE')!.totalCostsUsd,
                          2
                        )
                      : fmtUsdPlain(selectedResult.combinedOosCostsUsd, 2)}
                  </span>
                )}
              </div>

              {selectedResult && (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {/* Training */}
                    <div className="bg-[#090b0e] border border-white/[0.06] rounded-md p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-[12px] font-semibold text-[#eceff4]">Training</span>
                        <span className="text-[11px] text-[#5f6878]">In-sample</span>
                      </div>
                      <dl className="space-y-1.5 text-[12px]">
                        <div className="flex justify-between">
                          <dt className="text-[#8b95a5]">Trades</dt>
                          <dd className="font-mono tabular-nums text-[#eceff4]">
                            {selectedResult.trainTrades}
                          </dd>
                        </div>
                        <div className="flex justify-between">
                          <dt className="text-[#8b95a5]">Expectancy / trade</dt>
                          <dd
                            className={`font-mono tabular-nums ${
                              selectedResult.trainExpectancyUsd >= 0
                                ? 'text-[#34d399]'
                                : 'text-[#f87171]'
                            }`}
                          >
                            {fmtUsdSigned(selectedResult.trainExpectancyUsd, 2)}
                          </dd>
                        </div>
                        <div className="flex justify-between">
                          <dt className="text-[#8b95a5]">Parameters</dt>
                          <dd className="font-mono tabular-nums text-[#eceff4]">
                            {selectedResult.paramCount}
                          </dd>
                        </div>
                      </dl>
                    </div>

                    {/* Validation */}
                    <div className="bg-[#090b0e] border border-white/[0.06] rounded-md p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-[12px] font-semibold text-[#eceff4]">Validation</span>
                        <span className="text-[11px] text-[#58a6ff]">Out-of-sample</span>
                      </div>
                      <dl className="space-y-1.5 text-[12px]">
                        <div className="flex justify-between">
                          <dt className="text-[#8b95a5]">Net P&amp;L</dt>
                          <dd
                            className={`font-mono tabular-nums ${
                              selectedResult.valNetPnlUsd >= 0
                                ? 'text-[#34d399]'
                                : 'text-[#f87171]'
                            }`}
                          >
                            {fmtUsdSigned(selectedResult.valNetPnlUsd, 2)}
                          </dd>
                        </div>
                        <div className="flex justify-between">
                          <dt className="text-[#8b95a5]">Max Drawdown</dt>
                          <dd className="font-mono tabular-nums text-[#eceff4]">
                            -{selectedResult.valMaxDdPct.toFixed(2)}%
                          </dd>
                        </div>
                        <div className="flex justify-between">
                          <dt className="text-[#8b95a5]">Trades</dt>
                          <dd className="font-mono tabular-nums text-[#eceff4]">
                            {selectedResult.valTrades}
                          </dd>
                        </div>
                        <div className="flex justify-between">
                          <dt className="text-[#8b95a5]">Sharpe</dt>
                          <dd className="font-mono tabular-nums text-[#eceff4]">
                            {selectedResult.valSharpe.toFixed(2)}
                          </dd>
                        </div>
                      </dl>
                    </div>

                    {/* Holdout */}
                    <div className="bg-[#090b0e] border border-white/[0.06] rounded-md p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-[12px] font-semibold text-[#eceff4]">Holdout</span>
                        <span className="text-[11px] text-[#fbbf24]">Quarantined</span>
                      </div>
                      <dl className="space-y-1.5 text-[12px]">
                        <div className="flex justify-between">
                          <dt className="text-[#8b95a5]">Net P&amp;L</dt>
                          <dd
                            className={`font-mono tabular-nums ${
                              selectedResult.holdoutNetPnlUsd >= 0
                                ? 'text-[#34d399]'
                                : 'text-[#f87171]'
                            }`}
                          >
                            {fmtUsdSigned(selectedResult.holdoutNetPnlUsd, 2)}
                          </dd>
                        </div>
                        <div className="flex justify-between">
                          <dt className="text-[#8b95a5]">Max Drawdown</dt>
                          <dd className="font-mono tabular-nums text-[#eceff4]">
                            -{selectedResult.holdoutMaxDdPct.toFixed(2)}%
                          </dd>
                        </div>
                        <div className="flex justify-between">
                          <dt className="text-[#8b95a5]">Trades</dt>
                          <dd className="font-mono tabular-nums text-[#eceff4]">
                            {selectedResult.holdoutTrades}
                          </dd>
                        </div>
                        <div className="flex justify-between">
                          <dt className="text-[#8b95a5]">Sharpe</dt>
                          <dd className="font-mono tabular-nums text-[#eceff4]">
                            {selectedResult.holdoutSharpe.toFixed(2)}
                          </dd>
                        </div>
                      </dl>
                    </div>
                  </div>

                  {/* Combined OOS metadata footer — clearly labeled as separate */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-white/[0.06] text-[12px] text-[#8b95a5]">
                    <span>
                      Combined OOS Win Rate:{' '}
                      <span className="font-mono text-[#eceff4]">
                        {selectedResult.combinedOosWinRatePct.toFixed(1)}%
                      </span>{' '}
                      · Total Costs:{' '}
                      <span className="font-mono text-[#eceff4]">
                        {fmtUsdPlain(selectedResult.combinedOosCostsUsd, 2)}
                      </span>{' '}
                      · BH q-value:{' '}
                      <span className="font-mono text-[#eceff4]">
                        {selectedResult.bhAdjustedQValue.toFixed(3)}
                      </span>
                    </span>
                    {lastRun?.holdoutStartIso && lastRun?.holdoutEndIso && (
                      <span className="font-mono text-[11px] text-[#5f6878]">
                        Holdout window: {lastRun.holdoutStartIso.slice(0, 10)} →{' '}
                        {lastRun.holdoutEndIso.slice(0, 10)}
                      </span>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}
    </Panel>
  );
}
