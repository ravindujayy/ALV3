import { useEffect, useState } from 'react';
import { Pause, Play, RefreshCw, RotateCcw, ShieldAlert, X } from 'lucide-react';
import { KpiCard, Panel, StatusBadge, fmtUsdPlain, fmtUsdSigned } from '../ui';
import { DrawdownChart, EquityLineChart } from '../vibe/VibeCharts';

interface ForwardOrder {
  id: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  status: string;
  limitPrice: number;
  targetNotionalUsd: number;
  filledNotionalUsd: number;
  ageBars: number;
  lastNote: string;
}

interface ForwardPosition {
  id: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  currentPrice: number;
  remainingNotionalUsd: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  partialTaken: boolean;
  unrealizedPnlUsd: number;
  barsHeld: number;
  executionEntryType: string;
}

interface ForwardTrade {
  id: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  exitIso: string;
  entryPrice: number;
  exitPrice: number;
  exitReason: string;
  executionEntryType: string;
  executionExitType: string;
  totalCostsUsd: number;
  netPnlUsd: number;
  holdingHours: number;
}

interface ForwardExperiment {
  experimentId: string;
  engine: 'vibe' | 'grok';
  label: string;
  strategyId: string;
  strategyName: string;
  interval: string;
  symbols: string[];
  mode: 'PAPER';
  enabled: boolean;
  status: 'WAITING_DATA' | 'RUNNING' | 'PAUSED' | 'STALE_DATA' | 'DATA_ERROR' | 'CIRCUIT_BREAKER_HALT';
  statusReason: string;
  haltedReason: string | null;
  lastTickAt: string | null;
  lastSuccessfulDataAt: string | null;
  dataProvider: string | null;
  consecutiveDataErrors: number;
  lastDataError: string | null;
  risk: {
    executionProfile: 'taker' | 'maker' | 'mixed';
    fundingRateBpsPer8h: number;
    riskPerTradePct: number;
    maxDrawdownPct: number;
    dailyLossLimitPct: number;
  };
  openPositions: ForwardPosition[];
  activeOrders: ForwardOrder[];
  closedTrades: ForwardTrade[];
  equityCurve: Array<{ timestamp: number; equityUsd: number; drawdownPct: number }>;
  historicalReference: {
    datasetNote: string;
    costAssumption: string;
    netPnlNote: string;
    oosNote: string;
  };
  forwardMetrics: {
    startingCapitalUsd: number;
    equityUsd: number;
    peakEquityUsd: number;
    drawdownPct: number;
    grossPnlUsd: number;
    realizedPnlUsd: number;
    unrealizedPnlUsd: number;
    netPnlUsd: number;
    returnPct: number;
    feesUsd: number;
    slippageAndSpreadUsd: number;
    adverseSelectionUsd: number;
    fundingCostUsd: number;
    totalCostsUsd: number;
    closedTrades: number;
    openPositions: number;
    activeOrders: number;
    winRatePct: number;
    expectancyUsd: number;
    profitFactor: number | null;
    avgHoldingHours: number;
    sampleFlag: string;
    byPair: Record<string, { trades: number; wins: number; netPnlUsd: number; openPos: number }>;
    byDirection: { LONG: { trades: number; netPnlUsd: number }; SHORT: { trades: number; netPnlUsd: number } };
    byRegime: Record<string, { trades: number; wins: number; netPnlUsd: number }>;
    makerStats: { ordersSubmitted: number; fullFills: number; partialFills: number; expiredOrders: number; cancelledOrders: number; fillRatePct: number };
  };
}

function statusTone(status: ForwardExperiment['status']): 'positive' | 'warning' | 'negative' | 'neutral' | 'info' {
  if (status === 'RUNNING') return 'positive';
  if (status === 'WAITING_DATA' || status === 'STALE_DATA') return 'warning';
  if (status === 'DATA_ERROR' || status === 'CIRCUIT_BREAKER_HALT') return 'negative';
  return 'neutral';
}

