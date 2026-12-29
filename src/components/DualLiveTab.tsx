import { useState } from 'react';
import { AlertOctagon, ShieldAlert, ShieldCheck, ShieldOff } from 'lucide-react';
import {
  armLiveBot,
  checkLiveConnectivity,
  clearEmergencyLiveBot,
  disarmLiveBot,
  emergencyStopLiveBot,
  updateLiveRisk,
  type LiveAllStatus,
  type LiveBotStatus,
  type LiveRiskLimits,
} from '../services/vibeClient';
import { PageHeader, Panel } from './ui';

interface DualLiveTabProps {
  liveStatus: LiveAllStatus | null;
  onUpdateLiveStatus: (next: LiveAllStatus) => void;
}

function LiveBotCard({
  botKey,
  title,
  subtitle,
  status,
  onUpdate,
}: {
  botKey: 'arbitrage' | 'vibe_trading';
  title: string;
  subtitle: string;
  status: LiveBotStatus;
  onUpdate: (next: LiveAllStatus) => void;
}) {
  const [phrase, setPhrase] = useState('');
  const [ack, setAck] = useState(false);
  const [limits, setLimits] = useState<LiveRiskLimits>(status.riskLimits);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<{ live: LiveAllStatus }>, successText: string) => {
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const res = await fn();
      onUpdate(res.live);
      setMsg(successText);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel className="p-5 space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">{title}</h2>
          <p className="text-xs text-slate-400">{subtitle}</p>
        </div>
        <span
          className={`text-[11px] font-mono font-semibold whitespace-nowrap ${
            status.emergencyStopped
              ? 'text-rose-400'
              : status.armed
                ? 'text-amber-300'
                : 'text-slate-400'
          }`}
        >
          {status.connectivityStatus}
        </span>
      </div>

      <div className="divide-y divide-slate-800/70 text-xs">
        <div className="py-2 flex justify-between gap-3">
          <span className="text-slate-400">Account Namespace</span>
          <span className="font-mono text-slate-200">{status.namespace.accountId}</span>
        </div>
        <div className="py-2 flex justify-between gap-3">
          <span className="text-slate-400">Server Env Credentials</span>
          <span className={`font-mono ${status.credentialsConfigured ? 'text-emerald-400' : 'text-amber-300'}`}>
            {status.credentialsConfigured ? 'CONFIGURED' : `MISSING (${status.credentialFieldsMissing.length})`}
          </span>
        </div>
        <div className="py-2 flex justify-between gap-3">
          <span className="text-slate-400">Execution Adapter</span>
          <span className="text-slate-300 text-right">{status.executionAdapterStatus}</span>
        </div>
        <div className="py-2 flex justify-between gap-3">
          <span className="text-slate-400">Real Orders Submitted / Blocked</span>
          <span className="font-mono tabular-nums text-slate-200">
            {status.realOrdersSubmitted} / {status.realOrdersBlocked}
          </span>
        </div>
      </div>

      <p className="text-xs text-slate-300 bg-[#090e1a] border border-slate-800/80 rounded-lg p-3 leading-relaxed">
        {status.connectivityMessage}
      </p>

      {status.credentialFieldsMissing.length > 0 && (
        <p className="text-[11px] text-slate-400">
          Required server environment variables (configure in backend <span className="font-mono text-slate-300">.env</span>, never in frontend):{' '}
          <span className="font-mono text-slate-300">{status.credentialFieldsMissing.join(', ')}</span>
        </p>
      )}

      {/* Hard risk limits */}
      <div className="space-y-2 border-t border-slate-800/80 pt-4">
        <h3 className="text-xs font-semibold text-slate-300">LIVE Hard Risk Limits</h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Max Position ($)</label>
            <input
              type="number"
              value={limits.maxPositionUsd}
              onChange={(e) => setLimits({ ...limits, maxPositionUsd: Number(e.target.value) })}
              className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Max Daily Loss ($)</label>
            <input
              type="number"
              value={limits.maxDailyLossUsd}
              onChange={(e) => setLimits({ ...limits, maxDailyLossUsd: Number(e.target.value) })}
              className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Max Exposure ($)</label>
            <input
              type="number"
              value={limits.maxTotalExposureUsd}
              onChange={(e) => setLimits({ ...limits, maxTotalExposureUsd: Number(e.target.value) })}
              className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-100"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Max Drawdown (%)</label>
            <input
              type="number"
              step={0.5}
              value={limits.maxDrawdownPct}
              onChange={(e) => setLimits({ ...limits, maxDrawdownPct: Number(e.target.value) })}
              className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-100"
            />
          </div>
        </div>
        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(() => updateLiveRisk(botKey, limits), 'LIVE risk limits updated.')}
            className="px-3 py-1.5 rounded-lg border border-slate-700/80 hover:bg-[#141f35] text-xs font-medium text-slate-200"
          >
            Save Risk Limits
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(() => checkLiveConnectivity(botKey), 'Connectivity diagnostics refreshed.')}
            className="px-3 py-1.5 rounded-lg border border-slate-700/80 hover:bg-[#141f35] text-xs font-medium text-blue-300"
          >
            Check Connectivity
          </button>
        </div>
      </div>

      {/* Explicit user confirmation arm/disarm */}
      <div className="space-y-3 border-t border-slate-800/80 pt-4">
        <label className="flex items-start gap-2 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={ack}
            onChange={(e) => setAck(e.target.checked)}
            className="mt-0.5"
          />
          I explicitly authorize optional LIVE mode for this bot only and understand real capital is at risk.
        </label>
        <input
          type="text"
          value={phrase}
          onChange={(e) => setPhrase(e.target.value)}
          placeholder={`Type: ${status.confirmationPhraseRequired}`}
          className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-3 py-2 text-xs font-mono text-slate-100"
        />
        <div className="flex flex-wrap gap-2">
          {!status.armed ? (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run(() => armLiveBot(botKey, phrase, ack), 'LIVE authorization recorded (fail-closed until adapter connected).')
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-amber-500/40 bg-amber-500/12 hover:bg-amber-500/20 text-xs font-semibold text-amber-200"
            >
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              Authorize LIVE
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(() => disarmLiveBot(botKey), 'LIVE trading disarmed.')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700/80 hover:bg-[#141f35] text-xs font-semibold text-slate-200"
            >
              <ShieldOff className="w-3.5 h-3.5" aria-hidden="true" />
              Disarm LIVE
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(() => emergencyStopLiveBot(botKey), 'Emergency stop activated for LIVE bot.')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/40 bg-rose-500/12 hover:bg-rose-500/20 text-xs font-semibold text-rose-200"
          >
            <AlertOctagon className="w-3.5 h-3.5" aria-hidden="true" />
            Emergency Stop
          </button>
          {status.emergencyStopped && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run(() => clearEmergencyLiveBot(botKey), 'Emergency stop cleared (remains DISARMED).')}
              className="px-3 py-1.5 rounded-lg border border-slate-700/80 hover:bg-[#141f35] text-xs font-medium text-slate-300"
            >
              Clear Emergency
            </button>
          )}
        </div>
      </div>

      {err && <p className="text-xs text-rose-300">{err}</p>}
      {msg && <p className="text-xs text-emerald-300">{msg}</p>}
    </Panel>
  );
}

