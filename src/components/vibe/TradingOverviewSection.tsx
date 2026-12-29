import { useMemo, useState } from 'react';
import {
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Square,
  X,
} from 'lucide-react';
import type { MarketInterval } from '../../aiTypes';
import {
  closeVibePaperPosition,
  openVibePaperOrder,
  vibePaperAction,
  type DiscoveredStrategyRecord,
  type VibePaperState,
  type VibePerformanceReport,
} from '../../services/vibeClient';
import {
  Collapsible,
  ConfirmModal,
  EmptyState,
  KpiCard,
  Panel,
  StatusBadge,
  fmtRelativeTime,
  fmtUsdPlain,
  fmtUsdSigned,
} from '../ui';
import { DrawdownChart, EquityLineChart } from './VibeCharts';

type TradeFilter = 'all' | 'open' | 'closed' | 'winning' | 'losing';
type ChartRange = '24H' | '7D' | '30D' | 'ALL';
type ChartMetric = 'equity' | 'drawdown';

interface ActivityRow {
  id: string;
  pair: string;
  direction: 'LONG' | 'SHORT';
  entryPrice: number;
  exitPrice: number | null;
  netPnlUsd: number;
  feesUsd: number;
  status: 'OPEN' | 'CLOSED';
  timestamp: number;
  sourceLabel: string;
}

const TIMEFRAMES: MarketInterval[] = ['1m', '5m', '15m', '1h', '4h', '1d'];

