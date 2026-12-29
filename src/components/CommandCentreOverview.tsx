import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Eye,
  EyeOff,
  RefreshCw,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  fetchForwardShadowState,
  fetchVibePaperState,
  type ForwardShadowPublicView,
  type LiveAllStatus,
  type VibePaperState,
  type VibeRepoStatus,
} from '../services/vibeClient';
import type { PaperTrade, QuoteRow, ScannerConnectionState, TabId } from '../types';
import { fmtRelativeTime, fmtUsdPlain } from './ui';

interface MarketTickerQuote {
  symbol: string;
  source: string;
  marketType: string;
  price: number;
  change24hPct: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  fetchedAt: number;
}

type AccountScope = 'vibe' | 'arb' | 'combined';
type TimeRange = '1H' | '24H' | '7D' | '30D' | 'ALL';
type EngineStatusLabel = 'RUNNING' | 'IDLE' | 'MONITORING' | 'DEGRADED' | 'ERROR' | 'DISABLED';

export interface CommandCentreOverviewProps {
  arbScannerState: ScannerConnectionState;
  arbBotRunning: boolean;
  arbPaused: boolean;
  arbConnected: boolean;
  arbLastBlock: number | null;
  arbLastSuccessAt: number | null;
  arbRefEthPrice: number | null;
  arbRows: QuoteRow[];
  arbTrades: PaperTrade[];
  arbBalanceWeth: number;
  arbNetWeth: number;
  arbValidScanCount: number;
  arbOpportunityCount: number;
  arbShadowCount: number;
  vibeState: VibePaperState | null;
  vibeStatus: VibeRepoStatus | null;
  liveStatus: LiveAllStatus | null;
  onUpdateVibeState: (next: VibePaperState) => void;
  onNavigate: (tab: TabId) => void;
  onGlobalEmergencyStop: () => Promise<void>;
}

const MARKET_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT'] as const;
const TIME_RANGES: TimeRange[] = ['1H', '24H', '7D', '30D', 'ALL'];

