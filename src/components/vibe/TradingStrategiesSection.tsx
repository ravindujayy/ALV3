import { useMemo, useState } from 'react';
import { Sparkles, Trash2, X } from 'lucide-react';
import type { MarketInterval, StrategyRecord, StrategyStatus } from '../../aiTypes';
import {
  deleteVibeStrategy,
  generateVibeStrategy,
  setDiscoveryLifecycle,
  setVibeStrategyStatus,
  type DiscoveredStrategyRecord,
  type DiscoveryLifecycleState,
  type VibePaperState,
} from '../../services/vibeClient';
import {
  Collapsible,
  ConfirmModal,
  EmptyState,
  Panel,
  StatusBadge,
  fmtUsdPlain,
  fmtUsdSigned,
} from '../ui';

const TIMEFRAMES: MarketInterval[] = ['1m', '5m', '15m', '1h', '4h', '1d'];

type StrategyFilter = 'priority' | 'active' | 'candidate' | 'rejected' | 'insufficient' | 'all';

function statusTone(status: string): 'positive' | 'negative' | 'warning' | 'info' | 'neutral' {
  switch (status) {
    case 'PASSED':
    case 'PAPER_ACTIVE':
    case 'PAPER TRADING':
    case 'VALIDATED':
      return 'positive';
    case 'PAPER_CANDIDATE':
      return 'info';
    case 'REJECTED':
    case 'RETIRED':
      return 'negative';
    case 'PAUSED':
    case 'VALIDATING':
    case 'BACKTESTING':
    case 'RESEARCHING':
    case 'TESTING':
    case 'INSUFFICIENT_DATA':
      return 'warning';
    default:
      return 'neutral';
  }
}

function primaryReason(d: DiscoveredStrategyRecord): string {
  if (d.validationStatus === 'REJECTED' || d.lifecycle === 'REJECTED') {
    return d.rejectionReasons[0] ?? 'Failed validation checks';
  }
  if (d.validationStatus === 'INSUFFICIENT_DATA') {
    return d.rejectionReasons[0] ?? 'Insufficient sample size';
  }
  if (d.lifecycle === 'PAPER_ACTIVE') {
    return d.approvedAt
      ? `Approved for PAPER on ${new Date(d.approvedAt).toLocaleDateString()}`
      : 'Approved for PAPER';
  }
  if (d.lifecycle === 'PAPER_CANDIDATE') {
    return 'Passed gates — awaiting manual review';
  }
  if (d.lifecycle === 'PAUSED') return 'Paused by operator';
  if (d.lifecycle === 'RETIRED') return 'Retired';
  return 'Not approved';
}

