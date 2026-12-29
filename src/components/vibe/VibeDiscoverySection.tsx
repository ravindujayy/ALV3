import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowUpDown, Pause, Play, RefreshCw, ShieldCheck, X } from 'lucide-react';
import type { MarketInterval } from '../../aiTypes';
import {
  fetchDiscoveryCatalog,
  fetchDiscoveryState,
  runDiscoveryScan,
  setDiscoveryLifecycle,
  syncDiscoveryHistory,
  updateDiscoveryScheduler,
  type DiscoveredStrategyRecord,
  type DiscoveryCatalogEntry,
  type DiscoveryLifecycleState,
  type DiscoveryState,
  type HistoricalDatasetMeta,
  type ResearchSchedulerStatus,
  type VibePaperState,
} from '../../services/vibeClient';
import { fmtUsdPlain, fmtUsdSigned, KpiCard, Panel } from '../ui';
import { DrawdownChart, EquityLineChart } from './VibeCharts';
import { VibePhase4Panel } from './VibePhase4Panel';
import { VibeForwardPanel } from './VibeForwardPanel';

interface VibeDiscoverySectionProps {
  vibeState: VibePaperState | null;
  onUpdateVibeState: (next: VibePaperState) => void;
}

type DiscoverySubView = 'forward' | 'phase4' | 'strategies' | 'catalog' | 'history';
type SortField =
  | 'rankScore'
  | 'trades'
  | 'sharpeRatio'
  | 'netExpectancyUsd'
  | 'maxDrawdownPct'
  | 'bhAdjustedQValue'
  | 'finalTestExpectancy';

type ZooKey = 'alpha101' | 'gtja191' | 'qlib158' | 'academic';

const ZOO_OPTIONS: Array<{ key: ZooKey; label: string }> = [
  { key: 'alpha101', label: 'Alpha101' },
  { key: 'gtja191', label: 'GTJA191' },
  { key: 'qlib158', label: 'Qlib158' },
  { key: 'academic', label: 'Academic' },
];

const TIMEFRAMES: MarketInterval[] = ['5m', '15m', '1h', '4h', '1d'];
const DEFAULT_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT'];

function lifecycleTextColor(lc: DiscoveryLifecycleState): string {
  switch (lc) {
    case 'PAPER_ACTIVE':
      return 'text-emerald-400';
    case 'PAPER_CANDIDATE':
      return 'text-[#afddff]';
    case 'REJECTED':
    case 'RETIRED':
      return 'text-rose-400';
    case 'PAUSED':
      return 'text-amber-300';
    default:
      return 'text-slate-300';
  }
}

function validationTextColor(status: DiscoveredStrategyRecord['validationStatus']): string {
  if (status === 'PASSED') return 'text-emerald-400';
  if (status === 'REJECTED') return 'text-rose-400';
  return 'text-amber-300';
}

function formatPct(val: number | null | undefined, digits = 1): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return `${val >= 0 ? '' : ''}${val.toFixed(digits)}%`;
}

function formatNum(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return val.toFixed(digits);
}

