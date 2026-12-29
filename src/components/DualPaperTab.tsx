import { useState, type ReactNode } from 'react';
import { AlertOctagon, Layers, Pause, Play, Radar, RotateCcw, Square } from 'lucide-react';
import type { MarketInterval } from '../aiTypes';
import {
  closeVibePaperPosition,
  openVibePaperOrder,
  vibePaperAction,
  type VibePaperState,
} from '../services/vibeClient';
import { fmtUsdPlain, fmtUsdSigned, KpiCard, PageHeader, Panel } from './ui';

interface DualPaperTabProps {
  arbPaperView: ReactNode;
  arbNetUsd: number | null;
  arbTradesCount: number;
  vibeState: VibePaperState | null;
  onUpdateVibeState: (next: VibePaperState) => void;
}

export function DualPaperTab({
  arbPaperView,
  arbNetUsd,
  arbTradesCount,
  vibeState,
  onUpdateVibeState,
}: DualPaperTabProps) {
  const [section, setSection] = useState<'arbitrage' | 'vibe'>('arbitrage');
  const [symbol, setSymbol] = useState('BTCUSDT');
  const [interval, setInterval] = useState<MarketInterval>('1h');
  const [side, setSide] = useState<'LONG' | 'SHORT'>('LONG');
  const [notionalUsd, setNotionalUsd] = useState(250);
  const [stopLossPct, setStopLossPct] = useState(2);
  const [takeProfitPct, setTakeProfitPct] = useState(4);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const handleVibeAction = async (
    action: 'start' | 'stop' | 'pause' | 'resume' | 'emergency-stop' | 'reset' | 'tick'
  ) => {
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const res = await vibePaperAction(action);
      onUpdateVibeState(res.state);
      setMsg(`Vibe-Trading PAPER: ${action} completed.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleManualOrder = async () => {
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const res = await openVibePaperOrder({
        symbol,
        interval,
        side,
        notionalUsd,
        stopLossPct,
        takeProfitPct,
        marketType: 'perp',
      });
      onUpdateVibeState(res.state);
      setMsg(`Opened PAPER ${side} ${symbol} ($${notionalUsd.toFixed(2)}).`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleClosePosition = async (id: string) => {
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const res = await closeVibePaperPosition(id);
      onUpdateVibeState(res.state);
      setMsg(`Closed position net ${fmtUsdSigned(res.trade.netPnlUsd, 2)}.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const vs = vibeState?.summary ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="PAPER Trading"
        subtitle="Simulated execution using real market data and isolated PAPER namespaces. Zero access to LIVE API credentials or real order endpoints."
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="Arbitrage PAPER P&L"
          value={arbNetUsd !== null ? fmtUsdSigned(arbNetUsd, 2) : '—'}
          meta={`arb-paper-default · ${arbTradesCount} trades`}
          tone={arbNetUsd === null ? 'neutral' : arbNetUsd > 0 ? 'positive' : arbNetUsd < 0 ? 'negative' : 'neutral'}
        />
        <KpiCard
          label="Vibe-Trading PAPER Equity"
          value={vs ? fmtUsdPlain(vs.totalEquityUsd, 2) : '—'}
          meta="vibe-paper-default"
          tone="info"
        />
        <KpiCard
          label="Vibe-Trading PAPER P&L"
          value={vs ? fmtUsdSigned(vs.realizedPnlUsd + vs.unrealizedPnlUsd, 2) : '—'}
          meta={`${vs?.openPositionsCount ?? 0} open · ${vs?.closedTradesCount ?? 0} closed`}
          tone={
            !vs
              ? 'neutral'
              : vs.realizedPnlUsd + vs.unrealizedPnlUsd > 0
                ? 'positive'
                : vs.realizedPnlUsd + vs.unrealizedPnlUsd < 0
                  ? 'negative'
                  : 'neutral'
          }
        />
        <KpiCard
          label="Vibe-Trading Runner"
          value={vibeState?.status.toUpperCase() ?? 'STOPPED'}
          meta={`Drawdown ${vs?.currentDrawdownPct.toFixed(2) ?? '0.00'}%`}
          tone={vibeState?.status === 'running' ? 'positive' : vibeState?.status === 'emergency_stopped' ? 'negative' : 'neutral'}
        />
      </div>

      <div className="flex flex-wrap gap-1 border-b border-slate-800/80 pb-2">
        <button
          type="button"
          onClick={() => setSection('arbitrage')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${
            section === 'arbitrage' ? 'bg-[#182540] text-[#afddff]' : 'text-slate-400 hover:text-slate-100'
          }`}
        >
          <Radar className="w-3.5 h-3.5" aria-hidden="true" />
          Arbitrage PAPER (arb-paper-default)
        </button>
        <button
          type="button"
          onClick={() => setSection('vibe')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium ${
            section === 'vibe' ? 'bg-[#182540] text-[#afddff]' : 'text-slate-400 hover:text-slate-100'
          }`}
        >
          <Layers className="w-3.5 h-3.5" aria-hidden="true" />
          Vibe-Trading PAPER (vibe-paper-default)
        </button>
      </div>

      {section === 'arbitrage' && arbPaperView}

      {section === 'vibe' && (
        <div className="space-y-4">
          {err && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
              {err}
            </div>
          )}
          {msg && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
              {msg}
            </div>
          )}

          {/* Independent lifecycle controls */}
          <Panel className="p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">Vibe-Trading PAPER Lifecycle</h3>
              <p className="text-xs text-slate-400">
                Stopping or resetting Vibe-Trading never affects Arbitrage Trading.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleVibeAction(vibeState?.status === 'paused' ? 'resume' : 'start')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-medium text-white"
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                {vibeState?.status === 'paused' ? 'Resume' : 'Start'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleVibeAction('pause')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700/80 hover:bg-[#141f35] text-xs font-medium text-slate-200"
              >
                <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                Pause
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleVibeAction('stop')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700/80 hover:bg-[#141f35] text-xs font-medium text-slate-200"
              >
                <Square className="w-3.5 h-3.5" aria-hidden="true" />
                Stop
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleVibeAction('tick')}
                className="px-3 py-1.5 rounded-lg border border-slate-700/80 hover:bg-[#141f35] text-xs font-medium text-blue-300"
              >
                Run Tick
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleVibeAction('emergency-stop')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/40 bg-rose-500/12 hover:bg-rose-500/20 text-xs font-medium text-rose-200"
              >
                <AlertOctagon className="w-3.5 h-3.5" aria-hidden="true" />
                Emergency Stop
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleVibeAction('reset')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700/80 hover:bg-[#141f35] text-xs font-medium text-slate-400"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Reset
              </button>
            </div>
          </Panel>

          {/* Manual simulated order ticket */}
          <Panel className="p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-100">Manual Simulated Order (Real Market Price)</h3>
            <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 items-end">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Symbol</label>
                <select
                  value={symbol}
                  onChange={(e) => setSymbol(e.target.value)}
                  className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-2.5 py-2 text-xs font-mono text-slate-100"
                >
                  {(vibeState?.symbols ?? ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT']).map((sym) => (
                    <option key={sym} value={sym}>
                      {sym}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Side</label>
                <select
                  value={side}
                  onChange={(e) => setSide(e.target.value as 'LONG' | 'SHORT')}
                  className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-2.5 py-2 text-xs font-mono text-slate-100"
                >
                  <option value="LONG">LONG</option>
                  <option value="SHORT">SHORT</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Notional (USD)</label>
                <input
                  type="number"
                  min={10}
                  value={notionalUsd}
                  onChange={(e) => setNotionalUsd(Number(e.target.value) || 0)}
                  className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-2.5 py-2 text-xs font-mono text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">SL %</label>
                <input
                  type="number"
                  step={0.1}
                  value={stopLossPct}
                  onChange={(e) => setStopLossPct(Number(e.target.value) || 2)}
                  className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-2.5 py-2 text-xs font-mono text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">TP %</label>
                <input
                  type="number"
                  step={0.1}
                  value={takeProfitPct}
                  onChange={(e) => setTakeProfitPct(Number(e.target.value) || 4)}
                  className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-2.5 py-2 text-xs font-mono text-slate-100"
                />
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleManualOrder()}
                className="px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-xs font-semibold text-white"
              >
                Place PAPER Order
              </button>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-500">
              <span>Timeframe:</span>
              <select
                value={interval}
                onChange={(e) => setInterval(e.target.value as MarketInterval)}
                className="bg-[#090e1a] border border-slate-800/80 rounded px-2 py-0.5 text-[11px] font-mono text-slate-300"
              >
                {(['5m', '15m', '1h', '4h', '1d'] as MarketInterval[]).map((iv) => (
                  <option key={iv} value={iv}>
                    {iv}
                  </option>
                ))}
              </select>
              <span>
                Taker {vibeState?.risk.takerFeeBps ?? 5} bps · Slippage {vibeState?.risk.slippageBps ?? 3} bps · Spread {vibeState?.risk.spreadBps ?? 2} bps
              </span>
            </div>
          </Panel>

          {/* Open positions */}
          <Panel className="overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-800/80 flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Open PAPER Positions ({vibeState?.positions.length ?? 0})
              </h3>
              <span className="text-xs font-mono text-slate-500">vibe-paper-default</span>
            </div>
            {(vibeState?.positions.length ?? 0) === 0 ? (
              <p className="p-6 text-xs text-slate-500 text-center">
                No open Vibe-Trading PAPER positions. Place a simulated order above or enable a strategy and start the runner.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="border-b border-slate-800/80 text-slate-400">
                    <tr>
                      <th className="py-2.5 px-4 text-left font-medium">Symbol</th>
                      <th className="py-2.5 px-3 text-left font-medium">Side</th>
                      <th className="py-2.5 px-3 text-right font-medium">Notional</th>
                      <th className="py-2.5 px-3 text-right font-medium">Entry</th>
                      <th className="py-2.5 px-3 text-right font-medium">Current</th>
                      <th className="py-2.5 px-3 text-right font-medium">SL / TP</th>
                      <th className="py-2.5 px-3 text-right font-medium">Unrealized</th>
                      <th className="py-2.5 px-4 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-mono">
                    {vibeState?.positions.map((p) => (
                      <tr key={p.id} className="h-10 hover:bg-[#141f35]/50">
                        <td className="py-2 px-4 text-slate-100">{p.symbol}</td>
                        <td className={`py-2 px-3 ${p.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {p.side}
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums text-slate-200">{fmtUsdPlain(p.notionalUsd, 2)}</td>
                        <td className="py-2 px-3 text-right tabular-nums text-slate-300">{p.entryPrice.toFixed(2)}</td>
                        <td className="py-2 px-3 text-right tabular-nums text-slate-200">{p.currentPrice.toFixed(2)}</td>
                        <td className="py-2 px-3 text-right tabular-nums text-slate-400">
                          {p.stopLossPrice.toFixed(2)} / {p.takeProfitPrice.toFixed(2)}
                        </td>
                        <td className={`py-2 px-3 text-right tabular-nums ${p.unrealizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {fmtUsdSigned(p.unrealizedPnlUsd, 2)}
                        </td>
                        <td className="py-2 px-4 text-right font-sans">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleClosePosition(p.id)}
                            className="text-rose-300 hover:text-rose-200 font-medium"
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
        </div>
      )}
    </div>
  );
}
