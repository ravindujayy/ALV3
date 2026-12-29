import { useState } from 'react';
import { Activity, ArrowDownToLine, LockKeyhole, RefreshCw, ShieldCheck } from 'lucide-react';
import { fetchResearchProposals, fetchResearchReplays, runResearchProposalReplay, type ResearchProposalRecord, type ResearchReplayResultView } from '../../services/vibeClient';
import { KpiCard, Panel, StatusBadge } from '../ui';

const FRAMEWORKS = [
  { id: 'tradingagents', name: 'TradingAgents', role: 'Multi-agent market research and decision rationale', mode: 'Advisory' },
  { id: 'vibe-trading', name: 'Vibe-Trading', role: 'Factor research, backtesting and forward-shadow validation', mode: 'Native research' },
  { id: 'autohedge', name: 'AutoHedge', role: 'Strategy and risk research patterns', mode: 'Research only' },
  { id: 'freqtrade', name: 'Freqtrade', role: 'Backtesting and dry-run methodology; GPL review required', mode: 'Reference' },
  { id: 'howtrader', name: 'Howtrader', role: 'Precision, event sequencing and gateway reliability patterns', mode: 'Reference' },
  { id: 'ccxt', name: 'CCXT', role: 'Public market-data adapter patterns', mode: 'Data adapter' },
  { id: 'riskfolio', name: 'Riskfolio-Lib', role: 'Offline allocation and tail-risk research', mode: 'Research service' },
  { id: 'custom-research', name: 'Custom Research', role: 'Versioned internal strategies and experiments', mode: 'Research only' },
] as const;

function when(value: number) {
  return Number.isFinite(value) ? new Date(value).toLocaleString() : '—';
}

function bps(value: number | undefined) {
  return value === undefined ? '—' : `${value.toFixed(2)} bps`;
}

