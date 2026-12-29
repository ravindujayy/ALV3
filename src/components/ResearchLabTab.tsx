import { useEffect, useState } from 'react';
import { FlaskConical, Play, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  Collapsible,
  EmptyState,
  KpiCard,
  Panel,
  StatusBadge,
  fmtUsdPlain,
  fmtUsdSigned,
} from './ui';
import { DrawdownChart, EquityLineChart } from './vibe/VibeCharts';
import { GrokAtrValidationPanel } from './research/GrokAtrValidationPanel';
import { Phase4ForwardPanel } from './research/Phase4ForwardPanel';

interface DataQuality {
  symbol: string;
  interval: string;
  candleCount: number;
  startIso: string;
  endIso: string;
  daysCovered: number;
  gapSegments: number;
  duplicateTimestamps: number;
  buyAndHoldPct: number;
  trainBuyAndHoldPct: number;
  valBuyAndHoldPct: number;
  holdoutBuyAndHoldPct: number;
  marketCycleLabel: string;
  sufficientForOos: boolean;
  warnings: string[];
}

interface SplitStats {
  split: string;
  bars: number;
  startIso: string;
  endIso: string;
  trades: number;
  winRatePct: number;
  grossPnlUsd: number;
  totalCostsUsd: number;
  fundingCostUsd: number;
  netPnlUsd: number;
  expectancyUsd: number;
  profitFactor: number | null;
  maxDrawdownPct: number;
  sharpeRatio: number;
  sortinoRatio: number;
  avgWinUsd: number;
  avgLossUsd: number;
  avgRewardRisk: number | null;
}

interface ExperimentResult {
  id: string;
  engine: 'vibe' | 'grok';
  strategyId: string;
  strategyName: string;
  version: string;
  isBaseline: boolean;
  symbol: string;
  interval: string;
  roundTripCostBps: number;
  fundingRateBpsPer8h: number;
  splits: { train: SplitStats; validation: SplitStats; holdout: SplitStats };
  overall: {
    trades: number;
    winRatePct: number;
    grossPnlUsd: number;
    totalCostsUsd: number;
    fundingCostUsd: number;
    costDragPctOfGross: number | null;
    netPnlUsd: number;
    expectancyUsd: number;
    profitFactor: number | null;
    maxDrawdownPct: number;
    sharpeRatio: number;
    sortinoRatio: number;
    avgWinUsd: number;
    avgLossUsd: number;
    avgRewardRisk: number | null;
  };
  byDirection: {
    long: { trades: number; winRatePct: number; netPnlUsd: number; expectancyUsd: number };
    short: { trades: number; winRatePct: number; netPnlUsd: number; expectancyUsd: number };
  };
  byRegime: Record<string, { trades: number; winRatePct: number; netPnlUsd: number; expectancyUsd: number }>;
  monthlyReturns: Array<{ month: string; trades: number; netPnlUsd: number; returnPct: number }>;
  walkForward: Array<{ window: number; startIso: string; endIso: string; trades: number; winRatePct: number; netPnlUsd: number; maxDrawdownPct: number }>;
  baselines: { buyAndHoldReturnPct: number; holdoutBuyAndHoldReturnPct: number; emaCrossNetPnlUsd: number; emaCrossHoldoutNetPnlUsd: number };
  bootstrapRisk: { ok: true; probabilityOfLossPct: number; maxDrawdownPct: { p95: number }; endingEquity: { median: number } } | { ok: false; error: string };
  equityCurve: Array<{ timestamp: number; equityUsd: number; drawdownPct: number }>;
  startingCapitalUsd: number;
  promotionEligible: boolean;
  promotionReason: string;
}

interface SensitivityRow {
  label: string;
  trades: number;
  grossPnlUsd: number;
  totalCostsUsd: number;
  fundingCostUsd: number;
  netPnlUsd: number;
  holdoutNetPnlUsd: number;
  profitFactor: number | null;
  maxDrawdownPct: number;
}

interface SavedExp {
  id: string;
  strategyName: string;
  engine: string;
  symbol: string;
  interval: string;
  status: string;
  statusNote: string;
  result: ExperimentResult;
}