function fmtCurrency(val: number | null | undefined, hidden: boolean, digits = 2): string {
  if (hidden) return '••••••••';
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return val.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function fmtSignedCurrency(val: number | null | undefined, hidden: boolean, digits = 2): string {
  if (hidden) return '••••••';
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  const sign = val > 0 ? '+' : val < 0 ? '−' : '';
  return `${sign}$${Math.abs(val).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

function fmtCompactUsd(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  if (val >= 1_000_000_000) return `$${(val / 1_000_000_000).toFixed(2)}B`;
  if (val >= 1_000_000) return `$${(val / 1_000_000).toFixed(1)}M`;
  if (val >= 1_000) return `$${(val / 1_000).toFixed(1)}K`;
  return `$${val.toFixed(0)}`;
}

function fmtUtcTime(ts: number | string | null | undefined): string {
  if (!ts) return '—';
  const d = typeof ts === 'string' ? new Date(ts) : new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.toISOString().slice(5, 19).replace('T', ' ')} UTC`;
}

function statusTextClass(status: EngineStatusLabel): string {
  switch (status) {
    case 'RUNNING':
      return 'text-emerald-400';
    case 'MONITORING':
      return 'text-[#AFDDFF]';
    case 'DEGRADED':
      return 'text-amber-400';
    case 'ERROR':
      return 'text-rose-400';
    case 'IDLE':
    case 'DISABLED':
    default:
      return 'text-white/50';
  }
}

export function CommandCentreOverview({
  arbScannerState,
  arbBotRunning,
  arbPaused,
  arbConnected,
  arbLastBlock,
  arbLastSuccessAt,
  arbRefEthPrice,
  arbRows,
  arbTrades,
  arbBalanceWeth,
  arbNetWeth,
  arbValidScanCount,
  arbOpportunityCount,
  arbShadowCount,
  vibeState,
  vibeStatus,
  liveStatus,
  onUpdateVibeState,
  onNavigate,
  onGlobalEmergencyStop,
}: CommandCentreOverviewProps) {
  const [accountScope, setAccountScope] = useState<AccountScope>('vibe');
  const [hideBalance, setHideBalance] = useState(false);
  const [timeRange, setTimeRange] = useState<TimeRange>('ALL');
  const [selectedSymbol, setSelectedSymbol] = useState<string>('BTCUSDT');
  const [selectedSignalId, setSelectedSignalId] = useState<string | null>(null);

  const [apiHealthy, setApiHealthy] = useState<boolean | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [lastBalanceCheckAt, setLastBalanceCheckAt] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const [forwardState, setForwardState] = useState<ForwardShadowPublicView | null>(null);
  const [forwardError, setForwardError] = useState<string | null>(null);

  const [tickers, setTickers] = useState<Record<string, MarketTickerQuote>>({});
  const [marketError, setMarketError] = useState<string | null>(null);
  const [marketUpdatedAt, setMarketUpdatedAt] = useState<number | null>(null);

  const fetchCommandData = useCallback(
    async (manual = false) => {
      if (manual) setRefreshing(true);
      try {
        const [healthRes, fwdRes, vpRes] = await Promise.allSettled([
          fetch('/api/health').then((r) => {
            if (!r.ok) throw new Error(`API HTTP ${r.status}`);
            return r.json() as Promise<{ ok: boolean }>;
          }),
          fetchForwardShadowState(),
          manual ? fetchVibePaperState() : Promise.resolve(null),
        ]);

        if (healthRes.status === 'fulfilled' && healthRes.value.ok) {
          setApiHealthy(true);
          setApiError(null);
        } else {
          setApiHealthy(false);
          setApiError('Backend health check failed — balances may be stale.');
        }

        if (fwdRes.status === 'fulfilled') {
          setForwardState(fwdRes.value);
          setForwardError(null);
        } else {
          setForwardError(
            fwdRes.reason instanceof Error ? fwdRes.reason.message : 'Forward feed unavailable'
          );
        }

        if (vpRes.status === 'fulfilled' && vpRes.value) {
          onUpdateVibeState(vpRes.value);
        }
        setLastBalanceCheckAt(Date.now());
      } finally {
        if (manual) setRefreshing(false);
      }
    },
    [onUpdateVibeState]
  );

  const fetchSpotMarkets = useCallback(async () => {
    const results = await Promise.allSettled(
      MARKET_SYMBOLS.map(async (sym) => {
        const res = await fetch(`/api/vibe/market/ticker?symbol=${encodeURIComponent(sym)}`);
        if (!res.ok) throw new Error(`${sym} HTTP ${res.status}`);
        return (await res.json()) as MarketTickerQuote;
      })
    );
    const next: Record<string, MarketTickerQuote> = {};
    let failures = 0;
    for (const r of results) {
      if (r.status === 'fulfilled' && Number.isFinite(r.value.price)) {
        next[r.value.symbol] = r.value;
      } else {
        failures += 1;
      }
    }
    if (Object.keys(next).length > 0) {
      setTickers((prev) => ({ ...prev, ...next }));
      setMarketUpdatedAt(Date.now());
      setMarketError(failures > 0 ? `${failures} spot pair feed(s) unavailable` : null);
    } else {
      setMarketError('Binance Spot ticker feeds unavailable.');
    }
  }, []);

  useEffect(() => {
    void fetchCommandData(false);
    void fetchSpotMarkets();
    const cmdTimer = window.setInterval(() => void fetchCommandData(false), 15_000);
    const mktTimer = window.setInterval(() => void fetchSpotMarkets(), 15_000);
    return () => {
      window.clearInterval(cmdTimer);
      window.clearInterval(mktTimer);
    };
  }, [fetchCommandData, fetchSpotMarkets]);

  // ---------------------------------------------------------------------------
  // Authoritative Financial Calculations (No hardcoded fallback balances!)
  // ---------------------------------------------------------------------------
  const vibeSummary = vibeState?.summary ?? null;
  const arbValueUsd = arbRefEthPrice !== null ? arbBalanceWeth * arbRefEthPrice : null;
  const arbNetUsd = arbRefEthPrice !== null ? arbNetWeth * arbRefEthPrice : null;
  const liveAnyArmed = Boolean(liveStatus?.arbitrage.armed || liveStatus?.vibe_trading.armed);

  const balanceView = useMemo(() => {
    if (accountScope === 'vibe') {
      return {
        label: 'vibe-paper-default',
        currencyNote: 'USD · Binance Spot/Perp Paper Ledger',
        loading: vibeState === null && apiHealthy !== false,
        balance: vibeSummary?.cashBalanceUsd ?? null,
        equity: vibeSummary?.totalEquityUsd ?? null,
        cash: vibeSummary?.cashBalanceUsd ?? null,
        invested: vibeSummary?.openNotionalUsd ?? null,
        unrealised: vibeSummary?.unrealizedPnlUsd ?? null,
        realised: vibeSummary?.realizedPnlUsd ?? null,
        fees: vibeSummary?.totalFeesAndCostsUsd ?? null,
        openPositions: vibeSummary?.openPositionsCount ?? null,
        completedTrades: vibeSummary?.closedTradesCount ?? null,
        updatedAt: vibeState?.lastTickAt ?? lastBalanceCheckAt,
      };
    }
    if (accountScope === 'arb') {
      return {
        label: 'arb-paper-default',
        currencyNote:
          arbRefEthPrice !== null
            ? `WETH converted @ $${arbRefEthPrice.toFixed(2)} (${arbBalanceWeth.toFixed(6)} WETH)`
            : `WETH balance (${arbBalanceWeth.toFixed(6)} WETH — USD ref unavailable)`,
        loading: !arbConnected && apiHealthy !== false,
        balance: arbValueUsd,
        equity: arbValueUsd,
        cash: arbValueUsd,
        invested: 0,
        unrealised: 0,
        realised: arbNetUsd,
        fees: null,
        openPositions: 0,
        completedTrades: arbTrades.length,
        updatedAt: arbLastSuccessAt,
      };
    }
    // Combined PAPER (only sums available authoritative values)
    const combinedEquity =
      vibeSummary && arbValueUsd !== null ? vibeSummary.totalEquityUsd + arbValueUsd : null;
    const combinedCash =
      vibeSummary && arbValueUsd !== null ? vibeSummary.cashBalanceUsd + arbValueUsd : null;
    const combinedRealised =
      vibeSummary && arbNetUsd !== null ? vibeSummary.realizedPnlUsd + arbNetUsd : null;
    return {
      label: 'vibe-paper-default + arb-paper-default',
      currencyNote: 'Combined isolated PAPER equity (never merges LIVE accounts)',
      loading: (vibeState === null || arbValueUsd === null) && apiHealthy !== false,
      balance: combinedEquity,
      equity: combinedEquity,
      cash: combinedCash,
      invested: vibeSummary?.openNotionalUsd ?? null,
      unrealised: vibeSummary?.unrealizedPnlUsd ?? null,
      realised: combinedRealised,
      fees: vibeSummary?.totalFeesAndCostsUsd ?? null,
      openPositions: vibeSummary?.openPositionsCount ?? null,
      completedTrades: vibeSummary ? vibeSummary.closedTradesCount + arbTrades.length : null,
      updatedAt: vibeState?.lastTickAt ?? arbLastSuccessAt ?? lastBalanceCheckAt,
    };
  }, [
    accountScope,
    vibeState,
    vibeSummary,
    apiHealthy,
    lastBalanceCheckAt,
    arbRefEthPrice,
    arbBalanceWeth,
    arbConnected,
    arbValueUsd,
    arbNetUsd,
    arbTrades.length,
    arbLastSuccessAt,
  ]);

  const isBalanceStale =
    balanceView.updatedAt !== null && Date.now() - balanceView.updatedAt > 90_000;

  // Real persisted equity series filtered strictly by selected timeframe
  const chartPoints = useMemo(() => {
    const raw =
      accountScope === 'arb'
        ? arbTrades
            .slice()
            .reverse()
            .map((t) => ({
              timestamp: t.timestamp,
              equityUsd:
                arbRefEthPrice !== null
                  ? Number((t.runningBalanceWeth * arbRefEthPrice).toFixed(2))
                  : t.runningBalanceWeth,
            }))
        : (vibeState?.equityCurve ?? []).map((pt) => ({
            timestamp: pt.timestamp,
            equityUsd: pt.equityUsd,
          }));

    if (raw.length === 0) return [];
    const now = Date.now();
    const cutoff =
      timeRange === '1H'
        ? now - 3_600_000
        : timeRange === '24H'
          ? now - 86_400_000
          : timeRange === '7D'
            ? now - 7 * 86_400_000
            : timeRange === '30D'
              ? now - 30 * 86_400_000
              : 0;
    return raw
      .filter((p) => p.timestamp >= cutoff)
      .map((p) => ({
        time: new Date(p.timestamp).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        }),
        fullTime: fmtUtcTime(p.timestamp),
        equity: p.equityUsd,
      }));
  }, [accountScope, arbTrades, arbRefEthPrice, vibeState?.equityCurve, timeRange]);

  // Real trading engine statuses (no false RUNNING states!)
  const arbEngineStatus: EngineStatusLabel = !arbConnected
    ? 'IDLE'
    : arbPaused
      ? 'IDLE'
      : arbBotRunning
        ? arbScannerState === 'reconnecting'
          ? 'DEGRADED'
          : 'RUNNING'
        : 'IDLE';

  const vibeEngineStatus: EngineStatusLabel = !vibeState
    ? apiHealthy === false
      ? 'ERROR'
      : 'IDLE'
    : vibeState.status === 'running'
      ? vibeState.lastError
        ? 'DEGRADED'
        : 'RUNNING'
      : vibeState.status === 'emergency_stopped'
        ? 'ERROR'
        : 'IDLE';

  const profitableArbRoutes = arbRows.filter((r) => r.status === 'PROFITABLE (ESTIMATED)').length;

  // Real forward signals flattened from Phase 5 isolated shadow store
  const forwardSignals = useMemo(() => {
    if (!forwardState) return [];
    const rows: Array<{
      id: string;
      candidateId: string;
      candidateName: string;
      timeframe: string;
      symbol: string;
      action: string;
      direction: 'LONG' | 'SHORT' | 'EXIT' | 'SKIPPED';
      signalValue: number;
      entryPrice: number;
      stopLossPrice: number | null;
      takeProfitPrice: number | null;
      riskPct: number | null;
      timestamp: string;
      validationStatus: 'AWAITING REVIEW' | 'REJECTED' | 'ACCEPTED' | 'EXPIRED';
      reason: string | null;
      trendRegime: string;
    }> = [];

    for (const c of forwardState.candidates) {
      const slPct = c.config.executionAssumptions.stopLossPct ?? 2;
      const tpPct = c.config.executionAssumptions.takeProfitPct ?? 3.5;
      const notionalPct = c.config.executionAssumptions.positionNotionalPct ?? 20;
      const riskPct = Number(((notionalPct * slPct) / 100).toFixed(2));
      for (const s of c.recentSignals) {
        const isLong = s.action === 'ENTER_LONG';
        const isShort = s.action === 'ENTER_SHORT';
        const sl = isLong
          ? s.marketPrice * (1 - slPct / 100)
          : isShort
            ? s.marketPrice * (1 + slPct / 100)
            : null;
        const tp = isLong
          ? s.marketPrice * (1 + tpPct / 100)
          : isShort
            ? s.marketPrice * (1 - tpPct / 100)
            : null;
        rows.push({
          id: s.id,
          candidateId: c.config.id,
          candidateName: c.config.name,
          timeframe: s.timeframe,
          symbol: s.symbol,
          action: s.action,
          direction: isLong ? 'LONG' : isShort ? 'SHORT' : s.action === 'EXIT_SIGNAL' ? 'EXIT' : 'SKIPPED',
          signalValue: s.signalValue,
          entryPrice: s.marketPrice,
          stopLossPrice: sl,
          takeProfitPrice: tp,
          riskPct,
          timestamp: s.barCloseTime
            ? new Date(s.barCloseTime).toISOString()
            : s.recordedAt,
          validationStatus: s.action === 'SKIPPED' ? 'REJECTED' : 'AWAITING REVIEW',
          reason: s.skipReason,
          trendRegime: s.trendRegime,
        });
      }
    }
    return rows.sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, 12);
  }, [forwardState]);

  const activeSignal = forwardSignals.find((s) => s.id === selectedSignalId) ?? forwardSignals[0] ?? null;

  // Unified real activity stream (traceable source per item)
  const activityFeed = useMemo(() => {
    const items: Array<{ id: string; timestamp: number; source: string; category: string; message: string; level: string }> = [];
    for (const log of (vibeState?.logs ?? []).slice(0, 8)) {
      items.push({
        id: `vl-${log.id}`,
        timestamp: log.timestamp,
        source: 'vibe-paper-default',
        category: 'ENGINE',
        message: log.message,
        level: log.level,
      });
    }
    for (const rep of (vibeState?.executionReports ?? []).slice(0, 6)) {
      items.push({
        id: `vr-${rep.id}`,
        timestamp: rep.timestamp,
        source: 'vibe-paper-default',
        category: rep.action,
        message: `${rep.symbol}: ${rep.detail}`,
        level: rep.action === 'REJECTED' || rep.action === 'CIRCUIT_BREAKER' ? 'warn' : 'info',
      });
    }
    for (const fl of (forwardState?.auditLogs ?? []).slice(0, 8)) {
      items.push({
        id: `fl-${fl.id}`,
        timestamp: new Date(fl.timestamp).getTime(),
        source: 'vibe-forward-shadow',
        category: 'FORWARD',
        message: fl.message,
        level: fl.level,
      });
    }
    for (const t of arbTrades.slice(0, 5)) {
      items.push({
        id: `at-${t.id}`,
        timestamp: t.timestamp,
        source: 'arb-paper-default',
        category: 'PAPER TRADE',
        message: `${t.directionLabel ?? `${t.tierA}/${t.tierB}`} · net ${t.realisedNetWeth.toFixed(6)} WETH (${t.status})`,
        level: t.status === 'FAILED' ? 'warn' : 'info',
      });
    }
    return items.sort((a, b) => b.timestamp - a.timestamp).slice(0, 12);
  }, [vibeState?.logs, vibeState?.executionReports, forwardState?.auditLogs, arbTrades]);

  const fwdSignalsTotal = forwardState
    ? forwardState.candidates.reduce((s, c) => s + c.metrics.signalsObserved, 0)
    : 0;
  const fwdOpenTotal = forwardState
    ? forwardState.candidates.reduce((s, c) => s + c.metrics.openPositions, 0)
    : 0;
  const fwdClosedTotal = forwardState
    ? forwardState.candidates.reduce((s, c) => s + c.metrics.completedTrades, 0)
    : 0;

  return (
    <div className="space-y-8 pb-8">
      {/* ------------------------------------------------------------------ */}
      {/* B. HERO — ACCOUNT BALANCE (Immediate above-the-fold anchor)        */}
      {/* ------------------------------------------------------------------ */}
      <section
        aria-label="Portfolio overview and account balance"
        className="bg-[#080B10] border border-white/10 p-6 sm:p-8 space-y-6"
      >
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-6">
          <div className="space-y-3 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tracking-[0.14em] text-white/55">
              <span>ARB LAB</span>
              <span aria-hidden="true">/</span>
              <span>PORTFOLIO OVERVIEW</span>
              <span aria-hidden="true">·</span>
              <span className={liveAnyArmed ? 'text-amber-400' : 'text-[#AFDDFF]'}>
                {liveAnyArmed ? 'LIVE ARMED' : 'PAPER ACCOUNT'}
              </span>
            </div>

            <div className="space-y-1">
              <div className="text-[11px] font-mono tracking-[0.12em] text-white/50">
                TOTAL ACCOUNT BALANCE
              </div>
              {balanceView.loading ? (
                <div className="h-14 w-64 bg-white/5 animate-pulse" aria-label="Loading account balance" />
              ) : (
                <div className="flex flex-wrap items-baseline gap-4">
                  <h1 className="text-4xl sm:text-5xl lg:text-[56px] leading-none font-semibold tracking-tight font-mono tabular-nums text-white transition-opacity duration-200">
                    {fmtCurrency(balanceView.equity, hideBalance, 2)}
                  </h1>
                  <span className="text-xs font-mono text-white/55">
                    {balanceView.label}
                  </span>
                </div>
              )}
              <p className="text-xs text-white/55 font-mono">
                {balanceView.currencyNote}
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:items-end gap-3 shrink-0">
            {/* Account Source Selector */}
            <div
              role="tablist"
              aria-label="Account balance source"
              className="inline-flex border border-white/10 bg-[#0D121A] p-0.5"
            >
              {(
                [
                  { id: 'vibe', label: 'Vibe PAPER' },
                  { id: 'arb', label: 'Arbitrage PAPER' },
                  { id: 'combined', label: 'Combined' },
                ] as Array<{ id: AccountScope; label: string }>
              ).map((opt) => {
                const active = accountScope === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setAccountScope(opt.id)}
                    className={`px-3 py-1.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
                      active
                        ? 'bg-[#AFDDFF] text-black font-semibold'
                        : 'text-white/65 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-white/55">
              <button
                type="button"
                onClick={() => setHideBalance((h) => !h)}
                aria-label={hideBalance ? 'Show balances' : 'Hide balances'}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-white/10 bg-[#0D121A] text-white/75 hover:text-white hover:border-white/25 transition-colors whitespace-nowrap"
              >
                {hideBalance ? <Eye className="w-3.5 h-3.5" aria-hidden="true" /> : <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />}
                {hideBalance ? 'Show' : 'Hide'}
              </button>
              <button
                type="button"
                disabled={refreshing}
                onClick={() => {
                  void fetchCommandData(true);
                  void fetchSpotMarkets();
                }}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-white/10 bg-[#0D121A] text-white/75 hover:text-white hover:border-white/25 disabled:opacity-45 transition-colors whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
                Refresh
              </button>
              <span className="whitespace-nowrap">
                Updated {balanceView.updatedAt ? fmtRelativeTime(balanceView.updatedAt) : '—'}
              </span>
            </div>
          </div>
        </div>

        {(apiError || (isBalanceStale && !balanceView.loading)) && (
          <div
            role="status"
            className="flex items-center gap-2 border border-amber-400/30 bg-amber-400/5 px-3.5 py-2 text-xs text-amber-300"
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{apiError ?? 'Portfolio timestamp is older than 90s — verifying backend refresh.'}</span>
          </div>
        )}

        {/* Balance Breakdown Strip (Hairline-divided, zero nested boxes) */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-y-4 pt-5 border-t border-white/10">
          <div className="pr-4">
            <div className="text-[11px] font-mono tracking-[0.08em] text-white/50">AVAILABLE CASH</div>
            <div className="mt-1 text-base font-mono tabular-nums text-white">
              {fmtCurrency(balanceView.cash, hideBalance, 2)}
            </div>
          </div>
          <div className="pr-4">
            <div className="text-[11px] font-mono tracking-[0.08em] text-white/50">PORTFOLIO EQUITY</div>
            <div className="mt-1 text-base font-mono tabular-nums text-white">
              {fmtCurrency(balanceView.equity, hideBalance, 2)}
            </div>
          </div>
          <div className="pr-4">
            <div className="text-[11px] font-mono tracking-[0.08em] text-white/50">INVESTED CAPITAL</div>
            <div className="mt-1 text-base font-mono tabular-nums text-white">
              {fmtCurrency(balanceView.invested, hideBalance, 2)}
            </div>
          </div>
          <div className="pr-4">
            <div className="text-[11px] font-mono tracking-[0.08em] text-white/50">UNREALISED P&amp;L</div>
            <div
              className={`mt-1 text-base font-mono tabular-nums ${
                (balanceView.unrealised ?? 0) > 0
                  ? 'text-emerald-400'
                  : (balanceView.unrealised ?? 0) < 0
                    ? 'text-rose-400'
                    : 'text-white/80'
              }`}
            >
              {fmtSignedCurrency(balanceView.unrealised, hideBalance, 2)}
            </div>
          </div>
          <div className="pr-4">
            <div className="text-[11px] font-mono tracking-[0.08em] text-white/50">REALISED P&amp;L</div>
            <div
              className={`mt-1 text-base font-mono tabular-nums ${
                (balanceView.realised ?? 0) > 0
                  ? 'text-emerald-400'
                  : (balanceView.realised ?? 0) < 0
                    ? 'text-rose-400'
                    : 'text-white/80'
              }`}
            >
              {fmtSignedCurrency(balanceView.realised, hideBalance, 2)}
            </div>
          </div>
          <div>
            <div className="text-[11px] font-mono tracking-[0.08em] text-white/50">POSITIONS / TRADES</div>
            <div className="mt-1 text-base font-mono tabular-nums text-white">
              {balanceView.openPositions ?? '—'} <span className="text-white/40">/</span>{' '}
              {balanceView.completedTrades ?? '—'}
            </div>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* C. PORTFOLIO PERFORMANCE CHART (Real persisted equity points only) */}
      {/* ------------------------------------------------------------------ */}
      <section aria-label="Portfolio performance" className="bg-[#080B10] border border-white/10 p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-white/10 pb-4">
          <div className="space-y-0.5">
            <h2 className="text-sm font-semibold tracking-tight text-white">
              Portfolio Performance
            </h2>
            <p className="text-xs text-white/55">
              Persisted equity history from{' '}
              <span className="font-mono text-white/75">
                {accountScope === 'arb' ? 'data/arb-lab-state.json' : 'data/vibe-paper-state.json'}
              </span>
              {balanceView.fees !== null ? ` · Total costs ${fmtUsdPlain(balanceView.fees, 2)}` : ''}
            </p>
          </div>
          <div className="inline-flex border border-white/10 bg-[#0D121A] p-0.5 self-start">
            {TIME_RANGES.map((rng) => {
              const active = timeRange === rng;
              return (
                <button
                  key={rng}
                  type="button"
                  onClick={() => setTimeRange(rng)}
                  className={`px-3 py-1 text-[11px] font-mono transition-colors ${
                    active ? 'bg-[#AFDDFF] text-black font-semibold' : 'text-white/60 hover:text-white'
                  }`}
                >
                  {rng}
                </button>
              );
            })}
          </div>
        </div>

        <div className="h-[240px] w-full">
          {chartPoints.length < 2 ? (
            <div className="h-full flex flex-col items-center justify-center border border-white/10 bg-[#0D121A]/50 px-6 text-center space-y-1">
              <p className="text-xs font-medium text-white/80">
                Insufficient recorded history in {timeRange} window
              </p>
              <p className="text-[11px] text-white/50">
                No synthetic performance points are generated. Data appears as real PAPER snapshots accumulate.
              </p>
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartPoints} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="iceEquityGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#AFDDFF" stopOpacity={0.18} />
                    <stop offset="100%" stopColor="#AFDDFF" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                <XAxis
                  dataKey="time"
                  tick={{ fill: 'rgba(255,255,255,0.45)', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                  axisLine={{ stroke: 'rgba(255,255,255,0.10)' }}
                  tickLine={false}
                  minTickGap={32}
                />
                <YAxis
                  domain={['auto', 'auto']}
                  tick={{ fill: 'rgba(255,255,255,0.45)', fontSize: 11, fontFamily: 'JetBrains Mono' }}
                  axisLine={false}
                  tickLine={false}
                  width={76}
                  tickFormatter={(v: number) =>
                    hideBalance ? '•••' : accountScope === 'arb' && arbRefEthPrice === null ? `${v.toFixed(4)}` : `$${v.toFixed(0)}`
                  }
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0D121A',
                    border: '1px solid rgba(255,255,255,0.15)',
                    borderRadius: 0,
                    fontSize: '12px',
                    fontFamily: 'JetBrains Mono',
                    color: '#FFFFFF',
                  }}
                  labelFormatter={(_, payload) =>
                    String((payload?.[0]?.payload as { fullTime?: string } | undefined)?.fullTime ?? '')
                  }
                  formatter={(value) => {
                    const num = Number(value);
                    return [
                      hideBalance ? '••••••' : Number.isFinite(num) ? fmtUsdPlain(num, 2) : '—',
                      'Equity',
                    ];
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="equity"
                  stroke="#AFDDFF"
                  strokeWidth={1.75}
                  fill="url(#iceEquityGrad)"
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* D. TRADING ENGINE OVERVIEW (4 Modules — Honest real backend state) */}
      {/* ------------------------------------------------------------------ */}
      <section id="engines" aria-label="Trading engine overview" className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold tracking-tight text-white">Trading Engine Overview</h2>
          <span className="text-[11px] font-mono text-white/50">
            Operational statuses sourced strictly from mounted backend routes
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {/* 1. Arbitrage / Shadow Engine */}
          <button
            type="button"
            onClick={() => onNavigate('arbitrage')}
            className="group text-left bg-[#080B10] border border-white/10 hover:border-[#AFDDFF]/40 p-5 transition-colors flex flex-col justify-between gap-4"
          >
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                <span className={statusTextClass(arbEngineStatus)}>{arbEngineStatus}</span>
                <span className="text-white/45">PAPER</span>
              </div>
              <h3 className="text-sm font-semibold text-white group-hover:text-[#AFDDFF] transition-colors flex items-center justify-between">
                <span>Arbitrage / Shadow</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-white/35 group-hover:text-[#AFDDFF]" aria-hidden="true" />
              </h3>
              <p className="text-[11px] text-white/55">
                Arbitrum One (42161) · Block {arbLastBlock ? arbLastBlock.toLocaleString() : '—'}
              </p>
            </div>
            <div className="space-y-1.5 pt-3 border-t border-white/10 text-[11px] font-mono tabular-nums">
              <div className="flex justify-between"><span className="text-white/50">Valid Scans</span><span className="text-white">{arbValidScanCount}</span></div>
              <div className="flex justify-between"><span className="text-white/50">Opportunities</span><span className="text-white">{arbOpportunityCount} ({profitableArbRoutes} now)</span></div>
              <div className="flex justify-between"><span className="text-white/50">Trades / Shadow</span><span className="text-white">{arbTrades.length} / {arbShadowCount}</span></div>
              <div className="flex justify-between"><span className="text-white/50">Last Update</span><span className="text-white/75">{fmtRelativeTime(arbLastSuccessAt)}</span></div>
            </div>
          </button>

          {/* 2. AI Paper Trading Engine (Vibe-Trading) */}
          <button
            type="button"
            onClick={() => onNavigate('vibe-trading')}
            className="group text-left bg-[#080B10] border border-white/10 hover:border-[#AFDDFF]/40 p-5 transition-colors flex flex-col justify-between gap-4"
          >
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                <span className={statusTextClass(vibeEngineStatus)}>{vibeEngineStatus}</span>
                <span className="text-white/45">PAPER</span>
              </div>
              <h3 className="text-sm font-semibold text-white group-hover:text-[#AFDDFF] transition-colors flex items-center justify-between">
                <span>AI Paper Trading</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-white/35 group-hover:text-[#AFDDFF]" aria-hidden="true" />
              </h3>
              <p className="text-[11px] text-white/55">
                vibe-paper-default · {(vibeState?.symbols ?? []).length} tracked markets
              </p>
            </div>
            <div className="space-y-1.5 pt-3 border-t border-white/10 text-[11px] font-mono tabular-nums">
              <div className="flex justify-between"><span className="text-white/50">Equity</span><span className="text-white">{fmtCurrency(vibeSummary?.totalEquityUsd, hideBalance, 2)}</span></div>
              <div className="flex justify-between"><span className="text-white/50">Open / Closed</span><span className="text-white">{vibeSummary?.openPositionsCount ?? '—'} / {vibeSummary?.closedTradesCount ?? '—'}</span></div>
              <div className="flex justify-between"><span className="text-white/50">Fwd Signals</span><span className="text-white">{fwdSignalsTotal} ({fwdOpenTotal} open)</span></div>
              <div className="flex justify-between"><span className="text-white/50">Last Tick</span><span className="text-white/75">{fmtRelativeTime(vibeState?.lastTickAt)}</span></div>
            </div>
          </button>

          {/* 3. Adaptive Ensemble Engine — HONEST unmounted state */}
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="group text-left bg-[#080B10] border border-white/10 hover:border-white/25 p-5 transition-colors flex flex-col justify-between gap-4"
          >
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                <span className="text-white/50">DISABLED</span>
                <span className="text-white/40">PAPER ONLY</span>
              </div>
              <h3 className="text-sm font-semibold text-white group-hover:text-[#AFDDFF] transition-colors flex items-center justify-between">
                <span>Adaptive Ensemble</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-white/35" aria-hidden="true" />
              </h3>
              <p className="text-[11px] text-white/55">
                Modules exist in server/ai/adaptive; no runtime API route mounted in server.ts.
              </p>
            </div>
            <div className="space-y-1.5 pt-3 border-t border-white/10 text-[11px] font-mono tabular-nums">
              <div className="flex justify-between"><span className="text-white/45">Signals</span><span className="text-white/55">—</span></div>
              <div className="flex justify-between"><span className="text-white/45">Open / Closed</span><span className="text-white/55">— / —</span></div>
              <div className="flex justify-between"><span className="text-white/45">Runtime Feed</span><span className="text-white/55">Not mounted</span></div>
              <div className="flex justify-between"><span className="text-white/45">Safety Lock</span><span className="text-[#AFDDFF]/80">Preserved</span></div>
            </div>
          </button>

          {/* 4. Adaptive Scalp Engine — HONEST unmounted state */}
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="group text-left bg-[#080B10] border border-white/10 hover:border-white/25 p-5 transition-colors flex flex-col justify-between gap-4"
          >
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                <span className="text-white/50">DISABLED</span>
                <span className="text-white/40">LIVE LOCKED</span>
              </div>
              <h3 className="text-sm font-semibold text-white group-hover:text-[#AFDDFF] transition-colors flex items-center justify-between">
                <span>Adaptive Scalp</span>
                <ArrowUpRight className="w-3.5 h-3.5 text-white/35" aria-hidden="true" />
              </h3>
              <p className="text-[11px] text-white/55">
                Realistic maker simulator modules on disk; no active API route mounted in server.ts.
              </p>
            </div>
            <div className="space-y-1.5 pt-3 border-t border-white/10 text-[11px] font-mono tabular-nums">
              <div className="flex justify-between"><span className="text-white/45">Signals</span><span className="text-white/55">—</span></div>
              <div className="flex justify-between"><span className="text-white/45">Open / Closed</span><span className="text-white/55">— / —</span></div>
              <div className="flex justify-between"><span className="text-white/45">Runtime Feed</span><span className="text-white/55">Not mounted</span></div>
              <div className="flex justify-between"><span className="text-white/45">liveModeLocked</span><span className="text-[#AFDDFF]/80">true</span></div>
            </div>
          </button>
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* E. AI FRAMEWORK INTELLIGENCE (Honest availability & stage status)  */}
      {/* ------------------------------------------------------------------ */}
      <section aria-label="AI framework intelligence" className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold tracking-tight text-white">AI Framework Intelligence</h2>
          <span className="text-[11px] font-mono text-white/50">
            All framework layers operate strictly PAPER-only · accepted research never auto-executes
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {/* Vibe-Trading */}
          <div className="bg-[#080B10] border border-white/10 p-5 flex flex-col justify-between gap-4">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                <span className={vibeStatus?.repoInstalled ? 'text-emerald-400' : 'text-amber-400'}>
                  {vibeStatus?.repoInstalled ? 'AVAILABLE · PAPER-ONLY' : 'CHECKING'}
                </span>
                <span className="text-white/45">v0.1.21</span>
              </div>
              <h3 className="text-sm font-semibold text-white">Vibe-Trading</h3>
              <p className="text-xs text-white/60 leading-relaxed">
                Factor discovery, causal backtesting, and Phase 5 prospective forward shadow validation across 478 indexed alphas.
              </p>
              <div className="divide-y divide-white/10 text-[11px] font-mono pt-1">
                <div className="py-1.5 flex justify-between">
                  <span className="text-white/50">Current Stage</span>
                  <span className="text-[#AFDDFF]">
                    {fwdSignalsTotal > 0 ? 'Signal generated · Awaiting review' : 'Monitoring closed bars'}
                  </span>
                </div>
                <div className="py-1.5 flex justify-between">
                  <span className="text-white/50">Frozen Candidates</span>
                  <span className="text-white tabular-nums">
                    {forwardState ? `${forwardState.candidates.length} (${forwardState.monitoring?.configHashesValid ? 'SHA-256 valid' : 'check'})` : '—'}
                  </span>
                </div>
                <div className="py-1.5 flex justify-between">
                  <span className="text-white/50">Last Observation</span>
                  <span className="text-white/75 tabular-nums">{fmtUtcTime(forwardState?.lastTickAt)}</span>
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('vibe-trading')}
              className="w-full flex items-center justify-between px-3 py-2 border border-white/15 hover:border-[#AFDDFF]/60 bg-[#0D121A] text-xs font-medium text-white hover:text-[#AFDDFF] transition-colors"
            >
              <span>Open Vibe-Trading Workspace</span>
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {/* TradingAgents — honest un-installed status */}
          <div className="bg-[#080B10] border border-white/10 p-5 flex flex-col justify-between gap-4">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                <span className="text-white/50">NOT INSTALLED</span>
                <span className="text-white/40">ADAPTER PENDING</span>
              </div>
              <h3 className="text-sm font-semibold text-white">TradingAgents</h3>
              <p className="text-xs text-white/60 leading-relaxed">
                Multi-agent research architecture (bull/bear analysis, risk review, structured recommendations). Not yet installed in this workspace.
              </p>
              <div className="divide-y divide-white/10 text-[11px] font-mono pt-1">
                <div className="py-1.5 flex justify-between"><span className="text-white/50">Connectivity</span><span className="text-white/55">Unavailable</span></div>
                <div className="py-1.5 flex justify-between"><span className="text-white/50">Latest Run</span><span className="text-white/55">None recorded</span></div>
                <div className="py-1.5 flex justify-between"><span className="text-white/50">Execution Auth</span><span className="text-white/55">Disabled (PAPER-only)</span></div>
              </div>
            </div>
            <div className="px-3 py-2 border border-white/10 bg-[#0D121A]/50 text-[11px] font-mono text-white/45">
              Awaiting upstream repository installation &amp; read-only bridge
            </div>
          </div>

          {/* AutoHedge — honest un-installed status + explicit architecture invariant */}
          <div className="bg-[#080B10] border border-white/10 p-5 flex flex-col justify-between gap-4">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                <span className="text-white/50">NOT INSTALLED</span>
                <span className="text-white/40">ADAPTER PENDING</span>
              </div>
              <h3 className="text-sm font-semibold text-white">AutoHedge</h3>
              <p className="text-xs text-white/60 leading-relaxed">
                Director-Agent to Execution-Agent order intelligence architecture (Solana/Jupiter research). Original handoff invariant preserved unchanged.
              </p>
              <div className="divide-y divide-white/10 text-[11px] font-mono pt-1">
                <div className="py-1.5 flex justify-between"><span className="text-white/50">Agent Pipeline</span><span className="text-[#AFDDFF]/80">Director → Execution</span></div>
                <div className="py-1.5 flex justify-between"><span className="text-white/50">Wallet / Live Auth</span><span className="text-white/55">Disabled (none connected)</span></div>
                <div className="py-1.5 flex justify-between"><span className="text-white/50">Latest Run</span><span className="text-white/55">None recorded</span></div>
              </div>
            </div>
            <div className="px-3 py-2 border border-white/10 bg-[#0D121A]/50 text-[11px] font-mono text-white/45">
              No execution logic altered · zero live order permissions
            </div>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* F / G / H. SIGNAL INTELLIGENCE | MARKETS | RECENT ACTIVITY         */}
      {/* ------------------------------------------------------------------ */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Signal Intelligence */}
        <section aria-label="Signal intelligence" className="xl:col-span-5 bg-[#080B10] border border-white/10 p-5 flex flex-col gap-4">
          <div className="flex items-baseline justify-between gap-2 border-b border-white/10 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-white">Signal Intelligence</h2>
              <p className="text-[11px] text-white/50 font-mono">
                Freshness · Dedup · Symbol check · Max 1% risk gate
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('vibe-trading')}
              className="text-[11px] font-mono text-[#AFDDFF] hover:text-[#C8E8FF] whitespace-nowrap"
            >
              Inspect all
            </button>
          </div>

          {forwardError ? (
            <p className="text-xs text-amber-300">{forwardError}</p>
          ) : forwardSignals.length === 0 ? (
            <div className="py-8 text-center text-xs text-white/50">
              No forward signals recorded yet. Signals populate strictly from post-freeze closed candles.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="overflow-x-auto">
                <table className="w-full text-[11px] font-mono tabular-nums">
                  <thead className="text-white/45 border-b border-white/10">
                    <tr>
                      <th className="py-1.5 text-left font-medium">Symbol</th>
                      <th className="py-1.5 text-left font-medium">Source</th>
                      <th className="py-1.5 text-left font-medium">Dir</th>
                      <th className="py-1.5 text-right font-medium">Entry</th>
                      <th className="py-1.5 text-right font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {forwardSignals.slice(0, 6).map((sg) => {
                      const active = activeSignal?.id === sg.id;
                      return (
                        <tr
                          key={sg.id}
                          onClick={() => setSelectedSignalId(sg.id)}
                          className={`cursor-pointer transition-colors ${
                            active ? 'bg-[#0D121A]' : 'hover:bg-white/[0.03]'
                          }`}
                        >
                          <td className="py-2 text-white">{sg.symbol}</td>
                          <td className="py-2 text-white/60 truncate max-w-[120px]">{sg.candidateName}</td>
                          <td className={`py-2 ${sg.direction === 'LONG' ? 'text-emerald-400' : sg.direction === 'SHORT' ? 'text-rose-400' : 'text-white/55'}`}>
                            {sg.direction}
                          </td>
                          <td className="py-2 text-right text-white/85">{sg.entryPrice.toFixed(2)}</td>
                          <td className={`py-2 text-right whitespace-nowrap ${sg.validationStatus === 'REJECTED' ? 'text-amber-300' : 'text-[#AFDDFF]'}`}>
                            {sg.validationStatus}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {activeSignal && (
                <div className="bg-[#0D121A] border border-white/10 p-3.5 text-[11px] font-mono tabular-nums space-y-1.5">
                  <div className="flex flex-wrap justify-between gap-2 text-white">
                    <span>{activeSignal.symbol} · {activeSignal.candidateName} ({activeSignal.timeframe})</span>
                    <span className="text-white/55">{fmtUtcTime(activeSignal.timestamp)}</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-white/70">
                    <div>z-score: <span className="text-white">{activeSignal.signalValue.toFixed(2)}</span></div>
                    <div>SL: <span className="text-white">{activeSignal.stopLossPrice ? activeSignal.stopLossPrice.toFixed(2) : '—'}</span></div>
                    <div>TP: <span className="text-white">{activeSignal.takeProfitPrice ? activeSignal.takeProfitPrice.toFixed(2) : '—'}</span></div>
                    <div>Risk: <span className="text-white">{activeSignal.riskPct !== null ? `${activeSignal.riskPct.toFixed(2)}%` : '—'}</span></div>
                  </div>
                  <div className="text-white/50">
                    Regime: {activeSignal.trendRegime} · {activeSignal.reason ? `Reason: ${activeSignal.reason}` : 'Recorded in isolated shadow ledger (no auto-execution)'}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Market Intelligence (Real Binance Spot only — never mixed with futures) */}
        <section id="markets" aria-label="Market intelligence" className="xl:col-span-4 bg-[#080B10] border border-white/10 p-5 flex flex-col gap-4">
          <div className="flex items-baseline justify-between gap-2 border-b border-white/10 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-white">Market Intelligence</h2>
              <p className="text-[11px] text-white/50 font-mono">
                Spot feed only · {marketUpdatedAt ? fmtRelativeTime(marketUpdatedAt) : 'connecting'}
              </p>
            </div>
            <span className="text-[11px] font-mono text-white/45">
              {selectedSymbol}
            </span>
          </div>

          {marketError && Object.keys(tickers).length === 0 ? (
            <p className="text-xs text-amber-300">{marketError}</p>
          ) : (
            <div className="divide-y divide-white/10">
              {MARKET_SYMBOLS.map((sym) => {
                const tk = tickers[sym];
                const up = (tk?.change24hPct ?? 0) >= 0;
                const active = selectedSymbol === sym;
                return (
                  <button
                    key={sym}
                    type="button"
                    onClick={() => setSelectedSymbol(sym)}
                    className={`w-full py-3 px-2 -mx-2 text-left flex items-center justify-between gap-3 transition-colors ${
                      active ? 'bg-[#0D121A]' : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <div className="space-y-0.5 min-w-0">
                      <div className="flex items-center gap-2 font-mono text-xs text-white">
                        <span>{sym}</span>
                        <span className="text-[10px] text-white/45 uppercase">
                          {tk ? `${tk.source} ${tk.marketType}` : 'spot'}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-white/45">
                        Vol {fmtCompactUsd(tk?.volume24h)} ·{' '}
                        {tk ? (up ? 'Upward 24h' : 'Downward 24h') : 'Unavailable'}
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums shrink-0">
                      <div className="text-xs text-white">
                        {tk ? fmtUsdPlain(tk.price, tk.price < 100 ? 3 : 2) : '—'}
                      </div>
                      <div className={`text-[11px] inline-flex items-center gap-0.5 ${!tk ? 'text-white/40' : up ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {tk ? (
                          <>
                            {up ? <TrendingUp className="w-3 h-3" aria-hidden="true" /> : <TrendingDown className="w-3 h-3" aria-hidden="true" />}
                            {up ? '+' : ''}{tk.change24hPct.toFixed(2)}%
                          </>
                        ) : (
                          '—'
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
          {marketError && Object.keys(tickers).length > 0 && (
            <p className="text-[11px] font-mono text-amber-300">{marketError}</p>
          )}
        </section>

        {/* Recent Activity (Real persisted logs/reports/trades) */}
        <section aria-label="Recent activity" className="xl:col-span-3 bg-[#080B10] border border-white/10 p-5 flex flex-col gap-4">
          <div className="flex items-baseline justify-between gap-2 border-b border-white/10 pb-3">
            <h2 className="text-sm font-semibold text-white">Recent Activity</h2>
            <button
              type="button"
              onClick={() => onNavigate('trade-history')}
              className="text-[11px] font-mono text-[#AFDDFF] hover:text-[#C8E8FF] whitespace-nowrap"
            >
              History
            </button>
          </div>

          {activityFeed.length === 0 ? (
            <p className="text-xs text-white/50 py-6 text-center">No persisted activity recorded yet.</p>
          ) : (
            <div className="space-y-2.5 max-h-[300px] overflow-y-auto thin-scrollbar pr-1">
              {activityFeed.map((item) => (
                <div key={item.id} className="border-b border-white/5 pb-2 text-[11px] space-y-0.5">
                  <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                    <span className={item.level === 'warn' || item.level === 'error' ? 'text-amber-300' : 'text-[#AFDDFF]/80'}>
                      {item.source}
                    </span>
                    <span className="text-white/40 whitespace-nowrap">{fmtRelativeTime(item.timestamp)}</span>
                  </div>
                  <p className="text-white/75 leading-snug">{item.message}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* SYSTEM HEALTH & SAFETY SUMMARY                                     */}
      {/* ------------------------------------------------------------------ */}
      <section
        id="system-health"
        aria-label="System health and execution safety"
        className="bg-[#080B10] border border-white/10 p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4"
      >
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-8 gap-y-3 text-[11px] font-mono">
          <div>
            <div className="text-white/45">Backend API</div>
            <div className={apiHealthy ? 'text-emerald-400' : apiHealthy === false ? 'text-rose-400' : 'text-white/60'}>
              {apiHealthy ? 'HEALTHY' : apiHealthy === false ? 'ERROR' : 'CHECKING'}
            </div>
          </div>
          <div>
            <div className="text-white/45">Forward Scheduler</div>
            <div className={forwardState?.monitoring?.schedulerActive ? 'text-emerald-400' : 'text-white/60'}>
              {forwardState?.monitoring?.schedulerActive
                ? `ACTIVE · ${forwardState.monitoring.missedOrDelayedCandleCount} missed`
                : 'PAUSED / PENDING'}
            </div>
          </div>
          <div>
            <div className="text-white/45">Arbitrum RPC</div>
            <div className={arbScannerState === 'connected' ? 'text-emerald-400' : 'text-amber-400'}>
              {arbScannerState.toUpperCase()}
            </div>
          </div>
          <div>
            <div className="text-white/45">LIVE Safeguards</div>
            <div className={liveAnyArmed ? 'text-amber-400' : 'text-[#AFDDFF]'}>
              {liveAnyArmed ? 'ARMED (ADAPTER REQ)' : 'BOTH DISARMED'}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="inline-flex items-center gap-1.5 px-3 py-2 border border-white/15 bg-[#0D121A] hover:border-[#AFDDFF]/50 text-[11px] font-medium text-white transition-colors whitespace-nowrap"
          >
            <ShieldCheck className="w-3.5 h-3.5 text-[#AFDDFF]" aria-hidden="true" />
            System Health &amp; Controls
          </button>
          <button
            type="button"
            onClick={() => {
              void onGlobalEmergencyStop();
            }}
            className="px-3 py-2 border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 text-[11px] font-medium text-rose-300 transition-colors whitespace-nowrap"
          >
            Emergency Stop All
          </button>
        </div>
      </section>

      <p className="text-[11px] font-mono text-white/40">
        Phase 5 forward summary: {fwdSignalsTotal} qualifying signals recorded · {fwdOpenTotal} open shadow positions · {fwdClosedTotal} completed shadow trades.
        {forwardState?.monitoring?.duplicateProcessingCount !== undefined
          ? ` Duplicate executions: ${forwardState.monitoring.duplicateProcessingCount} · Dedup prevented: ${forwardState.monitoring.duplicatePreventedCount}.`
          : ''}
        {' '}PAPER-only balances and execution isolation preserved across all engines.
      </p>
    </div>
  );
}
