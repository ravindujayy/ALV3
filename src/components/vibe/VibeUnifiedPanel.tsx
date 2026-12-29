import { useEffect, useState } from 'react';
import { Play, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  Collapsible,
  EmptyState,
  KpiCard,
  Panel,
  StatusBadge,
  fmtUsdPlain,
  fmtUsdSigned,
} from '../ui';
import { EquityLineChart } from './VibeCharts';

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

interface VibeUnifiedConfig {
  executionMode: 'ANALYSIS' | 'PAPER' | 'LIVE';
  symbols: string[];
  interval: '15m' | '1h' | '4h' | '1d';
  enabledSetups: Record<string, boolean>;
  allowLong: boolean;
  allowShort: boolean;
  regimeFilterEnabled: boolean;
  btcContextFilterEnabled: boolean;
  riskPerTradePct: number;
  dailyLossLimitPct: number;
  maxDrawdownPct: number;
  maxOpenPositions: number;
  maxLeverage: number;
  atrStopMultiplier: number;
  rewardRiskTarget: number;
  partialExitEnabled: boolean;
  trailingStopEnabled: boolean;
}

interface SetupSpec {
  id: string;
  name: string;
  family: string;
  sourceInspiration: string;
  summary: string;
}

interface RepoEntry {
  repo: string;
  url: string;
  license: string;
  compatibility: string;
  reusableComponents: string[];
  integrationNote: string;
}

interface BacktestReport {
  symbol: string;
  interval: string;
  candleCount: number;
  startingCapitalUsd: number;
  splits: {
    train: TradeStats & { bars: number };
    validation: TradeStats & { bars: number };
    holdout: TradeStats & { bars: number };
  };
  overall: TradeStats;
  walkForward: Array<{
    window: number;
    startIso: string;
    endIso: string;
    trades: number;
    winRatePct: number;
    netPnlUsd: number;
    profitFactor: number | null;
    maxDrawdownPct: number;
  }>;
  bySetup: Record<string, { trades: number; winRatePct: number; netPnlUsd: number; expectancyUsd: number }>;
  byRegime: Record<string, { trades: number; winRatePct: number; netPnlUsd: number; expectancyUsd: number }>;
  equityCurve: Array<{ timestamp: number; equityUsd: number; drawdownPct: number }>;
}

interface ComponentRow {
  setupId: string;
  name: string;
  family: string;
  overall: TradeStats;
  holdout: TradeStats;
}

interface ScanRow {
  symbol: string;
  source: string;
  lastClose: number;
  regime: string;
  btcBias: string;
  signal: {
    setupId: string;
    side: 'LONG' | 'SHORT';
    stopLossPct: number;
    takeProfitPct: number;
    entryReason: string;
    invalidation: string;
  } | null;
}