export function ResearchLabTab() {
  const [subView, setSubView] = useState<'phase3' | 'grok_validation' | 'phase4_forward'>('phase3');
  const [engine, setEngine] = useState<'vibe' | 'grok'>('vibe');
  const [symbol, setSymbol] = useState('BTCUSDT');
  const [interval, setInterval] = useState<'1h' | '4h' | '1d'>('4h');
  const [fundingBps, setFundingBps] = useState(1);
  const [datasets, setDatasets] = useState<DataQuality[]>([]);
  const [saved, setSaved] = useState<SavedExp[]>([]);
  const [results, setResults] = useState<ExperimentResult[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sensitivity, setSensitivity] = useState<SensitivityRow[]>([]);
  const [chartMode, setChartMode] = useState<'equity' | 'drawdown'>('equity');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const updatePromotionStatus = async (
    experimentId: string,
    status: 'CANDIDATE' | 'APPROVED_PAPER' | 'REJECTED',
    explicitApproval = false
  ) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/research/experiments/${encodeURIComponent(experimentId)}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, explicitApproval }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Promotion update blocked.');
      if (Array.isArray(data.state?.experiments)) setSaved(data.state.experiments);
      setNotice(`Updated experiment status to ${status}.`);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Promotion update failed.');
    } finally {
      setBusy(false);
    }
  };

  const loadCatalog = async () => {
    const res = await fetch('/api/research/catalog');
    const data = await res.json();
    if (Array.isArray(data?.datasets)) setDatasets(data.datasets);
    if (Array.isArray(data?.experiments)) setSaved(data.experiments);
  };

  useEffect(() => {
    void loadCatalog();
  }, []);

  const runMatrix = async () => {
    setBusy(true);
    setNotice(null);
    setSensitivity([]);
    try {
      const res = await fetch('/api/research/matrix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          engine,
          symbol,
          interval,
          fundingRateBpsPer8h: fundingBps,
          save: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Matrix run failed');
      const list = Array.isArray(data.results) ? (data.results as ExperimentResult[]) : [];
      setResults(list);
      const top = [...list].sort((a, b) => b.splits.holdout.netPnlUsd - a.splits.holdout.netPnlUsd)[0];
      setSelectedId(top?.strategyId ?? list[0]?.strategyId ?? null);
      if (Array.isArray(data.state?.experiments)) setSaved(data.state.experiments);
      setNotice(`Evaluated ${list.length} ${engine.toUpperCase()} strategies on ${symbol} ${interval} (source: ${data.source}, funding: ${fundingBps} bps/8h). Baseline preserved unchanged.`);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Matrix run failed.');
    } finally {
      setBusy(false);
    }
  };

  const runSensitivity = async (candidateId: string) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/research/sensitivity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ candidateId, symbol, interval }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Sensitivity failed');
      setSensitivity(data.rows || []);
      setNotice(`Cost & funding sensitivity sweep completed for ${candidateId} on ${symbol} ${interval}.`);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Sensitivity failed.');
    } finally {
      setBusy(false);
    }
  };

  const selected = results.find((r) => r.strategyId === selectedId) ?? results[0] ?? null;
  const baseline = results.find((r) => r.isBaseline) ?? null;

  return (
    <div className="space-y-5 min-w-0">
      {/* Research Lab sub-view switcher (strictly separates historical vs forward paper) */}
      <div className="flex flex-wrap items-center gap-1.5 bg-[#0f141c] p-1 rounded-lg border border-white/[0.08] w-fit text-[12px]">
        {[
          { id: 'phase3' as const, label: 'Historical Research (Phase 3)' },
          { id: 'grok_validation' as const, label: 'Grok ATR Validation' },
          { id: 'phase4_forward' as const, label: 'Forward Paper (Phase 4)' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubView(t.id)}
            className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
              subView === t.id
                ? 'bg-white/[0.1] text-[#eceff4]'
                : 'text-[#8b95a5] hover:text-[#eceff4]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {subView === 'grok_validation' && <GrokAtrValidationPanel />}
      {subView === 'phase4_forward' && <Phase4ForwardPanel />}

      {subView === 'phase3' && (
      <div className="space-y-5 min-w-0">
      {/* Control Bar */}
      <Panel className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 text-[12px]">
          <StatusBadge label="PHASE 3 · RESEARCH ONLY" tone="warning" />
          <select
            value={engine}
            onChange={(e) => setEngine(e.target.value as 'vibe' | 'grok')}
            className="bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 text-[12px] text-[#eceff4]"
          >
            <option value="vibe">Vibe Trading (8 candidates)</option>
            <option value="grok">Grok Bot (6 candidates)</option>
          </select>
          <select
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            className="bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 text-[12px] font-mono text-[#eceff4]"
          >
            {['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'].map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <select
            value={interval}
            onChange={(e) => setInterval(e.target.value as '1h' | '4h' | '1d')}
            className="bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 text-[12px] font-mono text-[#eceff4]"
          >
            <option value="4h">4h (266d mixed cycle)</option>
            <option value="1d">1d (749d 2-year)</option>
            <option value="1h">1h (63d intraday)</option>
          </select>
          <label className="inline-flex items-center gap-1.5 text-[11px] text-[#8b95a5]">
            Funding bps/8h
            <input
              type="number"
              step="0.5"
              min="0"
              max="5"
              value={fundingBps}
              onChange={(e) => setFundingBps(Number(e.target.value))}
              className="w-14 bg-[#141921] border border-white/[0.1] rounded px-1.5 py-1 font-mono text-[#eceff4]"
            />
          </label>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void runMatrix()}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#2563eb] hover:bg-[#3b82f6] text-[12px] font-medium text-white disabled:opacity-50"
        >
          {busy ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
          Run Candidate Matrix
        </button>
      </Panel>

      {notice && (
        <div className="px-4 py-2 rounded-lg border border-[#58a6ff]/30 bg-[#58a6ff]/10 text-[12px] text-[#bfdbfe]">
          {notice}
        </div>
      )}

      {/* Ranked Comparison Table */}
      {results.length > 0 ? (
        <Panel className="overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-[#58a6ff]" />
              <h3 className="text-[13px] font-semibold text-[#eceff4]">
                {engine === 'vibe' ? 'Vibe Trading' : 'Grok Bot Trading'} — Baseline vs Research Candidates ({symbol} · {interval})
              </h3>
            </div>
            {baseline && (
              <span className="text-[11px] font-mono text-[#8b95a5]">
                B&amp;H {baseline.baselines.buyAndHoldReturnPct}% (OOS {baseline.baselines.holdoutBuyAndHoldReturnPct}%) · EMA-20/50 {fmtUsdSigned(baseline.baselines.emaCrossNetPnlUsd, 0)}
              </span>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] font-mono">
              <thead>
                <tr className="border-b border-white/[0.06] text-[#5f6878] text-left">
                  <th className="py-2 px-4 font-sans">Strategy</th>
                  <th className="py-2 px-2 text-right">Trades</th>
                  <th className="py-2 px-2 text-right">Gross</th>
                  <th className="py-2 px-2 text-right">Costs</th>
                  <th className="py-2 px-2 text-right">Net P&amp;L</th>
                  <th className="py-2 px-2 text-right">Train</th>
                  <th className="py-2 px-2 text-right">Validation</th>
                  <th className="py-2 px-2 text-right">Untouched OOS</th>
                  <th className="py-2 px-2 text-right">PF / DD</th>
                  <th className="py-2 px-3 text-right">Gate</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r) => (
                  <tr
                    key={r.strategyId}
                    onClick={() => setSelectedId(r.strategyId)}
                    className={`border-b border-white/[0.04] cursor-pointer transition-colors ${
                      selected?.strategyId === r.strategyId ? 'bg-[#2563eb]/15' : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <td className="py-2.5 px-4 font-sans">
                      <span className="font-semibold text-[#eceff4]">{r.strategyName}</span>
                      {r.isBaseline && <span className="ml-2 text-[10px] text-[#fbbf24]">BASELINE</span>}
                    </td>
                    <td className="py-2.5 px-2 text-right text-[#eceff4]">{r.overall.trades}</td>
                    <td className="py-2.5 px-2 text-right text-[#8b95a5]">{fmtUsdSigned(r.overall.grossPnlUsd, 0)}</td>
                    <td className="py-2.5 px-2 text-right text-[#8b95a5]">{fmtUsdPlain(r.overall.totalCostsUsd, 0)}</td>
                    <td className={`py-2.5 px-2 text-right font-semibold ${r.overall.netPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}`}>
                      {fmtUsdSigned(r.overall.netPnlUsd, 0)}
                    </td>
                    <td className={`py-2.5 px-2 text-right ${r.splits.train.netPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}`}>
                      {fmtUsdSigned(r.splits.train.netPnlUsd, 0)}
                    </td>
                    <td className={`py-2.5 px-2 text-right ${r.splits.validation.netPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}`}>
                      {fmtUsdSigned(r.splits.validation.netPnlUsd, 0)}
                    </td>
                    <td className={`py-2.5 px-2 text-right font-semibold ${r.splits.holdout.netPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}`}>
                      {fmtUsdSigned(r.splits.holdout.netPnlUsd, 0)} ({r.splits.holdout.trades}t)
                    </td>
                    <td className="py-2.5 px-2 text-right text-[#8b95a5]">
                      {r.overall.profitFactor !== null ? r.overall.profitFactor.toFixed(2) : '∞'} / {r.overall.maxDrawdownPct.toFixed(1)}%
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <StatusBadge
                        label={r.isBaseline ? 'REF' : r.promotionEligible ? 'ELIGIBLE' : 'HOLD'}
                        tone={r.isBaseline ? 'neutral' : r.promotionEligible ? 'positive' : 'warning'}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      ) : (
        <Panel>
          <EmptyState
            title="Run a Phase 3 Candidate Matrix"
            description="Compare untouched baselines against research candidates across chronological Train / Validation / Untouched OOS splits with realistic fees, slippage, and perpetual funding."
          />
        </Panel>
      )}

      {/* Selected Candidate Deep Dive */}
      {selected && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
            <KpiCard
              label="Overall Net P&L"
              value={fmtUsdSigned(selected.overall.netPnlUsd, 2)}
              tone={selected.overall.netPnlUsd >= 0 ? 'positive' : 'negative'}
              meta={`Gross ${fmtUsdSigned(selected.overall.grossPnlUsd, 0)}`}
            />
            <KpiCard
              label="Untouched OOS"
              value={fmtUsdSigned(selected.splits.holdout.netPnlUsd, 2)}
              tone={selected.splits.holdout.netPnlUsd >= 0 ? 'positive' : 'negative'}
              meta={`${selected.splits.holdout.trades}t · ${selected.splits.holdout.startIso}`}
            />
            <KpiCard
              label="Long / Short"
              value={`${fmtUsdSigned(selected.byDirection.long.netPnlUsd, 0)}`}
              meta={`Short ${fmtUsdSigned(selected.byDirection.short.netPnlUsd, 0)}`}
            />
            <KpiCard
              label="Expectancy / R:R"
              value={fmtUsdSigned(selected.overall.expectancyUsd, 2)}
              meta={`R:R ${selected.overall.avgRewardRisk !== null ? selected.overall.avgRewardRisk.toFixed(2) : '—'}`}
            />
            <KpiCard
              label="Sharpe / Sortino"
              value={`${selected.overall.sharpeRatio.toFixed(2)}`}
              meta={`Sortino ${selected.overall.sortinoRatio.toFixed(2)}`}
            />
            <KpiCard
              label="Monte Carlo P(Loss)"
              value={selected.bootstrapRisk.ok ? `${selected.bootstrapRisk.probabilityOfLossPct.toFixed(1)}%` : '—'}
              meta={selected.bootstrapRisk.ok ? `p95 DD ${selected.bootstrapRisk.maxDrawdownPct.p95.toFixed(2)}%` : 'Need >=2t'}
            />
          </div>

          <Panel className="p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
              <h3 className="font-semibold text-[#eceff4]">
                {selected.strategyName} — {chartMode === 'equity' ? 'Equity Curve' : 'Drawdown Curve'} ({symbol} · {interval})
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded border border-white/[0.1] bg-[#141921] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setChartMode('equity')}
                    className={`px-2 py-0.5 rounded ${chartMode === 'equity' ? 'bg-[#2563eb] text-white' : 'text-[#8b95a5]'}`}
                  >
                    Equity
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartMode('drawdown')}
                    className={`px-2 py-0.5 rounded ${chartMode === 'drawdown' ? 'bg-[#2563eb] text-white' : 'text-[#8b95a5]'}`}
                  >
                    Drawdown
                  </button>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runSensitivity(selected.strategyId)}
                  className="px-2.5 py-1 rounded border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.08] text-[11px] text-[#eceff4]"
                >
                  Run Cost &amp; Funding Sensitivity
                </button>
              </div>
            </div>
            <p className="text-[11px] text-[#8b95a5]">{selected.promotionReason}</p>
            {chartMode === 'equity' ? (
              <EquityLineChart points={selected.equityCurve} startingCapital={selected.startingCapitalUsd} height={210} />
            ) : (
              <DrawdownChart points={selected.equityCurve} height={210} />
            )}
          </Panel>

          {sensitivity.length > 0 && (
            <Panel className="p-4 space-y-2">
              <h3 className="text-[13px] font-semibold text-[#eceff4]">Transaction Cost &amp; Funding Sensitivity</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-[11px] font-mono">
                  <thead>
                    <tr className="border-b border-white/[0.06] text-[#5f6878] text-left">
                      <th className="py-1.5 font-sans">Scenario</th>
                      <th className="py-1.5 text-right">Gross</th>
                      <th className="py-1.5 text-right">Total Cost (Fund)</th>
                      <th className="py-1.5 text-right">Net P&amp;L</th>
                      <th className="py-1.5 text-right">OOS Net</th>
                      <th className="py-1.5 text-right">PF / DD</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sensitivity.map((row) => (
                      <tr key={row.label} className="border-b border-white/[0.04]">
                        <td className="py-1.5 font-sans text-[#eceff4]">{row.label}</td>
                        <td className="py-1.5 text-right text-[#8b95a5]">{fmtUsdSigned(row.grossPnlUsd, 0)}</td>
                        <td className="py-1.5 text-right text-[#8b95a5]">
                          {fmtUsdPlain(row.totalCostsUsd, 0)} ({fmtUsdPlain(row.fundingCostUsd, 0)})
                        </td>
                        <td className={`py-1.5 text-right ${row.netPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}`}>
                          {fmtUsdSigned(row.netPnlUsd, 0)}
                        </td>
                        <td className={`py-1.5 text-right ${row.holdoutNetPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}`}>
                          {fmtUsdSigned(row.holdoutNetPnlUsd, 0)}
                        </td>
                        <td className="py-1.5 text-right text-[#8b95a5]">
                          {row.profitFactor !== null ? row.profitFactor.toFixed(2) : '∞'} / {row.maxDrawdownPct.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <Panel className="p-4 space-y-2">
              <h3 className="text-[13px] font-semibold text-[#eceff4]">Walk-Forward (4-Fold)</h3>
              <div className="divide-y divide-white/[0.04] text-[11px] font-mono">
                {selected.walkForward.map((w) => (
                  <div key={w.window} className="py-1.5 flex items-center justify-between">
                    <span className="text-[#eceff4]">WF-{w.window} · {w.startIso}</span>
                    <span className="text-[#8b95a5]">{w.trades}t · {w.winRatePct.toFixed(0)}%</span>
                    <span className={w.netPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}>{fmtUsdSigned(w.netPnlUsd, 0)}</span>
                  </div>
                ))}
              </div>
            </Panel>

            <Panel className="p-4 space-y-2">
              <h3 className="text-[13px] font-semibold text-[#eceff4]">Performance by Regime</h3>
              <div className="divide-y divide-white/[0.04] text-[11px] font-mono">
                {Object.entries(selected.byRegime).map(([reg, st]) => (
                  <div key={reg} className="py-1.5 flex items-center justify-between">
                    <span className="text-[#eceff4]">{reg}</span>
                    <span className="text-[#8b95a5]">{st.trades}t · {st.winRatePct.toFixed(0)}%</span>
                    <span className={st.netPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}>{fmtUsdSigned(st.netPnlUsd, 0)}</span>
                  </div>
                ))}
              </div>
            </Panel>

            <Panel className="p-4 space-y-2">
              <h3 className="text-[13px] font-semibold text-[#eceff4]">Monthly Performance</h3>
              <div className="divide-y divide-white/[0.04] text-[11px] font-mono">
                {selected.monthlyReturns.map((m) => (
                  <div key={m.month} className="py-1.5 flex items-center justify-between">
                    <span className="text-[#eceff4]">{m.month}</span>
                    <span className="text-[#8b95a5]">{m.trades} trades</span>
                    <span className={m.netPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}>
                      {fmtUsdSigned(m.netPnlUsd, 0)} ({m.returnPct >= 0 ? '+' : ''}{m.returnPct}%)
                    </span>
                  </div>
                ))}
              </div>
            </Panel>
          </div>
        </div>
      )}

      {/* Data Quality & Market Coverage */}
      <Collapsible
        title="Data Quality & Multi-Cycle Coverage"
        subtitle="Audit of real cached Binance datasets (gaps, duplicates, cycle label, Buy & Hold by split)"
        badge={<ShieldCheck className="w-3.5 h-3.5 text-[#34d399]" />}
      >
        <div className="overflow-x-auto">
          <table className="w-full text-[11px] font-mono">
            <thead>
              <tr className="border-b border-white/[0.06] text-[#5f6878] text-left">
                <th className="py-2 px-4">Dataset</th>
                <th className="py-2 px-2">Range</th>
                <th className="py-2 px-2 text-right">Bars</th>
                <th className="py-2 px-2 text-right">Gaps/Dups</th>
                <th className="py-2 px-2">Cycle</th>
                <th className="py-2 px-4 text-right">Train / Val / Holdout B&amp;H</th>
              </tr>
            </thead>
            <tbody>
              {datasets.map((d) => (
                <tr key={`${d.symbol}_${d.interval}`} className="border-b border-white/[0.04]">
                  <td className="py-2 px-4 font-semibold text-[#eceff4]">{d.symbol} · {d.interval}</td>
                  <td className="py-2 px-2 text-[#8b95a5]">{d.startIso} → {d.endIso}</td>
                  <td className="py-2 px-2 text-right text-[#eceff4]">{d.candleCount}</td>
                  <td className="py-2 px-2 text-right text-[#8b95a5]">{d.gapSegments}/{d.duplicateTimestamps}</td>
                  <td className="py-2 px-2"><StatusBadge label={d.marketCycleLabel} tone={d.marketCycleLabel === 'MIXED' ? 'positive' : 'neutral'} /></td>
                  <td className="py-2 px-4 text-right text-[#8b95a5]">
                    {d.trainBuyAndHoldPct}% / {d.valBuyAndHoldPct}% / {d.holdoutBuyAndHoldPct}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Collapsible>

      {/* Saved Promotion Registry */}
      {saved.length > 0 && (
        <Collapsible
          title="Saved Experiments & Promotion Registry"
          subtitle="Explicit approval required before promoting any candidate; negative-OOS candidates cannot be marked approved"
        >
          <div className="divide-y divide-white/[0.06] text-[11px]">
            {saved.slice(0, 12).map((s) => (
              <div key={s.id} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-[#eceff4]">{s.strategyName}</span>
                  <span className="ml-2 font-mono text-[#8b95a5]">{s.symbol} · {s.interval}</span>
                  <p className="text-[#5f6878]">{s.statusNote}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge
                    label={s.status}
                    tone={s.status === 'APPROVED_PAPER' ? 'positive' : s.status === 'REJECTED' ? 'negative' : 'info'}
                  />
                  {s.status !== 'APPROVED_PAPER' && s.status !== 'REJECTED' && (
                    <>
                      <button
                        type="button"
                        disabled={busy || !s.result?.promotionEligible}
                        onClick={() => void updatePromotionStatus(s.id, 'APPROVED_PAPER', true)}
                        className="px-2 py-0.5 rounded border border-[#34d399]/30 bg-[#34d399]/10 text-[#34d399] disabled:opacity-40"
                      >
                        Approve PAPER
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void updatePromotionStatus(s.id, 'REJECTED', false)}
                        className="px-2 py-0.5 rounded border border-[#f87171]/30 bg-[#f87171]/10 text-[#f87171] disabled:opacity-40"
                      >
                        Reject
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Collapsible>
      )}
      </div>
      )}
    </div>
  );
}
