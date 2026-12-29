import { useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { MarketInterval } from '../../aiTypes';
import {
  addVibeSymbol,
  fetchVibeStatus,
  removeVibeSymbol,
  setVibeIntervalMs,
  toggleVibeAlphaRule,
  updateVibePaperRisk,
  type VibePaperRiskConfig,
  type VibePaperState,
  type VibeRepoStatus,
} from '../../services/vibeClient';
import { Panel } from '../ui';

const TIMEFRAMES: MarketInterval[] = ['1m', '5m', '15m', '1h', '4h', '1d'];

export function VibeSettingsSection({
  vibeState,
  vibeStatus,
  onUpdateVibeState,
  onUpdateVibeStatus,
}: {
  vibeState: VibePaperState | null;
  vibeStatus: VibeRepoStatus | null;
  onUpdateVibeState: (next: VibePaperState) => void;
  onUpdateVibeStatus: (next: VibeRepoStatus) => void;
}) {
  const [form, setForm] = useState<VibePaperRiskConfig | null>(null);
  const [scanSec, setScanSec] = useState(60);
  const [newSym, setNewSym] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (vibeState) {
      setForm({ ...vibeState.risk });
      setScanSec(Math.round(vibeState.intervalMs / 1000));
    }
  }, [vibeState]);

  const handleSave = async () => {
    if (!form) return;
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const r1 = await updateVibePaperRisk(form);
      const r2 = await setVibeIntervalMs(Math.max(15, scanSec) * 1000);
      onUpdateVibeState(r2.state ?? r1.state);
      setMsg('PAPER configuration saved.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleAddSymbol = async () => {
    if (!newSym.trim()) return;
    setErr(null);
    try {
      const res = await addVibeSymbol(newSym.trim().toUpperCase());
      onUpdateVibeState(res.state);
      setNewSym('');
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const handleRemoveSymbol = async (sym: string) => {
    setErr(null);
    try {
      const res = await removeVibeSymbol(sym);
      onUpdateVibeState(res.state);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const setNum = (key: keyof VibePaperRiskConfig, val: string) => {
    setForm((prev) => (prev ? { ...prev, [key]: Number(val) } : prev));
  };

  return (
    <div className="space-y-5">
      {err && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">{err}</div>
      )}
      {msg && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
          {msg}
        </div>
      )}

      {form && (
        <Panel className="p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">PAPER Risk &amp; Execution Parameters</h3>
              <p className="text-xs text-slate-400">
                Applies strictly to simulated Vibe-Trading PAPER account (vibe-paper-default). LIVE remains isolated.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={busy}
              className="px-4 py-2 rounded-lg bg-[#1d4ed8] hover:bg-[#2563eb] disabled:opacity-50 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0"
            >
              {busy ? 'Saving…' : 'Save Settings'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <label className="space-y-1">
              <span className="text-slate-400">Starting Capital (USD)</span>
              <input
                type="number"
                value={form.startingCapitalUsd}
                onChange={(e) => setNum('startingCapitalUsd', e.target.value)}
                className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-3 py-2 font-mono tabular-nums text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Default Timeframe</span>
              <select
                value={form.defaultTimeframe ?? '1h'}
                onChange={(e) => setForm({ ...form, defaultTimeframe: e.target.value as MarketInterval })}
                className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-3 py-2 font-mono text-slate-100"
              >
                {TIMEFRAMES.map((tf) => (
                  <option key={tf} value={tf}>
                    {tf}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Scan Interval (seconds)</span>
              <input
                type="number"
                min={15}
                max={3600}
                value={scanSec}
                onChange={(e) => setScanSec(Number(e.target.value) || 60)}
                className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-3 py-2 font-mono tabular-nums text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Risk Per Trade (%)</span>
              <input
                type="number"
                step="0.1"
                value={form.riskPerTradePct ?? 1}
                onChange={(e) => setNum('riskPerTradePct', e.target.value)}
                className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-3 py-2 font-mono tabular-nums text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Max Position Size (%)</span>
              <input
                type="number"
                value={form.maxPositionPct}
                onChange={(e) => setNum('maxPositionPct', e.target.value)}
                className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-3 py-2 font-mono tabular-nums text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Max Total Exposure (%)</span>
              <input
                type="number"
                value={form.maxTotalExposurePct}
                onChange={(e) => setNum('maxTotalExposurePct', e.target.value)}
                className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-3 py-2 font-mono tabular-nums text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Max Daily Loss Limit (%)</span>
              <input
                type="number"
                step="0.5"
                value={form.maxDailyLossPct}
                onChange={(e) => setNum('maxDailyLossPct', e.target.value)}
                className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-3 py-2 font-mono tabular-nums text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Max Drawdown Limit (%)</span>
              <input
                type="number"
                value={form.maxDrawdownPct}
                onChange={(e) => setNum('maxDrawdownPct', e.target.value)}
                className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-3 py-2 font-mono tabular-nums text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Max Simultaneous Positions</span>
              <input
                type="number"
                value={form.maxSimultaneousPositions}
                onChange={(e) => setNum('maxSimultaneousPositions', e.target.value)}
                className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-3 py-2 font-mono tabular-nums text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Taker Fee (bps)</span>
              <input
                type="number"
                step="0.5"
                value={form.takerFeeBps}
                onChange={(e) => setNum('takerFeeBps', e.target.value)}
                className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-3 py-2 font-mono tabular-nums text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Maker Fee (bps)</span>
              <input
                type="number"
                step="0.5"
                value={form.makerFeeBps}
                onChange={(e) => setNum('makerFeeBps', e.target.value)}
                className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-3 py-2 font-mono tabular-nums text-slate-100"
              />
            </label>
            <label className="space-y-1">
              <span className="text-slate-400">Slippage / Spread / Funding (bps)</span>
              <div className="grid grid-cols-3 gap-1.5">
                <input
                  type="number"
                  step="0.5"
                  value={form.slippageBps}
                  onChange={(e) => setNum('slippageBps', e.target.value)}
                  title="Slippage bps"
                  className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-2 py-2 font-mono tabular-nums text-slate-100"
                />
                <input
                  type="number"
                  step="0.5"
                  value={form.spreadBps}
                  onChange={(e) => setNum('spreadBps', e.target.value)}
                  title="Spread bps"
                  className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-2 py-2 font-mono tabular-nums text-slate-100"
                />
                <input
                  type="number"
                  step="0.5"
                  value={form.fundingRate8hBps}
                  onChange={(e) => setNum('fundingRate8hBps', e.target.value)}
                  title="8h funding bps"
                  className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-2 py-2 font-mono tabular-nums text-slate-100"
                />
              </div>
            </label>
          </div>
        </Panel>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel className="p-5 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">Tracked Markets</h3>
            <p className="text-xs text-slate-400">Used by Regime Analysis, Portfolio Optimizer, and quick order entry.</p>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={newSym}
              onChange={(e) => setNewSym(e.target.value.toUpperCase())}
              placeholder="e.g. AVAXUSDT"
              className="flex-1 bg-[#090e1a] border border-slate-800/80 rounded-lg px-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-500"
            />
            <button
              type="button"
              onClick={() => void handleAddSymbol()}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-slate-700/80 bg-[#141f35] hover:bg-[#1a2946] text-xs font-medium text-slate-100 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Add Market
            </button>
          </div>
          <div className="divide-y divide-slate-800/70">
            {(vibeState?.symbols ?? []).map((sym) => (
              <div key={sym} className="py-2 flex items-center justify-between text-xs">
                <span className="font-mono text-slate-200">{sym}</span>
                <button
                  type="button"
                  onClick={() => void handleRemoveSymbol(sym)}
                  className="text-slate-500 hover:text-rose-300 inline-flex items-center gap-1"
                  aria-label={`Remove ${sym}`}
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  Remove
                </button>
              </div>
            ))}
          </div>
        </Panel>

        <Panel className="p-5 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">Automated Alpha Rules</h3>
            <p className="text-xs text-slate-400">
              Verbatim upstream Alpha Zoo signals evaluated on each PAPER tick when enabled.
            </p>
          </div>
          <div className="divide-y divide-slate-800/70 text-xs">
            {(vibeState?.alphaRules ?? []).map((rule) => (
              <div key={`${rule.alphaId}-${rule.symbol}`} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-mono text-slate-100 truncate">
                    {rule.alphaId} · {rule.symbol} · {rule.interval}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Entry |z| &ge; {rule.zEntryThreshold} · SL {rule.stopLossPct}% · TP {rule.takeProfitPct}%
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    void toggleVibeAlphaRule({
                      alphaId: rule.alphaId,
                      symbol: rule.symbol,
                      interval: rule.interval,
                      enabled: !rule.enabled,
                    }).then((r) => onUpdateVibeState(r.state))
                  }
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    rule.enabled
                      ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {rule.enabled ? 'Enabled' : 'Disabled'}
                </button>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Panel className="p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-100">Python Runtime &amp; Bridge</h3>
            <button
              type="button"
              onClick={() => void fetchVibeStatus(true).then(onUpdateVibeStatus)}
              className="text-xs text-[#afddff] hover:underline whitespace-nowrap shrink-0"
            >
              Recheck
            </button>
          </div>
          <div className="divide-y divide-slate-800/70 text-xs">
            <div className="py-2 flex justify-between gap-2">
              <span className="text-slate-400">Upstream Repo</span>
              <span className="font-mono text-slate-200">
                {vibeStatus ? `v${vibeStatus.version} · ${vibeStatus.totalAlphas} alphas` : '—'}
              </span>
            </div>
            <div className="py-2 flex justify-between gap-2">
              <span className="text-slate-400">Python Version</span>
              <span className="font-mono text-slate-200">{vibeStatus?.runtime.pythonVersion ?? '—'}</span>
            </div>
            <div className="py-2 flex justify-between gap-2">
              <span className="text-slate-400">pip Available</span>
              <span className="font-mono text-slate-200">
                {vibeStatus?.runtime.pipAvailable ? 'Yes' : 'No (stdlib AST bridge active)'}
              </span>
            </div>
            <div className="py-2 flex justify-between gap-2">
              <span className="text-slate-400">FastAPI Server Ready In-Container</span>
              <span className="font-mono text-slate-200">
                {vibeStatus?.runtime.fastApiReady ? 'Yes' : 'No — external Docker required'}
              </span>
            </div>
          </div>
          <p className="text-[11px] text-slate-400 leading-relaxed">
            Missing Python packages in this container:{' '}
            <span className="font-mono text-slate-300">
              {vibeStatus?.runtime.missingPackages.join(', ') || 'None'}
            </span>
          </p>
        </Panel>

        <Panel className="p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-100">External FastAPI Deployment</h3>
          <p className="text-xs text-slate-300 leading-relaxed">
            {vibeStatus?.externalApi.statusMessage ?? 'Checking external FastAPI backend…'}
          </p>
          <p className="text-xs text-slate-400">
            Launch the full official HKUDS/Vibe-Trading FastAPI server (port 8899) with scheduler and auto-settlement:
          </p>
          <pre className="rounded-lg bg-[#090e1a] border border-slate-800/80 p-3 text-[11px] font-mono text-slate-300 overflow-x-auto">
            docker compose -f docker-compose.vibe.yml up --build
          </pre>
          <p className="text-[11px] text-slate-500">
            Set <span className="font-mono text-slate-400">VIBE_TRADING_API_URL=http://vibe-trading:8899</span> on the
            server environment to connect Arb Lab.
          </p>
        </Panel>
      </div>
    </div>
  );
}