export function VibeUnifiedPanel() {
  const [config, setConfig] = useState<VibeUnifiedConfig | null>(null);
  const [setups, setSetups] = useState<SetupSpec[]>([]);
  const [repos, setRepos] = useState<RepoEntry[]>([]);
  const [auditLog, setAuditLog] = useState<Array<{ timestamp: string; summary: string }>>([]);
  const [report, setReport] = useState<BacktestReport | null>(null);
  const [components, setComponents] = useState<ComponentRow[]>([]);
  const [scanRows, setScanRows] = useState<ScanRow[]>([]);
  const [symbol, setSymbol] = useState('BTCUSDT');
  const [interval, setInterval] = useState<'1h' | '4h'>('1h');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    void Promise.all([
      fetch('/api/vibe/unified/config').then((r) => r.json()),
      fetch('/api/vibe/research/repos').then((r) => r.json()),
    ])
      .then(([cfgRes, repoRes]) => {
        if (cfgRes?.config) setConfig(cfgRes.config);
        if (Array.isArray(cfgRes?.setups)) setSetups(cfgRes.setups);
        if (Array.isArray(cfgRes?.auditLog)) setAuditLog(cfgRes.auditLog);
        if (cfgRes?.lastBacktest) setReport(cfgRes.lastBacktest);
        if (Array.isArray(repoRes?.repos)) setRepos(repoRes.repos);
      })
      .catch(() => {
        setNotice('Could not load Vibe Unified configuration.');
      });
  }, []);

  const saveConfigPatch = async (patch: Partial<VibeUnifiedConfig>, note?: string) => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/vibe/unified/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ config: patch, note }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save config');
      setConfig(data.config);
      setAuditLog(data.auditLog || []);
      setNotice('Saved Vibe Unified settings.');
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
      const res = await fetch('/api/vibe/unified/backtest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol, interval }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Backtest failed');
      setReport(data.report);
      setNotice(`Unified replay complete on ${symbol} (${interval}, source: ${data.source}).`);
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
      const res = await fetch('/api/vibe/unified/components', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbol, interval }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Benchmark failed');
      setComponents(data.components || []);
      setNotice(`Evaluated all 6 setups independently on ${symbol} (${interval}).`);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Benchmark failed.');
    } finally {
      setBusy(false);
    }
  };

  const runScan = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/vibe/unified/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ interval }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Scan failed');
      setScanRows(data.signals || []);
      setNotice(`Scanned ${data.signals?.length ?? 0} crypto markets (${interval}).`);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Scan failed.');
    } finally {
      setBusy(false);
    }
  };

  if (!config) {
    return <Panel className="p-6 text-[13px] text-[#8b95a5]">Loading Vibe Unified Strategy engine…</Panel>;
  }

  return (
    <div className="space-y-5 min-w-0">
      {/* Control Bar */}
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
            onClick={() => void runScan()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.08] text-[12px] text-[#eceff4] disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
            Scan Regimes
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void runComponents()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-white/[0.1] bg-white/[0.04] hover:bg-white/[0.08] text-[12px] text-[#eceff4] disabled:opacity-50"
          >
            Benchmark 6 Setups
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void runBacktest()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#2563eb] hover:bg-[#3b82f6] text-[12px] font-medium text-white disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            Run Unified Replay
          </button>
        </div>
      </Panel>

      {notice && (
        <div className="px-4 py-2 rounded-lg border border-[#58a6ff]/30 bg-[#58a6ff]/10 text-[12px] text-[#bfdbfe]">
          {notice}
        </div>
      )}

      {/* Latest Report KPIs */}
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
              meta={`Max loss streak ${report.overall.maxConsecutiveLosses}`}
            />
            <KpiCard
              label="Sharpe / Sortino"
              value={`${report.overall.sharpeRatio.toFixed(2)}`}
              meta={`Sortino ${report.overall.sortinoRatio.toFixed(2)}`}
            />
          </div>

          <Panel className="p-4 sm:p-5 space-y-2">
            <div className="flex items-center justify-between text-[12px]">
              <h3 className="font-semibold text-[#eceff4]">Unified Strategy Equity Curve</h3>
              <span className="font-mono text-[#8b95a5]">
                Risk {config.riskPerTradePct}%/trade · Costs {fmtUsdPlain(report.overall.totalCostsUsd, 2)}
              </span>
            </div>
            <EquityLineChart points={report.equityCurve} startingCapital={report.startingCapitalUsd} height={210} />
          </Panel>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Panel className="p-4 space-y-2.5">
              <h3 className="text-[13px] font-semibold text-[#eceff4]">Walk-Forward Windows (4-Fold)</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-[11px] font-mono">
                  <thead>
                    <tr className="border-b border-white/[0.06] text-[#5f6878] text-left">
                      <th className="py-1.5">Window</th>
                      <th className="py-1.5">Range</th>
                      <th className="py-1.5 text-right">Trades</th>
                      <th className="py-1.5 text-right">Win%</th>
                      <th className="py-1.5 text-right">Net P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.walkForward.map((w) => (
                      <tr key={w.window} className="border-b border-white/[0.04]">
                        <td className="py-1.5 text-[#eceff4]">WF-{w.window}</td>
                        <td className="py-1.5 text-[#8b95a5]">{w.startIso} → {w.endIso}</td>
                        <td className="py-1.5 text-right text-[#eceff4]">{w.trades}</td>
                        <td className="py-1.5 text-right text-[#8b95a5]">{w.winRatePct.toFixed(1)}%</td>
                        <td className={`py-1.5 text-right ${w.netPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}`}>
                          {fmtUsdSigned(w.netPnlUsd, 2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>

            <Panel className="p-4 space-y-2.5">
              <h3 className="text-[13px] font-semibold text-[#eceff4]">Performance by Regime</h3>
              <div className="divide-y divide-white/[0.04] text-[11px] font-mono">
                {Object.entries(report.byRegime).map(([reg, st]) => (
                  <div key={reg} className="py-1.5 flex items-center justify-between">
                    <span className="text-[#eceff4]">{reg}</span>
                    <span className="text-[#8b95a5]">{st.trades}t · {st.winRatePct}%</span>
                    <span className={st.netPnlUsd >= 0 ? 'text-[#34d399]' : 'text-[#f87171]'}>
                      {fmtUsdSigned(st.netPnlUsd, 2)}
                    </span>
                  </div>
                ))}
              </div>
            </Panel>
          </div>
        </>
      )}

      {/* Independent Component Benchmark */}
      {components.length > 0 && (
        <Panel className="overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.08]">
            <h3 className="text-[13px] font-semibold text-[#eceff4]">Independent 6-Setup Benchmark ({symbol} · {interval})</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-[12px]">
              <thead>
                <tr className="border-b border-white/[0.06] text-[11px] text-[#5f6878] text-left">
                  <th className="py-2 px-4">Setup</th>
                  <th className="py-2 px-3">Family</th>
                  <th className="py-2 px-3 text-right">Trades</th>
                  <th className="py-2 px-3 text-right">Win%</th>
                  <th className="py-2 px-3 text-right">PF</th>
                  <th className="py-2 px-3 text-right">Max DD</th>
                  <th className="py-2 px-3 text-right">Overall P&amp;L</th>
                  <th className="py-2 px-4 text-right">Holdout OOS</th>
                </tr>
              </thead>
              <tbody>
                {components.map((row) => (
                  <tr key={row.setupId} className="border-b border-white/[0.04]">
                    <td className="py-2 px-4 font-medium text-[#eceff4]">{row.name}</td>
                    <td className="py-2 px-3 text-[11px] text-[#8b95a5]">{row.family}</td>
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

      {/* Live Regime Scanner */}
      {scanRows.length > 0 && (
        <Panel className="overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.08]">
            <h3 className="text-[13px] font-semibold text-[#eceff4]">Active Market Regime &amp; Signal Scanner</h3>
          </div>
          <div className="divide-y divide-white/[0.04]">
            {scanRows.map((row) => (
              <div key={row.symbol} className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-[12px]">
                <div className="flex items-center gap-3">
                  <span className="font-mono font-semibold text-[#eceff4]">{row.symbol}</span>
                  <span className="font-mono text-[#8b95a5]">{fmtUsdPlain(row.lastClose, 2)}</span>
                  <StatusBadge label={row.regime} tone={row.regime.includes('BULL') ? 'positive' : row.regime.includes('BEAR') ? 'negative' : 'neutral'} />
                  <span className="text-[11px] text-[#5f6878]">BTC: {row.btcBias}</span>
                </div>
                {row.signal ? (
                  <div className="text-right text-[11px] max-w-md">
                    <span className={`font-mono font-semibold ${row.signal.side === 'LONG' ? 'text-[#34d399]' : 'text-[#f87171]'}`}>
                      {row.signal.side} · {row.signal.setupId} · SL {row.signal.stopLossPct.toFixed(2)}% / TP {row.signal.takeProfitPct.toFixed(2)}%
                    </span>
                    <span className="text-[#8b95a5] block">{row.signal.entryReason}</span>
                    <span className="text-[#5f6878] block">Invalidation: {row.signal.invalidation}</span>
                  </div>
                ) : (
                  <span className="text-[11px] text-[#5f6878]">No-trade (awaiting regime/confirmation)</span>
                )}
              </div>
            ))}
          </div>
        </Panel>
      )}

      {/* Editable Strategy Settings */}
      <Collapsible
        title="Vibe Unified Strategy Settings"
        subtitle="Execution mode, 6-component toggles, regime/BTC filters, and independent risk limits (0.5% risk/trade default)"
        badge={<ShieldCheck className="w-3.5 h-3.5 text-[#34d399]" />}
      >
        <div className="p-4 sm:p-5 space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px]">
            <label className="space-y-1">
              <span className="text-[11px] text-[#8b95a5]">Execution Mode</span>
              <select
                value={config.executionMode}
                onChange={(e) => void saveConfigPatch({ executionMode: e.target.value as 'ANALYSIS' | 'PAPER' }, `Switched Vibe mode to ${e.target.value}`)}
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

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {setups.map((s) => {
              const checked = Boolean(config.enabledSetups[s.id]);
              return (
                <label
                  key={s.id}
                  className="flex items-start gap-2.5 p-2.5 rounded-md border border-white/[0.08] bg-[#141921] cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        enabledSetups: { ...config.enabledSetups, [s.id]: e.target.checked },
                      })
                    }
                    className="mt-0.5 accent-[#2563eb]"
                  />
                  <div className="text-[11px]">
                    <span className="font-semibold text-[#eceff4] block">{s.name}</span>
                    <span className="text-[#8b95a5]">{s.summary}</span>
                  </div>
                </label>
              );
            })}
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
                <input type="checkbox" checked={config.regimeFilterEnabled} onChange={(e) => setConfig({ ...config, regimeFilterEnabled: e.target.checked })} />
                Regime Filter
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" checked={config.btcContextFilterEnabled} onChange={(e) => setConfig({ ...config, btcContextFilterEnabled: e.target.checked })} />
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
              onClick={() => void saveConfigPatch(config, 'Saved Vibe Unified strategy settings')}
              className="px-3.5 py-1.5 rounded-md bg-[#2563eb] hover:bg-[#3b82f6] text-[12px] font-medium text-white disabled:opacity-50"
            >
              Save Strategy Settings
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

      {/* Repository Research & License Audit */}
      <Collapsible
        title="Repository Research & License Matrix"
        subtitle="Audit of all 9 supplied GitHub repositories plus Vibe-Trading, TradingAgents, and AutoHedge"
      >
        {repos.length === 0 ? (
          <EmptyState title="No repository research loaded" description="Refresh to inspect license & integration compatibility notes." />
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {repos.map((r) => (
              <div key={r.repo} className="p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-2 text-[12px]">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-[#eceff4]">{r.repo}</span>
                    <StatusBadge
                      label={r.license}
                      tone={r.license.includes('MIT') || r.license.includes('BSD') || r.license.includes('Apache') ? 'positive' : 'warning'}
                    />
                  </div>
                  <p className="text-[#8b95a5] text-[11px]">{r.integrationNote}</p>
                </div>
                <span className="text-[11px] font-mono text-[#58a6ff] shrink-0">{r.compatibility}</span>
              </div>
            ))}
          </div>
        )}
      </Collapsible>
    </div>
  );
}