export function TradingOverviewSection({
  state,
  performance,
  discoveredStrategies,
  onStateChange,
  onNavigate,
}: {
  state: VibePaperState;
  performance: VibePerformanceReport | null;
  discoveredStrategies: DiscoveredStrategyRecord[];
  onStateChange: (next: VibePaperState) => void;
  onNavigate: (tab: 'strategies' | 'validation' | 'risk' | 'history') => void;
}) {
  const [chartRange, setChartRange] = useState<ChartRange>('ALL');
  const [chartMetric, setChartMetric] = useState<ChartMetric>('equity');
  const [tradeFilter, setTradeFilter] = useState<TradeFilter>('all');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resetOpen, setResetOpen] = useState(false);

  // Quick manual simulated order state (hidden inside expandable section)
  const [orderSymbol, setOrderSymbol] = useState(state.symbols[0] || 'BTCUSDT');
  const [orderInterval, setOrderInterval] = useState<MarketInterval>(
    state.risk.defaultTimeframe || '1h'
  );
  const [orderSide, setOrderSide] = useState<'LONG' | 'SHORT'>('LONG');
  const [orderNotional, setOrderNotional] = useState('500');
  const [orderSl, setOrderSl] = useState('2');
  const [orderTp, setOrderTp] = useState('4');

  const s = state.summary;
  const totalPnlUsd = s.realizedPnlUsd + s.unrealizedPnlUsd;

  // Compute Today's P&L strictly from real UTC closed trades today + live unrealized if any
  const todayUtc = new Date().toISOString().slice(0, 10);
  const todayRealized = useMemo(() => {
    const perfDay = performance?.dailyPnl.find((d) => d.date === todayUtc);
    if (perfDay) return { netPnlUsd: perfDay.netPnlUsd, trades: perfDay.trades };
    const startOfDay = Date.UTC(
      new Date().getUTCFullYear(),
      new Date().getUTCMonth(),
      new Date().getUTCDate()
    );
    const todaysTrades = state.trades.filter((t) => t.closedAt >= startOfDay);
    return {
      netPnlUsd: todaysTrades.reduce((acc, t) => acc + t.netPnlUsd, 0),
      trades: todaysTrades.length,
    };
  }, [performance, state.trades, todayUtc]);

  const maxDrawdownPct = useMemo(() => {
    const curveMax = state.equityCurve.reduce((m, p) => Math.max(m, p.drawdownPct || 0), 0);
    return Math.max(curveMax, s.currentDrawdownPct || 0);
  }, [state.equityCurve, s.currentDrawdownPct]);

  const filteredCurve = useMemo(() => {
    const pts = state.equityCurve;
    if (chartRange === 'ALL' || pts.length <= 2) return pts;
    const now = pts[pts.length - 1]?.timestamp ?? Date.now();
    const ms =
      chartRange === '24H'
        ? 24 * 3_600_000
        : chartRange === '7D'
          ? 7 * 24 * 3_600_000
          : 30 * 24 * 3_600_000;
    const cutoff = now - ms;
    const slice = pts.filter((p) => p.timestamp >= cutoff);
    return slice.length >= 2 ? slice : pts;
  }, [state.equityCurve, chartRange]);

  const activityRows = useMemo<ActivityRow[]>(() => {
    const openRows: ActivityRow[] = state.positions.map((p) => ({
      id: p.id,
      pair: p.symbol,
      direction: p.side,
      entryPrice: p.entryPrice,
      exitPrice: null,
      netPnlUsd: p.unrealizedPnlUsd,
      feesUsd: p.entryFeeUsd + p.entrySlippageUsd + p.entrySpreadUsd,
      status: 'OPEN',
      timestamp: p.openedAt,
      sourceLabel: p.strategyName || p.source,
    }));
    const closedRows: ActivityRow[] = state.trades.map((t) => ({
      id: t.id,
      pair: t.symbol,
      direction: t.side,
      entryPrice: t.entryPrice,
      exitPrice: t.exitPrice,
      netPnlUsd: t.netPnlUsd,
      feesUsd: t.totalCostsUsd,
      status: 'CLOSED',
      timestamp: t.closedAt,
      sourceLabel: t.strategyName || t.source,
    }));
    const combined = [...openRows, ...closedRows].sort((a, b) => b.timestamp - a.timestamp);
    return combined.filter((row) => {
      if (tradeFilter === 'open') return row.status === 'OPEN';
      if (tradeFilter === 'closed') return row.status === 'CLOSED';
      if (tradeFilter === 'winning') return row.netPnlUsd > 0;
      if (tradeFilter === 'losing') return row.netPnlUsd < 0;
      return true;
    });
  }, [state.positions, state.trades, tradeFilter]);

  const activeStrategies = state.strategies.filter((st) => st.status === 'PAPER TRADING');
  const activeStrategy = activeStrategies[0] ?? null;
  const activeDiscovered = activeStrategy
    ? discoveredStrategies.find(
        (d) => d.id === activeStrategy.id || d.nickname === activeStrategy.config.name
      )
    : discoveredStrategies.find((d) => d.lifecycle === 'PAPER_ACTIVE');

  const latestBacktest = activeStrategy
    ? state.backtests.find((b) => b.strategyId === activeStrategy.id)
    : state.backtests[0];
  const hasValidation = latestBacktest ? Boolean(state.validations?.[latestBacktest.id]) : false;

  const statusTone =
    state.status === 'running'
      ? 'positive'
      : state.status === 'paused'
        ? 'warning'
        : state.status === 'emergency_stopped'
          ? 'negative'
          : 'neutral';

  const runAction = async (
    action: 'start' | 'pause' | 'resume' | 'stop' | 'tick' | 'reset'
  ) => {
    setBusyAction(action);
    setError(null);
    try {
      const res = await vibePaperAction(action);
      onStateChange(res.state);
      if (action === 'reset') setResetOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleClosePosition = async (id: string) => {
    setBusyAction(`close:${id}`);
    setError(null);
    try {
      const res = await closeVibePaperPosition(id);
      onStateChange(res.state);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to close position.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleManualOrder = async () => {
    setBusyAction('order');
    setError(null);
    try {
      const res = await openVibePaperOrder({
        symbol: orderSymbol,
        interval: orderInterval,
        side: orderSide,
        notionalUsd: Number(orderNotional),
        stopLossPct: Number(orderSl),
        takeProfitPct: Number(orderTp),
        marketType: 'perp',
      });
      onStateChange(res.state);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Simulated order rejected.');
    } finally {
      setBusyAction(null);
    }
  };

  const filters: Array<{ id: TradeFilter; label: string }> = [
    { id: 'all', label: 'All' },
    { id: 'open', label: 'Open' },
    { id: 'closed', label: 'Closed' },
    { id: 'winning', label: 'Winning' },
    { id: 'losing', label: 'Losing' },
  ];

  return (
    <div className="space-y-5">
      {/* Compact lifecycle toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-1">
        <div className="flex items-center gap-3 flex-wrap min-w-0">
          <StatusBadge label={state.status.replace('_', ' ').toUpperCase()} tone={statusTone} />
          <span className="text-[12px] text-[#5f6878]">·</span>
          <span className="text-[12px] text-[#8b95a5] font-mono">
            Last tick {fmtRelativeTime(state.lastTickAt)}
          </span>
          {state.pauseReason && (
            <>
              <span className="text-[12px] text-[#5f6878]">·</span>
              <span className="text-[12px] text-[#fbbf24] truncate max-w-xs">{state.pauseReason}</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {state.status === 'running' ? (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void runAction('pause')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-[#eceff4] bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] rounded-md disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Pause className="w-3.5 h-3.5" aria-hidden="true" />
              Pause
            </button>
          ) : state.status === 'paused' ? (
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void runAction('resume')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-[#090b0e] bg-[#34d399] hover:bg-[#4ade80] rounded-md disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              Resume
            </button>
          ) : (
            <button
              type="button"
              disabled={busyAction !== null || state.status === 'emergency_stopped'}
              onClick={() => void runAction('start')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-semibold text-[#090b0e] bg-[#34d399] hover:bg-[#4ade80] rounded-md disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              Start Paper Bot
            </button>
          )}
          <button
            type="button"
            disabled={busyAction !== null || state.status === 'stopped'}
            onClick={() => void runAction('stop')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-[#eceff4] bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] rounded-md disabled:opacity-40 transition-colors whitespace-nowrap"
          >
            <Square className="w-3.5 h-3.5" aria-hidden="true" />
            Stop
          </button>
          <button
            type="button"
            disabled={busyAction !== null}
            onClick={() => void runAction('tick')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-[#8b95a5] hover:text-[#eceff4] bg-white/[0.03] hover:bg-white/[0.07] border border-white/[0.08] rounded-md disabled:opacity-50 transition-colors whitespace-nowrap"
            title="Run one market mark-to-market cycle"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'tick' ? 'animate-spin' : ''}`} aria-hidden="true" />
            Tick
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-lg bg-[#f87171]/10 border border-[#f87171]/25 text-[12px] text-[#fca5a5]">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss error">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 6 Primary Performance KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <KpiCard
          label="Total Equity"
          value={fmtUsdPlain(s.totalEquityUsd, 2)}
          meta={`Start ${fmtUsdPlain(s.startingCapitalUsd, 0)}`}
          tooltip="Cash balance plus unrealized P&L across open PAPER positions."
        />
        <KpiCard
          label="Total P&L"
          value={fmtUsdSigned(totalPnlUsd, 2)}
          delta={`${s.totalReturnPct >= 0 ? '+' : ''}${s.totalReturnPct.toFixed(2)}%`}
          tone={totalPnlUsd > 0 ? 'positive' : totalPnlUsd < 0 ? 'negative' : 'neutral'}
          meta={`Costs ${fmtUsdPlain(s.totalFeesAndCostsUsd, 2)}`}
          tooltip="Combined realized and unrealized net P&L after fees, slippage, spread, and funding."
        />
        <KpiCard
          label="Today's P&L"
          value={fmtUsdSigned(todayRealized.netPnlUsd, 2)}
          tone={
            todayRealized.netPnlUsd > 0
              ? 'positive'
              : todayRealized.netPnlUsd < 0
                ? 'negative'
                : 'neutral'
          }
          meta={`${todayRealized.trades} closed today (UTC)`}
          tooltip="Net P&L of PAPER trades closed during the current UTC day."
        />
        <KpiCard
          label="Win Rate"
          value={s.closedTradesCount > 0 ? `${s.winRatePct.toFixed(1)}%` : '—'}
          tone={
            s.closedTradesCount === 0
              ? 'neutral'
              : s.winRatePct >= 50
                ? 'positive'
                : 'negative'
          }
          meta={
            s.closedTradesCount > 0
              ? `${s.closedTradesCount} trades${s.profitFactor != null ? ` · PF ${s.profitFactor.toFixed(2)}` : ''}`
              : 'No closed trades'
          }
        />
        <KpiCard
          label="Maximum Drawdown"
          value={`-${maxDrawdownPct.toFixed(2)}%`}
          tone={
            maxDrawdownPct >= state.risk.maxDrawdownPct * 0.8
              ? 'negative'
              : maxDrawdownPct >= state.risk.maxDrawdownPct * 0.5
                ? 'warning'
                : 'neutral'
          }
          meta={`Current -${s.currentDrawdownPct.toFixed(2)}% · Max ${state.risk.maxDrawdownPct}%`}
          tooltip="Worst recorded peak-to-trough equity drop in this PAPER account."
        />
        <KpiCard
          label="Active Positions"
          value={String(s.openPositionsCount)}
          meta={`Limit ${state.risk.maxSimultaneousPositions} · ${fmtUsdPlain(s.openNotionalUsd, 0)}`}
        />
      </div>

      {/* Main Chart + Strategy Overview */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <Panel className="xl:col-span-2 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-4">
              <h2 className="text-[14px] font-semibold text-[#eceff4]">
                {chartMetric === 'equity' ? 'Equity Curve' : 'Drawdown'}
              </h2>
              <div className="flex items-center gap-2 text-[12px]">
                <button
                  type="button"
                  onClick={() => setChartMetric('equity')}
                  className={
                    chartMetric === 'equity'
                      ? 'text-[#58a6ff] font-medium'
                      : 'text-[#5f6878] hover:text-[#8b95a5]'
                  }
                >
                  Equity
                </button>
                <span className="text-white/15">·</span>
                <button
                  type="button"
                  onClick={() => setChartMetric('drawdown')}
                  className={
                    chartMetric === 'drawdown'
                      ? 'text-[#58a6ff] font-medium'
                      : 'text-[#5f6878] hover:text-[#8b95a5]'
                  }
                >
                  Drawdown
                </button>
              </div>
            </div>
            <div className="flex items-center gap-1">
              {(['24H', '7D', '30D', 'ALL'] as ChartRange[]).map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setChartRange(r)}
                  className={`px-2 py-1 text-[11px] font-mono rounded transition-colors ${
                    chartRange === r
                      ? 'bg-white/[0.08] text-[#eceff4]'
                      : 'text-[#5f6878] hover:text-[#8b95a5]'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          {chartMetric === 'equity' ? (
            <EquityLineChart
              points={filteredCurve}
              startingCapital={s.startingCapitalUsd}
              height={230}
            />
          ) : (
            <DrawdownChart points={filteredCurve} height={230} />
          )}
        </Panel>

        <Panel className="p-4 sm:p-5 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[14px] font-semibold text-[#eceff4]">Strategy Overview</h2>
              <button
                type="button"
                onClick={() => onNavigate('strategies')}
                className="text-[12px] text-[#58a6ff] hover:text-[#79b8ff] transition-colors"
              >
                Manage
              </button>
            </div>

            {activeStrategy ? (
              <dl className="divide-y divide-white/[0.06] text-[13px]">
                <div className="py-2 flex items-center justify-between gap-3">
                  <dt className="text-[#8b95a5]">Active strategy</dt>
                  <dd className="font-medium text-[#eceff4] truncate max-w-[180px]">
                    {activeStrategy.config.name}
                  </dd>
                </div>
                <div className="py-2 flex items-center justify-between gap-3">
                  <dt className="text-[#8b95a5]">Trading pair</dt>
                  <dd className="font-mono text-[#eceff4]">{activeStrategy.config.symbol}</dd>
                </div>
                <div className="py-2 flex items-center justify-between gap-3">
                  <dt className="text-[#8b95a5]">Timeframe</dt>
                  <dd className="font-mono text-[#eceff4]">{activeStrategy.config.timeframe}</dd>
                </div>
                <div className="py-2 flex items-center justify-between gap-3">
                  <dt className="text-[#8b95a5]">Strategy status</dt>
                  <dd>
                    <StatusBadge label="ACTIVE (PAPER)" tone="positive" />
                  </dd>
                </div>
                <div className="py-2 flex items-center justify-between gap-3">
                  <dt className="text-[#8b95a5]">Validation</dt>
                  <dd>
                    <StatusBadge
                      label={
                        activeDiscovered
                          ? activeDiscovered.validationStatus
                          : hasValidation
                            ? 'VALIDATED'
                            : 'PENDING'
                      }
                      tone={
                        activeDiscovered?.validationStatus === 'PASSED' || hasValidation
                          ? 'positive'
                          : activeDiscovered?.validationStatus === 'REJECTED'
                            ? 'negative'
                            : 'neutral'
                      }
                    />
                  </dd>
                </div>
                <div className="py-2 flex items-center justify-between gap-3">
                  <dt className="text-[#8b95a5]">Risk limits</dt>
                  <dd className="font-mono tabular-nums text-[12px] text-[#eceff4]">
                    {state.risk.maxPositionPct}% pos · {state.risk.maxDailyLossPct}% day
                  </dd>
                </div>
              </dl>
            ) : (
              <div className="py-4 space-y-2">
                <p className="text-[13px] font-medium text-[#eceff4]">No active strategy selected</p>
                <p className="text-[12px] text-[#8b95a5] leading-relaxed">
                  Review validated strategies in the Strategies workspace to approve one for PAPER simulation.
                </p>
                <dl className="pt-2 divide-y divide-white/[0.06] text-[12px]">
                  <div className="py-2 flex items-center justify-between">
                    <dt className="text-[#8b95a5]">Monitored pairs</dt>
                    <dd className="font-mono text-[#eceff4]">{state.symbols.join(', ')}</dd>
                  </div>
                  <div className="py-2 flex items-center justify-between">
                    <dt className="text-[#8b95a5]">Risk cap</dt>
                    <dd className="font-mono tabular-nums text-[#eceff4]">
                      {state.risk.maxPositionPct}% pos · {state.risk.maxDrawdownPct}% DD
                    </dd>
                  </div>
                  <div className="py-2 flex items-center justify-between">
                    <dt className="text-[#8b95a5]">Enabled alpha rules</dt>
                    <dd className="font-mono tabular-nums text-[#eceff4]">
                      {(state.alphaRules ?? []).filter((r) => r.enabled).length}
                    </dd>
                  </div>
                </dl>
              </div>
            )}
          </div>

          <div className="flex items-center gap-3 pt-2 border-t border-white/[0.06] text-[12px]">
            <button
              type="button"
              onClick={() => onNavigate('validation')}
              className="text-[#8b95a5] hover:text-[#eceff4] transition-colors"
            >
              Validation results
            </button>
            <span className="text-white/15">·</span>
            <button
              type="button"
              onClick={() => onNavigate('risk')}
              className="text-[#8b95a5] hover:text-[#eceff4] transition-colors"
            >
              Risk limits
            </button>
          </div>
        </Panel>
      </div>

      {/* Active Positions */}
      <Panel className="overflow-hidden">
        <div className="px-4 sm:px-5 py-3 border-b border-white/[0.08] flex items-center justify-between gap-3">
          <h2 className="text-[14px] font-semibold text-[#eceff4]">Active Positions</h2>
          <button
            type="button"
            onClick={() => onNavigate('risk')}
            className="text-[12px] text-[#8b95a5] hover:text-[#eceff4] transition-colors"
          >
            Risk limits
          </button>
        </div>

        {state.positions.length === 0 ? (
          <EmptyState
            title="No open positions"
            description="Positions opened by active strategies or manual PAPER orders appear here."
          />
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-white/[0.06] text-[11px] uppercase tracking-[0.04em] text-[#5f6878]">
                    <th className="py-2.5 px-5 text-left font-medium">Asset</th>
                    <th className="py-2.5 px-3 text-left font-medium">Direction</th>
                    <th className="py-2.5 px-3 text-right font-medium">Entry</th>
                    <th className="py-2.5 px-3 text-right font-medium">Current</th>
                    <th className="py-2.5 px-3 text-right font-medium">Size</th>
                    <th className="py-2.5 px-3 text-right font-medium">Unrealized P&amp;L</th>
                    <th className="py-2.5 px-3 text-right font-medium">Stop Loss</th>
                    <th className="py-2.5 px-3 text-right font-medium">Take Profit</th>
                    <th className="py-2.5 px-5 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {state.positions.map((p) => (
                    <tr key={p.id} className="hover:bg-white/[0.02] transition-colors">
                      <td className="py-3 px-5 font-mono font-medium text-[#eceff4]">{p.symbol}</td>
                      <td className="py-3 px-3">
                        <span
                          className={`text-[12px] font-medium ${
                            p.side === 'LONG' ? 'text-[#34d399]' : 'text-[#f87171]'
                          }`}
                        >
                          {p.side}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#8b95a5]">
                        {fmtUsdPlain(p.entryPrice, 2)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#eceff4]">
                        {fmtUsdPlain(p.currentPrice, 2)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#8b95a5]">
                        {fmtUsdPlain(p.notionalUsd, 0)}
                      </td>
                      <td
                        className={`py-3 px-3 text-right font-mono tabular-nums font-medium ${
                          p.unrealizedPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'
                        }`}
                      >
                        {fmtUsdSigned(p.unrealizedPnlUsd, 2)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#8b95a5]">
                        {fmtUsdPlain(p.stopLossPrice, 2)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#8b95a5]">
                        {fmtUsdPlain(p.takeProfitPrice, 2)}
                      </td>
                      <td className="py-3 px-5 text-right">
                        <button
                          type="button"
                          disabled={busyAction === `close:${p.id}`}
                          onClick={() => void handleClosePosition(p.id)}
                          className="text-[12px] font-medium text-[#8b95a5] hover:text-[#f87171] disabled:opacity-50 transition-colors"
                        >
                          {busyAction === `close:${p.id}` ? 'Closing…' : 'Close'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile cards */}
            <div className="md:hidden divide-y divide-white/[0.06]">
              {state.positions.map((p) => (
                <div key={p.id} className="p-4 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-[#eceff4]">{p.symbol}</span>
                      <span
                        className={`text-[11px] font-medium ${
                          p.side === 'LONG' ? 'text-[#34d399]' : 'text-[#f87171]'
                        }`}
                      >
                        {p.side}
                      </span>
                    </div>
                    <span
                      className={`font-mono tabular-nums text-[13px] font-semibold ${
                        p.unrealizedPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'
                      }`}
                    >
                      {fmtUsdSigned(p.unrealizedPnlUsd, 2)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[12px] font-mono tabular-nums text-[#8b95a5]">
                    <span>Entry {fmtUsdPlain(p.entryPrice, 2)}</span>
                    <span className="text-right">Now {fmtUsdPlain(p.currentPrice, 2)}</span>
                    <span>Size {fmtUsdPlain(p.notionalUsd, 0)}</span>
                    <span className="text-right">SL {fmtUsdPlain(p.stopLossPrice, 2)}</span>
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px] font-mono text-[#5f6878]">
                      TP {fmtUsdPlain(p.takeProfitPrice, 2)}
                    </span>
                    <button
                      type="button"
                      disabled={busyAction === `close:${p.id}`}
                      onClick={() => void handleClosePosition(p.id)}
                      className="text-[12px] font-medium text-[#f87171]"
                    >
                      Close position
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </Panel>

      {/* Trading Activity / Recent Trades */}
      <Panel className="overflow-hidden">
        <div className="px-4 sm:px-5 py-3.5 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h2 className="text-[14px] font-semibold text-[#eceff4]">Trading Activity</h2>
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="text-[12px] text-[#58a6ff] hover:text-[#79b8ff] transition-colors"
            >
              Full history
            </button>
          </div>

          <div className="flex items-center gap-1 overflow-x-auto thin-scrollbar">
            {filters.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setTradeFilter(f.id)}
                className={`px-2.5 py-1 text-[12px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  tradeFilter === f.id
                    ? 'bg-white/[0.08] text-[#eceff4]'
                    : 'text-[#8b95a5] hover:text-[#eceff4]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {activityRows.length === 0 ? (
          <EmptyState
            title="No matching trades"
            description={
              tradeFilter === 'all'
                ? 'Simulated PAPER trades will appear here as strategies execute.'
                : 'No trades match the selected filter.'
            }
          />
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-b border-white/[0.06] text-[11px] uppercase tracking-[0.04em] text-[#5f6878]">
                    <th className="py-2.5 px-5 text-left font-medium">Pair</th>
                    <th className="py-2.5 px-3 text-left font-medium">Direction</th>
                    <th className="py-2.5 px-3 text-right font-medium">Entry</th>
                    <th className="py-2.5 px-3 text-right font-medium">Exit</th>
                    <th className="py-2.5 px-3 text-right font-medium">Net P&amp;L</th>
                    <th className="py-2.5 px-3 text-right font-medium">Fees</th>
                    <th className="py-2.5 px-3 text-left font-medium">Status</th>
                    <th className="py-2.5 px-5 text-right font-medium">Timestamp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {activityRows.slice(0, 12).map((row) => (
                    <tr key={row.id} className="hover:bg-white/[0.02] transition-colors">
                      <td className="py-3 px-5 font-mono text-[#eceff4]">{row.pair}</td>
                      <td className="py-3 px-3">
                        <span
                          className={`text-[12px] font-medium ${
                            row.direction === 'LONG' ? 'text-[#34d399]' : 'text-[#f87171]'
                          }`}
                        >
                          {row.direction}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#8b95a5]">
                        {fmtUsdPlain(row.entryPrice, 2)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#8b95a5]">
                        {row.exitPrice !== null ? fmtUsdPlain(row.exitPrice, 2) : '—'}
                      </td>
                      <td
                        className={`py-3 px-3 text-right font-mono tabular-nums font-medium ${
                          row.netPnlUsd > 0
                            ? 'text-[#34d399]'
                            : row.netPnlUsd < 0
                              ? 'text-[#f87171]'
                              : 'text-[#8b95a5]'
                        }`}
                      >
                        {fmtUsdSigned(row.netPnlUsd, 2)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#5f6878]">
                        {fmtUsdPlain(row.feesUsd, 2)}
                      </td>
                      <td className="py-3 px-3">
                        <StatusBadge
                          label={row.status}
                          tone={row.status === 'OPEN' ? 'info' : 'neutral'}
                        />
                      </td>
                      <td className="py-3 px-5 text-right font-mono text-[12px] text-[#5f6878] whitespace-nowrap">
                        {new Date(row.timestamp).toLocaleString([], {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile compact cards */}
            <div className="md:hidden divide-y divide-white/[0.06]">
              {activityRows.slice(0, 10).map((row) => (
                <div key={row.id} className="px-4 py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[13px] font-medium text-[#eceff4]">
                        {row.pair}
                      </span>
                      <span
                        className={`text-[11px] font-medium ${
                          row.direction === 'LONG' ? 'text-[#34d399]' : 'text-[#f87171]'
                        }`}
                      >
                        {row.direction}
                      </span>
                      <span className="text-[11px] text-[#5f6878]">{row.status}</span>
                    </div>
                    <p className="text-[11px] font-mono text-[#5f6878] mt-0.5">
                      {new Date(row.timestamp).toLocaleDateString()} · Fees {fmtUsdPlain(row.feesUsd, 2)}
                    </p>
                  </div>
                  <span
                    className={`font-mono tabular-nums text-[13px] font-semibold shrink-0 ${
                      row.netPnlUsd > 0
                        ? 'text-[#34d399]'
                        : row.netPnlUsd < 0
                          ? 'text-[#f87171]'
                          : 'text-[#8b95a5]'
                    }`}
                  >
                    {fmtUsdSigned(row.netPnlUsd, 2)}
                  </span>
                </div>
              ))}
            </div>
          </>
        )}
      </Panel>

      {/* Expandable Advanced Controls (Simulated Order Ticket & Reset) */}
      <Collapsible
        title="Advanced Controls & Simulated Order Ticket"
        subtitle="Manual PAPER market order simulation and account reset"
        badge={
          <SlidersHorizontal className="w-3.5 h-3.5 text-[#5f6878]" aria-hidden="true" />
        }
      >
        <div className="p-4 sm:p-5 space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end text-[12px]">
            <label className="space-y-1">
              <span className="text-[#8b95a5]">Pair</span>
              <select
                value={orderSymbol}
                onChange={(e) => setOrderSymbol(e.target.value)}
                className="w-full bg-[#090b0e] border border-white/[0.1] rounded-md px-2.5 py-2 font-mono text-[#eceff4]"
              >
                {state.symbols.map((sym) => (
                  <option key={sym} value={sym}>
                    {sym}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[#8b95a5]">Side</span>
              <select
                value={orderSide}
                onChange={(e) => setOrderSide(e.target.value as 'LONG' | 'SHORT')}
                className="w-full bg-[#090b0e] border border-white/[0.1] rounded-md px-2.5 py-2 font-mono text-[#eceff4]"
              >
                <option value="LONG">LONG</option>
                <option value="SHORT">SHORT</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[#8b95a5]">Timeframe</span>
              <select
                value={orderInterval}
                onChange={(e) => setOrderInterval(e.target.value as MarketInterval)}
                className="w-full bg-[#090b0e] border border-white/[0.1] rounded-md px-2.5 py-2 font-mono text-[#eceff4]"
              >
                {TIMEFRAMES.map((tf) => (
                  <option key={tf} value={tf}>
                    {tf}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[#8b95a5]">Notional (USD)</span>
              <input
                type="number"
                min={10}
                value={orderNotional}
                onChange={(e) => setOrderNotional(e.target.value)}
                className="w-full bg-[#090b0e] border border-white/[0.1] rounded-md px-2.5 py-2 font-mono tabular-nums text-[#eceff4]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[#8b95a5]">SL % / TP %</span>
              <div className="flex gap-1.5">
                <input
                  type="number"
                  step={0.1}
                  min={0.1}
                  value={orderSl}
                  onChange={(e) => setOrderSl(e.target.value)}
                  className="w-full bg-[#090b0e] border border-white/[0.1] rounded-md px-2 py-2 font-mono tabular-nums text-[#eceff4]"
                  aria-label="Stop loss percentage"
                />
                <input
                  type="number"
                  step={0.1}
                  min={0.1}
                  value={orderTp}
                  onChange={(e) => setOrderTp(e.target.value)}
                  className="w-full bg-[#090b0e] border border-white/[0.1] rounded-md px-2 py-2 font-mono tabular-nums text-[#eceff4]"
                  aria-label="Take profit percentage"
                />
              </div>
            </label>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void handleManualOrder()}
              className="px-3.5 py-2 text-[12px] font-semibold text-white bg-[#2563eb] hover:bg-[#3b82f6] rounded-md disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              {busyAction === 'order' ? 'Submitting…' : 'Open Paper Order'}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-white/[0.06]">
            <p className="text-[12px] text-[#5f6878]">
              Resetting clears simulated positions, trades, and equity history back to{' '}
              <span className="font-mono text-[#8b95a5]">
                {fmtUsdPlain(state.risk.startingCapitalUsd, 0)}
              </span>
              .
            </p>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => setResetOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium text-[#f87171] hover:bg-[#f87171]/10 border border-[#f87171]/25 rounded-md disabled:opacity-50 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Reset PAPER Account
            </button>
          </div>
        </div>
      </Collapsible>

      <ConfirmModal
        open={resetOpen}
        title="Reset PAPER trading account?"
        description="This closes all open simulated positions, clears simulated trade history, and resets the PAPER equity curve to starting capital. Real funds are unaffected."
        confirmLabel="Reset Account"
        tone="danger"
        busy={busyAction === 'reset'}
        onConfirm={() => void runAction('reset')}
        onCancel={() => setResetOpen(false)}
      />
    </div>
  );
}
