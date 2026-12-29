import { useMemo, useState } from 'react';
import { AlertTriangle, Check } from 'lucide-react';
import type { MarketInterval } from '../../aiTypes';
import {
  fetchVibeRegime,
  updateVibePaperRisk,
  type RegimeReport,
  type VibePaperRiskConfig,
  type VibePaperState,
} from '../../services/vibeClient';
import {
  Collapsible,
  EmptyState,
  KpiCard,
  Panel,
  StatusBadge,
  fmtUsdPlain,
} from '../ui';
import { DrawdownChart, RegimeTimelineChart } from './VibeCharts';

export function TradingRiskSection({
  state,
  onStateChange,
}: {
  state: VibePaperState;
  onStateChange: (next: VibePaperState) => void;
}) {
  const s = state.summary;
  const risk = state.risk;

  const [draft, setDraft] = useState<VibePaperRiskConfig>({ ...risk });
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [regime, setRegime] = useState<RegimeReport | null>(null);
  const [regimeBusy, setRegimeBusy] = useState(false);

  const exposurePct = s.totalEquityUsd > 0 ? (s.openNotionalUsd / s.totalEquityUsd) * 100 : 0;
  const dailyLossPct = s.totalEquityUsd > 0 ? (s.dailyLossUsd / s.totalEquityUsd) * 100 : 0;
  const maxDrawdownObserved = useMemo(
    () =>
      Math.max(
        s.currentDrawdownPct || 0,
        state.equityCurve.reduce((m, p) => Math.max(m, p.drawdownPct || 0), 0)
      ),
    [s.currentDrawdownPct, state.equityCurve]
  );

  // Latest saved validation report for bootstrap/Monte Carlo risk estimates
  const latestValidation = useMemo(() => {
    const map = state.validations ?? {};
    const entries = Object.values(map);
    if (entries.length === 0) return null;
    return entries.sort(
      (a, b) => new Date(b.generatedAt).getTime() - new Date(a.generatedAt).getTime()
    )[0];
  }, [state.validations]);

  // Real risk warnings only when actually approaching limits
  const warnings = useMemo(() => {
    const list: string[] = [];
    if (s.currentDrawdownPct >= risk.maxDrawdownPct * 0.75) {
      list.push(
        `Current drawdown (-${s.currentDrawdownPct.toFixed(2)}%) is close to max permitted drawdown (${risk.maxDrawdownPct}%).`
      );
    }
    if (dailyLossPct >= risk.maxDailyLossPct * 0.75 && risk.maxDailyLossPct > 0) {
      list.push(
        `Daily loss (${dailyLossPct.toFixed(2)}%) is approaching the daily loss limit (${risk.maxDailyLossPct}%).`
      );
    }
    if (exposurePct >= risk.maxTotalExposurePct * 0.85 && risk.maxTotalExposurePct > 0) {
      list.push(
        `Total exposure (${exposurePct.toFixed(1)}%) is nearing the exposure cap (${risk.maxTotalExposurePct}%).`
      );
    }
    if (state.status === 'emergency_stopped') {
      list.push('Emergency stop is currently active. Trading execution is halted.');
    }
    return list;
  }, [s.currentDrawdownPct, risk, dailyLossPct, exposurePct, state.status]);

  // Position concentration by symbol
  const concentration = useMemo(() => {
    const bySym = new Map<string, number>();
    for (const p of state.positions) {
      bySym.set(p.symbol, (bySym.get(p.symbol) ?? 0) + p.notionalUsd);
    }
    return [...bySym.entries()]
      .map(([symbol, notionalUsd]) => ({
        symbol,
        notionalUsd,
        shareOfExposurePct: s.openNotionalUsd > 0 ? (notionalUsd / s.openNotionalUsd) * 100 : 0,
        shareOfEquityPct: s.totalEquityUsd > 0 ? (notionalUsd / s.totalEquityUsd) * 100 : 0,
      }))
      .sort((a, b) => b.notionalUsd - a.notionalUsd);
  }, [state.positions, s.openNotionalUsd, s.totalEquityUsd]);

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setSavedMsg(null);
    try {
      const res = await updateVibePaperRisk(draft);
      onStateChange(res.state);
      setSavedMsg('Risk limits updated.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save risk limits.');
    } finally {
      setSaving(false);
    }
  };

  const handleCheckRegime = async () => {
    setRegimeBusy(true);
    setError(null);
    try {
      const report = await fetchVibeRegime({
        symbols: state.symbols,
        interval: (risk.defaultTimeframe || '1h') as MarketInterval,
      });
      setRegime(report);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to compute correlation regime.');
    } finally {
      setRegimeBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {warnings.length > 0 && (
        <div className="space-y-2">
          {warnings.map((w, idx) => (
            <div
              key={idx}
              className="flex items-start gap-2.5 px-4 py-3 rounded-lg bg-[#fbbf24]/8 border border-[#fbbf24]/25 text-[13px] text-[#fcd34d]"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      {error && (
        <div className="px-4 py-2.5 rounded-lg bg-[#f87171]/10 border border-[#f87171]/25 text-[12px] text-[#fca5a5]">
          {error}
        </div>
      )}

      {/* Primary Risk KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <KpiCard
          label="Current Drawdown"
          value={`-${s.currentDrawdownPct.toFixed(2)}%`}
          tone={
            s.currentDrawdownPct >= risk.maxDrawdownPct * 0.75
              ? 'negative'
              : s.currentDrawdownPct >= risk.maxDrawdownPct * 0.5
                ? 'warning'
                : 'neutral'
          }
          meta={`Peak ${fmtUsdPlain(s.peakEquityUsd, 0)}`}
        />
        <KpiCard
          label="Max Permitted DD"
          value={`${risk.maxDrawdownPct}%`}
          meta={`Observed -${maxDrawdownObserved.toFixed(2)}%`}
        />
        <KpiCard
          label="Risk per Trade"
          value={risk.riskPerTradePct !== undefined ? `${risk.riskPerTradePct}%` : '—'}
          meta={`Max pos ${risk.maxPositionPct}%`}
        />
        <KpiCard
          label="Total Exposure"
          value={`${exposurePct.toFixed(1)}%`}
          meta={`${fmtUsdPlain(s.openNotionalUsd, 0)} / cap ${risk.maxTotalExposurePct}%`}
          tone={exposurePct >= risk.maxTotalExposurePct * 0.85 ? 'warning' : 'neutral'}
        />
        <KpiCard
          label="Daily Loss Limit"
          value={`${dailyLossPct.toFixed(2)}%`}
          meta={`${fmtUsdPlain(s.dailyLossUsd, 2)} / ${risk.maxDailyLossPct}%`}
          tone={dailyLossPct >= risk.maxDailyLossPct * 0.75 ? 'warning' : 'neutral'}
        />
        <KpiCard
          label="Position Slots"
          value={`${s.openPositionsCount} / ${risk.maxSimultaneousPositions}`}
          meta="Active / maximum"
        />
      </div>

      {/* Drawdown history & Position Concentration */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Panel className="p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[14px] font-semibold text-[#eceff4]">Drawdown History</h2>
            <span className="text-[12px] font-mono text-[#5f6878]">
              Max -{maxDrawdownObserved.toFixed(2)}%
            </span>
          </div>
          <DrawdownChart points={state.equityCurve} height={210} />
        </Panel>

        <Panel className="p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[14px] font-semibold text-[#eceff4]">Position Concentration</h2>
            <span className="text-[12px] font-mono text-[#8b95a5]">
              {fmtUsdPlain(s.openNotionalUsd, 0)}
            </span>
          </div>

          {concentration.length === 0 ? (
            <EmptyState
              title="No active exposure"
              description="Open positions will display symbol concentration and equity share here."
            />
          ) : (
            <div className="space-y-3 pt-1">
              {concentration.map((row) => (
                <div key={row.symbol} className="space-y-1.5">
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="font-mono font-medium text-[#eceff4]">{row.symbol}</span>
                    <span className="font-mono tabular-nums text-[#8b95a5]">
                      {fmtUsdPlain(row.notionalUsd, 0)} · {row.shareOfEquityPct.toFixed(1)}% of equity
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                    <div
                      className="h-full bg-[#58a6ff] rounded-full"
                      style={{ width: `${Math.min(100, row.shareOfExposurePct)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>

      {/* Monte Carlo & Bootstrap Drawdown Risk Summary */}
      {latestValidation ? (
        <Collapsible
          title="Monte Carlo & Bootstrap Risk Estimates"
          subtitle={`From latest validation report (${new Date(latestValidation.generatedAt).toLocaleDateString()})`}
          defaultOpen={false}
        >
          <div className="p-4 sm:p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-[#090b0e] border border-white/[0.06] rounded-md p-4 space-y-2 text-[12px]">
              <h3 className="font-semibold text-[#eceff4]">Bootstrap Drawdown Risk (IID)</h3>
              {latestValidation.bootstrapRisk?.ok ? (
                <dl className="space-y-1.5">
                  <div className="flex justify-between">
                    <dt className="text-[#8b95a5]">Median / 90th / 95th Max DD</dt>
                    <dd className="font-mono tabular-nums text-[#eceff4]">
                      -{latestValidation.bootstrapRisk.maxDrawdownPct.p50.toFixed(1)}% / -
                      {latestValidation.bootstrapRisk.maxDrawdownPct.p90.toFixed(1)}% / -
                      {latestValidation.bootstrapRisk.maxDrawdownPct.p95.toFixed(1)}%
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#8b95a5]">
                      Prob. DD ≥ {latestValidation.bootstrapRisk.drawdownThresholdPct}%
                    </dt>
                    <dd className="font-mono tabular-nums text-[#fbbf24]">
                      {latestValidation.bootstrapRisk.probabilityOfDrawdownBreachPct.toFixed(1)}%
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#8b95a5]">Probability of Loss</dt>
                    <dd className="font-mono tabular-nums text-[#f87171]">
                      {latestValidation.bootstrapRisk.probabilityOfLossPct.toFixed(1)}%
                    </dd>
                  </div>
                </dl>
              ) : (
                <p className="text-[#5f6878]">
                  {latestValidation.bootstrapRisk?.ok === false
                    ? latestValidation.bootstrapRisk.error
                    : 'Not yet calculated.'}
                </p>
              )}
            </div>

            <div className="bg-[#090b0e] border border-white/[0.06] rounded-md p-4 space-y-2 text-[12px]">
              <h3 className="font-semibold text-[#eceff4]">Moving-Block Drawdown Risk</h3>
              {latestValidation.blockBootstrapRisk?.ok ? (
                <dl className="space-y-1.5">
                  <div className="flex justify-between">
                    <dt className="text-[#8b95a5]">Median / 90th / 95th Max DD</dt>
                    <dd className="font-mono tabular-nums text-[#eceff4]">
                      -{latestValidation.blockBootstrapRisk.maxDrawdownPct.p50.toFixed(1)}% / -
                      {latestValidation.blockBootstrapRisk.maxDrawdownPct.p90.toFixed(1)}% / -
                      {latestValidation.blockBootstrapRisk.maxDrawdownPct.p95.toFixed(1)}%
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#8b95a5]">
                      Prob. DD ≥ {latestValidation.blockBootstrapRisk.drawdownThresholdPct}%
                    </dt>
                    <dd className="font-mono tabular-nums text-[#fbbf24]">
                      {latestValidation.blockBootstrapRisk.probabilityOfDrawdownBreachPct.toFixed(1)}%
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-[#8b95a5]">Probability of Loss</dt>
                    <dd className="font-mono tabular-nums text-[#f87171]">
                      {latestValidation.blockBootstrapRisk.probabilityOfLossPct.toFixed(1)}%
                    </dd>
                  </div>
                </dl>
              ) : (
                <p className="text-[#5f6878]">
                  {latestValidation.blockBootstrapRisk?.ok === false
                    ? latestValidation.blockBootstrapRisk.error
                    : 'Not yet calculated.'}
                </p>
              )}
            </div>
          </div>
        </Collapsible>
      ) : (
        <Panel className="px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-[12px]">
          <span className="font-medium text-[#eceff4]">
            Monte Carlo &amp; Bootstrap Risk Estimates
          </span>
          <span className="text-[#8b95a5]">
            Run validation on a backtest to populate drawdown tail risk estimates.
          </span>
        </Panel>
      )}

      {/* Correlation Regime */}
      <Panel className="p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h2 className="text-[14px] font-semibold text-[#eceff4]">Correlation Regime</h2>
            {regime && (
              <StatusBadge
                label={regime.currentState}
                tone={regime.currentState === 'FUSED' ? 'warning' : 'positive'}
              />
            )}
          </div>
          <button
            type="button"
            disabled={regimeBusy}
            onClick={() => void handleCheckRegime()}
            className="px-3 py-1.5 text-[12px] font-medium text-[#eceff4] bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] rounded-md disabled:opacity-50 transition-colors"
          >
            {regimeBusy ? 'Computing…' : 'Check Regime'}
          </button>
        </div>
        {regime ? (
          <RegimeTimelineChart report={regime} height={190} />
        ) : (
          <p className="text-[12px] text-[#5f6878]">
            Measure cross-asset correlation density across monitored pairs to detect regime clustering.
          </p>
        )}
      </Panel>

      {/* Editable Risk Parameters */}
      <Collapsible
        title="Edit PAPER Risk Limits"
        subtitle="Adjust exposure, daily loss, drawdown, and position limits"
      >
        <div className="p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-[12px]">
            {(
              [
                ['maxPositionPct', 'Max Position %'],
                ['maxTotalExposurePct', 'Max Exposure %'],
                ['maxDailyLossPct', 'Max Daily Loss %'],
                ['maxDrawdownPct', 'Max Drawdown %'],
                ['maxSimultaneousPositions', 'Max Positions'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="space-y-1">
                <span className="text-[#8b95a5]">{label}</span>
                <input
                  type="number"
                  step={key === 'maxSimultaneousPositions' ? 1 : 0.5}
                  value={draft[key]}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, [key]: Number(e.target.value) }))
                  }
                  className="w-full bg-[#090b0e] border border-white/[0.1] rounded-md px-2.5 py-2 font-mono tabular-nums text-[#eceff4]"
                />
              </label>
            ))}
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="px-3.5 py-2 text-[12px] font-semibold bg-[#2563eb] hover:bg-[#3b82f6] text-white rounded-md disabled:opacity-50 transition-colors"
            >
              {saving ? 'Saving…' : 'Save Risk Limits'}
            </button>
            {savedMsg && (
              <span className="inline-flex items-center gap-1 text-[12px] text-[#34d399]">
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                {savedMsg}
              </span>
            )}
          </div>
        </div>
      </Collapsible>
    </div>
  );
}
