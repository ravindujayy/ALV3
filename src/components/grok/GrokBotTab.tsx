import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Download,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import type { MarketInterval } from '../../aiTypes';
import {
  addGrokSymbol,
  closeGrokPosition,
  deleteGrokEvidence,
  fetchGrokRules,
  grokLifecycleAction,
  importGrokEvidence,
  openGrokPaperOrder,
  removeGrokSymbol,
  runGrokBacktestApi,
  setGrokStrategy,
  updateGrokRisk,
  type EpistemicCategory,
  type GrokBacktestReport,
  type GrokBootstrapReport,
  type GrokExecutableStrategyId,
  type GrokPaperState,
  type GrokRuleDefinition,
} from '../../services/grokClient';
import {
  Collapsible,
  ConfirmModal,
  EmptyState,
  KpiCard,
  PageHeader,
  Panel,
  SectionTabs,
  StatusBadge,
  fmtRelativeTime,
  fmtUsdPlain,
  fmtUsdSigned,
} from '../ui';
import { DrawdownChart, EquityLineChart } from '../vibe/VibeCharts';
import { GrokArenaPanel } from './GrokArenaPanel';

type GrokSubTab = 'overview' | 'arena' | 'rules' | 'backtest' | 'risk' | 'history';

const EPISTEMIC_TONE: Record<EpistemicCategory, 'positive' | 'info' | 'warning' | 'negative'> = {
  VERIFIED: 'positive',
  INFERRED: 'info',
  HYPOTHESIS: 'warning',
  UNAVAILABLE: 'negative',
};

const STATUS_TONE: Record<string, 'positive' | 'warning' | 'negative' | 'neutral'> = {
  running: 'positive',
  paused: 'warning',
  emergency_stopped: 'negative',
  stopped: 'neutral',
};

function parseEvidenceInput(raw: string): Array<{
  symbol: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  exitPrice?: number | null;
  netPnlUsd?: number | null;
  returnPct?: number | null;
  holdMinutes?: number | null;
  timestamp?: string;
  sourceLabel?: string;
  note?: string;
}> {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('Paste JSON array or CSV lines to import observable crypto trades.');

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed) as unknown;
    const arr = Array.isArray(parsed) ? parsed : [parsed];
    return arr.map((item) => {
      const r = item as Record<string, unknown>;
      return {
        symbol: String(r.symbol ?? ''),
        side: String(r.side ?? 'LONG').toUpperCase() as 'LONG' | 'SHORT',
        entryPrice: Number(r.entryPrice),
        exitPrice: r.exitPrice !== undefined && r.exitPrice !== null ? Number(r.exitPrice) : null,
        netPnlUsd: r.netPnlUsd !== undefined && r.netPnlUsd !== null ? Number(r.netPnlUsd) : null,
        returnPct: r.returnPct !== undefined && r.returnPct !== null ? Number(r.returnPct) : null,
        holdMinutes: r.holdMinutes !== undefined && r.holdMinutes !== null ? Number(r.holdMinutes) : null,
        timestamp: typeof r.timestamp === 'string' ? r.timestamp : undefined,
        sourceLabel: typeof r.sourceLabel === 'string' ? r.sourceLabel : 'user-import',
        note: typeof r.note === 'string' ? r.note : undefined,
      };
    });
  }

  // CSV format: symbol,side,entryPrice,exitPrice,netPnlUsd,holdMinutes,note
  const lines = trimmed.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const startIdx = lines[0].toLowerCase().startsWith('symbol') ? 1 : 0;
  return lines.slice(startIdx).map((line) => {
    const parts = line.split(',').map((p) => p.trim());
    return {
      symbol: parts[0] ?? '',
      side: (parts[1] ?? 'LONG').toUpperCase() as 'LONG' | 'SHORT',
      entryPrice: Number(parts[2]),
      exitPrice: parts[3] ? Number(parts[3]) : null,
      netPnlUsd: parts[4] ? Number(parts[4]) : null,
      holdMinutes: parts[5] ? Number(parts[5]) : null,
      sourceLabel: 'csv-import',
      note: parts[6] || undefined,
    };
  });
}

function BootstrapSummaryCard({
  title,
  report,
}: {
  title: string;
  report: GrokBootstrapReport | { ok: false; error: string };
}) {
  if (!report.ok) {
    return (
      <div className="bg-[#141921] border border-white/[0.06] rounded-md p-3.5 space-y-1">
        <p className="text-[12px] font-medium text-[#eceff4]">{title}</p>
        <p className="text-[11px] text-[#8b95a5]">{report.error}</p>
      </div>
    );
  }
  return (
    <div className="bg-[#141921] border border-white/[0.06] rounded-md p-3.5 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[12px] font-semibold text-[#eceff4]">{title}</p>
        <span className="text-[11px] font-mono text-[#8b95a5]">
          {report.simulations.toLocaleString()} sims
          {report.blockLength ? ` · block ${report.blockLength}` : ' · IID'}
        </span>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-[11px] font-mono">
        <div>
          <span className="block text-[#5f6878]">P(Loss)</span>
          <span className={report.probabilityOfLossPct > 50 ? 'text-[#f87171]' : 'text-[#eceff4]'}>
            {report.probabilityOfLossPct.toFixed(1)}%
          </span>
        </div>
        <div>
          <span className="block text-[#5f6878]">P(DD &gt; {Math.round(report.drawdownThresholdPct * 100)}%)</span>
          <span className={report.probabilityOfDrawdownBreachPct > 20 ? 'text-[#fbbf24]' : 'text-[#eceff4]'}>
            {report.probabilityOfDrawdownBreachPct.toFixed(1)}%
          </span>
        </div>
        <div>
          <span className="block text-[#5f6878]">DD p95</span>
          <span className="text-[#f87171]">{report.maxDrawdownPct.p95.toFixed(2)}%</span>
        </div>
        <div>
          <span className="block text-[#5f6878]">Eq Median</span>
          <span className="text-[#eceff4]">{fmtUsdPlain(report.endingEquity.median, 0)}</span>
        </div>
      </div>
    </div>
  );
}