export function VibeDiscoverySection({ vibeState: _vibeState, onUpdateVibeState }: VibeDiscoverySectionProps) {
  const [subView, setSubView] = useState<DiscoverySubView>('strategies');
  const [discovery, setDiscovery] = useState<DiscoveryState | null>(null);
  const [scheduler, setScheduler] = useState<ResearchSchedulerStatus | null>(null);
  const [datasets, setDatasets] = useState<HistoricalDatasetMeta[]>([]);
  const [catalog, setCatalog] = useState<DiscoveryCatalogEntry[]>([]);
  const [catalogFilter, setCatalogFilter] = useState<'ALL' | DiscoveryCatalogEntry['executionStatus']>('ALL');
  const [catalogZoo, setCatalogZoo] = useState<string>('ALL');
  const [catalogQuery, setCatalogQuery] = useState('');

  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [syncingKey, setSyncingKey] = useState<string | null>(null);
  const [lifecycleBusy, setLifecycleBusy] = useState(false);
  const [schedBusy, setSchedBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Scan controls
  const [timeframe, setTimeframe] = useState<MarketInterval>('1h');
  const [targetBars, setTargetBars] = useState(1000);
  const [selectedZoos, setSelectedZoos] = useState<ZooKey[]>(['alpha101', 'gtja191', 'qlib158', 'academic']);

  // Sorting & filtering for ranked strategies
  const [sortField, setSortField] = useState<SortField>('rankScore');
  const [sortAsc, setSortAsc] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'ALL' | DiscoveredStrategyRecord['validationStatus']>('ALL');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [approvalAllocPct, setApprovalAllocPct] = useState<number>(10);
  const [approvalChecked, setApprovalChecked] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [stRes, catRes] = await Promise.all([fetchDiscoveryState(), fetchDiscoveryCatalog()]);
      setDiscovery(stRes.discovery);
      setScheduler(stRes.scheduler);
      setDatasets(stRes.cachedDatasets.length > 0 ? stRes.cachedDatasets : stRes.discovery.datasets);
      setCatalog(catRes.entries);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load discovery state.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleToggleZoo = (zoo: ZooKey) => {
    setSelectedZoos((prev) =>
      prev.includes(zoo) ? (prev.length > 1 ? prev.filter((z) => z !== zoo) : prev) : [...prev, zoo]
    );
  };

  const handleRunScan = async () => {
    setScanning(true);
    setError(null);
    setNotice(null);
    try {
      const res = await runDiscoveryScan({
        symbols: DEFAULT_SYMBOLS,
        timeframe,
        targetBars,
        zoos: selectedZoos,
      });
      setDiscovery(res.discovery);
      setScheduler(res.scheduler);
      setDatasets(res.discovery.datasets);
      const latestRun = res.discovery.runs[0];
      if (latestRun) {
        setNotice(
          `Completed ${latestRun.factorsEvaluated} factors on ${latestRun.timeframes.join(', ')}: ${latestRun.passedCount} passed, ${latestRun.rejectedCount} rejected, ${latestRun.insufficientDataCount} insufficient data.`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Discovery run failed.');
    } finally {
      setScanning(false);
    }
  };

  const handleSchedulerToggle = async () => {
    if (!scheduler) return;
    setSchedBusy(true);
    setError(null);
    try {
      const nextAction = scheduler.paused ? 'resume' : 'pause';
      const res = await updateDiscoveryScheduler({
        action: nextAction,
        timeframe,
        targetBars,
      });
      setScheduler(res.scheduler);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update research scheduler.');
    } finally {
      setSchedBusy(false);
    }
  };

  const handleSchedulerInterval = async (hours: number) => {
    setSchedBusy(true);
    setError(null);
    try {
      const res = await updateDiscoveryScheduler({ intervalMs: hours * 3_600_000 });
      setScheduler(res.scheduler);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update scheduler interval.');
    } finally {
      setSchedBusy(false);
    }
  };

  const handleSyncDataset = async (symbol: string, interval: MarketInterval) => {
    const key = `${symbol}:${interval}`;
    setSyncingKey(key);
    setError(null);
    setNotice(null);
    try {
      const res = await syncDiscoveryHistory({ symbol, interval, targetBars });
      setDatasets(res.datasets);
      setNotice(`Synced ${symbol} ${interval} (${res.meta.closedBars} closed bars from ${res.meta.source}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to sync ${symbol} ${interval}.`);
    } finally {
      setSyncingKey(null);
    }
  };

  const handleLifecycleChange = async (
    rec: DiscoveredStrategyRecord,
    target: DiscoveryLifecycleState,
    userApproved = false
  ) => {
    setLifecycleBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await setDiscoveryLifecycle(rec.id, {
        lifecycle: target,
        userApproved,
        allocationPct: approvalAllocPct,
      });
      setDiscovery(res.discovery);
      onUpdateVibeState(res.paperState);
      setApprovalChecked(false);
      setNotice(`${rec.alphaId} (${rec.timeframe}) moved to ${target}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to change strategy lifecycle.');
    } finally {
      setLifecycleBusy(false);
    }
  };

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortAsc((v) => !v);
    } else {
      setSortField(field);
      setSortAsc(field === 'maxDrawdownPct' || field === 'bhAdjustedQValue');
    }
  };

  const strategies = discovery?.strategies ?? [];
  const filteredStrategies = useMemo(() => {
    const list = statusFilter === 'ALL' ? strategies : strategies.filter((s) => s.validationStatus === statusFilter);
    return [...list].sort((a, b) => {
      const getVal = (s: DiscoveredStrategyRecord): number => {
        switch (sortField) {
          case 'trades':
            return s.combinedOos.trades;
          case 'sharpeRatio':
            return s.combinedOos.sharpeRatio;
          case 'netExpectancyUsd':
            return s.combinedOos.netExpectancyUsd;
          case 'maxDrawdownPct':
            return s.combinedOos.maxDrawdownPct;
          case 'bhAdjustedQValue':
            return s.validationChecks.bhAdjustedQValue;
          case 'finalTestExpectancy':
            return s.finalTest.netExpectancyUsd;
          default:
            return s.rankScore;
        }
      };
      const diff = getVal(a) - getVal(b);
      return sortAsc ? diff : -diff;
    });
  }, [strategies, statusFilter, sortField, sortAsc]);

  const selectedStrategy = useMemo(
    () => strategies.find((s) => s.id === selectedId) ?? null,
    [strategies, selectedId]
  );

  useEffect(() => {
    if (selectedStrategy) {
      setApprovalAllocPct(selectedStrategy.allocationPct || 10);
      setApprovalChecked(false);
    }
  }, [selectedStrategy?.id]);

  const filteredCatalog = useMemo(() => {
    const q = catalogQuery.trim().toLowerCase();
    return catalog.filter((entry) => {
      if (catalogFilter !== 'ALL' && entry.executionStatus !== catalogFilter) return false;
      if (catalogZoo !== 'ALL' && entry.zoo !== catalogZoo) return false;
      if (q) {
        const hay = `${entry.id} ${entry.nickname ?? ''} ${entry.formula} ${entry.reason}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [catalog, catalogFilter, catalogZoo, catalogQuery]);

  const coverage = discovery?.catalogCoverage;
  const passedCount = strategies.filter((s) => s.validationStatus === 'PASSED').length;
  const rejectedCount = strategies.filter((s) => s.validationStatus === 'REJECTED').length;
  const insufficientCount = strategies.filter((s) => s.validationStatus === 'INSUFFICIENT_DATA').length;
  const candidateCount = strategies.filter((s) => s.lifecycle === 'PAPER_CANDIDATE').length;
  const activePaperCount = strategies.filter((s) => s.lifecycle === 'PAPER_ACTIVE').length;

  const latestRun = discovery?.runs[0] ?? null;

  return (
    <div className="space-y-5">
      {/* Coverage KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="Upstream Factors Indexed"
          value={coverage ? String(coverage.totalIndexed) : '478'}
          meta={
            coverage
              ? `${coverage.executableCount} executable · ${coverage.missingInputCount} missing input · ${coverage.crossSectionalCount} cross-sectional`
              : 'Loading catalog coverage…'
          }
          tone="info"
        />
        <KpiCard
          label="Evaluated / Rejected"
          value={`${strategies.length} / ${rejectedCount}`}
          meta={`${insufficientCount} insufficient data · ${passedCount} passed all gates`}
          tone={passedCount > 0 ? 'positive' : 'neutral'}
        />
        <KpiCard
          label="PAPER Candidates / Active"
          value={`${candidateCount} / ${activePaperCount}`}
          meta="Explicit user approval required before PAPER activation"
          tone={activePaperCount > 0 ? 'positive' : candidateCount > 0 ? 'info' : 'neutral'}
        />
        <KpiCard
          label="Research Scheduler"
          value={scheduler ? (scheduler.running ? 'RUNNING' : scheduler.paused ? 'PAUSED' : 'ACTIVE') : '—'}
          meta={
            scheduler
              ? `${scheduler.runsCompleted} runs · ${Math.round(scheduler.intervalMs / 60_000)}m cadence`
              : 'Controlled discovery loop'
          }
          tone={scheduler?.running ? 'info' : scheduler?.paused ? 'warning' : 'positive'}
        />
      </div>

      {/* Scan & Scheduler Controls */}
      <Panel className="p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-slate-100">Alpha Discovery Scan</h2>
            <p className="text-xs text-slate-400">
              Evaluates ported HKUDS/Vibe-Trading formulas on real paginated Binance OHLCV with Train 55% / Embargo / Validation 25% / Embargo / Final Test 20%, BH-FDR correction, and full transaction costs.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={scanning || loading}
              onClick={() => void handleRunScan()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1d4ed8] hover:bg-[#2563eb] disabled:opacity-45 text-xs font-medium text-white whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
              {scanning ? 'Running Discovery…' : 'Run Discovery'}
            </button>
            <button
              type="button"
              disabled={loading || scanning}
              onClick={() => void loadAll()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700/80 bg-[#090e1a] hover:bg-[#141f35] disabled:opacity-45 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Refresh
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 pt-3 border-t border-slate-800/70">
          <div className="md:col-span-2 space-y-1">
            <label htmlFor="disc-timeframe" className="block text-[11px] font-medium text-slate-400">
              Timeframe
            </label>
            <select
              id="disc-timeframe"
              value={timeframe}
              onChange={(e) => setTimeframe(e.target.value as MarketInterval)}
              className="w-full rounded-lg bg-[#090e1a] border border-slate-700/80 px-2.5 py-1.5 text-xs text-slate-100 font-mono focus:outline-none focus:border-[#afddff]"
            >
              {TIMEFRAMES.map((tf) => (
                <option key={tf} value={tf}>
                  {tf}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2 space-y-1">
            <label htmlFor="disc-bars" className="block text-[11px] font-medium text-slate-400">
              Target Bars
            </label>
            <input
              id="disc-bars"
              type="number"
              min={300}
              max={2000}
              step={100}
              value={targetBars}
              onChange={(e) => setTargetBars(Math.max(300, Math.min(2000, Number(e.target.value) || 1000)))}
              className="w-full rounded-lg bg-[#090e1a] border border-slate-700/80 px-2.5 py-1.5 text-xs text-slate-100 font-mono tabular-nums focus:outline-none focus:border-[#afddff]"
            />
          </div>

          <div className="md:col-span-4 space-y-1">
            <span className="block text-[11px] font-medium text-slate-400">Alpha Libraries</span>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              {ZOO_OPTIONS.map((z) => {
                const checked = selectedZoos.includes(z.key);
                return (
                  <label key={z.key} className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => handleToggleZoo(z.key)}
                      className="accent-[#3b82f6]"
                    />
                    <span>{z.label}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="md:col-span-4 space-y-1 md:border-l md:border-slate-800/70 md:pl-4">
            <span className="block text-[11px] font-medium text-slate-400">Controlled Scheduler</span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={schedBusy || !scheduler}
                onClick={() => void handleSchedulerToggle()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-700/80 bg-[#090e1a] hover:bg-[#141f35] disabled:opacity-45 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0"
              >
                {scheduler?.paused ? (
                  <>
                    <Play className="w-3 h-3" aria-hidden="true" />
                    Resume
                  </>
                ) : (
                  <>
                    <Pause className="w-3 h-3" aria-hidden="true" />
                    Pause
                  </>
                )}
              </button>
              <select
                aria-label="Scheduler interval"
                value={Math.round((scheduler?.intervalMs ?? 3_600_000) / 3_600_000)}
                onChange={(e) => void handleSchedulerInterval(Number(e.target.value))}
                disabled={schedBusy || !scheduler}
                className="rounded-lg bg-[#090e1a] border border-slate-700/80 px-2 py-1.5 text-xs text-slate-200 font-mono"
              >
                <option value={1}>Every 1h</option>
                <option value={4}>Every 4h</option>
                <option value={12}>Every 12h</option>
                <option value={24}>Every 24h</option>
              </select>
              {latestRun && (
                <span className="text-[11px] text-slate-500 font-mono">
                  Last: {latestRun.timeframes.join(',')} · {(latestRun.durationMs / 1000).toFixed(1)}s
                </span>
              )}
            </div>
          </div>
        </div>

        {error && (
          <p className="text-xs text-rose-400 border-t border-slate-800/70 pt-3">{error}</p>
        )}
        {notice && !error && (
          <p className="text-xs text-emerald-400 border-t border-slate-800/70 pt-3">{notice}</p>
        )}
      </Panel>

      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-800/80 pb-2">
        {(
          [
            { id: 'forward', label: 'Forward Validation (Phase 5)' },
            { id: 'phase4', label: 'Deep Research (Phase 4)' },
            { id: 'strategies', label: `Ranked Strategies (${strategies.length})` },
            { id: 'catalog', label: `Factor Catalog (${catalog.length || coverage?.totalIndexed || 478})` },
            { id: 'history', label: `Historical Cache (${datasets.length})` },
          ] as Array<{ id: DiscoverySubView; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setSubView(tab.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              subView === tab.id
                ? 'bg-[#182540] text-[#afddff]'
                : 'text-slate-400 hover:text-slate-100 hover:bg-[#141f35]/60'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Sub-view: Phase 5 Prospective Forward Validation */}
      {subView === 'forward' && <VibeForwardPanel />}

      {/* Sub-view: Phase 4 Deep Historical Research */}
      {subView === 'phase4' && <VibePhase4Panel />}

      {/* Sub-view: Ranked Strategies */}
      {subView === 'strategies' && (
        <div className="space-y-4">
          <Panel className="overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-slate-400">Filter:</span>
                {(['ALL', 'PASSED', 'REJECTED', 'INSUFFICIENT_DATA'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                      statusFilter === st
                        ? 'bg-[#182540] text-[#afddff]'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {st === 'ALL' ? 'All' : st === 'INSUFFICIENT_DATA' ? 'Insufficient Data' : st}
                  </button>
                ))}
              </div>
              <span className="text-[11px] text-slate-500">
                Click any row to inspect equity curve, validation checks, breakdown, and PAPER approval controls.
              </span>
            </div>

            {filteredStrategies.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">
                {loading
                  ? 'Loading discovery records…'
                  : 'No strategies match the current filter. Run a discovery scan above to evaluate ported upstream alphas on live Binance history.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[#090e1a]/70 text-slate-400 border-b border-slate-800/80">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Factor</th>
                      <th className="px-3 py-2.5 font-medium">Source</th>
                      <th className="px-3 py-2.5 font-medium">TF</th>
                      <th className="px-3 py-2.5 font-medium text-right">
                        <button type="button" onClick={() => handleSort('rankScore')} className="inline-flex items-center gap-1 hover:text-slate-100">
                          Rank <ArrowUpDown className="w-3 h-3" aria-hidden="true" />
                        </button>
                      </th>
                      <th className="px-3 py-2.5 font-medium text-right">
                        <button type="button" onClick={() => handleSort('trades')} className="inline-flex items-center gap-1 hover:text-slate-100">
                          OOS Trades <ArrowUpDown className="w-3 h-3" aria-hidden="true" />
                        </button>
                      </th>
                      <th className="px-3 py-2.5 font-medium text-right">
                        <button type="button" onClick={() => handleSort('sharpeRatio')} className="inline-flex items-center gap-1 hover:text-slate-100">
                          OOS Sharpe <ArrowUpDown className="w-3 h-3" aria-hidden="true" />
                        </button>
                      </th>
                      <th className="px-3 py-2.5 font-medium text-right">
                        <button type="button" onClick={() => handleSort('netExpectancyUsd')} className="inline-flex items-center gap-1 hover:text-slate-100">
                          Net Exp. <ArrowUpDown className="w-3 h-3" aria-hidden="true" />
                        </button>
                      </th>
                      <th className="px-3 py-2.5 font-medium text-right">
                        <button type="button" onClick={() => handleSort('finalTestExpectancy')} className="inline-flex items-center gap-1 hover:text-slate-100">
                          Final Test Exp. <ArrowUpDown className="w-3 h-3" aria-hidden="true" />
                        </button>
                      </th>
                      <th className="px-3 py-2.5 font-medium text-right">
                        <button type="button" onClick={() => handleSort('maxDrawdownPct')} className="inline-flex items-center gap-1 hover:text-slate-100">
                          Max DD <ArrowUpDown className="w-3 h-3" aria-hidden="true" />
                        </button>
                      </th>
                      <th className="px-3 py-2.5 font-medium text-right">95% CI</th>
                      <th className="px-3 py-2.5 font-medium text-right">
                        <button type="button" onClick={() => handleSort('bhAdjustedQValue')} className="inline-flex items-center gap-1 hover:text-slate-100">
                          BH q <ArrowUpDown className="w-3 h-3" aria-hidden="true" />
                        </button>
                      </th>
                      <th className="px-3 py-2.5 font-medium">Status</th>
                      <th className="px-3 py-2.5 font-medium">Lifecycle</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {filteredStrategies.map((s) => {
                      const isSel = s.id === selectedId;
                      return (
                        <tr
                          key={s.id}
                          onClick={() => setSelectedId(isSel ? null : s.id)}
                          className={`cursor-pointer transition-colors ${
                            isSel ? 'bg-[#182540]/70' : 'hover:bg-[#141f35]/50'
                          }`}
                        >
                          <td className="px-4 py-2.5">
                            <div className="font-mono text-slate-100">{s.alphaId}</div>
                            <div className="text-[11px] text-slate-500 truncate max-w-[180px]">
                              {s.nickname} · {s.polarity > 0 ? '+1' : '-1'}
                            </div>
                          </td>
                          <td className="px-3 py-2.5 font-mono text-slate-400">{s.sourceLibrary}</td>
                          <td className="px-3 py-2.5 font-mono text-slate-300">{s.timeframe}</td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-200">
                            {s.rankScore.toFixed(1)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-300">
                            {s.combinedOos.trades}
                          </td>
                          <td
                            className={`px-3 py-2.5 text-right font-mono tabular-nums ${
                              s.combinedOos.sharpeRatio > 0 ? 'text-emerald-400' : s.combinedOos.sharpeRatio < 0 ? 'text-rose-400' : 'text-slate-300'
                            }`}
                          >
                            {formatNum(s.combinedOos.sharpeRatio, 2)}
                          </td>
                          <td
                            className={`px-3 py-2.5 text-right font-mono tabular-nums ${
                              s.combinedOos.netExpectancyUsd > 0 ? 'text-emerald-400' : s.combinedOos.netExpectancyUsd < 0 ? 'text-rose-400' : 'text-slate-300'
                            }`}
                          >
                            {fmtUsdSigned(s.combinedOos.netExpectancyUsd, 2)}
                          </td>
                          <td
                            className={`px-3 py-2.5 text-right font-mono tabular-nums ${
                              s.finalTest.netExpectancyUsd > 0 ? 'text-emerald-400' : s.finalTest.netExpectancyUsd < 0 ? 'text-rose-400' : 'text-slate-300'
                            }`}
                          >
                            {fmtUsdSigned(s.finalTest.netExpectancyUsd, 2)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-300">
                            -{s.combinedOos.maxDrawdownPct.toFixed(1)}%
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-400 whitespace-nowrap">
                            {s.validationChecks.bootstrapSharpeCiLower !== null && s.validationChecks.bootstrapSharpeCiUpper !== null
                              ? `[${s.validationChecks.bootstrapSharpeCiLower.toFixed(2)}, ${s.validationChecks.bootstrapSharpeCiUpper.toFixed(2)}]`
                              : '—'}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-300">
                            {s.validationChecks.bhAdjustedQValue.toFixed(3)}
                          </td>
                          <td className={`px-3 py-2.5 font-mono text-[11px] font-semibold whitespace-nowrap ${validationTextColor(s.validationStatus)}`}>
                            {s.validationStatus === 'INSUFFICIENT_DATA' ? 'INSUFFICIENT' : s.validationStatus}
                          </td>
                          <td className={`px-3 py-2.5 font-mono text-[11px] whitespace-nowrap ${lifecycleTextColor(s.lifecycle)}`}>
                            {s.lifecycle}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          {/* Strategy Detail Panel */}
          {selectedStrategy && (
            <Panel className="p-5 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800/70 pb-4">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-semibold font-mono text-slate-100">
                      {selectedStrategy.alphaId}
                    </h3>
                    <span className={`text-xs font-mono font-semibold ${validationTextColor(selectedStrategy.validationStatus)}`}>
                      {selectedStrategy.validationStatus}
                    </span>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span className={`text-xs font-mono ${lifecycleTextColor(selectedStrategy.lifecycle)}`}>
                      {selectedStrategy.lifecycle}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400">
                    {selectedStrategy.nickname} · {selectedStrategy.sourceLibrary} · {selectedStrategy.timeframe} · Polarity {selectedStrategy.polarity > 0 ? '+1 (train-calibrated)' : '-1 (train-calibrated)'} · {selectedStrategy.symbols.join(', ')}
                  </p>
                  <p className="text-[11px] font-mono text-slate-500 break-all">{selectedStrategy.formula}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-[#141f35]"
                  aria-label="Close strategy detail"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Charts */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <h4 className="text-xs font-semibold text-slate-200">Combined OOS Equity Curve</h4>
                  <EquityLineChart
                    points={selectedStrategy.equityCurve.map((p) => ({
                      timestamp: p.time,
                      equityUsd: p.equityUsd,
                      drawdownPct: p.drawdownPct,
                    }))}
                    startingCapital={10_000}
                    height={190}
                  />
                </div>
                <div className="space-y-1.5">
                  <h4 className="text-xs font-semibold text-slate-200">OOS Drawdown</h4>
                  <DrawdownChart
                    points={selectedStrategy.equityCurve.map((p) => ({
                      timestamp: p.time,
                      equityUsd: p.equityUsd,
                      drawdownPct: p.drawdownPct,
                    }))}
                    height={190}
                  />
                </div>
              </div>

              {/* Validation checks & rejection reasons */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-slate-800/70">
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-slate-200">Statistical Validation Report</h4>
                  <div className="divide-y divide-slate-800/60 text-xs">
                    <div className="py-1.5 flex justify-between gap-2">
                      <span className="text-slate-400">Embargo Gap</span>
                      <span className="font-mono tabular-nums text-slate-200">{selectedStrategy.validationChecks.embargoBars} bars</span>
                    </div>
                    <div className="py-1.5 flex justify-between gap-2">
                      <span className="text-slate-400">Raw p-value / BH q-value</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {selectedStrategy.validationChecks.rawPValue.toFixed(4)} / {selectedStrategy.validationChecks.bhAdjustedQValue.toFixed(4)}
                      </span>
                    </div>
                    <div className="py-1.5 flex justify-between gap-2">
                      <span className="text-slate-400">Bootstrap 95% Sharpe CI</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {selectedStrategy.validationChecks.bootstrapSharpeCiLower !== null
                          ? `[${selectedStrategy.validationChecks.bootstrapSharpeCiLower.toFixed(2)}, ${selectedStrategy.validationChecks.bootstrapSharpeCiUpper?.toFixed(2)}]`
                          : 'Insufficient'}
                      </span>
                    </div>
                    <div className="py-1.5 flex justify-between gap-2">
                      <span className="text-slate-400">Monte Carlo p-value (Sharpe)</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {formatNum(selectedStrategy.validationChecks.monteCarloPValueSharpe, 4)}
                      </span>
                    </div>
                    <div className="py-1.5 flex justify-between gap-2">
                      <span className="text-slate-400">Walk-Forward Consistency</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {selectedStrategy.validationChecks.walkForwardProfitableWindows}/{selectedStrategy.validationChecks.walkForwardTotalWindows} ({formatPct(selectedStrategy.validationChecks.walkForwardConsistencyPct, 0)})
                      </span>
                    </div>
                    <div className="py-1.5 flex justify-between gap-2">
                      <span className="text-slate-400">OOS Total Costs / Turnover</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {fmtUsdPlain(selectedStrategy.combinedOos.totalCostsUsd, 2)} / {selectedStrategy.combinedOos.turnoverX.toFixed(1)}x
                      </span>
                    </div>
                    <div className="py-1.5 flex justify-between gap-2">
                      <span className="text-slate-400">OOS IC / ICIR</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {formatNum(selectedStrategy.informationCoefficient, 4)} / {formatNum(selectedStrategy.icStability, 2)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="space-y-3">
                  <h4 className="text-xs font-semibold text-slate-200">Gate Decisions &amp; PAPER Approval</h4>
                  {selectedStrategy.rejectionReasons.length > 0 ? (
                    <ul className="space-y-1 text-xs text-rose-300 list-disc pl-4">
                      {selectedStrategy.rejectionReasons.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-emerald-400">
                      Passed all chronological OOS, untouched Final Test, bootstrap CI, walk-forward, and BH-FDR gates.
                    </p>
                  )}

                  <div className="pt-3 border-t border-slate-800/70 space-y-2.5">
                    <div className="flex flex-wrap items-center gap-3">
                      <label htmlFor="alloc-pct" className="text-xs text-slate-400">
                        PAPER Allocation %
                      </label>
                      <input
                        id="alloc-pct"
                        type="number"
                        min={1}
                        max={50}
                        value={approvalAllocPct}
                        onChange={(e) => setApprovalAllocPct(Math.max(1, Math.min(50, Number(e.target.value) || 10)))}
                        className="w-20 rounded-lg bg-[#090e1a] border border-slate-700/80 px-2 py-1 text-xs font-mono tabular-nums text-slate-100"
                      />
                      <span className="text-[11px] text-slate-500">Per-strategy PAPER cap (max 50%)</span>
                    </div>

                    {selectedStrategy.validationStatus === 'PASSED' && selectedStrategy.lifecycle !== 'PAPER_ACTIVE' && (
                      <label className="flex items-start gap-2 text-xs text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={approvalChecked}
                          onChange={(e) => setApprovalChecked(e.target.checked)}
                          className="mt-0.5 accent-[#10b981]"
                        />
                        <span>
                          I approve activating {selectedStrategy.alphaId} for simulated PAPER trading only. LIVE execution remains disabled.
                        </span>
                      </label>
                    )}

                    <div className="flex flex-wrap items-center gap-2">
                      {selectedStrategy.validationStatus === 'PASSED' && selectedStrategy.lifecycle !== 'PAPER_ACTIVE' && (
                        <button
                          type="button"
                          disabled={lifecycleBusy || !approvalChecked}
                          onClick={() => void handleLifecycleChange(selectedStrategy, 'PAPER_ACTIVE', true)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-medium text-white whitespace-nowrap"
                        >
                          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                          Approve for PAPER
                        </button>
                      )}
                      {selectedStrategy.lifecycle === 'PAPER_ACTIVE' && (
                        <button
                          type="button"
                          disabled={lifecycleBusy}
                          onClick={() => void handleLifecycleChange(selectedStrategy, 'PAUSED')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/40 bg-[#090e1a] hover:bg-[#141f35] text-xs font-medium text-amber-300 whitespace-nowrap"
                        >
                          Pause PAPER
                        </button>
                      )}
                      {selectedStrategy.lifecycle !== 'RETIRED' && (
                        <button
                          type="button"
                          disabled={lifecycleBusy}
                          onClick={() => void handleLifecycleChange(selectedStrategy, 'RETIRED')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700/80 bg-[#090e1a] hover:bg-[#141f35] text-xs font-medium text-slate-300 whitespace-nowrap"
                        >
                          Retire
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Symbol & Regime Breakdown */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-slate-800/70">
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-slate-200">Symbol Breakdown (OOS)</h4>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="text-slate-400 border-b border-slate-800/70">
                        <tr>
                          <th className="py-1.5 text-left font-medium">Symbol</th>
                          <th className="py-1.5 text-right font-medium">Trades</th>
                          <th className="py-1.5 text-right font-medium">Win %</th>
                          <th className="py-1.5 text-right font-medium">Net P&amp;L</th>
                          <th className="py-1.5 text-right font-medium">Sharpe</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/50 font-mono tabular-nums">
                        {selectedStrategy.symbolBreakdown.map((sb) => (
                          <tr key={sb.symbol}>
                            <td className="py-1.5 text-slate-200">{sb.symbol}</td>
                            <td className="py-1.5 text-right text-slate-300">{sb.trades}</td>
                            <td className="py-1.5 text-right text-slate-300">{sb.winRatePct.toFixed(1)}%</td>
                            <td className={`py-1.5 text-right ${sb.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {fmtUsdSigned(sb.netPnlUsd, 2)}
                            </td>
                            <td className="py-1.5 text-right text-slate-300">{sb.sharpeRatio.toFixed(2)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-slate-200">Market Regime Breakdown (OOS)</h4>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="text-slate-400 border-b border-slate-800/70">
                        <tr>
                          <th className="py-1.5 text-left font-medium">Regime</th>
                          <th className="py-1.5 text-right font-medium">Trades</th>
                          <th className="py-1.5 text-right font-medium">Win %</th>
                          <th className="py-1.5 text-right font-medium">Net Exp.</th>
                          <th className="py-1.5 text-right font-medium">Net P&amp;L</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/50 font-mono tabular-nums">
                        {selectedStrategy.regimeBreakdown.map((rb) => (
                          <tr key={rb.regime}>
                            <td className="py-1.5 text-slate-200 text-[11px]">{rb.regime}</td>
                            <td className="py-1.5 text-right text-slate-300">{rb.trades}</td>
                            <td className="py-1.5 text-right text-slate-300">{rb.winRatePct.toFixed(1)}%</td>
                            <td className={`py-1.5 text-right ${rb.netExpectancyUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {fmtUsdSigned(rb.netExpectancyUsd, 2)}
                            </td>
                            <td className={`py-1.5 text-right ${rb.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {fmtUsdSigned(rb.netPnlUsd, 2)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {/* Monthly Returns */}
              {selectedStrategy.monthlyPerformance.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-slate-800/70">
                  <h4 className="text-xs font-semibold text-slate-200">Monthly OOS Performance</h4>
                  <div className="flex flex-wrap gap-3">
                    {selectedStrategy.monthlyPerformance.map((m) => (
                      <div key={m.month} className="text-xs font-mono tabular-nums px-3 py-2 rounded-lg bg-[#090e1a] border border-slate-800/70">
                        <div className="text-slate-400 text-[11px]">{m.month}</div>
                        <div className={m.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                          {fmtUsdSigned(m.netPnlUsd, 2)} ({m.returnPct >= 0 ? '+' : ''}{m.returnPct.toFixed(2)}%)
                        </div>
                        <div className="text-slate-500 text-[10px]">{m.trades} trades</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* OOS Trade History */}
              <div className="space-y-2 pt-2 border-t border-slate-800/70">
                <h4 className="text-xs font-semibold text-slate-200">
                  OOS Simulated Trades (showing {Math.min(40, selectedStrategy.oosTrades.length)} of {selectedStrategy.oosTrades.length})
                </h4>
                {selectedStrategy.oosTrades.length === 0 ? (
                  <p className="text-xs text-slate-500">No out-of-sample trades generated.</p>
                ) : (
                  <div className="overflow-x-auto max-h-72 overflow-y-auto">
                    <table className="w-full text-[11px]">
                      <thead className="bg-[#090e1a] text-slate-400 sticky top-0 border-b border-slate-800/70">
                        <tr>
                          <th className="py-1.5 px-2 text-left font-medium">Split</th>
                          <th className="py-1.5 px-2 text-left font-medium">Symbol</th>
                          <th className="py-1.5 px-2 text-left font-medium">Side</th>
                          <th className="py-1.5 px-2 text-right font-medium">Entry</th>
                          <th className="py-1.5 px-2 text-right font-medium">Exit</th>
                          <th className="py-1.5 px-2 text-right font-medium">Costs</th>
                          <th className="py-1.5 px-2 text-right font-medium">Net P&amp;L</th>
                          <th className="py-1.5 px-2 text-left font-medium">Exit Reason</th>
                          <th className="py-1.5 px-2 text-left font-medium">Regime</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/50 font-mono tabular-nums">
                        {selectedStrategy.oosTrades.slice(0, 40).map((t) => (
                          <tr key={t.id}>
                            <td className="py-1.5 px-2 text-slate-400">{t.split}</td>
                            <td className="py-1.5 px-2 text-slate-200">{t.symbol}</td>
                            <td className={`py-1.5 px-2 ${t.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {t.side}
                            </td>
                            <td className="py-1.5 px-2 text-right text-slate-300">{t.entryPrice.toFixed(2)}</td>
                            <td className="py-1.5 px-2 text-right text-slate-300">{t.exitPrice.toFixed(2)}</td>
                            <td className="py-1.5 px-2 text-right text-slate-400">{fmtUsdPlain(t.totalCostsUsd, 2)}</td>
                            <td className={`py-1.5 px-2 text-right ${t.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {fmtUsdSigned(t.netPnlUsd, 2)}
                            </td>
                            <td className="py-1.5 px-2 text-slate-400">{t.exitReason}</td>
                            <td className="py-1.5 px-2 text-slate-500">{t.regime}</td>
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
      )}

      {/* Sub-view: 478-Factor Execution Status Catalog */}
      {subView === 'catalog' && (
        <Panel className="overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800/80 flex flex-wrap items-center gap-3">
            <input
              type="text"
              placeholder="Search factor id, nickname, formula…"
              value={catalogQuery}
              onChange={(e) => setCatalogQuery(e.target.value)}
              className="flex-1 min-w-[200px] rounded-lg bg-[#090e1a] border border-slate-700/80 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#afddff]"
            />
            <select
              aria-label="Filter catalog status"
              value={catalogFilter}
              onChange={(e) => setCatalogFilter(e.target.value as typeof catalogFilter)}
              className="rounded-lg bg-[#090e1a] border border-slate-700/80 px-2.5 py-1.5 text-xs text-slate-200"
            >
              <option value="ALL">All Statuses</option>
              <option value="EXECUTABLE">EXECUTABLE</option>
              <option value="MISSING_INPUT_DATA">MISSING_INPUT_DATA</option>
              <option value="UNSUPPORTED_CROSS_SECTIONAL">UNSUPPORTED_CROSS_SECTIONAL</option>
              <option value="NOT_PORTED">NOT_PORTED</option>
            </select>
            <select
              aria-label="Filter catalog library"
              value={catalogZoo}
              onChange={(e) => setCatalogZoo(e.target.value)}
              className="rounded-lg bg-[#090e1a] border border-slate-700/80 px-2.5 py-1.5 text-xs text-slate-200"
            >
              <option value="ALL">All Libraries</option>
              <option value="alpha101">alpha101</option>
              <option value="gtja191">gtja191</option>
              <option value="qlib158">qlib158</option>
              <option value="academic">academic</option>
              <option value="fundamental">fundamental</option>
            </select>
            <span className="text-[11px] font-mono text-slate-500">
              {filteredCatalog.length} / {catalog.length}
            </span>
          </div>
          <div className="overflow-x-auto max-h-[520px] overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#090e1a] text-slate-400 sticky top-0 border-b border-slate-800/80">
                <tr>
                  <th className="px-4 py-2 text-left font-medium">Factor ID</th>
                  <th className="px-3 py-2 text-left font-medium">Zoo</th>
                  <th className="px-3 py-2 text-left font-medium">Execution Status</th>
                  <th className="px-3 py-2 text-left font-medium">Inputs</th>
                  <th className="px-4 py-2 text-left font-medium">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/50">
                {filteredCatalog.slice(0, 200).map((entry) => (
                  <tr key={entry.id} className="hover:bg-[#141f35]/40">
                    <td className="px-4 py-2 font-mono text-slate-200">
                      <div>{entry.id}</div>
                      {entry.nickname && <div className="text-[10px] text-slate-500">{entry.nickname}</div>}
                    </td>
                    <td className="px-3 py-2 font-mono text-slate-400">{entry.zoo}</td>
                    <td
                      className={`px-3 py-2 font-mono text-[11px] font-semibold whitespace-nowrap ${
                        entry.executionStatus === 'EXECUTABLE'
                          ? 'text-emerald-400'
                          : entry.executionStatus === 'MISSING_INPUT_DATA'
                            ? 'text-amber-300'
                            : entry.executionStatus === 'UNSUPPORTED_CROSS_SECTIONAL'
                              ? 'text-[#afddff]'
                              : 'text-slate-400'
                      }`}
                    >
                      {entry.executionStatus}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-slate-400">
                      {[...entry.requiredInputs, ...entry.extrasRequired].join(', ') || 'ohlcv'}
                    </td>
                    <td className="px-4 py-2 text-slate-400 text-[11px]">{entry.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {filteredCatalog.length > 200 && (
            <div className="px-4 py-2 text-[11px] text-slate-500 border-t border-slate-800/70">
              Showing first 200 matching factors. Refine search or filter to narrow results.
            </div>
          )}
        </Panel>
      )}

      {/* Sub-view: Historical Dataset Cache Audit */}
      {subView === 'history' && (
        <Panel className="overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-slate-400">
              Real paginated Binance historical candles cached under <span className="font-mono text-slate-300">data/vibe-history/</span>. No synthetic bars are fabricated.
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {DEFAULT_SYMBOLS.map((sym) => (
                <button
                  key={sym}
                  type="button"
                  disabled={syncingKey !== null}
                  onClick={() => void handleSyncDataset(sym, timeframe)}
                  className="px-2.5 py-1 rounded border border-slate-700/80 bg-[#090e1a] hover:bg-[#141f35] disabled:opacity-45 text-[11px] font-mono text-slate-200 whitespace-nowrap"
                >
                  {syncingKey === `${sym}:${timeframe}` ? `Syncing ${sym}…` : `Sync ${sym} ${timeframe}`}
                </button>
              ))}
            </div>
          </div>
          {datasets.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-400">
              No historical datasets cached yet. Click a Sync button above or run a discovery scan.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#090e1a]/70 text-slate-400 border-b border-slate-800/80">
                  <tr>
                    <th className="px-4 py-2.5 text-left font-medium">Symbol</th>
                    <th className="px-3 py-2.5 text-left font-medium">Interval</th>
                    <th className="px-3 py-2.5 text-left font-medium">Source</th>
                    <th className="px-3 py-2.5 text-right font-medium">Closed Bars</th>
                    <th className="px-3 py-2.5 text-right font-medium">Coverage %</th>
                    <th className="px-3 py-2.5 text-right font-medium">Gaps</th>
                    <th className="px-3 py-2.5 text-right font-medium">Missing</th>
                    <th className="px-3 py-2.5 text-right font-medium">Duplicates</th>
                    <th className="px-3 py-2.5 text-right font-medium">Invalid</th>
                    <th className="px-3 py-2.5 text-left font-medium">Monotonic</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                  {datasets.map((d) => (
                    <tr key={`${d.symbol}:${d.interval}`}>
                      <td className="px-4 py-2 text-slate-200">{d.symbol}</td>
                      <td className="px-3 py-2 text-slate-300">{d.interval}</td>
                      <td className="px-3 py-2 text-slate-400">{d.source}</td>
                      <td className="px-3 py-2 text-right text-slate-200">{d.closedBars}</td>
                      <td className={`px-3 py-2 text-right ${d.coveragePct >= 99 ? 'text-emerald-400' : d.coveragePct >= 90 ? 'text-amber-300' : 'text-rose-400'}`}>
                        {d.coveragePct.toFixed(2)}%
                      </td>
                      <td className="px-3 py-2 text-right text-slate-300">{d.gapCount}</td>
                      <td className="px-3 py-2 text-right text-slate-300">{d.missingBars}</td>
                      <td className="px-3 py-2 text-right text-slate-300">{d.duplicateCount}</td>
                      <td className="px-3 py-2 text-right text-slate-300">{d.invalidCount}</td>
                      <td className={`px-3 py-2 ${d.monotonic ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {d.monotonic ? 'YES' : 'NO'}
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
