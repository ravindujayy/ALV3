import { useEffect, useState } from 'react';
import { ExternalLink, Play, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  Collapsible,
  EmptyState,
  KpiCard,
  Panel,
  StatusBadge,
  fmtUsdPlain,
  fmtUsdSigned,
} from '../ui';
import { EquityLineChart } from '../vibe/VibeCharts';

interface TradeStats {
  trades: number;
  winRatePct: number;
  netPnlUsd: number;
  returnPct: number;
  expectancyUsd: number;
  profitFactor: number | null;
  avgWinUsd: number;
  avgLossUsd: number;
  avgRewardRisk: number | null;
  maxDrawdownPct: number;
  maxConsecutiveLosses: number;
  sharpeRatio: number;
  sortinoRatio: number;
  totalCostsUsd: number;
}

interface GrokArenaConfig {
  executionMode: 'ANALYSIS' | 'PAPER' | 'LIVE';
  enabledSetups: Record<string, boolean>;
  allowLong: boolean;
  allowShort: boolean;
  vwapConfirmation: boolean;
  volumeConfirmation: boolean;
  btcContextFilter: boolean;
  riskPerTradePct: number;
  dailyLossLimitPct: number;
  maxDrawdownPct: number;
  maxOpenPositions: number;
  maxLeverage: number;
  partialExitEnabled: boolean;
  trailingStopEnabled: boolean;
}

interface MethodologyEntry {
  setupId: string;
  name: string;
  arenaOrigin: string;
  cryptoTranslation: string;
  entryLogic: string;
  exitLogic: string;
  confidence: 'VERIFIED' | 'INFERRED' | 'HYPOTHESIS' | 'UNAVAILABLE';
}

interface ArenaSync {
  ok: boolean;
  source: string;
  referenceUrl: string;
  marketWarning: string;
  apiKeyConfigured: boolean;
  fetchedAt: string;
  modelSummary: {
    modelId: string | null;
    equityUsd: number | null;
    returnPct: number | null;
    winRatePct: number | null;
    tradesCount: number | null;
  } | null;
  trades: Array<{
    id: string;
    symbol: string;
    side: string;
    entryPrice: number | null;
    exitPrice: number | null;
    pnlUsd: number | null;
    rationale: string | null;
  }>;
  feed: Array<{ id: string; timestamp: string | null; kind: string; text: string }>;
  error: string | null;
}

interface ArenaBacktestReport {
  symbol: string;
  interval: string;
  startingCapitalUsd: number;
  splits: { train: TradeStats; validation: TradeStats; holdout: TradeStats };
  overall: TradeStats;
  walkForward: Array<{
    window: number;
    startIso: string;
    endIso: string;
    trades: number;
    winRatePct: number;
    netPnlUsd: number;
    maxDrawdownPct: number;
  }>;
  byRegime: Record<string, { trades: number; winRatePct: number; netPnlUsd: number }>;
  equityCurve: Array<{ timestamp: number; equityUsd: number; drawdownPct: number }>;
}

interface ArenaComponentRow {
  setupId: string;
  name: string;
  confidence: string;
  overall: TradeStats;
  holdout: TradeStats;
}

interface WatchlistItem {
  symbol: string;
  source?: string;
  lastClose: number;
  vwap24: number | null;
  distanceFromVwapPct: number | null;
  priorHigh24: number | null;
  priorLow24: number | null;
  relVol: number;
  atrExpansion: number;
  catalystScore: number;
  regime: string;
  btcBias: string;
  bias: 'LONG' | 'SHORT' | 'TWO_WAY' | 'NO_TRADE';
  longTrigger: string;
  shortTrigger: string;
  invalidation: string;
  suggestedNotionalUsd: number | null;
  signal: {
    setupId: string;
    side: 'LONG' | 'SHORT';
    stopLossPct: number;
    takeProfitPct: number;
    entryExplanation: string;
    invalidation: string;
  } | null;
}