export function TradingStrategiesSection({
  state,
  discovered,
  onStateChange,
  onDiscoveryRefresh,
}: {
  state: VibePaperState;
  discovered: DiscoveredStrategyRecord[];
  onStateChange: (next: VibePaperState) => void;
  onDiscoveryRefresh: () => void;
}) {
  // Default view prioritizes Active + Candidates awaiting review instead of flooding rejected rows
  const [filter, setFilter] = useState<StrategyFilter>('priority');
  const [selectedDisc, setSelectedDisc] = useState<DiscoveredStrategyRecord | null>(null);
  const [approvalChecked, setApprovalChecked] = useState(false);
  const [allocPct, setAllocPct] = useState('25');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<StrategyRecord | null>(null);

  const [genPrompt, setGenPrompt] = useState('');
  const [genSymbol, setGenSymbol] = useState(state.symbols[0] || 'BTCUSDT');
  const [genTf, setGenTf] = useState<MarketInterval>(state.risk.defaultTimeframe || '1h');
  const [genMsg, setGenMsg] = useState<string | null>(null);

  const counts = useMemo(() => {
    const active = discovered.filter((d) => d.lifecycle === 'PAPER_ACTIVE').length;
    const pending = discovered.filter((d) => d.lifecycle === 'PAPER_CANDIDATE').length;
    const rejected = discovered.filter(
      (d) => d.validationStatus === 'REJECTED' || d.lifecycle === 'REJECTED'
    ).length;
    const insufficient = discovered.filter((d) => d.validationStatus === 'INSUFFICIENT_DATA').length;
    return { active, pending, rejected, insufficient };
  }, [discovered]);

  const filteredDiscovered = useMemo(() => {
    const list = discovered.filter((d) => {
      if (filter === 'priority') {
        return d.lifecycle === 'PAPER_ACTIVE' || d.lifecycle === 'PAPER_CANDIDATE';
      }
      if (filter === 'active') return d.lifecycle === 'PAPER_ACTIVE';
      if (filter === 'candidate') return d.lifecycle === 'PAPER_CANDIDATE';
      if (filter === 'rejected') {
        return d.validationStatus === 'REJECTED' || d.lifecycle === 'REJECTED';
      }
      if (filter === 'insufficient') return d.validationStatus === 'INSUFFICIENT_DATA';
      return true;
    });
    // Sort active first, then pending candidates, then others
    return [...list].sort((a, b) => {
      const rank = (d: DiscoveredStrategyRecord) =>
        d.lifecycle === 'PAPER_ACTIVE'
          ? 0
          : d.lifecycle === 'PAPER_CANDIDATE'
            ? 1
            : d.validationStatus === 'INSUFFICIENT_DATA'
              ? 2
              : 3;
      const diff = rank(a) - rank(b);
      if (diff !== 0) return diff;
      return b.rankScore - a.rankScore;
    });
  }, [discovered, filter]);

  const handleDiscLifecycle = async (
    id: string,
    lifecycle: DiscoveryLifecycleState,
    userApproved?: boolean
  ) => {
    setBusy(id);
    setError(null);
    try {
      const res = await setDiscoveryLifecycle(id, {
        lifecycle,
        userApproved,
        allocationPct: Number(allocPct) || 25,
      });
      onStateChange(res.paperState);
      setSelectedDisc(res.strategy);
      setApprovalChecked(false);
      onDiscoveryRefresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update strategy lifecycle.');
    } finally {
      setBusy(null);
    }
  };

  const handleLibStatus = async (id: string, status: StrategyStatus) => {
    setBusy(id);
    setError(null);
    try {
      const res = await setVibeStrategyStatus(id, status);
      onStateChange(res.state);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to update strategy status.');
    } finally {
      setBusy(null);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setBusy(deleteTarget.id);
    setError(null);
    try {
      const res = await deleteVibeStrategy(deleteTarget.id);
      onStateChange(res.state);
      setDeleteTarget(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to delete strategy.');
    } finally {
      setBusy(null);
    }
  };

  const handleGenerate = async () => {
    if (!genPrompt.trim()) return;
    setBusy('generate');
    setError(null);
    setGenMsg(null);
    try {
      const res = await generateVibeStrategy({
        prompt: genPrompt.trim(),
        symbol: genSymbol,
        timeframe: genTf,
      });
      if (!res.ok) {
        setError(res.error || 'Strategy generation failed.');
      } else {
        if (res.state) onStateChange(res.state);
        setGenMsg(`Draft saved: ${res.strategy?.config.name ?? 'New strategy'}.`);
        setGenPrompt('');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Strategy generation failed.');
    } finally {
      setBusy(null);
    }
  };

  const filterOptions: Array<{ id: StrategyFilter; label: string; count?: number }> = [
    { id: 'priority', label: 'Active & Pending', count: counts.active + counts.pending },
    { id: 'active', label: 'Active', count: counts.active },
    { id: 'candidate', label: 'Candidates', count: counts.pending },
    { id: 'rejected', label: 'Rejected', count: counts.rejected },
    { id: 'insufficient', label: 'Insufficient Data', count: counts.insufficient },
    { id: 'all', label: 'All', count: discovered.length },
  ];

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

      {/* Compact lifecycle summary bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setFilter('active')}
          className="text-left bg-[#0f1318] hover:bg-[#141921] border border-white/[0.08] rounded-lg px-4 py-3 transition-colors"
        >
          <p className="text-[11px] text-[#8b95a5]">Active</p>
          <p className="text-xl font-mono font-semibold tabular-nums text-[#34d399] mt-0.5">
            {counts.active}
          </p>
        </button>
        <button
          type="button"
          onClick={() => setFilter('candidate')}
          className="text-left bg-[#0f1318] hover:bg-[#141921] border border-white/[0.08] rounded-lg px-4 py-3 transition-colors"
        >
          <p className="text-[11px] text-[#8b95a5]">Pending Review</p>
          <p className="text-xl font-mono font-semibold tabular-nums text-[#58a6ff] mt-0.5">
            {counts.pending}
          </p>
        </button>
        <button
          type="button"
          onClick={() => setFilter('rejected')}
          className="text-left bg-[#0f1318] hover:bg-[#141921] border border-white/[0.08] rounded-lg px-4 py-3 transition-colors"
        >
          <p className="text-[11px] text-[#8b95a5]">Rejected</p>
          <p className="text-xl font-mono font-semibold tabular-nums text-[#f87171] mt-0.5">
            {counts.rejected}
          </p>
        </button>
        <button
          type="button"
          onClick={() => setFilter('insufficient')}
          className="text-left bg-[#0f1318] hover:bg-[#141921] border border-white/[0.08] rounded-lg px-4 py-3 transition-colors"
        >
          <p className="text-[11px] text-[#8b95a5]">Insufficient Data</p>
          <p className="text-xl font-mono font-semibold tabular-nums text-[#fbbf24] mt-0.5">
            {counts.insufficient}
          </p>
        </button>
      </div>

      {/* Strategies table */}
      <Panel className="overflow-hidden">
        <div className="px-4 sm:px-5 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 overflow-x-auto thin-scrollbar">
            {filterOptions.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`px-2.5 py-1 text-[12px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                  filter === f.id
                    ? 'bg-white/[0.08] text-[#eceff4]'
                    : 'text-[#8b95a5] hover:text-[#eceff4]'
                }`}
              >
                {f.label}
                {f.count !== undefined && (
                  <span className="ml-1.5 font-mono text-[11px] text-[#5f6878]">{f.count}</span>
                )}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-[#5f6878]">
            Positive OOS P&amp;L does not imply approval. Promotion is manual only.
          </span>
        </div>

        {filteredDiscovered.length === 0 ? (
          <EmptyState
            title={
              filter === 'priority'
                ? 'No active or pending candidate strategies'
                : 'No strategies in this filter'
            }
            description={
              filter === 'priority'
                ? counts.rejected > 0
                  ? `${counts.rejected} rejected strateg${counts.rejected === 1 ? 'y is' : 'ies are'} preserved under the Rejected filter.`
                  : 'Run a discovery scan in Research Lab to evaluate strategy candidates.'
                : 'Select another filter to inspect evaluated strategies.'
            }
            action={
              filter === 'priority' && counts.rejected > 0 ? (
                <button
                  type="button"
                  onClick={() => setFilter('rejected')}
                  className="px-3 py-1.5 text-[12px] font-medium text-[#eceff4] bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.1] rounded-md"
                >
                  View {counts.rejected} rejected
                </button>
              ) : undefined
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
                  <th className="py-2.5 px-3 text-right font-medium">OOS P&amp;L</th>
                  <th className="py-2.5 px-5 text-left font-medium">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {filteredDiscovered.map((d) => {
                  const isRejected = d.validationStatus === 'REJECTED' || d.lifecycle === 'REJECTED';
                  return (
                    <tr
                      key={d.id}
                      onClick={() => {
                        setSelectedDisc(d);
                        setAllocPct(String(d.allocationPct || 25));
                        setApprovalChecked(false);
                      }}
                      className={`cursor-pointer transition-colors ${
                        selectedDisc?.id === d.id
                          ? 'bg-[#58a6ff]/[0.07]'
                          : 'hover:bg-white/[0.02]'
                      }`}
                    >
                      <td className="py-2.5 px-5">
                        <p className="font-medium text-[#eceff4]">{d.nickname || d.alphaId}</p>
                        <p className="text-[11px] font-mono text-[#5f6878]">{d.sourceLibrary}</p>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[12px] text-[#8b95a5] whitespace-nowrap">
                        {d.symbols.slice(0, 2).join(', ')}
                        {d.symbols.length > 2 ? ` +${d.symbols.length - 2}` : ''} · {d.timeframe}
                      </td>
                      <td className="py-2.5 px-3">
                        <StatusBadge
                          label={d.lifecycle.replace('_', ' ')}
                          tone={statusTone(d.lifecycle)}
                        />
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`text-[11px] font-semibold tracking-wide ${
                            isRejected
                              ? 'text-[#f87171]'
                              : d.validationStatus === 'PASSED'
                                ? 'text-[#34d399]'
                                : 'text-[#fbbf24]'
                          }`}
                        >
                          {d.validationStatus.replace('_', ' ')}
                        </span>
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap ${
                          d.combinedOos.netPnlUsd >= 0 ? 'text-[#eceff4]' : 'text-[#f87171]'
                        }`}
                        title="Historical OOS P&L — separate from approval status"
                      >
                        {fmtUsdSigned(d.combinedOos.netPnlUsd, 2)}
                      </td>
                      <td className="py-2.5 px-5 text-[12px] text-[#8b95a5] max-w-xs truncate">
                        {primaryReason(d)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Expanded strategy evidence drawer/panel */}
      {selectedDisc && (
        <Panel className="p-4 sm:p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-3 flex-wrap">
                <h3 className="text-[15px] font-semibold text-[#eceff4]">
                  {selectedDisc.nickname || selectedDisc.alphaId}
                </h3>
                <StatusBadge
                  label={selectedDisc.validationStatus.replace('_', ' ')}
                  tone={statusTone(selectedDisc.validationStatus)}
                />
              </div>
              <p className="text-[12px] text-[#8b95a5] font-mono">
                {selectedDisc.sourceLibrary} · {selectedDisc.timeframe} · {selectedDisc.symbols.join(', ')} · Evaluated {new Date(selectedDisc.evaluatedAt).toLocaleDateString()}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedDisc(null)}
              className="p-1 text-[#8b95a5] hover:text-[#eceff4]"
              aria-label="Close strategy detail"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px]">
            <div className="bg-[#090b0e] border border-white/[0.06] rounded-md p-3">
              <p className="text-[#8b95a5]">OOS Sharpe</p>
              <p className="font-mono text-[15px] font-semibold text-[#eceff4] mt-0.5">
                {selectedDisc.combinedOos.sharpeRatio.toFixed(2)}
              </p>
            </div>
            <div className="bg-[#090b0e] border border-white/[0.06] rounded-md p-3">
              <p className="text-[#8b95a5]">OOS Max DD</p>
              <p className="font-mono text-[15px] font-semibold text-[#eceff4] mt-0.5">
                -{selectedDisc.combinedOos.maxDrawdownPct.toFixed(2)}%
              </p>
            </div>
            <div className="bg-[#090b0e] border border-white/[0.06] rounded-md p-3">
              <p className="text-[#8b95a5]">Final Test P&amp;L</p>
              <p
                className={`font-mono text-[15px] font-semibold mt-0.5 ${
                  selectedDisc.finalTest.netPnlUsd >= 0 ? 'text-[#eceff4]' : 'text-[#f87171]'
                }`}
              >
                {fmtUsdSigned(selectedDisc.finalTest.netPnlUsd, 2)}
              </p>
            </div>
            <div className="bg-[#090b0e] border border-white/[0.06] rounded-md p-3">
              <p className="text-[#8b95a5]">OOS Costs</p>
              <p className="font-mono text-[15px] font-semibold text-[#eceff4] mt-0.5">
                {fmtUsdPlain(selectedDisc.combinedOos.totalCostsUsd, 2)}
              </p>
            </div>
          </div>

          {selectedDisc.rejectionReasons.length > 0 && (
            <div className="rounded-md bg-[#f87171]/[0.07] border border-[#f87171]/25 p-3 text-[12px] text-[#fca5a5] space-y-1">
              <p className="font-semibold text-[#f87171]">Rejection / Validation Reasons</p>
              <ul className="list-disc list-inside space-y-0.5">
                {selectedDisc.rejectionReasons.map((r, i) => (
                  <li key={i}>{r}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
            {selectedDisc.lifecycle === 'PAPER_CANDIDATE' ? (
              <div className="flex flex-wrap items-center gap-3 text-[12px]">
                <label className="inline-flex items-center gap-2 text-[#8b95a5]">
                  <input
                    type="checkbox"
                    checked={approvalChecked}
                    onChange={(e) => setApprovalChecked(e.target.checked)}
                    className="rounded border-white/20 bg-[#090b0e]"
                  />
                  Approve for PAPER only
                </label>
                <label className="inline-flex items-center gap-1.5 text-[#8b95a5]">
                  <span>Alloc %</span>
                  <input
                    type="number"
                    min={5}
                    max={100}
                    value={allocPct}
                    onChange={(e) => setAllocPct(e.target.value)}
                    className="w-16 bg-[#090b0e] border border-white/[0.1] rounded px-2 py-1 font-mono text-[#eceff4]"
                  />
                </label>
                <button
                  type="button"
                  disabled={!approvalChecked || busy !== null}
                  onClick={() => void handleDiscLifecycle(selectedDisc.id, 'PAPER_ACTIVE', true)}
                  className="px-3 py-1.5 rounded-md bg-[#2563eb] hover:bg-[#3b82f6] text-white font-medium disabled:opacity-40 transition-colors"
                >
                  Activate in PAPER
                </button>
              </div>
            ) : (
              <span className="text-[12px] text-[#5f6878]">
                Lifecycle: {selectedDisc.lifecycle.replace('_', ' ')}
              </span>
            )}

            <div className="flex items-center gap-2 text-[12px]">
              {selectedDisc.lifecycle === 'PAPER_ACTIVE' && (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void handleDiscLifecycle(selectedDisc.id, 'PAUSED')}
                  className="px-3 py-1.5 rounded-md bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-[#eceff4]"
                >
                  Pause
                </button>
              )}
              {selectedDisc.lifecycle !== 'RETIRED' && (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void handleDiscLifecycle(selectedDisc.id, 'RETIRED')}
                  className="px-3 py-1.5 rounded-md text-[#f87171] hover:bg-[#f87171]/10 border border-[#f87171]/25"
                >
                  Retire
                </button>
              )}
            </div>
          </div>
        </Panel>
      )}

      {/* Strategy Library (kept compact & expandable when empty) */}
      <Collapsible
        title="Strategy Library"
        subtitle={`${state.strategies.length} configured strategies for backtesting and PAPER simulation`}
        defaultOpen={state.strategies.length > 0}
      >
        {state.strategies.length === 0 ? (
          <EmptyState
            title="No saved strategies"
            description="Generate a draft strategy below or approve a discovered candidate."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="border-b border-white/[0.06] text-[11px] uppercase tracking-[0.04em] text-[#5f6878]">
                  <th className="py-2.5 px-5 text-left font-medium">Name</th>
                  <th className="py-2.5 px-3 text-left font-medium">Market / TF</th>
                  <th className="py-2.5 px-3 text-left font-medium">Status</th>
                  <th className="py-2.5 px-5 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {state.strategies.map((st) => (
                  <tr key={st.id} className="hover:bg-white/[0.02] transition-colors">
                    <td className="py-2.5 px-5 font-medium text-[#eceff4]">{st.config.name}</td>
                    <td className="py-2.5 px-3 font-mono text-[12px] text-[#8b95a5]">
                      {st.config.symbol} · {st.config.timeframe}
                    </td>
                    <td className="py-2.5 px-3">
                      <StatusBadge label={st.status} tone={statusTone(st.status)} />
                    </td>
                    <td className="py-2.5 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-3 text-[12px]">
                        {st.status !== 'PAPER TRADING' ? (
                          <button
                            type="button"
                            disabled={busy === st.id}
                            onClick={() => void handleLibStatus(st.id, 'PAPER TRADING')}
                            className="text-[#58a6ff] hover:text-[#79b8ff] disabled:opacity-50"
                          >
                            Activate
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busy === st.id}
                            onClick={() => void handleLibStatus(st.id, 'PAUSED')}
                            className="text-[#fbbf24] hover:text-[#fcd34d] disabled:opacity-50"
                          >
                            Pause
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(st)}
                          className="text-[#5f6878] hover:text-[#f87171]"
                          aria-label={`Delete ${st.config.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Collapsible>

      <Collapsible
        title="Generate Strategy Draft"
        subtitle="Create a new editable strategy configuration from a trading idea"
        badge={<Sparkles className="w-3.5 h-3.5 text-[#5f6878]" aria-hidden="true" />}
      >
        <div className="p-4 sm:p-5 space-y-3 text-[12px]">
          <textarea
            value={genPrompt}
            onChange={(e) => setGenPrompt(e.target.value)}
            rows={2}
            placeholder="Describe a momentum, mean-reversion, or breakout strategy rule..."
            className="w-full bg-[#090b0e] border border-white/[0.1] rounded-md px-3 py-2 text-[#eceff4] placeholder:text-[#5f6878]"
          />
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={genSymbol}
              onChange={(e) => setGenSymbol(e.target.value)}
              className="bg-[#090b0e] border border-white/[0.1] rounded-md px-2.5 py-1.5 font-mono text-[#eceff4]"
            >
              {state.symbols.map((sym) => (
                <option key={sym} value={sym}>
                  {sym}
                </option>
              ))}
            </select>
            <select
              value={genTf}
              onChange={(e) => setGenTf(e.target.value as MarketInterval)}
              className="bg-[#090b0e] border border-white/[0.1] rounded-md px-2.5 py-1.5 font-mono text-[#eceff4]"
            >
              {TIMEFRAMES.map((tf) => (
                <option key={tf} value={tf}>
                  {tf}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={busy === 'generate' || !genPrompt.trim()}
              onClick={() => void handleGenerate()}
              className="px-3.5 py-1.5 rounded-md bg-[#2563eb] hover:bg-[#3b82f6] text-white font-medium disabled:opacity-40 transition-colors"
            >
              {busy === 'generate' ? 'Generating…' : 'Create Draft'}
            </button>
            {genMsg && <span className="text-[#34d399]">{genMsg}</span>}
          </div>
        </div>
      </Collapsible>

      <ConfirmModal
        open={deleteTarget !== null}
        title="Delete saved strategy?"
        description={`Remove "${deleteTarget?.config.name ?? ''}" from the strategy library? Historical trade logs remain preserved.`}
        confirmLabel="Delete"
        tone="danger"
        busy={busy === deleteTarget?.id}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
