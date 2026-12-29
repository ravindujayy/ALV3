import { AlertOctagon, ArrowRight, Layers, Radar, ShieldAlert, Wallet } from 'lucide-react';
import type { LiveAllStatus, VibePaperState, VibeRepoStatus } from '../services/vibeClient';
import type { PaperTrade, QuoteRow, ScannerConnectionState, TabId } from '../types';
import { fmtRelativeTime, fmtUsdPlain, fmtUsdSigned, KpiCard, PageHeader, Panel } from './ui';

interface DualOverviewTabProps {
  arbScannerState: ScannerConnectionState;
  arbBotRunning: boolean;
  arbPaused: boolean;
  arbLastBlock: number | null;
  arbLastSuccessAt: number | null;
  arbRefEthPrice: number | null;
  arbRows: QuoteRow[];
  arbTrades: PaperTrade[];
  arbBalanceWeth: number;
  arbNetWeth: number;
  vibeState: VibePaperState | null;
  vibeStatus: VibeRepoStatus | null;
  liveStatus: LiveAllStatus | null;
  onNavigate: (tab: TabId) => void;
  onGlobalEmergencyStop: () => Promise<void>;
}

export function DualOverviewTab({
  arbScannerState,
  arbBotRunning,
  arbPaused,
  arbLastBlock,
  arbLastSuccessAt,
  arbRefEthPrice,
  arbRows,
  arbTrades,
  arbBalanceWeth,
  arbNetWeth,
  vibeState,
  vibeStatus,
  liveStatus,
  onNavigate,
  onGlobalEmergencyStop,
}: DualOverviewTabProps) {
  const profitableRoutes = arbRows.filter((r) => r.status === 'PROFITABLE (ESTIMATED)').length;
  const arbValueUsd = arbRefEthPrice !== null ? arbBalanceWeth * arbRefEthPrice : null;
  const arbNetUsd = arbRefEthPrice !== null ? arbNetWeth * arbRefEthPrice : null;
  const vibeSummary = vibeState?.summary ?? null;
  const totalPaperUsd =
    vibeSummary && arbValueUsd !== null
      ? vibeSummary.totalEquityUsd + arbValueUsd
      : vibeSummary
        ? vibeSummary.totalEquityUsd
        : null;

  const liveAnyArmed = Boolean(liveStatus?.arbitrage.armed || liveStatus?.vibe_trading.armed);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Platform Overview"
        subtitle="Two independent trading systems — Arbitrage Trading and official HKUDS/Vibe-Trading — with isolated PAPER and optional LIVE namespaces."
        actions={
          <button
            type="button"
            onClick={() => {
              void onGlobalEmergencyStop();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-500/40 bg-rose-500/12 hover:bg-rose-500/20 text-xs font-semibold text-rose-200 transition-colors whitespace-nowrap shrink-0"
          >
            <AlertOctagon className="w-3.5 h-3.5" aria-hidden="true" />
            Emergency Stop All
          </button>
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="Combined PAPER Equity"
          value={totalPaperUsd !== null ? fmtUsdPlain(totalPaperUsd, 2) : '—'}
          meta="arb-paper-default + vibe-paper-default"
          tone="info"
        />
        <KpiCard
          label="Arbitrage PAPER P&L"
          value={arbNetUsd !== null ? fmtUsdSigned(arbNetUsd, 2) : `${arbNetWeth.toFixed(6)} WETH`}
          meta={`${arbTrades.length} trades · ${profitableRoutes} profitable now`}
          tone={
            arbNetWeth > 0 ? 'positive' : arbNetWeth < 0 ? 'negative' : 'neutral'
          }
        />
        <KpiCard
          label="Vibe-Trading PAPER P&L"
          value={
            vibeSummary
              ? fmtUsdSigned(vibeSummary.realizedPnlUsd + vibeSummary.unrealizedPnlUsd, 2)
              : '—'
          }
          meta={`${vibeSummary?.openPositionsCount ?? 0} open · ${vibeSummary?.closedTradesCount ?? 0} closed`}
          tone={
            !vibeSummary
              ? 'neutral'
              : vibeSummary.realizedPnlUsd + vibeSummary.unrealizedPnlUsd > 0
                ? 'positive'
                : vibeSummary.realizedPnlUsd + vibeSummary.unrealizedPnlUsd < 0
                  ? 'negative'
                  : 'neutral'
          }
        />
        <KpiCard
          label="LIVE Execution Status"
          value={liveAnyArmed ? 'ARMED' : 'DISARMED'}
          meta="Optional · fail-closed until adapter connected"
          tone={liveAnyArmed ? 'warning' : 'neutral'}
        />
      </div>

      {/* Two independent systems matrix */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel className="p-5 flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Radar className="w-4 h-4 text-blue-300 shrink-0" aria-hidden="true" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">Arbitrage Trading</h2>
                  <p className="text-xs text-slate-400">
                    Arbitrum One (42161) · Multi-DEX WETH/USDC scanner & shadow simulation
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-mono text-slate-300 whitespace-nowrap">
                {arbBotRunning && !arbPaused ? 'RUNNING' : arbPaused ? 'PAUSED' : 'STOPPED'}
              </span>
            </div>

            <div className="divide-y divide-slate-800/70 text-xs">
              <div className="py-2 flex items-center justify-between gap-3">
                <span className="text-slate-400">PAPER Account</span>
                <span className="font-mono text-slate-200">arb-paper-default</span>
              </div>
              <div className="py-2 flex items-center justify-between gap-3">
                <span className="text-slate-400">Scanner Feed</span>
                <span className="font-mono text-slate-200">
                  {arbScannerState} · Block {arbLastBlock ? arbLastBlock.toLocaleString() : '—'}
                </span>
              </div>
              <div className="py-2 flex items-center justify-between gap-3">
                <span className="text-slate-400">Last Valid Quote</span>
                <span className="font-mono text-slate-200">{fmtRelativeTime(arbLastSuccessAt)}</span>
              </div>
              <div className="py-2 flex items-center justify-between gap-3">
                <span className="text-slate-400">PAPER Balance</span>
                <span className="font-mono tabular-nums text-slate-100">
                  {arbBalanceWeth.toFixed(6)} WETH
                  {arbValueUsd !== null ? ` (${fmtUsdPlain(arbValueUsd, 2)})` : ''}
                </span>
              </div>
              <div className="py-2 flex items-center justify-between gap-3">
                <span className="text-slate-400">LIVE Readiness</span>
                <span className="font-mono text-slate-300">
                  {liveStatus?.arbitrage.connectivityStatus ?? 'DISCONNECTED'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={() => onNavigate('arbitrage')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#182540] hover:bg-[#1f3052] text-xs font-medium text-[#afddff] transition-colors"
            >
              Open Arbitrage Trading
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('paper-trading')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700/80 hover:bg-[#141f35] text-xs font-medium text-slate-200 transition-colors"
            >
              <Wallet className="w-3.5 h-3.5" aria-hidden="true" />
              PAPER Controls
            </button>
          </div>
        </Panel>

        <Panel className="p-5 flex flex-col justify-between gap-5">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Layers className="w-4 h-4 text-emerald-300 shrink-0" aria-hidden="true" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">Vibe-Trading</h2>
                  <p className="text-xs text-slate-400">
                    HKUDS/Vibe-Trading v{vibeStatus?.version ?? '—'} · Factor Zoo, Backtest & PAPER
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-mono text-slate-300 uppercase whitespace-nowrap">
                {vibeState?.status ?? 'STOPPED'}
              </span>
            </div>

            <div className="divide-y divide-slate-800/70 text-xs">
              <div className="py-2 flex items-center justify-between gap-3">
                <span className="text-slate-400">PAPER Account</span>
                <span className="font-mono text-slate-200">vibe-paper-default</span>
              </div>
              <div className="py-2 flex items-center justify-between gap-3">
                <span className="text-slate-400">Upstream Repository</span>
                <span className="font-mono text-slate-200">
                  {vibeStatus?.repoInstalled ? `Cloned · ${vibeStatus.vendorPath}` : 'Checking…'}
                </span>
              </div>
              <div className="py-2 flex items-center justify-between gap-3">
                <span className="text-slate-400">Integrated Catalog</span>
                <span className="font-mono tabular-nums text-slate-200">
                  {vibeStatus ? `${vibeStatus.totalAlphas} alphas · ${vibeStatus.skillCount} skills · ${vibeStatus.engineCount} engines` : '—'}
                </span>
              </div>
              <div className="py-2 flex items-center justify-between gap-3">
                <span className="text-slate-400">PAPER Equity</span>
                <span className="font-mono tabular-nums text-slate-100">
                  {vibeSummary ? fmtUsdPlain(vibeSummary.totalEquityUsd, 2) : '—'}
                  {vibeSummary ? ` (${vibeSummary.totalReturnPct >= 0 ? '+' : ''}${vibeSummary.totalReturnPct.toFixed(2)}%)` : ''}
                </span>
              </div>
              <div className="py-2 flex items-center justify-between gap-3">
                <span className="text-slate-400">LIVE Readiness</span>
                <span className="font-mono text-slate-300">
                  {liveStatus?.vibe_trading.connectivityStatus ?? 'DISCONNECTED'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={() => onNavigate('vibe-trading')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#182540] hover:bg-[#1f3052] text-xs font-medium text-[#afddff] transition-colors"
            >
              Open Vibe-Trading
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('live-trading')}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-700/80 hover:bg-[#141f35] text-xs font-medium text-slate-200 transition-colors"
            >
              <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
              LIVE Controls
            </button>
          </div>
        </Panel>
      </div>

      <Panel className="p-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Account Isolation Matrix
          </h3>
          <span className="text-xs text-slate-500">
            PAPER bots cannot access LIVE credentials or real order endpoints
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-800/80 text-slate-400">
                <th className="py-2 pr-4 text-left font-medium">System</th>
                <th className="py-2 px-4 text-left font-medium">Mode</th>
                <th className="py-2 px-4 text-left font-medium">Account ID</th>
                <th className="py-2 px-4 text-left font-medium">Storage</th>
                <th className="py-2 pl-4 text-right font-medium">State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              <tr className="h-10 hover:bg-[#141f35]/50">
                <td className="py-2 pr-4 font-sans text-slate-200">Arbitrage Trading</td>
                <td className="py-2 px-4 text-blue-300">PAPER</td>
                <td className="py-2 px-4 text-slate-300">arb-paper-default</td>
                <td className="py-2 px-4 text-slate-400">data/arb-lab-state.json</td>
                <td className="py-2 pl-4 text-right text-slate-200">
                  {arbBotRunning && !arbPaused ? 'RUNNING' : arbPaused ? 'PAUSED' : 'STOPPED'}
                </td>
              </tr>
              <tr className="h-10 hover:bg-[#141f35]/50">
                <td className="py-2 pr-4 font-sans text-slate-200">Arbitrage Trading</td>
                <td className="py-2 px-4 text-amber-300">LIVE</td>
                <td className="py-2 px-4 text-slate-300">arb-live-default</td>
                <td className="py-2 px-4 text-slate-400">data/live-control-state.json</td>
                <td className="py-2 pl-4 text-right text-slate-300">
                  {liveStatus?.arbitrage.armed ? 'ARMED (NO ADAPTER)' : 'DISARMED'}
                </td>
              </tr>
              <tr className="h-10 hover:bg-[#141f35]/50">
                <td className="py-2 pr-4 font-sans text-slate-200">Vibe-Trading</td>
                <td className="py-2 px-4 text-blue-300">PAPER</td>
                <td className="py-2 px-4 text-slate-300">vibe-paper-default</td>
                <td className="py-2 px-4 text-slate-400">data/vibe-paper-state.json</td>
                <td className="py-2 pl-4 text-right text-slate-200 uppercase">
                  {vibeState?.status ?? 'STOPPED'}
                </td>
              </tr>
              <tr className="h-10 hover:bg-[#141f35]/50">
                <td className="py-2 pr-4 font-sans text-slate-200">Vibe-Trading</td>
                <td className="py-2 px-4 text-amber-300">LIVE</td>
                <td className="py-2 px-4 text-slate-300">vibe-live-default</td>
                <td className="py-2 px-4 text-slate-400">data/live-control-state.json</td>
                <td className="py-2 pl-4 text-right text-slate-300">
                  {liveStatus?.vibe_trading.armed ? 'ARMED (NO ADAPTER)' : 'DISARMED'}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