export function VibeFrameworkLabSection() {
  const [token, setToken] = useState('');
  const [proposals, setProposals] = useState<ResearchProposalRecord[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadedAt, setLoadedAt] = useState<number | null>(null);
  const [replays, setReplays] = useState<Record<string, ResearchReplayResultView>>({});
  const [replayingId, setReplayingId] = useState<string | null>(null);

  const refresh = async () => {
    if (!token.trim()) {
      setError('Enter the server-configured research intake token to view the private proposal inbox.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const [result, replayResult] = await Promise.all([
        fetchResearchProposals(token.trim(), 100),
        fetchResearchReplays(token.trim(), 100),
      ]);
      setProposals(result.proposals);
      setReplays(Object.fromEntries(replayResult.replays.map((replay) => [replay.proposalId, replay])));
      setTotal(result.count);
      setLoadedAt(Date.now());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const runReplay = async (proposalId: string) => {
    if (!token.trim()) return;
    setReplayingId(proposalId);
    setError(null);
    try {
      const result = await runResearchProposalReplay(token.trim(), proposalId);
      setReplays((current) => ({ ...current, [proposalId]: result.replay }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setReplayingId(null);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-4">
        <div className="max-w-3xl space-y-1">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-cyan-300" aria-hidden="true" />
            <h2 className="text-base font-semibold text-slate-100">Framework Research Lab</h2>
            <StatusBadge label="RESEARCH ONLY" tone="info" />
          </div>
          <p className="text-xs leading-relaxed text-slate-400">
            A single research intake for external frameworks. Proposals are untrusted evidence and must match a versioned local strategy implementation and verified configuration before ALV3 can run an independent evaluation.
          </p>
        </div>
        <div className="flex items-center gap-2 text-[11px] text-slate-400">
          <ShieldCheck className="w-4 h-4 text-emerald-400" aria-hidden="true" />
          One Vibe PAPER engine · no adapter order execution
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <KpiCard label="Allowlisted research sources" value={String(FRAMEWORKS.length)} meta="Not all sources have runnable adapters" tone="info" />
        <KpiCard label="Stored proposals" value={total === null ? '—' : String(total)} meta="Private evidence inbox" />
        <KpiCard label="Execution permission" value="DISABLED" meta="Proposals cannot place orders" tone="positive" />
      </div>

      <Panel className="p-4 sm:p-5 space-y-3">
        <div className="flex items-start gap-3">
          <LockKeyhole className="w-4 h-4 mt-0.5 text-amber-300 shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-100">Private proposal inbox</h3>
            <p className="text-xs text-slate-400 mt-1">
              The API is disabled until <code>RESEARCH_ADAPTER_INGEST_TOKEN</code> is configured on the server.
              Enter that same secret here to read proposals. It is held in this page's memory only and is not saved.
            </p>
          </div>
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            type="password"
            autoComplete="off"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void refresh(); }}
            placeholder="Server research intake token"
            aria-label="Server research intake token"
            className="min-w-0 flex-1 bg-[#090e1a] border border-slate-700/80 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50"
          />
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={busy || !token.trim()}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-45 text-xs font-semibold text-white"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
            {busy ? 'Loading…' : 'Load proposals'}
          </button>
        </div>
        {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
        {loadedAt && <p className="text-[11px] text-slate-500">Last refreshed {when(loadedAt)} · showing latest {proposals.length} proposals</p>}
      </Panel>

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-100">Framework registry</h3>
          <span className="text-[11px] text-slate-500">Research roles, not independent trading bots</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
          {FRAMEWORKS.map((framework) => (
            <Panel key={framework.id} className="p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-semibold text-slate-100">{framework.name}</h4>
                <StatusBadge label={framework.mode} tone="neutral" />
              </div>
              <p className="text-[11px] leading-relaxed text-slate-400 min-h-[32px]">{framework.role}</p>
              <p className="text-[10px] font-mono text-slate-600">{framework.id}</p>
            </Panel>
          ))}
        </div>
      </div>

      <Panel className="overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-800/80">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">Incoming research proposals</h3>
            <p className="text-[11px] text-slate-500">No proposal is automatically promoted or sent to PAPER execution.</p>
          </div>
          <span className="text-xs font-mono text-slate-400">{total === null ? 'Not loaded' : `${total} total`}</span>
        </div>
        {proposals.length === 0 ? (
          <div className="px-5 py-10 text-center space-y-2">
            <ArrowDownToLine className="w-6 h-6 mx-auto text-slate-600" aria-hidden="true" />
            <p className="text-sm text-slate-300">{total === 0 ? 'No proposals received yet' : 'Proposal inbox not loaded'}</p>
            <p className="text-xs text-slate-500 max-w-lg mx-auto">
              Configure the server token, connect a research adapter, then load the inbox. Adapters submit evidence only;
              ALV3 runs a versioned local rule strategy through its own cost-aware backtester; external code is never executed.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {proposals.map((proposal) => (
              <div key={proposal.proposalId} className="p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-xs font-semibold text-slate-100">{proposal.strategyId}</h4>
                      <StatusBadge label={proposal.status} tone="info" />
                      <StatusBadge label={proposal.direction} tone={proposal.direction === 'LONG' ? 'positive' : proposal.direction === 'SHORT' ? 'negative' : 'neutral'} />
                    </div>
                    <p className="text-[11px] text-slate-500 mt-1">{proposal.source} · {proposal.symbol} · {proposal.timeframe} · {proposal.marketType}</p>
                  </div>
                  <span className="text-[10px] text-slate-500 shrink-0">Received {when(proposal.receivedAt)}</span>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">{proposal.rationale}</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-6 gap-3 text-[11px]">
                  <div><p className="text-slate-500">Confidence</p><p className="font-mono text-slate-200">{(proposal.confidence * 100).toFixed(1)}%</p></div>
                  <div><p className="text-slate-500">Sample size</p><p className="font-mono text-slate-200">{proposal.sampleSize.toLocaleString()}</p></div>
                  <div><p className="text-slate-500">Fees</p><p className="font-mono text-slate-200">{bps(proposal.costModel.feeBps)}</p></div>
                  <div><p className="text-slate-500">Slippage</p><p className="font-mono text-slate-200">{bps(proposal.costModel.slippageBps)}</p></div>
                  <div><p className="text-slate-500">Spread</p><p className="font-mono text-slate-200">{bps(proposal.costModel.spreadBps)}</p></div>
                  <div><p className="text-slate-500">Strategy version</p><p className="font-mono text-slate-200">{proposal.strategyVersion}</p></div>
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-slate-500">
                  <span>Adapter {proposal.adapterVersion}</span>
                  <span>Revision {proposal.upstreamRevision}</span>
                  <span>Data {proposal.dataSource} · {when(proposal.dataTimestamp)}</span>
                  <span>Config {proposal.configHash.slice(0, 12)}…</span>
                  <span>Expires {when(proposal.expiresAt)}</span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[10px] text-emerald-300">
                    <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    Research evidence only · execution permission false
                  </div>
                  <button
                    type="button"
                    onClick={() => void runReplay(proposal.proposalId)}
                    disabled={!token.trim() || replayingId !== null || Boolean(replays[proposal.proposalId])}
                    className="px-3 py-1.5 rounded-lg border border-slate-700 bg-[#0b1220] hover:bg-[#141f35] disabled:opacity-40 text-[11px] font-medium text-slate-200"
                  >
                    {replayingId === proposal.proposalId ? 'Replaying…' : replays[proposal.proposalId] ? 'Holdout consumed' : 'Run native replay'}
                  </button>
                </div>
                {replays[proposal.proposalId] && (
                  <div className="rounded-xl border border-cyan-900/60 bg-[#080f1c] p-3 sm:p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-slate-100">Independent ALV3 replay</span>
                        <StatusBadge label="RESEARCH ONLY" tone="info" />
                      </div>
                      <span className="text-[10px] text-emerald-300">Holdout consumed · one run per proposal</span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                      {(['train', 'validation', 'holdout'] as const).map((windowName) => {
                        const window = replays[proposal.proposalId][windowName];
                        const metrics = window.metrics;
                        return (
                          <div key={windowName} className="rounded-lg border border-slate-800 bg-[#0b1322] p-3 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-300">{windowName}</span>
                              <span className="text-[10px] text-slate-500">{window.bars.toLocaleString()} bars</span>
                            </div>
                            <div className="text-lg font-semibold font-mono text-slate-100">{metrics.returnPct >= 0 ? '+' : ''}{metrics.returnPct.toFixed(2)}%</div>
                            <div className="grid grid-cols-2 gap-y-2 text-[10px]">
                              <div><p className="text-slate-500">Net P&L</p><p className="font-mono text-slate-200">${metrics.netProfitUsd.toFixed(2)}</p></div>
                              <div><p className="text-slate-500">Max drawdown</p><p className="font-mono text-slate-200">{metrics.maxDrawdownPct.toFixed(2)}%</p></div>
                              <div><p className="text-slate-500">Trades</p><p className="font-mono text-slate-200">{metrics.totalTrades}</p></div>
                              <div><p className="text-slate-500">Win rate</p><p className="font-mono text-slate-200">{metrics.winRatePct.toFixed(1)}%</p></div>
                              <div><p className="text-slate-500">Profit factor</p><p className="font-mono text-slate-200">{metrics.profitFactor === null ? '—' : metrics.profitFactor.toFixed(2)}</p></div>
                              <div><p className="text-slate-500">Total costs</p><p className="font-mono text-slate-200">${metrics.totalCostsUsd.toFixed(2)}</p></div>
                            </div>
                            {metrics.warnings.length > 0 && (
                              <div className="border-t border-slate-800 pt-2 space-y-1">
                                {metrics.warnings.slice(0, 2).map((warning) => (
                                  <p key={warning} className="text-[10px] leading-relaxed text-amber-200/80">{warning}</p>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <div className="flex flex-wrap justify-between gap-2 text-[10px] text-slate-500">
                      <span>{replays[proposal.proposalId].dataSource} · {replays[proposal.proposalId].datasetBars.toLocaleString()} source bars · {replays[proposal.proposalId].timeframe}</span>
                      <span>Costs: {replays[proposal.proposalId].costAssumptionsBps.feePerSide.toFixed(2)} bps fee + {replays[proposal.proposalId].costAssumptionsBps.slippagePerSide.toFixed(2)} bps slippage per side</span>
                    </div>
                    <p className="text-[10px] leading-relaxed text-amber-200/80">
                      Research replay only. Results are not a profitability claim. The untouched holdout is now permanently consumed for this proposal; execution remains disabled.
                    </p>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Panel>

      <Panel className="p-4 space-y-2">
        <h3 className="text-xs font-semibold text-slate-100">How a proposal progresses</h3>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2 text-[11px]">
          {[
            ['01 · Intake', 'Schema, source, timestamp and provenance checks'],
            ['02 · Reproduce', 'Run a version-matched native ALV3 strategy configuration'],
            ['03 · Validate', 'Compare train, validation and one-time untouched holdout results'],
            ['04 · Observe', 'Forward-shadow evidence before any promotion review'],
          ].map(([title, detail]) => (
            <div key={title} className="rounded-lg bg-[#090e1a] border border-slate-800/80 p-3">
              <p className="font-semibold text-slate-200">{title}</p>
              <p className="text-slate-500 mt-1 leading-relaxed">{detail}</p>
            </div>
          ))}
        </div>
        <p className="text-[10px] text-slate-500">
          This page is an evidence dashboard, not a trading terminal. It cannot start bots, change risk limits or submit orders.
        </p>
      </Panel>
    </div>
  );
}
