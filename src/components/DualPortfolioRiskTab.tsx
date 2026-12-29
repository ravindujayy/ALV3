import { useEffect, useState } from 'react';
import {
  updateVibePaperRisk,
  type LiveAllStatus,
  type VibePaperRiskConfig,
  type VibePaperState,
} from '../services/vibeClient';
import { fmtUsdPlain, fmtUsdSigned, KpiCard, PageHeader, Panel } from './ui';

interface DualPortfolioRiskTabProps {
  arbBalanceWeth: number;
  arbNetWeth: number;
  refEthPriceUsdc: number | null;
  arbPaused: boolean;
  vibeState: VibePaperState | null;
  liveStatus: LiveAllStatus | null;
  onUpdateVibeState: (next: VibePaperState) => void;
}

export function DualPortfolioRiskTab({
  arbBalanceWeth,
  arbNetWeth,
  refEthPriceUsdc,
  arbPaused,
  vibeState,
  liveStatus,
  onUpdateVibeState,
}: DualPortfolioRiskTabProps) {
  const [riskDraft, setRiskDraft] = useState<VibePaperRiskConfig | null>(vibeState?.risk ?? null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    if (vibeState?.risk && !riskDraft) setRiskDraft(vibeState.risk);
  }, [vibeState?.risk, riskDraft]);

  const arbValueUsd = refEthPriceUsdc !== null ? arbBalanceWeth * refEthPriceUsdc : null;
  const arbNetUsd = refEthPriceUsdc !== null ? arbNetWeth * refEthPriceUsdc : null;
  const vs = vibeState?.summary ?? null;

  const handleSaveVibeRisk = async () => {
    if (!riskDraft) return;
    setSaving(true);
    setMsg(null);
    try {
      const res = await updateVibePaperRisk(riskDraft);
      setRiskDraft(res.state.risk);
      onUpdateVibeState(res.state);
      setMsg('Saved Vibe-Trading PAPER risk limits.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Portfolio & Risk"
        subtitle="Independent balances, exposure, drawdown circuit breakers, and cost assumptions separated by bot and trading mode."
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="Arbitrage PAPER Equity"
          value={arbValueUsd !== null ? fmtUsdPlain(arbValueUsd, 2) : `${arbBalanceWeth.toFixed(4)} WETH`}
          meta={arbPaused ? 'Paused · arb-paper-default' : 'Active · arb-paper-default'}
          tone="info"
        />
        <KpiCard
          label="Vibe-Trading PAPER Equity"
          value={vs ? fmtUsdPlain(vs.totalEquityUsd, 2) : '—'}
          meta={`Open exposure ${fmtUsdPlain(vs?.openNotionalUsd ?? 0, 2)}`}
          tone="info"
        />
        <KpiCard
          label="Vibe-Trading Drawdown"
          value={`${vs?.currentDrawdownPct.toFixed(2) ?? '0.00'}%`}
          meta={`Circuit breaker at ${vibeState?.risk.maxDrawdownPct ?? 15}%`}
          tone={vs && vs.currentDrawdownPct >= (vibeState?.risk.maxDrawdownPct ?? 15) * 0.7 ? 'warning' : 'neutral'}
        />
        <KpiCard
          label="LIVE Accounts Equity"
          value="DISCONNECTED"
          meta={
            liveStatus?.arbitrage.armed || liveStatus?.vibe_trading.armed
              ? 'Adapter required for live balance'
              : 'Strictly isolated from PAPER'
          }
          tone="neutral"
        />
      </div>

      <Panel className="p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-100">Portfolio Breakdown by Bot & Mode</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="border-b border-slate-800/80 text-slate-400">
              <tr>
                <th className="py-2 pr-4 text-left font-medium">Bot</th>
                <th className="py-2 px-3 text-left font-medium">Mode</th>
                <th className="py-2 px-3 text-left font-medium">Account</th>
                <th className="py-2 px-3 text-right font-medium">Equity</th>
                <th className="py-2 px-3 text-right font-medium">Net P&L</th>
                <th className="py-2 pl-3 text-right font-medium">Costs Paid</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              <tr className="h-10">
                <td className="py-2 pr-4 font-sans text-slate-200">Arbitrage Trading</td>
                <td className="py-2 px-3 text-blue-300">PAPER</td>
                <td className="py-2 px-3 text-slate-400">arb-paper-default</td>
                <td className="py-2 px-3 text-right tabular-nums text-slate-100">
                  {arbValueUsd !== null ? fmtUsdPlain(arbValueUsd, 2) : `${arbBalanceWeth.toFixed(6)} WETH`}
                </td>
                <td className={`py-2 px-3 text-right tabular-nums ${arbNetWeth >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {arbNetUsd !== null ? fmtUsdSigned(arbNetUsd, 2) : `${arbNetWeth.toFixed(6)} WETH`}
                </td>
                <td className="py-2 pl-3 text-right tabular-nums text-slate-400">Gas / Flash fee</td>
              </tr>
              <tr className="h-10">
                <td className="py-2 pr-4 font-sans text-slate-200">Vibe-Trading</td>
                <td className="py-2 px-3 text-blue-300">PAPER</td>
                <td className="py-2 px-3 text-slate-400">vibe-paper-default</td>
                <td className="py-2 px-3 text-right tabular-nums text-slate-100">
                  {vs ? fmtUsdPlain(vs.totalEquityUsd, 2) : '—'}
                </td>
                <td className={`py-2 px-3 text-right tabular-nums ${vs && vs.realizedPnlUsd + vs.unrealizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {vs ? fmtUsdSigned(vs.realizedPnlUsd + vs.unrealizedPnlUsd, 2) : '—'}
                </td>
                <td className="py-2 pl-3 text-right tabular-nums text-slate-300">
                  {vs ? fmtUsdPlain(vs.totalFeesAndCostsUsd, 2) : '—'}
                </td>
              </tr>
              <tr className="h-10 text-slate-500">
                <td className="py-2 pr-4 font-sans">Arbitrage Trading</td>
                <td className="py-2 px-3 text-amber-300/80">LIVE</td>
                <td className="py-2 px-3">arb-live-default</td>
                <td className="py-2 px-3 text-right">—</td>
                <td className="py-2 px-3 text-right">—</td>
                <td className="py-2 pl-3 text-right">Not connected</td>
              </tr>
              <tr className="h-10 text-slate-500">
                <td className="py-2 pr-4 font-sans">Vibe-Trading</td>
                <td className="py-2 px-3 text-amber-300/80">LIVE</td>
                <td className="py-2 px-3">vibe-live-default</td>
                <td className="py-2 px-3 text-right">—</td>
                <td className="py-2 px-3 text-right">—</td>
                <td className="py-2 pl-3 text-right">Not connected</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Panel>

      {riskDraft && (
        <Panel className="p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">Vibe-Trading PAPER Risk & Cost Parameters</h2>
            <p className="text-xs text-slate-400">
              Realistic execution costs and circuit breakers applied independently to vibe-paper-default.
            </p>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {(
              [
                ['startingCapitalUsd', 'Starting Capital ($)'],
                ['maxPositionPct', 'Max Position (%)'],
                ['maxTotalExposurePct', 'Max Exposure (%)'],
                ['maxDailyLossPct', 'Max Daily Loss (%)'],
                ['maxDrawdownPct', 'Max Drawdown (%)'],
                ['maxSimultaneousPositions', 'Max Positions'],
                ['takerFeeBps', 'Taker Fee (bps)'],
                ['makerFeeBps', 'Maker Fee (bps)'],
                ['slippageBps', 'Slippage (bps)'],
                ['spreadBps', 'Spread (bps)'],
              ] as Array<[keyof VibePaperRiskConfig, string]>
            ).map(([key, label]) => (
              <div key={key}>
                <label className="block text-[11px] text-slate-400 mb-1">{label}</label>
                <input
                  type="number"
                  step={0.5}
                  value={riskDraft[key]}
                  onChange={(e) => setRiskDraft({ ...riskDraft, [key]: Number(e.target.value) })}
                  className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-100"
                />
              </div>
            ))}
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveVibeRisk()}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white"
            >
              {saving ? 'Saving…' : 'Save Risk Limits'}
            </button>
            {msg && <span className="text-xs text-emerald-300">{msg}</span>}
          </div>
        </Panel>
      )}
    </div>
  );
}
