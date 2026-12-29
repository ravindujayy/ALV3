import { useState } from 'react';
import { Pause, Play, RefreshCw, RotateCcw, ShieldAlert, Square } from 'lucide-react';
import type { MarketInterval } from '../../aiTypes';
import {
  cancelVibeLimitOrder,
  closeVibePaperPosition,
  openVibePaperOrder,
  placeVibeLimitOrder,
  vibePaperAction,
  type VibePaperState,
} from '../../services/vibeClient';
import { fmtRelativeTime, fmtUsdPlain, fmtUsdSigned, KpiCard, Panel } from '../ui';

const TIMEFRAMES: MarketInterval[] = ['5m', '15m', '1h', '4h', '1d'];

export function VibePaperSection({
  vibeState,
  onUpdateVibeState,
}: {
  vibeState: VibePaperState | null;
  onUpdateVibeState: (next: VibePaperState) => void;
}) {
  const [orderType, setOrderType] = useState<'MARKET' | 'LIMIT'>('MARKET');
  const [symbol, setSymbol] = useState('BTCUSDT');
  const [interval, setInterval] = useState<MarketInterval>('1h');
  const [side, setSide] = useState<'LONG' | 'SHORT'>('LONG');
  const [marketType, setMarketType] = useState<'perp' | 'spot'>('perp');
  const [notionalUsd, setNotionalUsd] = useState(250);
  const [limitPrice, setLimitPrice] = useState('');
  const [stopLossPct, setStopLossPct] = useState(2);
  const [takeProfitPct, setTakeProfitPct] = useState(4);
  const [ttlHours, setTtlHours] = useState(24);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const summary = vibeState?.summary;
  const pending = (vibeState?.pendingOrders ?? []).filter((o) => o.status === 'PENDING');
  const reports = vibeState?.executionReports ?? [];

  const runAction = async (action: 'start' | 'stop' | 'pause' | 'resume' | 'emergency-stop' | 'reset' | 'tick') => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await vibePaperAction(action);
      onUpdateVibeState(res.state);
      if (action === 'tick' && res.actions && res.actions.length > 0) {
        setMsg(res.actions.join(' · '));
      } else {
        setMsg(`PAPER action "${action}" completed.`);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitOrder = async () => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      if (orderType === 'MARKET') {
        const res = await openVibePaperOrder({
          symbol,
          interval,
          side,
          notionalUsd,
          stopLossPct,
          takeProfitPct,
          marketType,
        });
        onUpdateVibeState(res.state);
        setMsg(`Opened simulated ${side} ${symbol} @ ${res.position.entryPrice.toFixed(2)}.`);
      } else {
        const parsedLimit = Number(limitPrice);
        if (!Number.isFinite(parsedLimit) || parsedLimit <= 0) {
          throw new Error('Enter a valid positive limit price.');
        }
        const res = await placeVibeLimitOrder({
          symbol,
          interval,
          side,
          limitPrice: parsedLimit,
          notionalUsd,
          stopLossPct,
          takeProfitPct,
          marketType,
          ttlHours,
        });
        onUpdateVibeState(res.state);
        setMsg(`Placed simulated ${side} LIMIT ${symbol} @ ${parsedLimit.toFixed(2)}.`);
        setLimitPrice('');
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-slate-400">
          Status: <span className="font-mono text-slate-100">{vibeState?.status ?? '—'}</span>
          <span className="mx-2" aria-hidden="true">·</span>
          Last tick: <span className="font-mono text-slate-300">{fmtRelativeTime(vibeState?.lastTickAt)}</span>
          {vibeState?.pauseReason && (
            <>
              <span className="mx-2" aria-hidden="true">·</span>
              <span className="text-amber-300">{vibeState.pauseReason}</span>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy || vibeState?.status === 'running'}
            onClick={() => void runAction(vibeState?.status === 'paused' ? 'resume' : 'start')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1d4ed8] hover:bg-[#2563eb] disabled:opacity-45 text-xs font-medium text-white whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            {vibeState?.status === 'paused' ? 'Resume' : 'Start Bot'}
          </button>
          <button
            type="button"
            disabled={busy || vibeState?.status !== 'running'}
            onClick={() => void runAction('pause')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700/80 bg-[#0f1729] hover:bg-[#141f35] disabled:opacity-45 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0"
          >
            <Pause className="w-3.5 h-3.5" aria-hidden="true" />
            Pause
          </button>
          <button
            type="button"
            disabled={busy || vibeState?.status === 'stopped'}
            onClick={() => void runAction('stop')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700/80 bg-[#0f1729] hover:bg-[#141f35] disabled:opacity-45 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0"
          >
            <Square className="w-3.5 h-3.5" aria-hidden="true" />
            Stop
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void runAction('tick')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700/80 bg-[#0f1729] hover:bg-[#141f35] disabled:opacity-45 text-xs font-medium text-slate-200 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Run Tick
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void runAction('emergency-stop')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-45 text-xs font-medium text-rose-200 whitespace-nowrap shrink-0"
          >
            <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
            Emergency Stop
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void runAction('reset')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700/80 bg-[#0f1729] hover:bg-[#141f35] disabled:opacity-45 text-xs font-medium text-slate-300 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Reset
          </button>
        </div>
      </div>

      {err && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">{err}</div>
      )}
      {msg && (
        <div className="rounded-lg border border-slate-700/80 bg-[#141f35] px-4 py-2.5 text-xs text-slate-200">{msg}</div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard
          label="Cash Balance"
          value={summary ? fmtUsdPlain(summary.cashBalanceUsd, 2) : '—'}
          meta="Simulated funds only"
        />
        <KpiCard
          label="Total Equity"
          value={summary ? fmtUsdPlain(summary.totalEquityUsd, 2) : '—'}
          meta={summary ? `Unrealized ${fmtUsdSigned(summary.unrealizedPnlUsd, 2)}` : undefined}
          tone={!summary ? 'neutral' : summary.unrealizedPnlUsd >= 0 ? 'positive' : 'negative'}
        />
        <KpiCard
          label="Open Positions"
          value={String(summary?.openPositionsCount ?? 0)}
          meta={`${fmtUsdPlain(summary?.openNotionalUsd ?? 0, 0)} open notional`}
        />
        <KpiCard
          label="Pending Limit Orders"
          value={String(pending.length)}
          meta="Evaluated on each tick with maker fee"
        />
      </div>

      <Panel className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">Simulated Order Ticket</h3>
            <p className="text-xs text-slate-400">
              Market orders execute against live ticker with slippage, spread, and taker fee. Limit orders fill on cross with maker fee.
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-[#090e1a] rounded-lg">
            {(['MARKET', 'LIMIT'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setOrderType(t)}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  orderType === t ? 'bg-[#182540] text-[#afddff]' : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                {t === 'MARKET' ? 'Market Order' : 'Limit Order'}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
          <label className="space-y-1">
            <span className="text-slate-400">Symbol</span>
            <select
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-2.5 py-2 font-mono text-slate-100"
            >
              {(vibeState?.symbols ?? ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT']).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">Side</span>
            <select
              value={side}
              onChange={(e) => setSide(e.target.value as 'LONG' | 'SHORT')}
              className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-2.5 py-2 font-mono text-slate-100"
            >
              <option value="LONG">LONG</option>
              <option value="SHORT">SHORT</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">Notional (USD)</span>
            <input
              type="number"
              min={10}
              value={notionalUsd}
              onChange={(e) => setNotionalUsd(Number(e.target.value) || 100)}
              className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-2.5 py-2 font-mono tabular-nums text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">Stop Loss (%)</span>
            <input
              type="number"
              step="0.1"
              value={stopLossPct}
              onChange={(e) => setStopLossPct(Number(e.target.value) || 2)}
              className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-2.5 py-2 font-mono tabular-nums text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">Take Profit (%)</span>
            <input
              type="number"
              step="0.1"
              value={takeProfitPct}
              onChange={(e) => setTakeProfitPct(Number(e.target.value) || 4)}
              className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-2.5 py-2 font-mono tabular-nums text-slate-100"
            />
          </label>
          <label className="space-y-1">
            <span className="text-slate-400">Market / TF</span>
            <div className="grid grid-cols-2 gap-1">
              <select
                value={marketType}
                onChange={(e) => setMarketType(e.target.value as 'perp' | 'spot')}
                className="bg-[#090e1a] border border-slate-800/80 rounded-lg px-1.5 py-2 font-mono text-slate-100"
              >
                <option value="perp">perp</option>
                <option value="spot">spot</option>
              </select>
              <select
                value={interval}
                onChange={(e) => setInterval(e.target.value as MarketInterval)}
                className="bg-[#090e1a] border border-slate-800/80 rounded-lg px-1.5 py-2 font-mono text-slate-100"
              >
                {TIMEFRAMES.map((tf) => (
                  <option key={tf} value={tf}>
                    {tf}
                  </option>
                ))}
              </select>
            </div>
          </label>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          {orderType === 'LIMIT' && (
            <>
              <label className="space-y-1 text-xs w-40">
                <span className="text-slate-400">Limit Price (USD)</span>
                <input
                  type="number"
                  step="any"
                  placeholder="e.g. 60000"
                  value={limitPrice}
                  onChange={(e) => setLimitPrice(e.target.value)}
                  className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-2.5 py-2 font-mono tabular-nums text-slate-100 placeholder:text-slate-500"
                />
              </label>
              <label className="space-y-1 text-xs w-28">
                <span className="text-slate-400">Expiry (hours)</span>
                <input
                  type="number"
                  min={1}
                  max={168}
                  value={ttlHours}
                  onChange={(e) => setTtlHours(Number(e.target.value) || 24)}
                  className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-2.5 py-2 font-mono tabular-nums text-slate-100"
                />
              </label>
            </>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleSubmitOrder()}
            className={`px-4 py-2 rounded-lg text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 ${
              side === 'LONG' ? 'bg-emerald-600 hover:bg-emerald-500' : 'bg-rose-600 hover:bg-rose-500'
            } disabled:opacity-50`}
          >
            {orderType === 'MARKET' ? `Submit PAPER ${side}` : `Place PAPER ${side} Limit`}
          </button>
        </div>
      </Panel>

      <Panel className="overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-800/80 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-100">Open Positions ({vibeState?.positions.length ?? 0})</h3>
          <span className="text-xs text-slate-400">Live mark-to-market with SL/TP gap protection</span>
        </div>
        {(vibeState?.positions.length ?? 0) === 0 ? (
          <p className="p-5 text-xs text-slate-500">No open PAPER positions.</p>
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
              <tbody className="divide-y divide-slate-800/60">
                {vibeState?.positions.map((p) => (
                  <tr key={p.id} className="h-10 hover:bg-[#141f35]/50">
                    <td className="py-2 px-4 font-mono text-slate-100 whitespace-nowrap">
                      {p.symbol} <span className="text-slate-500">· {p.marketType}</span>
                    </td>
                    <td className={`py-2 px-3 font-mono ${p.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {p.side}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-200">
                      {fmtUsdPlain(p.notionalUsd, 2)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-300">
                      {p.entryPrice.toFixed(2)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-200">
                      {p.currentPrice.toFixed(2)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-400 whitespace-nowrap">
                      {p.stopLossPrice.toFixed(2)} / {p.takeProfitPrice.toFixed(2)}
                    </td>
                    <td
                      className={`py-2 px-3 text-right font-mono tabular-nums ${
                        p.unrealizedPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {fmtUsdSigned(p.unrealizedPnlUsd, 2)}
                    </td>
                    <td className="py-2 px-4 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          void closeVibePaperPosition(p.id)
                            .then((r) => onUpdateVibeState(r.state))
                            .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
                        }
                        className="text-xs font-medium text-rose-300 hover:text-rose-200"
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
        <div className="px-5 py-3 border-b border-slate-800/80 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-100">Pending Limit Orders ({pending.length})</h3>
          <span className="text-xs text-slate-400">Cancel anytime before price crosses limit</span>
        </div>
        {pending.length === 0 ? (
          <p className="p-5 text-xs text-slate-500">No pending limit orders.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-b border-slate-800/80 text-slate-400">
                <tr>
                  <th className="py-2.5 px-4 text-left font-medium">Symbol</th>
                  <th className="py-2.5 px-3 text-left font-medium">Side</th>
                  <th className="py-2.5 px-3 text-right font-medium">Limit Price</th>
                  <th className="py-2.5 px-3 text-right font-medium">Notional</th>
                  <th className="py-2.5 px-3 text-right font-medium">SL / TP</th>
                  <th className="py-2.5 px-3 text-left font-medium">Expires</th>
                  <th className="py-2.5 px-4 text-right font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {pending.map((o) => (
                  <tr key={o.id} className="h-10 hover:bg-[#141f35]/50">
                    <td className="py-2 px-4 font-mono text-slate-100">{o.symbol}</td>
                    <td className={`py-2 px-3 font-mono ${o.side === 'LONG' ? 'text-emerald-400' : 'text-rose-400'}`}>
                      {o.side}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-200">
                      {o.limitPrice.toFixed(4)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-200">
                      {fmtUsdPlain(o.notionalUsd, 2)}
                    </td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-400">
                      {o.stopLossPct}% / {o.takeProfitPct}%
                    </td>
                    <td className="py-2 px-3 font-mono text-slate-400 whitespace-nowrap">
                      {new Date(o.expiresAt).toLocaleString()}
                    </td>
                    <td className="py-2 px-4 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          void cancelVibeLimitOrder(o.id)
                            .then((r) => onUpdateVibeState(r.state))
                            .catch((e) => setErr(e instanceof Error ? e.message : String(e)))
                        }
                        className="text-xs font-medium text-slate-300 hover:text-rose-300"
                      >
                        Cancel
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Panel className="overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-800/80">
            <h3 className="text-sm font-semibold text-slate-100">Closed Trades ({vibeState?.trades.length ?? 0})</h3>
          </div>
          {(vibeState?.trades.length ?? 0) === 0 ? (
            <p className="p-5 text-xs text-slate-500">No simulated trades closed yet.</p>
          ) : (
            <div className="overflow-x-auto max-h-[300px] overflow-y-auto thin-scrollbar">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-[#0f1729] border-b border-slate-800/80 text-slate-400">
                  <tr>
                    <th className="py-2 px-4 text-left font-medium">Symbol</th>
                    <th className="py-2 px-3 text-left font-medium">Reason</th>
                    <th className="py-2 px-3 text-right font-medium">Costs</th>
                    <th className="py-2 px-4 text-right font-medium">Net P&amp;L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {vibeState?.trades.slice(0, 40).map((t) => (
                    <tr key={t.id} className="h-9 hover:bg-[#141f35]/50">
                      <td className="py-1.5 px-4 font-mono text-slate-100 whitespace-nowrap">
                        {t.symbol} · {t.side}
                      </td>
                      <td className="py-1.5 px-3 font-mono text-slate-400 whitespace-nowrap">{t.exitReason}</td>
                      <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-400">
                        {fmtUsdPlain(t.totalCostsUsd, 2)}
                      </td>
                      <td
                        className={`py-1.5 px-4 text-right font-mono tabular-nums ${
                          t.netPnlUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {fmtUsdSigned(t.netPnlUsd, 2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel className="overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-800/80">
            <h3 className="text-sm font-semibold text-slate-100">Execution Reports ({reports.length})</h3>
          </div>
          {reports.length === 0 ? (
            <p className="p-5 text-xs text-slate-500">Order fills, cancellations, and circuit breakers appear here.</p>
          ) : (
            <div className="divide-y divide-slate-800/60 max-h-[300px] overflow-y-auto thin-scrollbar text-xs">
              {reports.slice(0, 30).map((r) => (
                <div key={r.id} className="px-4 py-2.5 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-slate-200 leading-snug">{r.detail}</p>
                    <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                      {r.action} · {r.symbol} · {fmtRelativeTime(r.timestamp)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Panel>
      </div>
    </div>
  );
}
