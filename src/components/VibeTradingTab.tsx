import { useState } from 'react';
import { Pause, Play, RefreshCw, Square } from 'lucide-react';
import {
  fetchVibeStatus,
  vibePaperAction,
  type VibePaperState,
  type VibeRepoStatus,
} from '../services/vibeClient';
import { fmtRelativeTime, fmtUsdPlain, fmtUsdSigned, KpiCard, PageHeader, Panel } from './ui';
import { EquityLineChart } from './vibe/VibeCharts';
import { VibeDiscoverySection } from './vibe/VibeDiscoverySection';
import { VibePaperSection } from './vibe/VibePaperSection';
import { VibePerformanceSection } from './vibe/VibePerformanceSection';
import { VibeFrameworkLabSection } from './vibe/VibeFrameworkLabSection';
import { VibePortfolioSection } from './vibe/VibePortfolioSection';
import { VibeResearchSection } from './vibe/VibeResearchSection';
import { VibeSettingsSection } from './vibe/VibeSettingsSection';

type VibeSection = 'overview' | 'discovery' | 'research' | 'frameworks' | 'paper' | 'portfolio' | 'performance' | 'settings';

interface VibeTradingTabProps {
  vibeState: VibePaperState | null;
  vibeStatus: VibeRepoStatus | null;
  onUpdateVibeState: (next: VibePaperState) => void;
  onUpdateVibeStatus: (next: VibeRepoStatus) => void;
}

const SECTIONS: Array<{ id: VibeSection; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'discovery', label: 'Alpha Discovery' },
  { id: 'research', label: 'Strategy Research' },
  { id: 'frameworks', label: 'Framework Lab' },
  { id: 'paper', label: 'PAPER Trading' },
  { id: 'portfolio', label: 'Portfolio' },
  { id: 'performance', label: 'Performance' },
  { id: 'settings', label: 'Settings' },
];

