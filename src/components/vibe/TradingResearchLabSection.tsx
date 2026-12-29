import { useMemo, useState } from 'react';
import { Pause, Play, RefreshCw, X } from 'lucide-react';
import type { MarketInterval } from '../../aiTypes';
import {
  runDiscoveryScan,
  setDiscoveryLifecycle,
  syncDiscoveryHistory,
  updateDiscoveryScheduler,
  type DiscoveredStrategyRecord,
  type DiscoveryState,
  type ForwardShadowPublicView,
  type Phase4State,
  type ResearchSchedulerStatus,
  type VibePaperState,
  type VibeRepoStatus,
} from '../../services/vibeClient';
import {
  Collapsible,
  EmptyState,
  Panel,
  StatusBadge,
  fmtUsdSigned,
} from '../ui';
import { FrameworkLabPanel } from './FrameworkLabPanel';
import { VibeDiscoverySection } from './VibeDiscoverySection';
import { VibeResearchSection } from './VibeResearchSection';

type ZooKey = 'alpha101' | 'gtja191' | 'qlib158' | 'academic';
const ZOO_OPTIONS: Array<{ key: ZooKey; label: string }> = [
  { key: 'alpha101', label: 'Alpha101' },
  { key: 'gtja191', label: 'GTJA191' },
  { key: 'qlib158', label: 'Qlib158' },
  { key: 'academic', label: 'Academic' },
];
const TIMEFRAMES: MarketInterval[] = ['5m', '15m', '1h', '4h', '1d'];
const DEFAULT_SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT'];

