import { useState } from 'react';
import { AlertTriangle, Play, ShieldCheck } from 'lucide-react';
import { KpiCard, Panel, StatusBadge, fmtUsdSigned } from '../ui';
import { DrawdownChart, EquityLineChart } from '../vibe/VibeCharts';

interface ValidationMetrics {
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  grossPnlUsd: number;
  feesUsd: number;
  slippageAndSpreadUsd: number;
  adverseSelectionUsd: number;
  fundingCostUsd: number;
  totalCostsUsd: number;
  netPnlUsd: number;
  returnPct: number;
  avgWinUsd: number;
  avgLossUsd: number;
  expectancyUsd: number;
  profitFactor: number | null;
  maxDrawdownPct: number;
  sharpeRatio: number;
  sortinoRatio: number;
  avgHoldingBars: number;
  avgHoldingHours: number;
  insufficientSample: boolean;
}

interface VariantRow {
  variantId: string;
  label: string;
  isBaseline: boolean;
  overall: ValidationMetrics;
  trainNetPnlUsd: number;
  valNetPnlUsd: number;
  holdoutNetPnlUsd: number;
  holdoutTrades: number;
  holdoutProfitFactor: number | null;
  walkForwardPositiveFolds: number;
  walkForwardTotalFolds: number;
  makerFillRatePct: number | null;
  sampleFlag: 'ADEQUATE' | 'LOW_SAMPLE' | 'INSUFFICIENT_SAMPLE';
  overfitFlags: string[];
}

interface SweepResponse {
  symbol: string;
  interval: string;
  requestedCandles: number;
  actualCandles: number;
  shortfall: boolean;
  provider: string;
  executionProfile: 'taker' | 'maker' | 'mixed';
  freshness: { latestCloseIso: string | null; ageMinutes: number | null; isStale: boolean };
  baselineReport: {
    startingCapitalUsd: number;
    overall: ValidationMetrics;
    splits: {
      train: ValidationMetrics & { bars: number; startIso: string; endIso: string };
      validation: ValidationMetrics & { bars: number; startIso: string; endIso: string };
      holdout: ValidationMetrics & { bars: number; startIso: string; endIso: string };
    };
    walkForward: Array<{
      fold: number;
      startIso: string;
      endIso: string;
      trades: number;
      winRatePct: number;
      netPnlUsd: number;
      maxDrawdownPct: number;
      insufficientSample: boolean;
    }>;
    byRegime: Record<string, { trades: number; winRatePct: number; netPnlUsd: number; expectancyUsd: number; insufficientSample: boolean }>;
    byDirection: {
      long: { trades: number; winRatePct: number; netPnlUsd: number };
      short: { trades: number; winRatePct: number; netPnlUsd: number };
    };
    makerStats: {
      ordersSubmitted: number;
      fullFills: number;
      partialFills: number;
      expiredOrders: number;
      cancelledOrders: number;
      fillRatePct: number;
      totalAdverseSelectionUsd: number;
    } | null;
    overfittingDiagnostics: { flags: string[] };
    equityCurve: Array<{ timestamp: number; equityUsd: number; drawdownPct: number }>;
  };
  variants: VariantRow[];
  parameterSensitivity: { testedNeighbors: number; positiveNeighbors: number; stabilityRatioPct: number; note: string };
  lookAheadCheck: { passed: boolean; checkedIndices: number[]; mismatches: number; note: string };
}