export function GrokBotTab({
  grokState,
  onUpdateGrokState,
}: {
  grokState: GrokPaperState | null;
  onUpdateGrokState: (next: GrokPaperState) => void;
}) {
  const [subTab, setSubTab] = useState<GrokSubTab>('overview');
  const [rules, setRules] = useState<GrokRuleDefinition[]>([]);
  const [epistemicNotice, setEpistemicNotice] = useState('');
  const [ruleFilter, setRuleFilter] = useState<'ALL' | EpistemicCategory>('ALL');
  const [chartMode, setChartMode] = useState<'equity' | 'drawdown'>('equity');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'positive' | 'negative' | 'info'; text: string } | null>(null);
  const [resetOpen, setResetOpen] = useState(false);

  // Manual PAPER order state
  const [orderSymbol, setOrderSymbol] = useState('BTCUSDT');
  const [orderSide, setOrderSide] = useState<'LONG' | 'SHORT'>('LONG');
  const [orderNotional, setOrderNotional] = useState('500');
  const [orderSl, setOrderSl] = useState('2.2');
  const [orderTp, setOrderTp] = useState('4.5');

  // Evidence import state
  const [evidenceText, setEvidenceText] = useState('');

  // Backtest state
  const [btStrategy, setBtStrategy] = useState<GrokExecutableStrategyId>('grok_atr_breakout');
  const [btSymbol, setBtSymbol] = useState('BTCUSDT');
  const [btInterval, setBtInterval] = useState<MarketInterval>('4h');
  const [btLimit, setBtLimit] = useState('360');
  const [btFeeBps, setBtFeeBps] = useState('6');
  const [btSlipBps, setBtSlipBps] = useState('4');
  const [activeBt, setActiveBt] = useState<GrokBacktestReport | null>(null);

  // Risk & symbol state
  const [newSymbol, setNewSymbol] = useState('');
  const [riskDraft, setRiskDraft] = useState({
    maxPositionPct: '20',
    maxTotalExposurePct: '60',
    maxOpenPositions: '4',
    maxDrawdownPct: '12',
    dailyLossLimitUsd: '350',
  });

  // History filter
  const [historyFilter, setHistoryFilter] = useState<'all' | 'wins' | 'losses'>('all');

  useEffect(() => {
    void fetchGrokRules()
      .then((res) => {
        setRules(res.rules);
        setEpistemicNotice(res.epistemicNotice);
      })
      .catch(() => {
        // Keep UI graceful if rules endpoint transiently unreachable
      });
  }, []);

  useEffect(() => {
    if (!grokState) return;
    setRiskDraft({
      maxPositionPct: String(grokState.risk.maxPositionPct),
      maxTotalExposurePct: String(grokState.risk.maxTotalExposurePct),
      maxOpenPositions: String(grokState.risk.maxOpenPositions),
      maxDrawdownPct: String(grokState.risk.maxDrawdownPct),
      dailyLossLimitUsd: String(grokState.risk.dailyLossLimitUsd),
    });
    if (!activeBt && grokState.backtests.length > 0) {
      setActiveBt(grokState.backtests[0]);
    }
  }, [grokState, activeBt]);

  const showNotice = useCallback((tone: 'positive' | 'negative' | 'info', text: string) => {
    setNotice({ tone, text });
  }, []);

  const runAction = async (
    action: 'start' | 'stop' | 'pause' | 'resume' | 'tick' | 'reset'
  ) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await grokLifecycleAction(action);
      onUpdateGrokState(res.state);
      if (action === 'tick') {
        showNotice(
          res.error ? 'negative' : 'positive',
          res.error
            ? `Mark-to-market completed with warning: ${res.error}`
            : `Opened ${res.opened ?? 0} PAPER position(s), updated ${res.updated ?? 0}, closed ${res.closed ?? 0}.`
        );
      } else {
        showNotice('positive', `Grok Bot ${action === 'reset' ? 'PAPER account reset (backup saved)' : `status: ${res.state.status.replace('_', ' ')}`}.`);
      }
    } catch (e) {
      showNotice('negative', e instanceof Error ? e.message : 'Action failed.');
    } finally {
      setBusy(false);
      if (action === 'reset') setResetOpen(false);
    }
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const res = await openGrokPaperOrder({
        symbol: orderSymbol,
        side: orderSide,
        notionalUsd: Number(orderNotional),
        stopLossPct: Number(orderSl),
        takeProfitPct: Number(orderTp),
        strategyId: grokState?.activeStrategyId ?? 'manual',
      });
      onUpdateGrokState(res.state);
      showNotice('positive', `Opened simulated ${res.position.side} ${res.position.symbol} at ${fmtUsdPlain(res.position.entryPrice, 2)}.`);
    } catch (err) {
      showNotice('negative', err instanceof Error ? err.message : 'Order rejected.');
    } finally {
      setBusy(false);
    }
  };

  const handleClosePosition = async (id: string) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await closeGrokPosition(id);
      onUpdateGrokState(res.state);
      showNotice('info', `Closed ${res.trade.symbol} (${fmtUsdSigned(res.trade.netPnlUsd, 2)} net).`);
    } catch (err) {
      showNotice('negative', err instanceof Error ? err.message : 'Failed to close position.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportEvidence = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const records = parseEvidenceInput(evidenceText);
      const res = await importGrokEvidence(records);
      onUpdateGrokState(res.state);
      setEvidenceText('');
      if (res.rejected.length > 0) {
        showNotice(
          'info',
          `Imported ${res.importedCount} crypto record(s). Rejected ${res.rejected.length} (first: ${res.rejected[0].symbol} — ${res.rejected[0].reason}).`
        );
      } else {
        showNotice('positive', `Imported ${res.importedCount} observable crypto trade record(s).`);
      }
    } catch (err) {
      showNotice('negative', err instanceof Error ? err.message : 'Evidence import failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRunBacktest = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const res = await runGrokBacktestApi({
        strategyId: btStrategy,
        symbol: btSymbol,
        interval: btInterval,
        limit: Number(btLimit),
        takerFeeBps: Number(btFeeBps),
        slippageBps: Number(btSlipBps),
      });
      onUpdateGrokState(res.state);
      setActiveBt(res.report);
      showNotice(
        res.report.holdoutPreviouslyConsumed ? 'info' : 'positive',
        res.report.holdoutPreviouslyConsumed
          ? `Replay complete for ${res.report.symbol} (${res.report.interval}). Holdout range was previously consumed.`
          : `Causal 60/20/20 replay complete for ${res.report.symbol} (${res.report.interval}).`
      );
    } catch (err) {
      showNotice('negative', err instanceof Error ? err.message : 'Backtest failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddSymbol = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const res = await addGrokSymbol(newSymbol);
      onUpdateGrokState(res.state);
      setNewSymbol('');
      showNotice('positive', 'Added crypto pair to Grok Bot universe.');
    } catch (err) {
      showNotice('negative', err instanceof Error ? err.message : 'Rejected symbol.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveRisk = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const res = await updateGrokRisk({
        maxPositionPct: Number(riskDraft.maxPositionPct),
        maxTotalExposurePct: Number(riskDraft.maxTotalExposurePct),
        maxOpenPositions: Number(riskDraft.maxOpenPositions),
        maxDrawdownPct: Number(riskDraft.maxDrawdownPct),
        dailyLossLimitUsd: Number(riskDraft.dailyLossLimitUsd),
      });
      onUpdateGrokState(res.state);
      showNotice('positive', 'Updated Grok Bot PAPER risk limits.');
    } catch (err) {
      showNotice('negative', err instanceof Error ? err.message : 'Failed to save risk limits.');
    } finally {
      setBusy(false);
    }
  };

  const handleExportHistory = (format: 'csv' | 'json') => {
    if (!grokState) return;
    let blob: Blob;
    if (format === 'json') {
      blob = new Blob([JSON.stringify(grokState.trades, null, 2)], { type: 'application/json' });
    } else {
      const header = 'id,symbol,side,strategyId,entryPrice,exitPrice,notionalUsd,grossPnlUsd,totalCostsUsd,netPnlUsd,exitReason,closedAt';
      const rows = grokState.trades.map((t) =>
        [t.id, t.symbol, t.side, t.strategyId, t.entryPrice, t.exitPrice, t.notionalUsd, t.grossPnlUsd, t.totalCostsUsd, t.netPnlUsd, t.exitReason, new Date(t.closedAt).toISOString()].join(',')
      );
      blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv' });
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `grok-bot-paper-trades.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredRules = useMemo(
    () => (ruleFilter === 'ALL' ? rules : rules.filter((r) => r.category === ruleFilter)),
    [rules, ruleFilter]
  );

  const filteredTrades = useMemo(() => {
    const trades = grokState?.trades ?? [];
    if (historyFilter === 'wins') return trades.filter((t) => t.netPnlUsd > 0);
    if (historyFilter === 'losses') return trades.filter((t) => t.netPnlUsd < 0);
    return trades;
  }, [grokState?.trades, historyFilter]);

  if (!grokState) {
    return (
      <Panel className="p-8 text-center">
        <p className="text-[13px] text-[#8b95a5]">Loading Grok Bot Trading workspace…</p>
      </Panel>
    );
  }

  const s = grokState.summary;
  const totalPnl = s.realizedPnlUsd + s.unrealizedPnlUsd;

  return (
    <div className="space-y-5 min-w-0">
      <PageHeader
        title="Grok Bot Trading"
        subtitle="Independent cryptocurrency-only PAPER engine evaluating transparent, causal trading rules and user-imported evidence."
        actions={
          <>
            <StatusBadge
              label={grokState.status.replace('_', ' ').toUpperCase()}
              tone={STATUS_TONE[grokState.status] ?? 'neutral'}
            />
            <span className="text-[11px] font-mono text-[#58a6ff] px-2 py-1 border border-[#58a6ff]/30 bg-[#58a6ff]/10 rounded">
              PAPER · CRYPTO ONLY
            </span>
          </>
        }
      />

      {notice && (
        <div
          className={`px-4 py-2.5 rounded-lg border text-[12px] flex items-center justify-between gap-3 ${
            notice.tone === 'positive'
              ? 'border-[#34d399]/30 bg-[#34d399]/10 text-[#a7f3d0]'
              : notice.tone === 'negative'
                ? 'border-[#f87171]/30 bg-[#f87171]/10 text-[#fecaca]'
                : 'border-[#58a6ff]/30 bg-[#58a6ff]/10 text-[#bfdbfe]'
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[11px] underline opacity-80 hover:opacity-100 shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      <SectionTabs<GrokSubTab>
        active={subTab}
        onChange={setSubTab}
        ariaLabel="Grok Bot Trading sections"
        tabs={[
          { id: 'overview', label: 'Overview' },
          { id: 'arena', label: 'Arena Adaptation' },
          { id: 'rules', label: 'Rules & Evidence' },
          { id: 'backtest', label: 'Backtest & Replay' },
          { id: 'risk', label: 'Risk & Limits' },
          { id: 'history', label: 'Trade History' },
        ]}
      />

      {subTab === 'arena' && <GrokArenaPanel />}

      {subTab === 'overview' && (
        <div className="space-y-5">
          {/* Lifecycle bar */}
          <Panel className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="text-[#8b95a5]">Active rule:</span>
              <select
                value={grokState.activeStrategyId}
                onChange={(e) => {
                  const id = e.target.value as GrokExecutableStrategyId;
                  void setGrokStrategy(id)
                    .then((res) => onUpdateGrokState(res.state))
                    .catch((err) => showNotice('negative', err instanceof Error ? err.message : 'Failed to switch rule.'));
                }}
                className="bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 text-[12px] text-[#eceff4] focus:outline-none focus:ring-1 focus:ring-[#58a6ff]"
              >
                {rules
                  .filter((r) => r.executable && r.strategyId)
                  .map((r) => (
                    <option key={r.id} value={r.strategyId}>
                      {r.name} ({r.category})
                    </option>
                  ))}
                {rules.length === 0 && <option value="grok_trend_momentum">EMA-20 / EMA-50 Trend Momentum</option>}
              </select>
              <span className="text-[11px] text-[#5f6878] font-mono hidden sm:inline">
                Last tick: {fmtRelativeTime(grokState.lastTickAt)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {grokState.status !== 'running' ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction(grokState.status === 'paused' ? 'resume' : 'start')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#2563eb] hover:bg-[#3b82f6] text-[12px] font-medium text-white disabled:opacity-50 transition-colors"
                >
                  <Play className="w-3.5 h-3.5" />
                  {grokState.status === 'paused' ? 'Resume' : 'Start'}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runAction('pause')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.1] text-[12px] font-medium text-[#eceff4] disabled:opacity-50 transition-colors"
                >
                  <Pause className="w-3.5 h-3.5" />
                  Pause
                </button>
              )}
              <button
                type="button"
                disabled={busy || grokState.status === 'stopped'}
                onClick={() => void runAction('stop')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-[12px] text-[#eceff4] disabled:opacity-40 transition-colors"
              >
                <Square className="w-3 h-3" />
                Stop
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void runAction('tick')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-[12px] text-[#eceff4] disabled:opacity-50 transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                Refresh Marks
              </button>
            </div>
          </Panel>

          {grokState.pauseReason && (
            <div className="px-4 py-2.5 rounded-lg border border-[#fbbf24]/30 bg-[#fbbf24]/10 text-[12px] text-[#fde68a] flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{grokState.pauseReason}</span>
            </div>
          )}

          {/* 6 Key Metrics */}
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
            <KpiCard
              label="Total Equity"
              value={fmtUsdPlain(s.totalEquityUsd, 2)}
              meta={`Start ${fmtUsdPlain(s.startingCapitalUsd, 0)}`}
            />
            <KpiCard
              label="Total P&L"
              value={fmtUsdSigned(totalPnl, 2)}
              delta={`${s.totalReturnPct >= 0 ? '+' : ''}${s.totalReturnPct.toFixed(2)}%`}
              tone={totalPnl > 0 ? 'positive' : totalPnl < 0 ? 'negative' : 'neutral'}
              meta={`Costs ${fmtUsdPlain(s.totalFeesAndCostsUsd, 2)}`}
            />
            <KpiCard
              label="Win Rate"
              value={s.closedTradesCount > 0 ? `${s.winRatePct.toFixed(1)}%` : '—'}
              meta={`${s.closedTradesCount} closed`}
            />
            <KpiCard
              label="Max Drawdown"
              value={`${s.maxDrawdownPct.toFixed(2)}%`}
              tone={s.maxDrawdownPct > grokState.risk.maxDrawdownPct * 0.7 ? 'warning' : 'neutral'}
              meta={`Cap ${grokState.risk.maxDrawdownPct}%`}
            />
            <KpiCard
              label="Active Positions"
              value={`${s.openPositionsCount}`}
              meta={`${fmtUsdPlain(s.openNotionalUsd, 0)} notional`}
            />
            <KpiCard
              label="Evidence Records"
              value={`${grokState.evidenceSummary.count}`}
              meta={`${grokState.ruleCounts.VERIFIED}V · ${grokState.ruleCounts.INFERRED}I · ${grokState.ruleCounts.HYPOTHESIS}H · ${grokState.ruleCounts.UNAVAILABLE}U`}
            />
          </div>

          {/* Equity / Drawdown chart */}
          <Panel className="p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-[13px] font-semibold text-[#eceff4]">
                {chartMode === 'equity' ? 'Paper Equity Curve' : 'Drawdown Series'}
              </h2>
              <div className="inline-flex rounded-md border border-white/[0.1] bg-[#141921] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setChartMode('equity')}
                  className={`px-2.5 py-1 rounded transition-colors ${
                    chartMode === 'equity' ? 'bg-white/[0.1] text-[#eceff4]' : 'text-[#8b95a5] hover:text-[#eceff4]'
                  }`}
                >
                  Equity
                </button>
                <button
                  type="button"
                  onClick={() => setChartMode('drawdown')}
                  className={`px-2.5 py-1 rounded transition-colors ${
                    chartMode === 'drawdown' ? 'bg-white/[0.1] text-[#eceff4]' : 'text-[#8b95a5] hover:text-[#eceff4]'
                  }`}
                >
                  Drawdown
                </button>
              </div>
            </div>
            {chartMode === 'equity' ? (
              <EquityLineChart points={grokState.equityCurve} startingCapital={s.startingCapitalUsd} height={240} />
            ) : (
              <DrawdownChart points={grokState.equityCurve} height={240} />
            )}
          </Panel>

          {/* Active Positions + Recent Trades */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <Panel className="overflow-hidden">
              <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between">
                <h2 className="text-[13px] font-semibold text-[#eceff4]">Active Positions</h2>
                <span className="text-[11px] font-mono text-[#8b95a5]">{grokState.positions.length} open</span>
              </div>
              {grokState.positions.length === 0 ? (
                <EmptyState
                  title="No open Grok Bot positions"
                  description="Open a simulated crypto-only PAPER position inside Advanced Controls or run a historical replay first."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[12px]">
                    <thead>
                      <tr className="border-b border-white/[0.06] text-[11px] text-[#5f6878] text-left">
                        <th className="py-2 px-4 font-medium">Pair</th>
                        <th className="py-2 px-3 font-medium">Side</th>
                        <th className="py-2 px-3 font-medium text-right">Entry</th>
                        <th className="py-2 px-3 font-medium text-right">Mark</th>
                        <th className="py-2 px-3 font-medium text-right">Unrealized</th>
                        <th className="py-2 px-4 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {grokState.positions.map((pos) => (
                        <tr key={pos.id} className="border-b border-white/[0.04] hover:bg-white/[0.02]">
                          <td className="py-2.5 px-4 font-mono text-[#eceff4]">{pos.symbol}</td>
                          <td className={`py-2.5 px-3 font-mono ${pos.side === 'LONG' ? 'text-[#34d399]' : 'text-[#f87171]'}`}>
                            {pos.side}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-right text-[#8b95a5]">
                            {fmtUsdPlain(pos.entryPrice, 2)}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-right text-[#eceff4]">
                            {fmtUsdPlain(pos.currentPrice, 2)}
                          </td>
                          <td
                            className={`py-2.5 px-3 font-mono text-right ${
                              pos.unrealizedPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'
                            }`}
                          >
                            {fmtUsdSigned(pos.unrealizedPnlUsd, 2)}
                          </td>
                          <td className="py-2.5 px-4 text-right">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleClosePosition(pos.id)}
                              className="text-[11px] font-medium text-[#58a6ff] hover:underline disabled:opacity-50"
                            >
                              Close
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>

            <Panel className="overflow-hidden">
              <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between">
                <h2 className="text-[13px] font-semibold text-[#eceff4]">Recent Activity</h2>
                <button
                  type="button"
                  onClick={() => setSubTab('history')}
                  className="text-[11px] text-[#58a6ff] hover:underline"
                >
                  View all
                </button>
              </div>
              {grokState.trades.length === 0 ? (
                <EmptyState
                  title="No closed trades yet"
                  description="Completed simulated trades from the isolated grok-paper-default ledger will appear here."
                />
              ) : (
                <div className="divide-y divide-white/[0.04]">
                  {grokState.trades.slice(0, 6).map((t) => (
                    <div key={t.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-[12px]">
                      <div className="min-w-0">
                        <span className="font-mono text-[#eceff4]">{t.symbol}</span>
                        <span className={`ml-2 font-mono text-[11px] ${t.side === 'LONG' ? 'text-[#34d399]' : 'text-[#f87171]'}`}>
                          {t.side}
                        </span>
                        <span className="ml-2 text-[11px] text-[#5f6878]">{t.exitReason}</span>
                      </div>
                      <span className={`font-mono shrink-0 ${t.netPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}`}>
                        {fmtUsdSigned(t.netPnlUsd, 2)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Panel>
          </div>

          {/* Collapsed Advanced Controls */}
          <Collapsible
            title="Advanced Controls"
            subtitle="Manual crypto-only PAPER order ticket and isolated ledger reset"
          >
            <div className="p-4 sm:p-5 space-y-5">
              <form onSubmit={(e) => void handlePlaceOrder(e)} className="grid grid-cols-1 sm:grid-cols-6 gap-3 items-end">
                <label className="space-y-1">
                  <span className="text-[11px] text-[#8b95a5]">Crypto Pair</span>
                  <input
                    type="text"
                    value={orderSymbol}
                    onChange={(e) => setOrderSymbol(e.target.value)}
                    placeholder="BTCUSDT"
                    className="w-full bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 text-[12px] font-mono text-[#eceff4]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-[#8b95a5]">Side</span>
                  <select
                    value={orderSide}
                    onChange={(e) => setOrderSide(e.target.value as 'LONG' | 'SHORT')}
                    className="w-full bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 text-[12px] text-[#eceff4]"
                  >
                    <option value="LONG">LONG</option>
                    <option value="SHORT">SHORT</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-[#8b95a5]">Notional (USD)</span>
                  <input
                    type="number"
                    min="10"
                    step="10"
                    value={orderNotional}
                    onChange={(e) => setOrderNotional(e.target.value)}
                    className="w-full bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 text-[12px] font-mono text-[#eceff4]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-[#8b95a5]">Stop Loss %</span>
                  <input
                    type="number"
                    min="0.3"
                    step="0.1"
                    value={orderSl}
                    onChange={(e) => setOrderSl(e.target.value)}
                    className="w-full bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 text-[12px] font-mono text-[#eceff4]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-[#8b95a5]">Take Profit %</span>
                  <input
                    type="number"
                    min="0.5"
                    step="0.1"
                    value={orderTp}
                    onChange={(e) => setOrderTp(e.target.value)}
                    className="w-full bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 text-[12px] font-mono text-[#eceff4]"
                  />
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="px-3.5 py-1.5 rounded-md bg-[#2563eb] hover:bg-[#3b82f6] text-[12px] font-medium text-white disabled:opacity-50"
                >
                  Open Paper Order
                </button>
              </form>

              <div className="pt-3 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
                <p className="text-[11px] text-[#8b95a5]">
                  Resetting creates a timestamped backup inside <span className="font-mono">data/backups/</span> before clearing the isolated Grok Bot ledger.
                </p>
                <button
                  type="button"
                  onClick={() => setResetOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-[#f87171]/30 text-[12px] text-[#fca5a5] hover:bg-[#f87171]/10"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset PAPER Account
                </button>
              </div>
            </div>
          </Collapsible>
        </div>
      )}

      {subTab === 'rules' && (
        <div className="space-y-5">
          <div className="px-4 py-3 rounded-lg border border-white/[0.1] bg-[#0f1318] text-[12px] text-[#8b95a5] leading-relaxed">
            <strong className="text-[#eceff4]">Epistemic transparency:</strong>{' '}
            {epistemicNotice ||
              'Private Grok system prompts, internal decision weights, and proprietary X sentiment feeds are unavailable. Every rule below is labeled VERIFIED, INFERRED, HYPOTHESIS, or UNAVAILABLE.'}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(['ALL', 'VERIFIED', 'INFERRED', 'HYPOTHESIS', 'UNAVAILABLE'] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setRuleFilter(cat)}
                className={`px-3 py-1.5 rounded-md text-[12px] font-medium border transition-colors ${
                  ruleFilter === cat
                    ? 'border-[#58a6ff]/50 bg-[#58a6ff]/15 text-[#eceff4]'
                    : 'border-white/[0.08] bg-[#0f1318] text-[#8b95a5] hover:text-[#eceff4]'
                }`}
              >
                {cat === 'ALL'
                  ? `All (${rules.length})`
                  : `${cat} (${grokState.ruleCounts[cat] ?? 0})`}
              </button>
            ))}
          </div>

          <Panel className="overflow-hidden">
            <div className="divide-y divide-white/[0.06]">
              {filteredRules.map((rule) => (
                <div key={rule.id} className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h3 className="text-[13px] font-semibold text-[#eceff4]">{rule.name}</h3>
                      <StatusBadge label={rule.category} tone={EPISTEMIC_TONE[rule.category]} />
                      {rule.executable && (
                        <span className="text-[11px] font-mono text-[#58a6ff]">Executable</span>
                      )}
                    </div>
                    <p className="text-[12px] text-[#8b95a5]">{rule.summary}</p>
                    <p className="text-[11px] text-[#5f6878]">{rule.evidenceNote}</p>
                  </div>
                  {rule.executable && rule.strategyId && (
                    <button
                      type="button"
                      onClick={() => {
                        setBtStrategy(rule.strategyId!);
                        setSubTab('backtest');
                      }}
                      className="px-3 py-1.5 rounded-md border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.08] text-[11px] font-medium text-[#eceff4] shrink-0"
                    >
                      Test in Replay
                    </button>
                  )}
                </div>
              ))}
            </div>
          </Panel>

          {/* Evidence Importer & Extracted Summary */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <Panel className="p-4 sm:p-5 space-y-3">
              <div>
                <h2 className="text-[13px] font-semibold text-[#eceff4]">Import Observable Crypto Evidence</h2>
                <p className="text-[12px] text-[#8b95a5] mt-0.5">
                  Paste JSON or CSV trade records (<span className="font-mono">symbol,side,entryPrice,exitPrice,netPnlUsd,holdMinutes</span>). Stock and ETF tickers are rejected.
                </p>
              </div>
              <textarea
                value={evidenceText}
                onChange={(e) => setEvidenceText(e.target.value)}
                rows={5}
                placeholder={`BTCUSDT,LONG,94000,96200,220,180,observed breakout\nETHUSDT,SHORT,3320,3250,140,95,mean reversion`}
                className="w-full bg-[#141921] border border-white/[0.1] rounded-md p-3 text-[12px] font-mono text-[#eceff4] placeholder:text-[#5f6878] focus:outline-none focus:ring-1 focus:ring-[#58a6ff]"
              />
              <button
                type="button"
                disabled={busy || !evidenceText.trim()}
                onClick={() => void handleImportEvidence()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#2563eb] hover:bg-[#3b82f6] text-[12px] font-medium text-white disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                Validate &amp; Import Evidence
              </button>
            </Panel>

            <Panel className="p-4 sm:p-5 space-y-3">
              <h2 className="text-[13px] font-semibold text-[#eceff4]">Extracted Observable Pattern Summary</h2>
              {grokState.evidenceSummary.count === 0 ? (
                <EmptyState
                  title="No evidence records imported yet"
                  description="Import observable crypto trade records to measure win rate, long/short bias, average return, holding time, and top pairs."
                />
              ) : (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-[12px]">
                    <div className="bg-[#141921] rounded-md p-3">
                      <span className="text-[11px] text-[#5f6878] block">Records</span>
                      <span className="font-mono text-[#eceff4] font-semibold">{grokState.evidenceSummary.count}</span>
                    </div>
                    <div className="bg-[#141921] rounded-md p-3">
                      <span className="text-[11px] text-[#5f6878] block">Win Rate</span>
                      <span className="font-mono text-[#eceff4] font-semibold">
                        {grokState.evidenceSummary.winRatePct !== null ? `${grokState.evidenceSummary.winRatePct}%` : '—'}
                      </span>
                    </div>
                    <div className="bg-[#141921] rounded-md p-3">
                      <span className="text-[11px] text-[#5f6878] block">Long Bias</span>
                      <span className="font-mono text-[#eceff4] font-semibold">
                        {grokState.evidenceSummary.longBiasPct !== null ? `${grokState.evidenceSummary.longBiasPct}%` : '—'}
                      </span>
                    </div>
                    <div className="bg-[#141921] rounded-md p-3">
                      <span className="text-[11px] text-[#5f6878] block">Avg Return</span>
                      <span className="font-mono text-[#eceff4] font-semibold">
                        {grokState.evidenceSummary.avgReturnPct !== null ? `${grokState.evidenceSummary.avgReturnPct}%` : '—'}
                      </span>
                    </div>
                    <div className="bg-[#141921] rounded-md p-3">
                      <span className="text-[11px] text-[#5f6878] block">Median Hold</span>
                      <span className="font-mono text-[#eceff4] font-semibold">
                        {grokState.evidenceSummary.medianHoldMinutes !== null ? `${grokState.evidenceSummary.medianHoldMinutes}m` : '—'}
                      </span>
                    </div>
                    <div className="bg-[#141921] rounded-md p-3">
                      <span className="text-[11px] text-[#5f6878] block">Top Pair</span>
                      <span className="font-mono text-[#eceff4] font-semibold">
                        {grokState.evidenceSummary.topSymbols[0]?.symbol ?? '—'}
                      </span>
                    </div>
                  </div>
                  <div className="max-h-40 overflow-y-auto divide-y divide-white/[0.04] border-t border-white/[0.06]">
                    {grokState.evidence.slice(0, 8).map((ev) => (
                      <div key={ev.id} className="py-2 flex items-center justify-between gap-2 text-[11px]">
                        <div className="min-w-0 truncate">
                          <span className="font-mono text-[#eceff4]">{ev.symbol}</span>
                          <span className={`ml-2 font-mono ${ev.side === 'LONG' ? 'text-[#34d399]' : 'text-[#f87171]'}`}>
                            {ev.side}
                          </span>
                          <span className="ml-2 text-[#5f6878]">@{ev.entryPrice}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void deleteGrokEvidence(ev.id).then((r) => onUpdateGrokState(r.state))}
                          className="text-[#5f6878] hover:text-[#f87171] p-1"
                          aria-label="Remove evidence record"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </Panel>
          </div>
        </div>
      )}

      {subTab === 'backtest' && (
        <div className="space-y-5">
          <Panel className="p-4 sm:p-5">
            <form onSubmit={(e) => void handleRunBacktest(e)} className="grid grid-cols-1 sm:grid-cols-6 gap-3 items-end">
              <label className="space-y-1 sm:col-span-2">
                <span className="text-[11px] text-[#8b95a5]">Executable Rule</span>
                <select
                  value={btStrategy}
                  onChange={(e) => setBtStrategy(e.target.value as GrokExecutableStrategyId)}
                  className="w-full bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 text-[12px] text-[#eceff4]"
                >
                  <option value="grok_trend_momentum">EMA-20 / EMA-50 Trend Momentum (INFERRED)</option>
                  <option value="grok_rsi_pullback">RSI Pullback in Trend (INFERRED)</option>
                  <option value="grok_atr_breakout">ATR Channel Breakout (HYPOTHESIS)</option>
                  <option value="grok_mean_reversion">SMA Z-Score Reversion (HYPOTHESIS)</option>
                    <option value="grok_200dma_rsi10">200-DMA + RSI(10) Mean Reversion (HYPOTHESIS · 1D)</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-[#8b95a5]">Crypto Pair</span>
                <input
                  type="text"
                  value={btSymbol}
                  onChange={(e) => setBtSymbol(e.target.value)}
                  className="w-full bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 text-[12px] font-mono text-[#eceff4]"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-[#8b95a5]">Timeframe</span>
                <select
                  value={btInterval}
                  onChange={(e) => setBtInterval(e.target.value as MarketInterval)}
                  className="w-full bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 text-[12px] font-mono text-[#eceff4]"
                >
                  {(['15m', '1h', '4h', '1d'] as MarketInterval[]).map((iv) => (
                    <option key={iv} value={iv}>{iv}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-[#8b95a5]">Candles</span>
                <input
                  type="number"
                  min="120"
                  max="1000"
                  value={btLimit}
                  onChange={(e) => setBtLimit(e.target.value)}
                  className="w-full bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 text-[12px] font-mono text-[#eceff4]"
                />
              </label>
              <button
                type="submit"
                disabled={busy}
                className="px-3.5 py-1.5 rounded-md bg-[#2563eb] hover:bg-[#3b82f6] text-[12px] font-medium text-white disabled:opacity-50"
              >
                {busy ? 'Running…' : 'Run Causal Replay'}
              </button>
              <label className="space-y-1">
                <span className="text-[11px] text-[#8b95a5]">Taker Fee (bps)</span>
                <input
                  type="number"
                  min="0"
                  max="50"
                  value={btFeeBps}
                  onChange={(e) => setBtFeeBps(e.target.value)}
                  className="w-full bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 text-[12px] font-mono text-[#eceff4]"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-[#8b95a5]">Slippage (bps)</span>
                <input
                  type="number"
                  min="0"
                  max="50"
                  value={btSlipBps}
                  onChange={(e) => setBtSlipBps(e.target.value)}
                  className="w-full bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 text-[12px] font-mono text-[#eceff4]"
                />
              </label>
            </form>
          </Panel>

          {!activeBt ? (
            <Panel>
              <EmptyState
                title="No backtest replay run yet"
                description="Run a causal 60/20/20 Train / Validation / Holdout replay on real exchange OHLCV data to evaluate Grok Bot rules after fees and slippage."
              />
            </Panel>
          ) : (
            <div className="space-y-4">
              {activeBt.holdoutPreviouslyConsumed && (
                <div className="px-4 py-2.5 rounded-lg border border-[#fbbf24]/30 bg-[#fbbf24]/10 text-[12px] text-[#fde68a]">
                  Warning: This holdout window ({activeBt.holdoutRangeKey}) was previously consumed. Treat holdout performance as reused evidence, not untouched validation.
                </div>
              )}

              {/* Split Panels */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {(['train', 'validation', 'holdout'] as const).map((key) => {
                  const sp = activeBt.splits[key];
                  return (
                    <Panel key={key} className="p-4 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[12px] font-semibold text-[#eceff4]">{sp.split}</span>
                        <span className="text-[11px] font-mono text-[#5f6878]">{sp.bars} bars</span>
                      </div>
                      <p className={`text-xl font-semibold font-mono ${sp.netPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}`}>
                        {fmtUsdSigned(sp.netPnlUsd, 2)}
                      </p>
                      <div className="grid grid-cols-2 gap-y-1.5 text-[11px] font-mono text-[#8b95a5]">
                        <span>Trades: <strong className="text-[#eceff4]">{sp.trades}</strong></span>
                        <span>Win: <strong className="text-[#eceff4]">{sp.winRatePct.toFixed(1)}%</strong></span>
                        <span>Max DD: <strong className="text-[#eceff4]">{sp.maxDrawdownPct.toFixed(2)}%</strong></span>
                        <span>Sharpe: <strong className="text-[#eceff4]">{sp.sharpeRatio.toFixed(2)}</strong></span>
                        <span>Costs: <strong className="text-[#eceff4]">{fmtUsdPlain(sp.totalCostsUsd, 2)}</strong></span>
                        <span>PF: <strong className="text-[#eceff4]">{sp.profitFactor !== null ? sp.profitFactor.toFixed(2) : '∞'}</strong></span>
                      </div>
                    </Panel>
                  );
                })}
              </div>

              <Panel className="p-4 sm:p-5 space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-[13px] font-semibold text-[#eceff4]">
                    {activeBt.strategyName} · {activeBt.symbol} ({activeBt.interval})
                  </h3>
                  <span className="text-[11px] font-mono text-[#8b95a5]">
                    {activeBt.overall.trades} trades · Net {fmtUsdSigned(activeBt.overall.netPnlUsd, 2)}
                  </span>
                </div>
                <EquityLineChart points={activeBt.equityCurve} startingCapital={activeBt.startingCapitalUsd} height={220} />
              </Panel>

              <Collapsible
                title="Bootstrap Drawdown Risk Diagnostics"
                subtitle="Independent IID bootstrap and moving-block bootstrap preserving short-range trade clustering"
              >
                <div className="p-4 grid grid-cols-1 lg:grid-cols-2 gap-3">
                  <BootstrapSummaryCard title="IID Bootstrap (Order-Independent)" report={activeBt.bootstrapRisk} />
                  <BootstrapSummaryCard title="Moving-Block Bootstrap (Cluster-Aware)" report={activeBt.blockBootstrapRisk} />
                </div>
              </Collapsible>
            </div>
          )}
        </div>
      )}

      {subTab === 'risk' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <KpiCard
              label="Current Drawdown"
              value={`${s.currentDrawdownPct.toFixed(2)}%`}
              meta={`Max allowed ${grokState.risk.maxDrawdownPct}%`}
              tone={s.currentDrawdownPct >= grokState.risk.maxDrawdownPct * 0.7 ? 'warning' : 'neutral'}
            />
            <KpiCard
              label="Daily Loss Used"
              value={fmtUsdPlain(s.dailyLossUsd, 2)}
              meta={`Limit ${fmtUsdPlain(grokState.risk.dailyLossLimitUsd, 0)}`}
            />
            <KpiCard
              label="Exposure Used"
              value={fmtUsdPlain(s.openNotionalUsd, 0)}
              meta={`Cap ${grokState.risk.maxTotalExposurePct}% of equity`}
            />
            <KpiCard
              label="Position Slots"
              value={`${s.openPositionsCount} / ${grokState.risk.maxOpenPositions}`}
              meta={`Max ${grokState.risk.maxPositionPct}% per trade`}
            />
          </div>

          <Panel className="p-4 sm:p-5 space-y-4">
            <div>
              <h2 className="text-[13px] font-semibold text-[#eceff4]">Crypto-Only Universe</h2>
              <p className="text-[12px] text-[#8b95a5] mt-0.5">
                Equities, ETFs, and forex tickers (e.g., AAPL, TSLA, SPY, EURUSD) are strictly blocked.
              </p>
            </div>
            <form onSubmit={(e) => void handleAddSymbol(e)} className="flex flex-wrap gap-2">
              <input
                type="text"
                value={newSymbol}
                onChange={(e) => setNewSymbol(e.target.value)}
                placeholder="e.g. LINKUSDT"
                className="bg-[#141921] border border-white/[0.1] rounded-md px-3 py-1.5 text-[12px] font-mono text-[#eceff4]"
              />
              <button
                type="submit"
                disabled={busy || !newSymbol.trim()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.1] text-[12px] text-[#eceff4] disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Crypto Pair
              </button>
            </form>
            <div className="flex flex-wrap gap-2">
              {grokState.symbols.map((sym) => (
                <div
                  key={sym}
                  className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md border border-white/[0.08] bg-[#141921] text-[12px] font-mono text-[#eceff4]"
                >
                  <span>{sym}</span>
                  <button
                    type="button"
                    onClick={() => void removeGrokSymbol(sym).then((r) => onUpdateGrokState(r.state))}
                    className="text-[#5f6878] hover:text-[#f87171]"
                    aria-label={`Remove ${sym}`}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          </Panel>

          <Collapsible title="Edit Grok Bot PAPER Risk Limits" subtitle="Isolated limits — never shared with Vibe Trading or Arbitrage">
            <form onSubmit={(e) => void handleSaveRisk(e)} className="p-4 sm:p-5 grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
              {[
                { key: 'maxPositionPct', label: 'Max Position (%)' },
                { key: 'maxTotalExposurePct', label: 'Max Total Exposure (%)' },
                { key: 'maxOpenPositions', label: 'Max Open Positions' },
                { key: 'maxDrawdownPct', label: 'Max Drawdown (%)' },
                { key: 'dailyLossLimitUsd', label: 'Daily Loss Limit (USD)' },
              ].map((f) => (
                <label key={f.key} className="space-y-1">
                  <span className="text-[11px] text-[#8b95a5]">{f.label}</span>
                  <input
                    type="number"
                    step="any"
                    value={riskDraft[f.key as keyof typeof riskDraft]}
                    onChange={(e) => setRiskDraft((prev) => ({ ...prev, [f.key]: e.target.value }))}
                    className="w-full bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 text-[12px] font-mono text-[#eceff4]"
                  />
                </label>
              ))}
              <button
                type="submit"
                disabled={busy}
                className="px-3.5 py-2 rounded-md bg-[#2563eb] hover:bg-[#3b82f6] text-[12px] font-medium text-white disabled:opacity-50"
              >
                Save Limits
              </button>
            </form>
          </Collapsible>
        </div>
      )}

      {subTab === 'history' && (
        <Panel className="overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 text-[12px]">
              {(['all', 'wins', 'losses'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setHistoryFilter(f)}
                  className={`px-2.5 py-1 rounded-md capitalize transition-colors ${
                    historyFilter === f
                      ? 'bg-white/[0.1] text-[#eceff4]'
                      : 'text-[#8b95a5] hover:text-[#eceff4]'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={grokState.trades.length === 0}
                onClick={() => handleExportHistory('csv')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-white/[0.1] text-[11px] text-[#eceff4] hover:bg-white/[0.06] disabled:opacity-40"
              >
                <Download className="w-3 h-3" />
                CSV
              </button>
              <button
                type="button"
                disabled={grokState.trades.length === 0}
                onClick={() => handleExportHistory('json')}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-white/[0.1] text-[11px] text-[#eceff4] hover:bg-white/[0.06] disabled:opacity-40"
              >
                <Download className="w-3 h-3" />
                JSON
              </button>
            </div>
          </div>

          {filteredTrades.length === 0 ? (
            <EmptyState
              title="No matching trades"
              description="Closed simulated trades from the Grok Bot PAPER account will appear here."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[12px]">
                <thead>
                  <tr className="border-b border-white/[0.06] text-[11px] text-[#5f6878] text-left">
                    <th className="py-2.5 px-4 font-medium">Closed</th>
                    <th className="py-2.5 px-3 font-medium">Pair</th>
                    <th className="py-2.5 px-3 font-medium">Side</th>
                    <th className="py-2.5 px-3 font-medium">Reason</th>
                    <th className="py-2.5 px-3 font-medium text-right">Entry</th>
                    <th className="py-2.5 px-3 font-medium text-right">Exit</th>
                    <th className="py-2.5 px-3 font-medium text-right">Costs</th>
                    <th className="py-2.5 px-4 font-medium text-right">Net P&amp;L</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTrades.map((t) => (
                    <tr key={t.id} className="border-b border-white/[0.04] hover:bg-white/[0.02]">
                      <td className="py-2.5 px-4 font-mono text-[11px] text-[#8b95a5]">
                        {new Date(t.closedAt).toLocaleString()}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[#eceff4]">{t.symbol}</td>
                      <td className={`py-2.5 px-3 font-mono ${t.side === 'LONG' ? 'text-[#34d399]' : 'text-[#f87171]'}`}>
                        {t.side}
                      </td>
                      <td className="py-2.5 px-3 text-[11px] text-[#8b95a5]">{t.exitReason}</td>
                      <td className="py-2.5 px-3 font-mono text-right text-[#8b95a5]">{fmtUsdPlain(t.entryPrice, 2)}</td>
                      <td className="py-2.5 px-3 font-mono text-right text-[#eceff4]">{fmtUsdPlain(t.exitPrice, 2)}</td>
                      <td className="py-2.5 px-3 font-mono text-right text-[#8b95a5]">{fmtUsdPlain(t.totalCostsUsd, 2)}</td>
                      <td className={`py-2.5 px-4 font-mono text-right ${t.netPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}`}>
                        {fmtUsdSigned(t.netPnlUsd, 2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}

      <ConfirmModal
        open={resetOpen}
        title="Reset Grok Bot PAPER account?"
        description="This creates a backup inside data/backups/ and resets Grok Bot equity, positions, and trade history without affecting Vibe Trading or Arbitrage Trading."
        confirmLabel="Reset Ledger"
        tone="danger"
        busy={busy}
        onConfirm={() => void runAction('reset')}
        onCancel={() => setResetOpen(false)}
      />
    </div>
  );
}