export function GrokArenaPanel() {
  const [config, setConfig] = useState<GrokArenaConfig | null>(null);
  const [matrix, setMatrix] = useState<MethodologyEntry[]>([]);
  const [auditLog, setAuditLog] = useState<Array<{ timestamp: string; summary: string }>>([]);
  const [sync, setSync] = useState<ArenaSync | null>(null);
  const [report, setReport] = useState<ArenaBacktestReport | null>(null);
  const [components, setComponents] = useState<ArenaComponentRow[]>([]);
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>([]);
  const [symbol, setSymbol] = useState('BTCUSDT');
  const [interval, setInterval] = useState<'1h' | '4h'>('1h');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    void Promise.all([
      fetch('/api/grok/arena/config').then((r) => r.json()),
      fetch('/api/grok/arena/sync').then((r) => r.json()).catch(() => null),
    ]).then(([cfgRes, syncRes]) => {
      if (cfgRes?.config) setConfig(cfgRes.config);
      if (Array.isArray(cfgRes?.matrix)) setMatrix(cfgRes.matrix);
      if (Array.isArray(cfgRes?.auditLog)) setAuditLog(cfgRes.auditLog);
      if (cfgRes?.lastBacktest) setReport(cfgRes.lastBacktest);
      if (syncRes) setSync(syncRes);
    });
  }, []);

  const refreshSync = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/grok/arena/sync?force=1');
      const data = await res.json();
      setSync(data);
      setNotice(data.ok ? `Synced Grok reference data from ${data.source}.` : 'Tradytics Arena reference sync returned no live data (see notice).');
    } finally {
      setBusy(false);
    }
  };

  const saveConfigPatch = async (patch: Partial<GrokArenaConfig>, note?: string) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/grok/arena/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config: patch, note }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save Arena settings');
      setConfig(data.config);
      setAuditLog(data.auditLog || []);
      setNotice('Saved Grok Arena Crypto Adaptation settings.');
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Save failed.');
    } finally {
      setBusy(false);
    }
  };

  const runBacktest = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/grok/arena/backtest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol, interval }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Backtest failed');
      setReport(data.report);
      setNotice(`Grok Arena Crypto replay complete on ${symbol} (${interval}, source: ${data.source}).`);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Backtest failed.');
    } finally {
      setBusy(false);
    }
  };

  const runComponents = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/grok/arena/components', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol, interval }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Benchmark failed');
      setComponents(data.components || []);
      setNotice(`Benchmarked all 10 Grok Arena setups independently on ${symbol} (${interval}).`);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Benchmark failed.');
    } finally {
      setBusy(false);
    }
  };

  const scanWatchlist = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/grok/arena/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ interval }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Watchlist scan failed');
      setWatchlist(data.watchlist || []);
      setNotice(`Scanned ${data.watchlist?.length ?? 0} crypto markets for Arena-style catalysts & setups (${interval}).`);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Watchlist scan failed.');
    } finally {
      setBusy(false);
    }
  };

  if (!config) {
    return <Panel className="p-6 text-[13px] text-[#8b95a5]">Loading Grok Arena Crypto Adaptation…</Panel>;
  }

  return (
    <div className="space-y-5 min-w-0">
      {/* Tradytics Reference Status */}
      <Panel className="p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="text-[13px] font-semibold text-[#eceff4]">Tradytics Arena Reference Feed</h3>
            <StatusBadge
              label={sync?.ok ? `CONNECTED (${sync.source})` : sync?.source === 'error' ? 'ERROR' : 'UNCONFIGURED'}
              tone={sync?.ok ? 'positive' : sync?.source === 'error' ? 'negative' : 'warning'}
            />
            <a
              href="https://tradytics.com/arena/grok"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-[11px] text-[#58a6ff] hover:underline"
            >
              tradytics.com/arena/grok <ExternalLink className="w-3 h-3" />
            </a>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => void refreshSync()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.08] text-[12px] text-[#eceff4] disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
            Sync Reference
          </button>
        </div>
        <p className="text-[11px] text-[#8b95a5]">
          {sync?.marketWarning ||
            'Tradytics Arena tracks Grok trading simulated US stocks intraday (not cryptocurrency). Observations are used solely as methodology research for this crypto adaptation.'}
        </p>
        {sync?.error && <p className="text-[11px] text-[#fbbf24]">{sync.error}</p>}
        {sync?.ok && sync.modelSummary && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-2 border-t border-white/[0.06] text-[11px] font-mono">
            <div>
              <span className="text-[#5f6878] block">Arena Equity (US Stocks)</span>
              <span className="text-[#eceff4]">{sync.modelSummary.equityUsd !== null ? fmtUsdPlain(sync.modelSummary.equityUsd, 2) : '—'}</span>
            </div>
            <div>
              <span className="text-[#5f6878] block">Return</span>
              <span className="text-[#eceff4]">{sync.modelSummary.returnPct !== null ? `${sync.modelSummary.returnPct.toFixed(2)}%` : '—'}</span>
            </div>
            <div>
              <span className="text-[#5f6878] block">Win Rate</span>
              <span className="text-[#eceff4]">{sync.modelSummary.winRatePct !== null ? `${sync.modelSummary.winRatePct.toFixed(1)}%` : '—'}</span>
            </div>
            <div>
              <span className="text-[#5f6878] block">Trades Synced</span>
              <span className="text-[#eceff4]">{sync.trades.length}</span>
            </div>
          </div>
        )}
      </Panel>

      {/* Replay Controls */}
      <Panel className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 text-[12px]">
          <StatusBadge label={`MODE: ${config.executionMode}`} tone={config.executionMode === 'PAPER' ? 'info' : 'warning'} />
          <select
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
            className="bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 text-[12px] font-mono text-[#eceff4]"
          >
            {['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'].map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <select
            value={interval}
            onChange={(e) => setInterval(e.target.value as '1h' | '4h')}
            className="bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 text-[12px] font-mono text-[#eceff4]"
          >
            <option value="1h">1h</option>
            <option value="4h">4h</option>
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void scanWatchlist()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.08] text-[12px] text-[#eceff4] disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
            Scan Watchlist
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void runComponents()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.08] text-[12px] text-[#eceff4] disabled:opacity-50"
          >
            Benchmark 10 Setups
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void runBacktest()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#2563eb] hover:bg-[#3b82f6] text-[12px] font-medium text-white disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            Run Arena Crypto Replay
          </button>
        </div>
      </Panel>

      {notice && (
        <div className="px-4 py-2 rounded-lg border border-[#58a6ff]/30 bg-[#58a6ff]/10 text-[12px] text-[#bfdbfe]">
          {notice}
        </div>
      )}

      {report && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
            <KpiCard
              label="Net P&L (Overall)"
              value={fmtUsdSigned(report.overall.netPnlUsd, 2)}
              delta={`${report.overall.returnPct >= 0 ? '+' : ''}${report.overall.returnPct.toFixed(2)}%`}
              tone={report.overall.netPnlUsd > 0 ? 'positive' : report.overall.netPnlUsd < 0 ? 'negative' : 'neutral'}
              meta={`${report.symbol} · ${report.interval}`}
            />
            <KpiCard
              label="Holdout OOS P&L"
              value={fmtUsdSigned(report.splits.holdout.netPnlUsd, 2)}
              tone={report.splits.holdout.netPnlUsd > 0 ? 'positive' : report.splits.holdout.netPnlUsd < 0 ? 'negative' : 'neutral'}
              meta={`${report.splits.holdout.trades} trades`}
            />
            <KpiCard
              label="Win Rate / PF"
              value={`${report.overall.winRatePct.toFixed(1)}%`}
              meta={`PF ${report.overall.profitFactor !== null ? report.overall.profitFactor.toFixed(2) : '∞'}`}
            />
            <KpiCard
              label="Expectancy / Trade"
              value={fmtUsdSigned(report.overall.expectancyUsd, 2)}
              meta={`Avg R:R ${report.overall.avgRewardRisk !== null ? report.overall.avgRewardRisk.toFixed(2) : '—'}`}
            />
            <KpiCard
              label="Max Drawdown"
              value={`${report.overall.maxDrawdownPct.toFixed(2)}%`}
              meta={`Costs ${fmtUsdPlain(report.overall.totalCostsUsd, 2)}`}
            />
            <KpiCard
              label="Sharpe / Sortino"
              value={`${report.overall.sharpeRatio.toFixed(2)}`}
              meta={`Sortino ${report.overall.sortinoRatio.toFixed(2)}`}
            />
          </div>

          <Panel className="p-4 sm:p-5">
            <EquityLineChart points={report.equityCurve} startingCapital={report.startingCapitalUsd} height={210} />
          </Panel>
        </>
      )}

      {components.length > 0 && (
        <Panel className="overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.08]">
            <h3 className="text-[13px] font-semibold text-[#eceff4]">10-Setup Independent Benchmark ({symbol} · {interval})</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="border-b border-white/[0.06] text-[11px] text-[#5f6878] text-left">
                  <th className="py-2 px-4">Setup</th>
                  <th className="py-2 px-3">Confidence</th>
                  <th className="py-2 px-3 text-right">Trades</th>
                  <th className="py-2 px-3 text-right">Win%</th>
                  <th className="py-2 px-3 text-right">PF</th>
                  <th className="py-2 px-3 text-right">Max DD</th>
                  <th className="py-2 px-3 text-right">Overall</th>
                  <th className="py-2 px-4 text-right">Holdout OOS</th>
                </tr>
              </thead>
              <tbody>
                {components.map((row) => (
                  <tr key={row.setupId} className="border-b border-white/[0.04]">
                    <td className="py-2 px-4 font-medium text-[#eceff4]">{row.name}</td>
                    <td className="py-2 px-3 text-[11px] text-[#8b95a5]">{row.confidence}</td>
                    <td className="py-2 px-3 font-mono text-right">{row.overall.trades}</td>
                    <td className="py-2 px-3 font-mono text-right">{row.overall.winRatePct.toFixed(1)}%</td>
                    <td className="py-2 px-3 font-mono text-right">{row.overall.profitFactor !== null ? row.overall.profitFactor.toFixed(2) : '∞'}</td>
                    <td className="py-2 px-3 font-mono text-right">{row.overall.maxDrawdownPct.toFixed(2)}%</td>
                    <td className={`py-2 px-3 font-mono text-right ${row.overall.netPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}`}>
                      {fmtUsdSigned(row.overall.netPnlUsd, 2)}
                    </td>
                    <td className={`py-2 px-4 font-mono text-right ${row.holdout.netPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}`}>
                      {fmtUsdSigned(row.holdout.netPnlUsd, 2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {watchlist.length > 0 && (
        <Panel className="overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.08]">
            <h3 className="text-[13px] font-semibold text-[#eceff4]">Catalyst-Driven Crypto Watchlist ({interval})</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="border-b border-white/[0.06] text-[11px] text-[#5f6878] text-left">
                  <th className="py-2 px-4">Pair</th>
                  <th className="py-2 px-3">Bias</th>
                  <th className="py-2 px-3 text-right">Score</th>
                  <th className="py-2 px-3 text-right">RVOL</th>
                  <th className="py-2 px-3 text-right">vs VWAP</th>
                  <th className="py-2 px-3 text-right">24h Low / High</th>
                  <th className="py-2 px-4">Active Trigger &amp; Invalidation</th>
                </tr>
              </thead>
              <tbody>
                {watchlist.map((row) => (
                  <tr key={row.symbol} className="border-b border-white/[0.04] align-top">
                    <td className="py-2.5 px-4 font-mono">
                      <span className="font-semibold text-[#eceff4] block">{row.symbol}</span>
                      <span className="text-[10px] text-[#5f6878]">{fmtUsdPlain(row.lastClose, 2)} · BTC {row.btcBias}</span>
                    </td>
                    <td className="py-2.5 px-3">
                      <StatusBadge
                        label={row.bias}
                        tone={row.bias === 'LONG' ? 'positive' : row.bias === 'SHORT' ? 'negative' : row.bias === 'TWO_WAY' ? 'warning' : 'neutral'}
                      />
                    </td>
                    <td className="py-2.5 px-3 font-mono text-right text-[#eceff4]">{row.catalystScore}</td>
                    <td className="py-2.5 px-3 font-mono text-right text-[#8b95a5]">{row.relVol.toFixed(2)}x</td>
                    <td className={`py-2.5 px-3 font-mono text-right ${(row.distanceFromVwapPct ?? 0) >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}`}>
                      {row.distanceFromVwapPct !== null ? `${row.distanceFromVwapPct >= 0 ? '+' : ''}${row.distanceFromVwapPct.toFixed(2)}%` : '—'}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-right text-[11px] text-[#8b95a5]">
                      {row.priorLow24 !== null && row.priorHigh24 !== null
                        ? `${fmtUsdPlain(row.priorLow24, 2)} / ${fmtUsdPlain(row.priorHigh24, 2)}`
                        : '—'}
                    </td>
                    <td className="py-2.5 px-4 text-[11px] max-w-md">
                      {row.signal ? (
                        <>
                          <span className={`font-mono font-semibold ${row.signal.side === 'LONG' ? 'text-[#34d399]' : 'text-[#f87171]'}`}>
                            {row.signal.side} · {row.signal.setupId}
                          </span>
                          <span className="text-[#8b95a5] block">{row.signal.entryExplanation}</span>
                          <span className="text-[#5f6878] block">Invalidation: {row.signal.invalidation}{row.suggestedNotionalUsd ? ` · Size $${row.suggestedNotionalUsd.toFixed(0)}` : ''}</span>
                        </>
                      ) : (
                        <>
                          <span className="text-[#8b95a5] block">No active trigger · {row.regime}</span>
                          <span className="text-[#5f6878] block">Invalidation: {row.invalidation}</span>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      {/* Editable Arena Settings */}
      <Collapsible
        title="Grok Arena Crypto Adaptation Settings"
        subtitle="10 independent setup toggles, VWAP/volume/BTC filters, execution mode, and 0.5% risk defaults"
        badge={<ShieldCheck className="w-3.5 h-3.5 text-[#34d399]" />}
      >
        <div className="p-4 sm:p-5 space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px]">
            <label className="space-y-1">
              <span className="text-[11px] text-[#8b95a5]">Execution Mode</span>
              <select
                value={config.executionMode}
                onChange={(e) => void saveConfigPatch({ executionMode: e.target.value as 'ANALYSIS' | 'PAPER' }, `Switched Grok mode to ${e.target.value}`)}
                className="w-full bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 text-[12px] text-[#eceff4]"
              >
                <option value="ANALYSIS">ANALYSIS (Signals Only)</option>
                <option value="PAPER">PAPER (Simulated)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-[#8b95a5]">Risk / Trade (%)</span>
              <input
                type="number"
                step="0.1"
                value={config.riskPerTradePct}
                onChange={(e) => setConfig({ ...config, riskPerTradePct: Number(e.target.value) })}
                className="w-full bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 text-[12px] font-mono text-[#eceff4]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-[#8b95a5]">Daily Loss Cap (%)</span>
              <input
                type="number"
                step="0.1"
                value={config.dailyLossLimitPct}
                onChange={(e) => setConfig({ ...config, dailyLossLimitPct: Number(e.target.value) })}
                className="w-full bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 text-[12px] font-mono text-[#eceff4]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-[#8b95a5]">Max Leverage (x)</span>
              <input
                type="number"
                step="0.5"
                value={config.maxLeverage}
                onChange={(e) => setConfig({ ...config, maxLeverage: Number(e.target.value) })}
                className="w-full bg-[#141921] border border-white/[0.1] rounded-md px-2.5 py-1.5 text-[12px] font-mono text-[#eceff4]"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {matrix.map((m) => (
              <label
                key={m.setupId}
                className="flex items-start gap-2.5 p-2.5 rounded-md border border-white/[0.08] bg-[#141921] cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={Boolean(config.enabledSetups[m.setupId])}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      enabledSetups: { ...config.enabledSetups, [m.setupId]: e.target.checked },
                    })
                  }
                  className="mt-0.5 accent-[#2563eb]"
                />
                <div className="text-[11px] min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-[#eceff4]">{m.name}</span>
                    <span className="font-mono text-[10px] text-[#8b95a5]">{m.confidence}</span>
                  </div>
                  <p className="text-[#8b95a5] mt-0.5">{m.cryptoTranslation}</p>
                </div>
              </label>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-white/[0.06]">
            <div className="flex flex-wrap gap-4 text-[12px] text-[#8b95a5]">
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" checked={config.allowLong} onChange={(e) => setConfig({ ...config, allowLong: e.target.checked })} />
                Allow Long
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" checked={config.allowShort} onChange={(e) => setConfig({ ...config, allowShort: e.target.checked })} />
                Allow Short
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" checked={config.vwapConfirmation} onChange={(e) => setConfig({ ...config, vwapConfirmation: e.target.checked })} />
                VWAP Gate
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" checked={config.volumeConfirmation} onChange={(e) => setConfig({ ...config, volumeConfirmation: e.target.checked })} />
                Volume Gate
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" checked={config.btcContextFilter} onChange={(e) => setConfig({ ...config, btcContextFilter: e.target.checked })} />
                BTC Context
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" checked={config.partialExitEnabled} onChange={(e) => setConfig({ ...config, partialExitEnabled: e.target.checked })} />
                Partial Exits
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" checked={config.trailingStopEnabled} onChange={(e) => setConfig({ ...config, trailingStopEnabled: e.target.checked })} />
                Trailing Stop
              </label>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void saveConfigPatch(config, 'Saved Grok Arena Crypto Adaptation settings')}
              className="px-3.5 py-1.5 rounded-md bg-[#2563eb] hover:bg-[#3b82f6] text-[12px] font-medium text-white disabled:opacity-50"
            >
              Save Arena Settings
            </button>
          </div>

          {auditLog.length > 0 && (
            <div className="pt-2 border-t border-white/[0.06] text-[11px] text-[#5f6878] space-y-1">
              <span className="font-medium text-[#8b95a5]">Recent config audit log</span>
              {auditLog.slice(0, 4).map((a, i) => (
                <div key={i}>{new Date(a.timestamp).toLocaleString()} — {a.summary}</div>
              ))}
            </div>
          )}
        </div>
      </Collapsible>

      {matrix.length === 0 && (
        <EmptyState title="No methodology matrix loaded" description="Refresh to inspect observable Arena translations." />
      )}
    </div>
  );
}