export function VibeTradingTab({
  vibeState,
  vibeStatus,
  onUpdateVibeState,
  onUpdateVibeStatus,
}: VibeTradingTabProps) {
  const [section, setSection] = useState<VibeSection>('overview');
  const [busy, setBusy] = useState(false);

  const summary = vibeState?.summary;
  const statusLabel = vibeState?.status ?? 'stopped';

  const handleLifecycle = async (action: 'start' | 'pause' | 'resume' | 'stop' | 'tick') => {
    setBusy(true);
    try {
      const res = await vibePaperAction(action);
      onUpdateVibeState(res.state);
    } finally {
      setBusy(false);
    }
  };

  const handleRefresh = async () => {
    setBusy(true);
    try {
      const st = await fetchVibeStatus(true);
      onUpdateVibeStatus(st);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Vibe-Trading"
        subtitle="ALV3 research and strategy engine: multi-source research, reproducible validation, forward-shadow evidence, and one isolated Vibe PAPER execution pipeline."
        actions={
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRefresh()}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700/80 bg-[#0f1729] hover:bg-[#141f35] text-xs font-medium text-slate-200 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Refresh Status
          </button>
        }
      />

      <div className="flex flex-wrap items-center gap-1 border-b border-slate-800/80 pb-2">
        {SECTIONS.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setSection(item.id)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              section === item.id
                ? 'bg-[#182540] text-[#afddff]'
                : 'text-slate-400 hover:text-slate-100 hover:bg-[#141f35]/60'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {section === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <KpiCard
              label="Total Equity (PAPER)"
              value={summary ? fmtUsdPlain(summary.totalEquityUsd, 2) : '—'}
              meta={summary ? `Cash ${fmtUsdPlain(summary.cashBalanceUsd, 2)} · Start ${fmtUsdPlain(summary.startingCapitalUsd, 0)}` : undefined}
              tone={!summary ? 'neutral' : summary.totalReturnPct > 0 ? 'positive' : summary.totalReturnPct < 0 ? 'negative' : 'neutral'}
            />
            <KpiCard
              label="Realized / Unrealized"
              value={summary ? fmtUsdSigned(summary.realizedPnlUsd, 2) : '—'}
              meta={summary ? `Unrealized ${fmtUsdSigned(summary.unrealizedPnlUsd, 2)} · ROI ${summary.totalReturnPct >= 0 ? '+' : ''}${summary.totalReturnPct.toFixed(2)}%` : undefined}
              tone={!summary ? 'neutral' : summary.realizedPnlUsd > 0 ? 'positive' : summary.realizedPnlUsd < 0 ? 'negative' : 'neutral'}
            />
            <KpiCard
              label="Win Rate · Trades"
              value={summary && summary.closedTradesCount > 0 ? `${summary.winRatePct.toFixed(1)}% · ${summary.closedTradesCount}` : '0 trades'}
              meta={
                summary
                  ? `PF ${summary.profitFactor !== null && summary.profitFactor !== undefined ? summary.profitFactor.toFixed(2) : '—'} · DD -${summary.currentDrawdownPct.toFixed(2)}%`
                  : undefined
              }
              tone="info"
            />
            <KpiCard
              label="Bot Status"
              value={statusLabel.toUpperCase()}
              meta={vibeStatus?.externalApi.connected ? 'PAPER · FastAPI connected' : 'PAPER · Local bridge active'}
              tone={
                statusLabel === 'running'
                  ? 'positive'
                  : statusLabel === 'paused'
                    ? 'warning'
                    : statusLabel === 'emergency_stopped'
                      ? 'negative'
                      : 'neutral'
              }
            />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <Panel className="xl:col-span-2 p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">PAPER Equity Curve</h2>
                  <p className="text-xs text-slate-400">
                    Account {vibeState?.namespace.accountId ?? 'vibe-paper-default'} · Simulated money only
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busy || statusLabel === 'running'}
                    onClick={() => void handleLifecycle(statusLabel === 'paused' ? 'resume' : 'start')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1d4ed8] hover:bg-[#2563eb] disabled:opacity-45 text-xs font-medium text-white whitespace-nowrap shrink-0"
                  >
                    <Play className="w-3.5 h-3.5" aria-hidden="true" />
                    {statusLabel === 'paused' ? 'Resume' : 'Start Bot'}
                  </button>
                  <button
                    type="button"
                    disabled={busy || statusLabel !== 'running'}
                    onClick={() => void handleLifecycle('pause')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700/80 bg-[#090e1a] hover:bg-[#141f35] disabled:opacity-45 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0"
                  >
                    <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                    Pause
                  </button>
                  <button
                    type="button"
                    disabled={busy || statusLabel === 'stopped'}
                    onClick={() => void handleLifecycle('stop')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700/80 bg-[#090e1a] hover:bg-[#141f35] disabled:opacity-45 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0"
                  >
                    <Square className="w-3.5 h-3.5" aria-hidden="true" />
                    Stop
                  </button>
                </div>
              </div>
              <EquityLineChart
                points={vibeState?.equityCurve ?? []}
                startingCapital={summary?.startingCapitalUsd ?? 10_000}
              />
            </Panel>

            <Panel className="p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-100">Upstream Integration</h2>
              <div className="divide-y divide-slate-800/70 text-xs">
                <div className="py-2 flex justify-between gap-2">
                  <span className="text-slate-400">Version</span>
                  <span className="font-mono text-slate-200">{vibeStatus ? `v${vibeStatus.version}` : '—'}</span>
                </div>
                <div className="py-2 flex justify-between gap-2">
                  <span className="text-slate-400">Alpha Zoo Factors</span>
                  <span className="font-mono tabular-nums text-slate-200">{vibeStatus?.totalAlphas ?? '—'}</span>
                </div>
                <div className="py-2 flex justify-between gap-2">
                  <span className="text-slate-400">Skills / Engines / Loaders</span>
                  <span className="font-mono tabular-nums text-slate-200">
                    {vibeStatus ? `${vibeStatus.skillCount} / ${vibeStatus.engineCount} / ${vibeStatus.loaderCount}` : '—'}
                  </span>
                </div>
                <div className="py-2 flex justify-between gap-2">
                  <span className="text-slate-400">Open Positions</span>
                  <span className="font-mono tabular-nums text-slate-200">{summary?.openPositionsCount ?? 0}</span>
                </div>
                <div className="py-2 flex justify-between gap-2">
                  <span className="text-slate-400">Pending Limit Orders</span>
                  <span className="font-mono tabular-nums text-slate-200">{summary?.pendingOrdersCount ?? 0}</span>
                </div>
                <div className="py-2 flex justify-between gap-2">
                  <span className="text-slate-400">Last Tick</span>
                  <span className="font-mono text-slate-300">{fmtRelativeTime(vibeState?.lastTickAt)}</span>
                </div>
                <div className="py-2 flex justify-between gap-2">
                  <span className="text-slate-400">FastAPI Backend</span>
                  <span className="font-mono text-slate-200">
                    {vibeStatus?.externalApi.connected ? 'Connected' : 'Docker required'}
                  </span>
                </div>
              </div>
              <div className="pt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setSection('research')}
                  className="text-xs text-[#afddff] hover:underline font-medium"
                >
                  Strategy Research
                </button>
                <span className="text-slate-600" aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => setSection('frameworks')}
                  className="text-xs text-[#afddff] hover:underline font-medium"
                >
                  Framework Lab
                </button>
                <span className="text-slate-600" aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => setSection('paper')}
                  className="text-xs text-[#afddff] hover:underline font-medium"
                >
                  Trade Ticket
                </button>
                <span className="text-slate-600" aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => setSection('settings')}
                  className="text-xs text-[#afddff] hover:underline font-medium"
                >
                  Deployment
                </button>
              </div>
            </Panel>
          </div>
        </div>
      )}

      {section === 'discovery' && (
        <VibeDiscoverySection vibeState={vibeState} onUpdateVibeState={onUpdateVibeState} />
      )}

      {section === 'research' && (
        <VibeResearchSection
          vibeState={vibeState}
          vibeStatus={vibeStatus}
          onUpdateVibeState={onUpdateVibeState}
        />
      )}

      {section === 'frameworks' && <VibeFrameworkLabSection />}

      {section === 'paper' && (
        <VibePaperSection vibeState={vibeState} onUpdateVibeState={onUpdateVibeState} />
      )}

      {section === 'portfolio' && (
        <VibePortfolioSection vibeState={vibeState} onUpdateVibeState={onUpdateVibeState} />
      )}

      {section === 'performance' && <VibePerformanceSection vibeState={vibeState} />}

      {section === 'settings' && (
        <VibeSettingsSection
          vibeState={vibeState}
          vibeStatus={vibeStatus}
          onUpdateVibeState={onUpdateVibeState}
          onUpdateVibeStatus={onUpdateVibeStatus}
        />
      )}
    </div>
  );
}