export function Phase4ForwardPanel() {
  const [experiments, setExperiments] = useState<ForwardExperiment[]>([]);
  const [selectedId, setSelectedId] = useState<string>('exp_vibe_v2_mom_brk_4h');
  const [chartMode, setChartMode] = useState<'equity' | 'drawdown'>('equity');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = async () => {
    try {
      const res = await fetch('/api/phase4/experiments');
      const data = await res.json();
      if (Array.isArray(data?.experiments)) {
        setExperiments(data.experiments);
      }
    } catch {
      setNotice('Failed to load Phase 4 forward experiments.');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const act = async (url: string, body?: unknown, label?: string) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Action failed.');
      if (Array.isArray(data.experiments)) setExperiments(data.experiments);
      if (label) setNotice(label);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  const selected = experiments.find((e) => e.experimentId === selectedId) ?? experiments[0] ?? null;

  return (
    <div className="space-y-4 min-w-0">
      <Panel className="px-4 py-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
          <StatusBadge label="PHASE 4 · PAPER ONLY (LIVE LOCKED)" tone="warning" />
          <span className="text-[#8b95a5]">
            3 strictly isolated forward experiments · Historical backtest metrics are never blended with forward paper results
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void load()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-white/[0.1] text-[11px] text-[#8b95a5] hover:text-[#eceff4]"
          >
            <RefreshCw className="w-3 h-3" /> Refresh
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void act('/api/phase4/experiments/tick-all', undefined, 'Ticked all enabled Phase 4 experiments.')}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-[#34d399]/30 bg-[#34d399]/10 text-[11px] text-[#34d399] disabled:opacity-40"
          >
            <Play className="w-3 h-3" /> Tick Enabled
          </button>
        </div>
      </Panel>

      {notice && (
        <div className="px-3.5 py-2 rounded-lg border border-white/[0.08] bg-[#141921] text-[12px] text-[#eceff4]">
          {notice}
        </div>
      )}

      {/* Three independent experiment summary cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        {experiments.map((exp) => {
          const active = exp.experimentId === selected?.experimentId;
          const fm = exp.forwardMetrics;
          return (
            <button
              key={exp.experimentId}
              type="button"
              onClick={() => setSelectedId(exp.experimentId)}
              className={`text-left rounded-lg border p-3.5 transition-colors space-y-2 ${
                active ? 'border-[#34d399]/40 bg-[#131a24]' : 'border-white/[0.08] bg-[#0f141c] hover:border-white/[0.16]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[12px] font-semibold text-[#eceff4]">{exp.label}</div>
                  <div className="text-[10px] font-mono text-[#5f6878]">{exp.strategyId} · {exp.interval} · {exp.risk.executionProfile.toUpperCase()}</div>
                </div>
                <StatusBadge label={exp.status} tone={statusTone(exp.status)} />
              </div>
              <div className="flex items-baseline justify-between font-mono">
                <span className="text-[15px] font-semibold text-[#eceff4]">{fmtUsdPlain(fm.equityUsd)}</span>
                <span className={`text-[12px] ${fm.netPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}`}>
                  {fmtUsdSigned(fm.netPnlUsd)} ({fm.returnPct >= 0 ? '+' : ''}{fm.returnPct.toFixed(2)}%)
                </span>
              </div>
              <div className="flex items-center justify-between text-[10px] font-mono text-[#8b95a5]">
                <span>{fm.closedTrades} closed · {fm.openPositions} open · {fm.activeOrders} ord</span>
                <span>DD {fm.drawdownPct.toFixed(2)}%</span>
              </div>
            </button>
          );
        })}
      </div>

      {selected && (
        <div className="space-y-4">
          {/* Controls & honest data status bar */}
          <Panel className="px-4 py-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="text-[14px] font-semibold text-[#eceff4]">{selected.label}</span>
                  <StatusBadge label={selected.status} tone={statusTone(selected.status)} />
                  <StatusBadge label={selected.forwardMetrics.sampleFlag} tone={selected.forwardMetrics.closedTrades >= 30 ? 'positive' : 'neutral'} />
                </div>
                <p className="text-[11px] text-[#8b95a5]">{selected.statusReason}</p>
                <p className="text-[10px] font-mono text-[#5f6878]">
                  Provider: {selected.dataProvider ?? 'none yet'} · Last data: {selected.lastSuccessfulDataAt ?? 'never'} · Errors: {selected.consecutiveDataErrors}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <select
                  value={selected.risk.executionProfile}
                  disabled={busy}
                  onChange={(e) =>
                    void act(
                      `/api/phase4/experiments/${selected.experimentId}/config`,
                      { executionProfile: e.target.value },
                      `Execution profile set to ${e.target.value.toUpperCase()}.`
                    )
                  }
                  className="bg-[#141921] border border-white/[0.1] rounded px-2 py-1 text-[#eceff4]"
                >
                  <option value="mixed">Mixed</option>
                  <option value="maker">Maker Limit</option>
                  <option value="taker">Taker Market</option>
                </select>
                {selected.haltedReason ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void act(`/api/phase4/experiments/${selected.experimentId}/reset-guard`, undefined, 'Circuit breaker reset (PAUSED).')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#f59e0b]/40 bg-[#f59e0b]/10 text-[#f59e0b]"
                  >
                    <RotateCcw className="w-3 h-3" /> Reset Guard
                  </button>
                ) : selected.enabled ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void act(`/api/phase4/experiments/${selected.experimentId}/pause`, undefined, 'Experiment paused.')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-white/[0.15] text-[#eceff4]"
                  >
                    <Pause className="w-3 h-3" /> Pause
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void act(`/api/phase4/experiments/${selected.experimentId}/start`, undefined, 'Experiment enabled for forward monitoring.')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#34d399]/30 bg-[#34d399]/10 text-[#34d399]"
                  >
                    <Play className="w-3 h-3" /> Start
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void act(`/api/phase4/experiments/${selected.experimentId}/tick`, undefined, 'Completed forward paper tick.')}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#60a5fa]/30 bg-[#60a5fa]/10 text-[#60a5fa]"
                >
                  <RefreshCw className="w-3 h-3" /> Tick Now
                </button>
              </div>
            </div>

            {selected.haltedReason && (
              <div className="px-3 py-2 rounded border border-[#f87171]/30 bg-[#f87171]/10 text-[11px] text-[#f87171] flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" /> {selected.haltedReason}
              </div>
            )}
          </Panel>

          {/* Forward paper KPI cards (STRICTLY forward data) */}
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
            <KpiCard label="Forward Equity" value={fmtUsdPlain(selected.forwardMetrics.equityUsd)} meta={`Start ${fmtUsdPlain(selected.forwardMetrics.startingCapitalUsd)}`} />
            <KpiCard label="Forward Net P&L" value={fmtUsdSigned(selected.forwardMetrics.netPnlUsd)} meta={`Unreal ${fmtUsdSigned(selected.forwardMetrics.unrealizedPnlUsd)}`} tone={selected.forwardMetrics.netPnlUsd >= 0 ? 'positive' : 'negative'} />
            <KpiCard label="Win Rate / PF" value={`${selected.forwardMetrics.winRatePct.toFixed(1)}%`} meta={`PF ${selected.forwardMetrics.profitFactor ?? '—'} · ${selected.forwardMetrics.closedTrades}t`} />
            <KpiCard label="Max Drawdown" value={`${selected.forwardMetrics.drawdownPct.toFixed(2)}%`} meta={`Limit ${selected.risk.maxDrawdownPct}%`} tone="negative" />
            <KpiCard label="Forward Costs" value={`$${selected.forwardMetrics.totalCostsUsd.toFixed(2)}`} meta={`Fee $${selected.forwardMetrics.feesUsd.toFixed(2)} · Fund $${selected.forwardMetrics.fundingCostUsd.toFixed(2)}`} />
            <KpiCard label="Avg Hold / Exp" value={`${selected.forwardMetrics.avgHoldingHours.toFixed(1)}h`} meta={`Exp ${fmtUsdSigned(selected.forwardMetrics.expectancyUsd)}`} />
          </div>

          {/* Strictly separated Historical Reference banner */}
          <div className="px-4 py-2.5 rounded-lg border border-white/[0.06] bg-[#0b0f16] text-[11px] text-[#8b95a5] space-y-0.5">
            <div className="font-semibold text-[#eceff4]">Read-Only Historical Backtest Reference (NOT Forward Paper Performance)</div>
            <div className="font-mono">{selected.historicalReference.datasetNote} · {selected.historicalReference.costAssumption}</div>
            <div className="font-mono">{selected.historicalReference.netPnlNote} · {selected.historicalReference.oosNote}</div>
          </div>

          {/* Equity / Drawdown chart */}
          <Panel className="p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-[13px] font-semibold text-[#eceff4]">Forward Paper {chartMode === 'equity' ? 'Equity' : 'Drawdown'}</h3>
              <div className="flex items-center gap-1 bg-[#141921] p-0.5 rounded-md border border-white/[0.08] text-[11px]">
                <button type="button" onClick={() => setChartMode('equity')} className={`px-2 py-0.5 rounded ${chartMode === 'equity' ? 'bg-white/[0.1] text-[#eceff4]' : 'text-[#8b95a5]'}`}>Equity</button>
                <button type="button" onClick={() => setChartMode('drawdown')} className={`px-2 py-0.5 rounded ${chartMode === 'drawdown' ? 'bg-white/[0.1] text-[#eceff4]' : 'text-[#8b95a5]'}`}>Drawdown</button>
              </div>
            </div>
            {chartMode === 'equity' ? (
              <EquityLineChart points={selected.equityCurve} startingCapital={selected.forwardMetrics.startingCapitalUsd} height={170} />
            ) : (
              <DrawdownChart points={selected.equityCurve} height={170} />
            )}
          </Panel>

          {/* Open Positions & Active Limit Orders */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Panel className="p-4 space-y-2">
              <h3 className="text-[13px] font-semibold text-[#eceff4]">Open Positions ({selected.openPositions.length})</h3>
              {selected.openPositions.length === 0 ? (
                <p className="text-[11px] text-[#5f6878]">No open forward paper positions.</p>
              ) : (
                <div className="divide-y divide-white/[0.04] text-[11px] font-mono">
                  {selected.openPositions.map((p) => (
                    <div key={p.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <div className="text-[#eceff4] font-semibold">{p.symbol} {p.side} · {p.executionEntryType}</div>
                        <div className="text-[#5f6878]">Entry {p.entryPrice.toFixed(2)} → {p.currentPrice.toFixed(2)} · SL {p.stopLossPrice.toFixed(2)} · TP {p.takeProfitPrice.toFixed(2)}</div>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={p.unrealizedPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}>{fmtUsdSigned(p.unrealizedPnlUsd)}</span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void act(`/api/phase4/experiments/${selected.experimentId}/positions/${p.id}/close`, undefined, `Closed ${p.symbol} paper position.`)}
                          className="p-1 rounded border border-white/[0.1] text-[#8b95a5] hover:text-[#f87171]"
                          title="Close position"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Panel>

            <Panel className="p-4 space-y-2">
              <h3 className="text-[13px] font-semibold text-[#eceff4]">Active Limit Orders ({selected.activeOrders.length})</h3>
              {selected.activeOrders.length === 0 ? (
                <p className="text-[11px] text-[#5f6878]">No resting limit orders (Maker fills: {selected.forwardMetrics.makerStats.fullFills} full / {selected.forwardMetrics.makerStats.partialFills} partial / {selected.forwardMetrics.makerStats.expiredOrders} exp / {selected.forwardMetrics.makerStats.cancelledOrders} cxl).</p>
              ) : (
                <div className="divide-y divide-white/[0.04] text-[11px] font-mono">
                  {selected.activeOrders.map((o) => (
                    <div key={o.id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <div className="text-[#eceff4] font-semibold">{o.symbol} {o.side} @ {o.limitPrice.toFixed(2)}</div>
                        <div className="text-[#5f6878]">{o.status} · age {o.ageBars} bar(s) · ${o.targetNotionalUsd.toFixed(0)}</div>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void act(`/api/phase4/experiments/${selected.experimentId}/orders/${o.id}/cancel`, undefined, `Cancelled ${o.symbol} order.`)}
                        className="px-2 py-0.5 rounded border border-[#f87171]/30 text-[#f87171]"
                      >
                        Cancel
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </div>

          {/* By-Pair / Direction / Regime + Closed Trades */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Panel className="p-4 space-y-2">
              <h3 className="text-[13px] font-semibold text-[#eceff4]">Forward Breakdown by Pair &amp; Direction</h3>
              <div className="divide-y divide-white/[0.04] text-[11px] font-mono">
                {Object.entries(selected.forwardMetrics.byPair).map(([pair, b]) => (
                  <div key={pair} className="py-1.5 flex items-center justify-between">
                    <span className="text-[#eceff4]">{pair}</span>
                    <span className="text-[#8b95a5]">{b.trades}t · {b.openPos} open</span>
                    <span className={b.netPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}>{fmtUsdSigned(b.netPnlUsd)}</span>
                  </div>
                ))}
                <div className="py-1.5 flex items-center justify-between text-[#8b95a5]">
                  <span>LONG / SHORT</span>
                  <span>L {selected.forwardMetrics.byDirection.LONG.trades}t ({fmtUsdSigned(selected.forwardMetrics.byDirection.LONG.netPnlUsd, 0)}) · S {selected.forwardMetrics.byDirection.SHORT.trades}t ({fmtUsdSigned(selected.forwardMetrics.byDirection.SHORT.netPnlUsd, 0)})</span>
                </div>
              </div>
            </Panel>

            <Panel className="p-4 space-y-2">
              <h3 className="text-[13px] font-semibold text-[#eceff4]">Recent Closed Trades ({selected.closedTrades.length})</h3>
              {selected.closedTrades.length === 0 ? (
                <p className="text-[11px] text-[#5f6878]">No forward paper trades closed yet — waiting for market signals on completed {selected.interval} candles.</p>
              ) : (
                <div className="divide-y divide-white/[0.04] text-[11px] font-mono max-h-48 overflow-y-auto">
                  {selected.closedTrades.slice(0, 15).map((t) => (
                    <div key={t.id} className="py-1.5 flex items-center justify-between gap-2">
                      <span className="text-[#eceff4]">{t.symbol} {t.side} · {t.exitReason}</span>
                      <span className="text-[#5f6878]">{t.holdingHours.toFixed(1)}h · cost ${t.totalCostsUsd.toFixed(2)}</span>
                      <span className={t.netPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}>{fmtUsdSigned(t.netPnlUsd)}</span>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}