export function GrokAtrValidationPanel() {
  const [symbol, setSymbol] = useState('BTCUSDT');
  const [interval, setInterval] = useState<'1h' | '4h' | '1d'>('4h');
  const [candleCount, setCandleCount] = useState<200 | 1000 | 2000 | 5000>(1000);
  const [profile, setProfile] = useState<'taker' | 'maker' | 'mixed'>('mixed');
  const [fundingBps, setFundingBps] = useState(1);
  const [chartMode, setChartMode] = useState<'equity' | 'drawdown'>('equity');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sweep, setSweep] = useState<SweepResponse | null>(null);

  const runSweep = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/grok/validation/sweep', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol,
          interval,
          candleCount,
          executionProfile: profile,
          fundingRateBpsPer8h: fundingBps,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Validation sweep failed.');
      setSweep(data.sweep as SweepResponse);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Validation sweep failed.');
    } finally {
      setBusy(false);
    }
  };

  const base = sweep?.baselineReport;

  return (
    <div className="space-y-4 min-w-0">
      <Panel className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <StatusBadge label="GROK ATR VALIDATION" tone="warning" />
          <select
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            className="bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 font-mono text-[#eceff4]"
          >
            {['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'].map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <select
            value={interval}
            onChange={(e) => setInterval(e.target.value as '1h' | '4h' | '1d')}
            className="bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 font-mono text-[#eceff4]"
          >
            <option value="1h">1h</option>
            <option value="4h">4h</option>
            <option value="1d">1d</option>
          </select>
          <select
            value={candleCount}
            onChange={(e) => setCandleCount(Number(e.target.value) as 200 | 1000 | 2000 | 5000)}
            className="bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 font-mono text-[#eceff4]"
          >
            <option value={200}>200 candles</option>
            <option value={1000}>1,000 candles</option>
            <option value={2000}>2,000 candles</option>
            <option value={5000}>5,000 candles</option>
          </select>
          <select
            value={profile}
            onChange={(e) => setProfile(e.target.value as 'taker' | 'maker' | 'mixed')}
            className="bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 text-[#eceff4]"
          >
            <option value="taker">Taker Execution</option>
            <option value="maker">Maker Limit Sim</option>
            <option value="mixed">Mixed (Maker Entry/TP, Taker SL)</option>
          </select>
          <label className="flex items-center gap-1.5 text-[#8b95a5]">
            Funding
            <select
              value={fundingBps}
              onChange={(e) => setFundingBps(Number(e.target.value))}
              className="bg-[#141921] border border-white/[0.1] rounded-md px-2 py-1.5 font-mono text-[#eceff4]"
            >
              <option value={0}>0 bps/8h</option>
              <option value={1}>1 bps/8h</option>
              <option value={2}>2 bps/8h</option>
            </select>
          </label>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={() => void runSweep()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#34d399]/15 hover:bg-[#34d399]/25 border border-[#34d399]/30 text-[12px] font-medium text-[#34d399] disabled:opacity-50"
        >
          <Play className="w-3.5 h-3.5" />
          {busy ? 'Running validation…' : 'Run ATR Validation Sweep'}
        </button>
      </Panel>

      {error && (
        <div className="px-3.5 py-2.5 rounded-lg border border-[#f87171]/30 bg-[#f87171]/10 text-[12px] text-[#f87171]">
          {error}
        </div>
      )}

      {!sweep && (
        <Panel className="p-6 text-center text-[12px] text-[#8b95a5]">
          Runs the preserved original <span className="font-mono text-[#eceff4]">ATR Channel Breakdown</span> baseline separately alongside 8 controlled variants across 200 / 1,000 / 2,000 / 5,000 real completed candles with maker/taker/mixed execution, walk-forward, overfitting, and look-ahead checks.
        </Panel>
      )}

      {sweep && base && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-[#8b95a5]">
            <StatusBadge label={`DATA: ${sweep.actualCandles}/${sweep.requestedCandles} BARS (${sweep.provider})`} tone={sweep.shortfall ? 'warning' : 'positive'} />
            <StatusBadge label={sweep.lookAheadCheck.passed ? 'LOOK-AHEAD: PASS (0)' : 'LOOK-AHEAD: FAIL'} tone={sweep.lookAheadCheck.passed ? 'positive' : 'negative'} />
            <StatusBadge label={`STABILITY: ${sweep.parameterSensitivity.stabilityRatioPct}%`} tone={sweep.parameterSensitivity.stabilityRatioPct >= 66 ? 'positive' : 'warning'} />
            {sweep.freshness.isStale && <StatusBadge label={`STALE (${sweep.freshness.ageMinutes ?? '?'}m)`} tone="warning" />}
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
            <KpiCard label="Baseline Net P&L" value={fmtUsdSigned(base.overall.netPnlUsd)} meta={`Gross ${fmtUsdSigned(base.overall.grossPnlUsd)}`} tone={base.overall.netPnlUsd >= 0 ? 'positive' : 'negative'} />
            <KpiCard label="OOS Holdout P&L" value={fmtUsdSigned(base.splits.holdout.netPnlUsd)} meta={`${base.splits.holdout.trades}t · PF ${base.splits.holdout.profitFactor ?? '—'}`} tone={base.splits.holdout.netPnlUsd >= 0 ? 'positive' : 'negative'} />
            <KpiCard label="Win Rate / Exp" value={`${base.overall.winRatePct.toFixed(1)}%`} meta={`Exp ${fmtUsdSigned(base.overall.expectancyUsd)} · ${base.overall.trades}t`} />
            <KpiCard label="Max Drawdown" value={`${base.overall.maxDrawdownPct.toFixed(2)}%`} meta={`Sharpe ${base.overall.sharpeRatio} · Sortino ${base.overall.sortinoRatio}`} tone="negative" />
            <KpiCard label="Total Costs" value={`$${base.overall.totalCostsUsd.toFixed(2)}`} meta={`Fees $${base.overall.feesUsd.toFixed(1)} · AS $${base.overall.adverseSelectionUsd.toFixed(1)}`} />
            <KpiCard label="Avg Hold" value={`${base.overall.avgHoldingHours.toFixed(1)}h`} meta={`${base.overall.avgHoldingBars.toFixed(1)} bars · ${sweep.executionProfile.toUpperCase()}`} />
          </div>

          {base.makerStats && (
            <Panel className="px-4 py-2.5 flex flex-wrap items-center gap-4 text-[11px] font-mono text-[#8b95a5]">
              <span className="text-[#eceff4] font-semibold">Maker Execution Sim:</span>
              <span>Orders {base.makerStats.ordersSubmitted}</span>
              <span>Full {base.makerStats.fullFills}</span>
              <span>Partial {base.makerStats.partialFills}</span>
              <span>Expired {base.makerStats.expiredOrders}</span>
              <span>Cancelled {base.makerStats.cancelledOrders}</span>
              <span>Fill Rate {base.makerStats.fillRatePct}%</span>
              <span>Adverse Sel. ${base.makerStats.totalAdverseSelectionUsd.toFixed(2)}</span>
            </Panel>
          )}

          {base.overfittingDiagnostics.flags.length > 0 && (
            <div className="px-3.5 py-2.5 rounded-lg border border-[#f59e0b]/30 bg-[#f59e0b]/10 text-[11px] text-[#f59e0b] space-y-1">
              <div className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="w-3.5 h-3.5" /> Validation &amp; Overfitting Diagnostics</div>
              {base.overfittingDiagnostics.flags.map((f, i) => (
                <div key={i} className="font-mono">• {f}</div>
              ))}
            </div>
          )}

          <Panel className="p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[13px] font-semibold text-[#eceff4]">Baseline {chartMode === 'equity' ? 'Equity Curve' : 'Drawdown Curve'}</h3>
              <div className="flex items-center gap-1 bg-[#141921] p-0.5 rounded-md border border-white/[0.08] text-[11px]">
                <button type="button" onClick={() => setChartMode('equity')} className={`px-2 py-0.5 rounded ${chartMode === 'equity' ? 'bg-white/[0.1] text-[#eceff4]' : 'text-[#8b95a5]'}`}>Equity</button>
                <button type="button" onClick={() => setChartMode('drawdown')} className={`px-2 py-0.5 rounded ${chartMode === 'drawdown' ? 'bg-white/[0.1] text-[#eceff4]' : 'text-[#8b95a5]'}`}>Drawdown</button>
              </div>
            </div>
            {chartMode === 'equity' ? (
              <EquityLineChart points={base.equityCurve} startingCapital={base.startingCapitalUsd} height={190} />
            ) : (
              <DrawdownChart points={base.equityCurve} height={190} />
            )}
          </Panel>

          <Panel className="overflow-hidden">
            <div className="px-4 py-2.5 border-b border-white/[0.06] flex items-center justify-between">
              <h3 className="text-[13px] font-semibold text-[#eceff4]">Original Baseline vs Experimental ATR Variants</h3>
              <span className="text-[11px] text-[#8b95a5] font-mono">{sweep.parameterSensitivity.note}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-[11px] font-mono">
                <thead>
                  <tr className="border-b border-white/[0.06] text-[#5f6878] text-left">
                    <th className="py-2 px-4">Variant</th>
                    <th className="py-2 px-2 text-right">Trades</th>
                    <th className="py-2 px-2 text-right">WR</th>
                    <th className="py-2 px-2 text-right">Train</th>
                    <th className="py-2 px-2 text-right">Val</th>
                    <th className="py-2 px-2 text-right">Holdout</th>
                    <th className="py-2 px-2 text-right">Net P&amp;L</th>
                    <th className="py-2 px-2 text-right">PF</th>
                    <th className="py-2 px-2 text-right">DD</th>
                    <th className="py-2 px-2 text-right">WF+</th>
                    <th className="py-2 px-3">Sample</th>
                  </tr>
                </thead>
                <tbody>
                  {sweep.variants.map((v) => (
                    <tr key={v.variantId} className={`border-b border-white/[0.04] ${v.isBaseline ? 'bg-[#34d399]/[0.04]' : ''}`}>
                      <td className="py-2 px-4 font-sans text-[#eceff4]">
                        {v.label} {v.isBaseline && <span className="ml-1 text-[10px] font-mono text-[#34d399]">BASELINE</span>}
                      </td>
                      <td className="py-2 px-2 text-right text-[#8b95a5]">{v.overall.trades}</td>
                      <td className="py-2 px-2 text-right text-[#8b95a5]">{v.overall.winRatePct.toFixed(1)}%</td>
                      <td className={`py-2 px-2 text-right ${v.trainNetPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}`}>{fmtUsdSigned(v.trainNetPnlUsd, 0)}</td>
                      <td className={`py-2 px-2 text-right ${v.valNetPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}`}>{fmtUsdSigned(v.valNetPnlUsd, 0)}</td>
                      <td className={`py-2 px-2 text-right ${v.holdoutNetPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}`}>{fmtUsdSigned(v.holdoutNetPnlUsd, 0)}</td>
                      <td className={`py-2 px-2 text-right font-semibold ${v.overall.netPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}`}>{fmtUsdSigned(v.overall.netPnlUsd, 0)}</td>
                      <td className="py-2 px-2 text-right text-[#8b95a5]">{v.overall.profitFactor ?? '—'}</td>
                      <td className="py-2 px-2 text-right text-[#f87171]">{v.overall.maxDrawdownPct.toFixed(1)}%</td>
                      <td className="py-2 px-2 text-right text-[#8b95a5]">{v.walkForwardPositiveFolds}/{v.walkForwardTotalFolds}</td>
                      <td className="py-2 px-3">
                        <StatusBadge
                          label={v.sampleFlag === 'ADEQUATE' ? 'OK' : v.sampleFlag === 'LOW_SAMPLE' ? 'LOW' : 'INSUFF'}
                          tone={v.sampleFlag === 'ADEQUATE' ? 'positive' : 'warning'}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Panel className="p-4 space-y-2">
              <h3 className="text-[13px] font-semibold text-[#eceff4]">Baseline Performance by Regime</h3>
              <div className="divide-y divide-white/[0.04] text-[11px] font-mono">
                {Object.entries(base.byRegime).map(([reg, r]) => (
                  <div key={reg} className="py-1.5 flex items-center justify-between gap-2">
                    <span className="text-[#eceff4]">{reg}</span>
                    <span className="text-[#8b95a5]">{r.trades}t · {r.winRatePct}% {r.insufficientSample ? '(low n)' : ''}</span>
                    <span className={r.netPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}>{fmtUsdSigned(r.netPnlUsd, 0)}</span>
                  </div>
                ))}
              </div>
            </Panel>

            <Panel className="p-4 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-[13px] font-semibold text-[#eceff4]">Walk-Forward (4-Fold)</h3>
                <span className="inline-flex items-center gap-1 text-[10px] font-mono text-[#34d399]">
                  <ShieldCheck className="w-3 h-3" /> {sweep.lookAheadCheck.note}
                </span>
              </div>
              <div className="divide-y divide-white/[0.04] text-[11px] font-mono">
                {base.walkForward.map((f) => (
                  <div key={f.fold} className="py-1.5 flex items-center justify-between gap-2">
                    <span className="text-[#eceff4]">Fold {f.fold} ({f.startIso} → {f.endIso})</span>
                    <span className="text-[#8b95a5]">{f.trades}t · DD {f.maxDrawdownPct.toFixed(1)}%</span>
                    <span className={f.netPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}>{fmtUsdSigned(f.netPnlUsd, 0)}</span>
                  </div>
                ))}
              </div>
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}