export function DualLiveTab({ liveStatus, onUpdateLiveStatus }: DualLiveTabProps) {
  return (
    <div className="space-y-6">
      <PageHeader
        title="LIVE Trading"
        subtitle="Optional real-money execution controls for each bot. Both systems always boot DISARMED, store zero secrets in the frontend, and fail closed until server credentials and an execution adapter are connected."
      />

      <div className="rounded-xl border border-amber-500/30 bg-amber-500/8 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-200">
        <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
        <p>
          LIVE accounts are strictly isolated from PAPER accounts. No real orders are ever submitted automatically, during setup, or during testing.
        </p>
      </div>

      {!liveStatus ? (
        <Panel className="p-6 text-xs text-slate-400">Loading LIVE control plane…</Panel>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <LiveBotCard
            botKey="arbitrage"
            title="Arbitrage LIVE"
            subtitle="On-chain Arbitrum One atomic execution control plane"
            status={liveStatus.arbitrage}
            onUpdate={onUpdateLiveStatus}
          />
          <LiveBotCard
            botKey="vibe_trading"
            title="Vibe-Trading LIVE"
            subtitle="Exchange execution control plane (external adapter required)"
            status={liveStatus.vibe_trading}
            onUpdate={onUpdateLiveStatus}
          />
        </div>
      )}
    </div>
  );
}