export function TradingResearchLabSection({
  vibeState,
  vibeStatus,
  discovery,
  scheduler,
  phase4,
  forwardState,
  onUpdateVibeState,
  onRefresh,
}: {
  vibeState: VibePaperState;
  vibeStatus: VibeRepoStatus | null;
  discovery: DiscoveryState | null;
  scheduler: ResearchSchedulerStatus | null;
  phase4: Phase4State | null;
  forwardState: ForwardShadowPublicView | null;
  onUpdateVibeState: (next: VibePaperState) => void;
  onRefresh: () => void;
}) {
  // Essential Discovery parameters
  const [timeframe, setTimeframe] = useState<MarketInterval>('1h');
  const [targetBars, setTargetBars] = useState(1000);
  const [selectedZoos, setSelectedZoos] = useState<ZooKey[]>([
    'alpha101',
    'gtja191',
    'qlib158',
    'academic',
  ]);

  const [scanning, setScanning] = useState(false);
  const [schedBusy, setSchedBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Results filter & detail drawer
  const [resultFilter, setResultFilter] = useState<'priority' | 'rejected' | 'insufficient' | 'all'>('priority');
  const [selectedCand, setSelectedCand] = useState<DiscoveredStrategyRecord | null>(null);
  const [approvalChecked, setApprovalChecked] = useState(false);
  const [approvalBusy, setApprovalBusy] = useState(false);

  const strategies = discovery?.strategies ?? [];
  const counts = useMemo(
    () => ({
      active: strategies.filter((s) => s.lifecycle === 'PAPER_ACTIVE').length,
      candidates: strategies.filter((s) => s.lifecycle === 'PAPER_CANDIDATE').length,
      rejected: strategies.filter(
        (s) => s.validationStatus === 'REJECTED' || s.lifecycle === 'REJECTED'
      ).length,
      insufficient: strategies.filter((s) => s.validationStatus === 'INSUFFICIENT_DATA').length,
    }),
    [strategies]
  );

  const visibleResults = useMemo(() => {
    return strategies.filter((s) => {
      if (resultFilter === 'priority') {
        return s.lifecycle === 'PAPER_ACTIVE' || s.lifecycle === 'PAPER_CANDIDATE';
      }
      if (resultFilter === 'rejected') {
        return s.validationStatus === 'REJECTED' || s.lifecycle === 'REJECTED';
      }
      if (resultFilter === 'insufficient') return s.validationStatus === 'INSUFFICIENT_DATA';
      return true;
    });
  }, [strategies, resultFilter]);

  const toggleZoo = (zoo: ZooKey) => {
    setSelectedZoos((prev) =>
      prev.includes(zoo) ? (prev.length > 1 ? prev.filter((z) => z !== zoo) : prev) : [...prev, zoo]
    );
  };

  const handleRunDiscovery = async () => {
    setScanning(true);
    setError(null);
    setNotice(null);
    try {
      const res = await runDiscoveryScan({
        symbols: vibeState.symbols.length > 0 ? vibeState.symbols : DEFAULT_SYMBOLS,
        timeframe,
        targetBars,
        zoos: selectedZoos,
      });
      const run = res.discovery.runs[0];
      if (run) {
        setNotice(
          `Evaluated ${run.factorsEvaluated} factors (${run.timeframes.join(', ')}): ${run.passedCount} passed, ${run.rejectedCount} rejected, ${run.insufficientDataCount} insufficient data.`
        );
      }
      onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Discovery scan failed.');
    } finally {
      setScanning(false);
    }
  };

  const handleSchedulerToggle = async () => {
    if (!scheduler) return;
    setSchedBusy(true);
    setError(null);
    try {
      await updateDiscoveryScheduler({
        action: scheduler.paused ? 'resume' : 'pause',
        timeframe,
        targetBars,
      });
      onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Scheduler update failed.');
    } finally {
      setSchedBusy(false);
    }
  };

  const handleSchedulerInterval = async (hours: number) => {
    setSchedBusy(true);
    setError(null);
    try {
      await updateDiscoveryScheduler({ intervalMs: hours * 3_600_000 });
      onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Interval update failed.');
    } finally {
      setSchedBusy(false);
    }
  };

  const handleSyncHistory = async () => {
    setSyncBusy(true);
    setError(null);
    setNotice(null);
    try {
      const sym = vibeState.symbols[0] || 'BTCUSDT';
      const res = await syncDiscoveryHistory({ symbol: sym, interval: timeframe, targetBars });
      setNotice(`Synced ${sym} ${timeframe} (${res.meta.closedBars} closed bars).`);
      onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'History sync failed.');
    } finally {
      setSyncBusy(false);
    }
  };

  const handleApprovePaper = async (rec: DiscoveredStrategyRecord) => {
    setApprovalBusy(true);
    setError(null);
    try {
      const res = await setDiscoveryLifecycle(rec.id, {
        lifecycle: 'PAPER_ACTIVE',
        userApproved: true,
        allocationPct: rec.allocationPct || 15,
      });
      onUpdateVibeState(res.paperState);
      setSelectedCand(res.strategy);
      setApprovalChecked(false);
      onRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Approval failed.');
    } finally {
      setApprovalBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {error && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-lg bg-[#f87171]/10 border border-[#f87171]/25 text-[12px] text-[#fca5a5]">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss error">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      {notice && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-lg bg-[#58a6ff]/10 border border-[#58a6ff]/25 text-[12px] text-[#bfdbfe]">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss notice">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* A. Research Sources */}
      <Panel className="overflow-hidden">
        <div className="px-4 sm:px-5 py-3 border-b border-white/[0.08] flex items-center justify-between gap-3">
          <h2 className="text-[14px] font-semibold text-[#eceff4]">A. Research Sources</h2>
          <span className="text-[12px] text-[#5f6878]">
            {vibeStatus?.repoInstalled ? '1 connected' : '0 connected'}
          </span>
        </div>
        <div className="divide-y divide-white/[0.05] text-[13px]">
          <div className="px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="font-medium text-[#eceff4]">Vibe-Trading</span>
              <StatusBadge
                label={vibeStatus?.repoInstalled ? 'CONNECTED' : 'UNAVAILABLE'}
                tone={vibeStatus?.repoInstalled ? 'positive' : 'negative'}
              />
            </div>
            <span className="font-mono text-[12px] text-[#8b95a5]">
              {vibeStatus ? `${vibeStatus.totalAlphas} alphas · v${vibeStatus.version}` : '—'}
            </span>
          </div>
          <div className="px-4 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-[#8b95a5]">
            <div className="flex items-center gap-3">
              <span>TradingAgents</span>
              <StatusBadge label="NOT INSTALLED" tone="neutral" />
            </div>
            <span className="text-[12px] text-[#5f6878]">No adapter configured</span>
          </div>
          <div className="px-4 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-[#8b95a5]">
            <div className="flex items-center gap-3">
              <span>AutoHedge</span>
              <StatusBadge label="NOT INSTALLED" tone="neutral" />
            </div>
            <span className="text-[12px] text-[#5f6878]">No adapter configured</span>
          </div>
        </div>
      </Panel>

      {/* B. Discovery */}
      <Panel className="overflow-hidden">
        <div className="px-4 sm:px-5 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 flex-wrap">
            <h2 className="text-[14px] font-semibold text-[#eceff4]">B. Discovery</h2>
            <span className="text-[12px] font-mono text-[#8b95a5]">
              {discovery ? `${discovery.runs.length} runs · ${strategies.length} evaluated` : 'Ready'}
            </span>
          </div>
          <button
            type="button"
            disabled={scanning}
            onClick={() => void handleRunDiscovery()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#2563eb] hover:bg-[#3b82f6] text-[12px] font-semibold text-white disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} aria-hidden="true" />
            {scanning ? 'Scanning…' : 'Run Discovery'}
          </button>
        </div>

        {/* Essential settings only: Timeframe, Target, Library */}
        <div className="px-4 sm:px-5 py-3.5 flex flex-wrap items-center gap-4 text-[12px]">
          <label className="flex items-center gap-2 text-[#8b95a5]">
            <span>Timeframe</span>
            <select
              value={timeframe}
              onChange={(e) => setTimeframe(e.target.value as MarketInterval)}
              className="bg-[#090b0e] border border-white/[0.1] rounded-md px-2.5 py-1.5 font-mono text-[#eceff4]"
            >
              {TIMEFRAMES.map((tf) => (
                <option key={tf} value={tf}>
                  {tf}
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-2 text-[#8b95a5]">
            <span>Target bars</span>
            <input
              type="number"
              min={300}
              max={3000}
              step={100}
              value={targetBars}
              onChange={(e) => setTargetBars(Math.max(300, Number(e.target.value) || 1000))}
              className="w-24 bg-[#090b0e] border border-white/[0.1] rounded-md px-2.5 py-1.5 font-mono tabular-nums text-[#eceff4]"
            />
          </label>

          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[#8b95a5]">Libraries</span>
            {ZOO_OPTIONS.map((z) => {
              const active = selectedZoos.includes(z.key);
              return (
                <button
                  key={z.key}
                  type="button"
                  onClick={() => toggleZoo(z.key)}
                  className={`px-2.5 py-1 rounded text-[11px] font-medium border transition-colors ${
                    active
                      ? 'bg-[#58a6ff]/12 border-[#58a6ff]/40 text-[#eceff4]'
                      : 'bg-transparent border-white/[0.08] text-[#5f6878] hover:text-[#8b95a5]'
                  }`}
                >
                  {z.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Expandable Scheduler & Advanced Settings */}
        <div className="border-t border-white/[0.06]">
          <Collapsible
            title="Advanced Settings"
            subtitle="Automated research scheduler and historical dataset sync"
          >
            <div className="p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4 text-[12px]">
              <div className="flex flex-wrap items-center gap-3">
                <StatusBadge
                  label={
                    scheduler
                      ? scheduler.paused
                        ? 'SCHEDULER PAUSED'
                        : scheduler.running
                          ? 'SCHEDULER RUNNING'
                          : 'SCHEDULER IDLE'
                      : 'UNAVAILABLE'
                  }
                  tone={scheduler && !scheduler.paused ? 'positive' : 'neutral'}
                />
                {scheduler && (
                  <>
                    <button
                      type="button"
                      disabled={schedBusy}
                      onClick={() => void handleSchedulerToggle()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-[#eceff4] disabled:opacity-50"
                    >
                      {scheduler.paused ? (
                        <>
                          <Play className="w-3.5 h-3.5" aria-hidden="true" /> Resume
                        </>
                      ) : (
                        <>
                          <Pause className="w-3.5 h-3.5" aria-hidden="true" /> Pause
                        </>
                      )}
                    </button>
                    <label className="flex items-center gap-1.5 text-[#8b95a5]">
                      <span>Every</span>
                      <select
                        value={Math.max(1, Math.round(scheduler.intervalMs / 3_600_000))}
                        onChange={(e) => void handleSchedulerInterval(Number(e.target.value))}
                        className="bg-[#090b0e] border border-white/[0.1] rounded px-2 py-1 font-mono text-[#eceff4]"
                      >
                        <option value={1}>1h</option>
                        <option value={4}>4h</option>
                        <option value={12}>12h</option>
                        <option value={24}>24h</option>
                      </select>
                    </label>
                  </>
                )}
              </div>

              <button
                type="button"
                disabled={syncBusy}
                onClick={() => void handleSyncHistory()}
                className="px-3 py-1.5 rounded-md bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-[#eceff4] disabled:opacity-50"
              >
                {syncBusy ? 'Syncing…' : `Sync ${vibeState.symbols[0] || 'BTCUSDT'} (${timeframe})`}
              </button>
            </div>
          </Collapsible>
        </div>
      </Panel>

      {/* C. Research Results */}
      <Panel className="overflow-hidden">
        <div className="px-4 sm:px-5 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <h2 className="text-[14px] font-semibold text-[#eceff4]">C. Research Results</h2>
            <span className="text-[11px] text-[#5f6878]">
              {counts.candidates} pending · {counts.rejected} rejected
            </span>
          </div>
          <div className="flex items-center gap-1 overflow-x-auto thin-scrollbar">
            {(
              [
                ['priority', 'Active & Pending', counts.active + counts.candidates],
                ['rejected', 'Rejected', counts.rejected],
                ['insufficient', 'Insufficient', counts.insufficient],
                ['all', 'All', strategies.length],
              ] as const
            ).map(([id, label, count]) => (
              <button
                key={id}
                type="button"
                onClick={() => setResultFilter(id)}
                className={`px-2.5 py-1 text-[12px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  resultFilter === id
                    ? 'bg-white/[0.08] text-[#eceff4]'
                    : 'text-[#8b95a5] hover:text-[#eceff4]'
                }`}
              >
                {label} <span className="font-mono text-[11px] text-[#5f6878]">{count}</span>
              </button>
            ))}
          </div>
        </div>

        {visibleResults.length === 0 ? (
          <EmptyState
            title={
              resultFilter === 'priority'
                ? 'No approved or pending candidates yet'
                : 'No research results in this view'
            }
            description={
              resultFilter === 'priority' && counts.rejected > 0
                ? `${counts.rejected} rejected result(s) remain preserved under the Rejected filter.`
                : 'Run Discovery above to evaluate factors across cached market history.'
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-white/[0.06] text-[11px] uppercase tracking-[0.04em] text-[#5f6878]">
                  <th className="py-2.5 px-5 text-left font-medium">Strategy</th>
                  <th className="py-2.5 px-3 text-left font-medium">Market / TF</th>
                  <th className="py-2.5 px-3 text-left font-medium">Lifecycle</th>
                  <th className="py-2.5 px-3 text-left font-medium">Validation</th>
                  <th className="py-2.5 px-5 text-right font-medium">OOS P&amp;L</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {visibleResults.map((s) => (
                  <tr
                    key={s.id}
                    onClick={() => {
                      setSelectedCand(s);
                      setApprovalChecked(false);
                    }}
                    className={`cursor-pointer transition-colors ${
                      selectedCand?.id === s.id
                        ? 'bg-[#58a6ff]/[0.07]'
                        : 'hover:bg-white/[0.02]'
                    }`}
                  >
                    <td className="py-2.5 px-5">
                      <p className="font-medium text-[#eceff4]">{s.nickname || s.alphaId}</p>
                      <p className="text-[11px] font-mono text-[#5f6878]">{s.sourceLibrary}</p>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[12px] text-[#8b95a5] whitespace-nowrap">
                      {s.symbols.slice(0, 2).join(', ')} · {s.timeframe}
                    </td>
                    <td className="py-2.5 px-3">
                      <StatusBadge
                        label={s.lifecycle.replace('_', ' ')}
                        tone={
                          s.lifecycle === 'PAPER_ACTIVE'
                            ? 'positive'
                            : s.lifecycle === 'PAPER_CANDIDATE'
                              ? 'info'
                              : s.lifecycle === 'REJECTED'
                                ? 'negative'
                                : 'neutral'
                        }
                      />
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`text-[11px] font-semibold ${
                          s.validationStatus === 'PASSED'
                            ? 'text-[#34d399]'
                            : s.validationStatus === 'REJECTED'
                              ? 'text-[#f87171]'
                              : 'text-[#fbbf24]'
                        }`}
                      >
                        {s.validationStatus.replace('_', ' ')}
                      </span>
                    </td>
                    <td
                      className={`py-2.5 px-5 text-right font-mono tabular-nums ${
                        s.combinedOos.netPnlUsd >= 0 ? 'text-[#eceff4]' : 'text-[#f87171]'
                      }`}
                    >
                      {fmtUsdSigned(s.combinedOos.netPnlUsd, 2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {selectedCand && (
          <div className="border-t border-white/[0.08] bg-[#090b0e]/60 p-4 sm:p-5 space-y-3 text-[12px]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[14px] font-semibold text-[#eceff4]">
                  {selectedCand.nickname || selectedCand.alphaId}
                </p>
                <p className="text-[#8b95a5] font-mono">
                  Sharpe {selectedCand.combinedOos.sharpeRatio.toFixed(2)} · Max DD -
                  {selectedCand.combinedOos.maxDrawdownPct.toFixed(2)}% · Final test{' '}
                  {fmtUsdSigned(selectedCand.finalTest.netPnlUsd, 2)} · q=
                  {selectedCand.validationChecks.bhAdjustedQValue.toFixed(3)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCand(null)}
                className="p-1 text-[#8b95a5] hover:text-[#eceff4]"
                aria-label="Close evidence panel"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {selectedCand.rejectionReasons.length > 0 && (
              <p className="text-[#fca5a5]">
                Rejection notes: {selectedCand.rejectionReasons.join(' · ')}
              </p>
            )}

            {selectedCand.lifecycle === 'PAPER_CANDIDATE' && (
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <label className="inline-flex items-center gap-2 text-[#8b95a5]">
                  <input
                    type="checkbox"
                    checked={approvalChecked}
                    onChange={(e) => setApprovalChecked(e.target.checked)}
                    className="rounded border-white/20 bg-[#090b0e]"
                  />
                  Manually approve for PAPER trading only
                </label>
                <button
                  type="button"
                  disabled={!approvalChecked || approvalBusy}
                  onClick={() => void handleApprovePaper(selectedCand)}
                  className="px-3 py-1.5 rounded-md bg-[#2563eb] hover:bg-[#3b82f6] text-white font-medium disabled:opacity-40"
                >
                  {approvalBusy ? 'Approving…' : 'Activate in PAPER'}
                </button>
              </div>
            )}
          </div>
        )}
      </Panel>

      {/* Framework Lab: Research Sources, Reproducibility, Independent Replay */}
      <FrameworkLabPanel
        vibeStatus={vibeStatus}
        discovery={discovery}
        phase4={phase4}
        forwardState={forwardState}
      />

      {/* Collapsed Technical Details (full catalog, Phase 4/5 panels, upstream workbench) */}
      <Collapsible
        title="Technical Details"
        subtitle="Full factor catalog, Deep Research Phase 4, Forward Shadow Phase 5, skills catalog, and upstream diagnostics"
        defaultOpen={false}
      >
        <div className="p-4 sm:p-5 space-y-6">
          <div className="space-y-3">
            <h3 className="text-[13px] font-semibold text-[#eceff4]">
              Discovery Engine &amp; Phase 4 / 5 Panels
            </h3>
            <VibeDiscoverySection
              vibeState={vibeState}
              onUpdateVibeState={(next) => {
                onUpdateVibeState(next);
                onRefresh();
              }}
            />
          </div>
          <div className="pt-5 border-t border-white/[0.08] space-y-3">
            <h3 className="text-[13px] font-semibold text-[#eceff4]">
              Upstream Research Workbench &amp; API Diagnostics
            </h3>
            <VibeResearchSection
              vibeState={vibeState}
              vibeStatus={vibeStatus}
              onUpdateVibeState={onUpdateVibeState}
            />
          </div>
        </div>
      </Collapsible>
    </div>
  );
}
