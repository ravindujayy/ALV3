import { useEffect, useState } from 'react';
import { Code2, Play, Search, Trash2, X } from 'lucide-react';
import type { BacktestResult, MarketInterval } from '../../aiTypes';
import {
  deleteVibeStrategy,
  evaluateVibeAlpha,
  fetchVibeAlphas,
  fetchVibeAlphaSource,
  fetchVibeAlphaStats,
  fetchVibeComputableAlphas,
  fetchVibeRegime,
  fetchVibeSkillDetail,
  fetchVibeSkills,
  fetchVibeUpstreamRoutes,
  generateVibeStrategy,
  optimizeVibePortfolio,
  runVibeBacktest,
  runVibeResearch,
  setVibeStrategyStatus,
  validateVibeBacktest,
  type AlphaEvaluationReport,
  type ComputableAlphaSpec,
  type FullValidationReport,
  type OptimizerMethod,
  type PortfolioOptimizationReport,
  type RegimeReport,
  type VibeAlphaMeta,
  type VibeAlphaStats,
  type VibePaperState,
  type VibeRepoStatus,
  type VibeSkillMeta,
  type VibeUpstreamApiCatalog,
} from '../../services/vibeClient';
import { fmtUsdPlain, fmtUsdSigned, Panel } from '../ui';
import { AlphaZScoreChart, MonteCarloFanChart, RegimeTimelineChart } from './VibeCharts';

type ResearchView = 'alphas' | 'evaluator' | 'backtest' | 'strategies' | 'quant' | 'skills' | 'routes';

const ZOOS = ['', 'alpha101', 'gtja191', 'qlib158', 'academic', 'fundamental'];
const TIMEFRAMES: MarketInterval[] = ['5m', '15m', '1h', '4h', '1d'];

export function VibeResearchSection({
  vibeState,
  vibeStatus,
  onUpdateVibeState,
}: {
  vibeState: VibePaperState | null;
  vibeStatus: VibeRepoStatus | null;
  onUpdateVibeState: (next: VibePaperState) => void;
}) {
  const [view, setView] = useState<ResearchView>('alphas');

  // Alpha Zoo state
  const [alphaStats, setAlphaStats] = useState<VibeAlphaStats | null>(null);
  const [zooFilter, setZooFilter] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [alphas, setAlphas] = useState<VibeAlphaMeta[]>([]);
  const [alphasTotal, setAlphasTotal] = useState(0);
  const [loadingAlphas, setLoadingAlphas] = useState(false);
  const [selectedAlpha, setSelectedAlpha] = useState<{ alpha: VibeAlphaMeta; sourceCode: string } | null>(null);
  const [alphaError, setAlphaError] = useState<string | null>(null);

  // Live Alpha Evaluator state
  const [computable, setComputable] = useState<ComputableAlphaSpec[]>([]);
  const [evalAlphaId, setEvalAlphaId] = useState('alpha101_006');
  const [evalSymbol, setEvalSymbol] = useState('BTCUSDT');
  const [evalInterval, setEvalInterval] = useState<MarketInterval>('1h');
  const [evalBusy, setEvalBusy] = useState(false);
  const [evalReport, setEvalReport] = useState<AlphaEvaluationReport | null>(null);
  const [evalErr, setEvalErr] = useState<string | null>(null);

  // Backtest & Validation state
  const [selectedStratId, setSelectedStratId] = useState('');
  const [btLimit, setBtLimit] = useState(400);
  const [btMaker, setBtMaker] = useState(false);
  const [btRunning, setBtRunning] = useState(false);
  const [btErr, setBtErr] = useState<string | null>(null);
  const [lastBt, setLastBt] = useState<BacktestResult | null>(null);
  const [valBusy, setValBusy] = useState(false);
  const [valReport, setValReport] = useState<FullValidationReport | null>(null);

  // Strategies & AI Generator state
  const [genPrompt, setGenPrompt] = useState('');
  const [genSymbol, setGenSymbol] = useState('BTCUSDT');
  const [genTf, setGenTf] = useState<MarketInterval>('1h');
  const [genBusy, setGenBusy] = useState(false);
  const [genMsg, setGenMsg] = useState<string | null>(null);
  const [resQuestion, setResQuestion] = useState('');
  const [resBusy, setResBusy] = useState(false);
  const [resAnswer, setResAnswer] = useState<string | null>(null);
  const [resErr, setResErr] = useState<string | null>(null);

  // Regime & Optimizer state
  const [quantTf, setQuantTf] = useState<MarketInterval>('1h');
  const [optMethod, setOptMethod] = useState<OptimizerMethod>('risk_parity');
  const [quantBusy, setQuantBusy] = useState(false);
  const [quantErr, setQuantErr] = useState<string | null>(null);
  const [regime, setRegime] = useState<RegimeReport | null>(null);
  const [optReport, setOptReport] = useState<PortfolioOptimizationReport | null>(null);

  // Skills state
  const [skills, setSkills] = useState<VibeSkillMeta[]>([]);
  const [skillsQuery, setSkillsQuery] = useState('');
  const [selectedSkill, setSelectedSkill] = useState<{ skill: VibeSkillMeta; content: string } | null>(null);

  // Upstream API routes state
  const [routes, setRoutes] = useState<VibeUpstreamApiCatalog | null>(null);
  const [routesQuery, setRoutesQuery] = useState('');

  useEffect(() => {
    if (!selectedStratId && vibeState && vibeState.strategies.length > 0) {
      setSelectedStratId(vibeState.strategies[0].id);
    }
    if (!lastBt && vibeState && vibeState.backtests.length > 0) {
      const first = vibeState.backtests[0];
      setLastBt(first);
      if (vibeState.validations?.[first.id]) {
        setValReport(vibeState.validations[first.id]);
      }
    }
  }, [vibeState, selectedStratId, lastBt]);

  useEffect(() => {
    if (view !== 'alphas') return;
    if (!alphaStats) {
      void fetchVibeAlphaStats().then(setAlphaStats).catch(() => {});
    }
    let active = true;
    setLoadingAlphas(true);
    setAlphaError(null);
    void fetchVibeAlphas({ zoo: zooFilter || undefined, q: searchQuery || undefined, limit: 80 })
      .then((res) => {
        if (!active) return;
        setAlphas(res.alphas);
        setAlphasTotal(res.total);
      })
      .catch((err) => {
        if (active) setAlphaError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (active) setLoadingAlphas(false);
      });
    return () => {
      active = false;
    };
  }, [view, zooFilter, searchQuery, alphaStats]);

  useEffect(() => {
    if (view === 'evaluator' && computable.length === 0) {
      void fetchVibeComputableAlphas()
        .then((r) => setComputable(r.alphas))
        .catch(() => {});
    }
    if (view === 'skills' && skills.length === 0) {
      void fetchVibeSkills()
        .then((r) => setSkills(r.skills))
        .catch(() => {});
    }
    if (view === 'routes' && !routes) {
      void fetchVibeUpstreamRoutes()
        .then(setRoutes)
        .catch(() => {});
    }
  }, [view, computable.length, skills.length, routes]);

  const handleEvaluate = async () => {
    setEvalBusy(true);
    setEvalErr(null);
    try {
      const res = await evaluateVibeAlpha({ alphaId: evalAlphaId, symbol: evalSymbol, interval: evalInterval });
      setEvalReport(res.report);
    } catch (e) {
      setEvalErr(e instanceof Error ? e.message : String(e));
    } finally {
      setEvalBusy(false);
    }
  };

  const handleRunBacktest = async () => {
    if (!selectedStratId) return;
    setBtRunning(true);
    setBtErr(null);
    try {
      const res = await runVibeBacktest({ strategyId: selectedStratId, limit: btLimit, useMakerFees: btMaker });
      setLastBt(res.result);
      setValReport(null);
      onUpdateVibeState(res.state);
    } catch (e) {
      setBtErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBtRunning(false);
    }
  };

  const handleValidate = async () => {
    if (!lastBt) return;
    setValBusy(true);
    setBtErr(null);
    try {
      const res = await validateVibeBacktest(lastBt.id);
      setValReport(res.report);
      onUpdateVibeState(res.state);
    } catch (e) {
      setBtErr(e instanceof Error ? e.message : String(e));
    } finally {
      setValBusy(false);
    }
  };

  const handleGenerate = async () => {
    if (!genPrompt.trim()) return;
    setGenBusy(true);
    setGenMsg(null);
    setResErr(null);
    try {
      const res = await generateVibeStrategy({ prompt: genPrompt.trim(), symbol: genSymbol, timeframe: genTf });
      if (res.state) onUpdateVibeState(res.state);
      setGenMsg(res.strategy ? `Generated strategy: ${res.strategy.config.name}` : 'Strategy generated.');
      setGenPrompt('');
    } catch (e) {
      setResErr(e instanceof Error ? e.message : String(e));
    } finally {
      setGenBusy(false);
    }
  };

  const handleAskResearch = async () => {
    if (!resQuestion.trim()) return;
    setResBusy(true);
    setResErr(null);
    try {
      const res = await runVibeResearch(resQuestion.trim(), genSymbol, genTf);
      setResAnswer(res.answer);
    } catch (e) {
      setResErr(e instanceof Error ? e.message : String(e));
    } finally {
      setResBusy(false);
    }
  };

  const handleRunQuant = async () => {
    setQuantBusy(true);
    setQuantErr(null);
    try {
      const syms = vibeState?.symbols.slice(0, 4);
      const [reg, opt] = await Promise.all([
        fetchVibeRegime({ symbols: syms, interval: quantTf }),
        optimizeVibePortfolio({ symbols: syms, interval: quantTf, method: optMethod }),
      ]);
      setRegime(reg);
      setOptReport(opt);
    } catch (e) {
      setQuantErr(e instanceof Error ? e.message : String(e));
    } finally {
      setQuantBusy(false);
    }
  };

  const filteredSkills = skills.filter((s) =>
    skillsQuery.trim()
      ? `${s.name} ${s.slug} ${s.description}`.toLowerCase().includes(skillsQuery.toLowerCase())
      : true
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-1 p-1 bg-[#090e1a] border border-slate-800/80 rounded-lg w-fit max-w-full overflow-x-auto">
        {(
          [
            { id: 'alphas', label: `Alpha Zoo (${vibeStatus?.totalAlphas ?? 478})` },
            { id: 'evaluator', label: 'Factor Evaluator' },
            { id: 'backtest', label: 'Backtest & Validation' },
            { id: 'strategies', label: 'Strategies & AI' },
            { id: 'quant', label: 'Regime & Optimizer' },
            { id: 'skills', label: `Skills (${vibeStatus?.skillCount ?? 86})` },
            { id: 'routes', label: 'Upstream API' },
          ] as Array<{ id: ResearchView; label: string }>
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setView(item.id)}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              view === item.id ? 'bg-[#182540] text-[#afddff]' : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {view === 'alphas' && (
        <div className="space-y-4">
          {alphaStats && (
            <p className="text-xs text-slate-400">
              {alphaStats.total} upstream factors ·{' '}
              {Object.entries(alphaStats.zooCounts)
                .map(([z, c]) => `${z} ${c}`)
                .join(' · ')}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search factor ID, nickname, theme, or formula..."
                className="w-full bg-[#0f1729] border border-slate-800/80 rounded-lg pl-9 pr-3 py-2 text-xs text-slate-100 placeholder:text-slate-500"
              />
            </div>
            <select
              value={zooFilter}
              onChange={(e) => setZooFilter(e.target.value)}
              className="bg-[#0f1729] border border-slate-800/80 rounded-lg px-3 py-2 text-xs text-slate-200"
            >
              {ZOOS.map((z) => (
                <option key={z || 'all'} value={z}>
                  {z ? `${z} (${vibeStatus?.zooCounts[z] ?? 0})` : `All zoos (${vibeStatus?.totalAlphas ?? 0})`}
                </option>
              ))}
            </select>
            <span className="text-xs font-mono tabular-nums text-slate-400">
              {loadingAlphas ? 'Loading…' : `${alphas.length} of ${alphasTotal}`}
            </span>
          </div>

          {alphaError && <p className="text-xs text-rose-300">{alphaError}</p>}

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <Panel className={`overflow-hidden ${selectedAlpha ? 'xl:col-span-2' : 'xl:col-span-3'}`}>
              <div className="overflow-x-auto max-h-[520px] overflow-y-auto thin-scrollbar">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-[#0f1729] border-b border-slate-800/80 text-slate-400">
                    <tr>
                      <th className="py-2.5 px-4 text-left font-medium">Factor ID</th>
                      <th className="py-2.5 px-3 text-left font-medium">Zoo</th>
                      <th className="py-2.5 px-3 text-left font-medium">Theme</th>
                      <th className="py-2.5 px-3 text-left font-medium">Formula</th>
                      <th className="py-2.5 px-3 text-right font-medium">Warmup</th>
                      <th className="py-2.5 px-4 text-right font-medium">Source</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {alphas.map((a) => (
                      <tr key={a.id} className="h-10 hover:bg-[#141f35]/60">
                        <td className="py-2 px-4 font-mono text-slate-100 whitespace-nowrap">{a.id}</td>
                        <td className="py-2 px-3 font-mono text-slate-400 whitespace-nowrap">{a.zoo}</td>
                        <td className="py-2 px-3 text-slate-300 whitespace-nowrap">{a.theme.join(' · ') || '—'}</td>
                        <td className="py-2 px-3 font-mono text-[11px] text-slate-400 max-w-[300px] truncate">
                          {a.formulaLatex || a.summary || '—'}
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-300">{a.minWarmupBars}</td>
                        <td className="py-2 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              void fetchVibeAlphaSource(a.id)
                                .then(setSelectedAlpha)
                                .catch((e) => setAlphaError(e instanceof Error ? e.message : String(e)))
                            }
                            className="inline-flex items-center gap-1 text-[#afddff] hover:underline font-medium"
                          >
                            <Code2 className="w-3.5 h-3.5" aria-hidden="true" />
                            Inspect
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>

            {selectedAlpha && (
              <Panel className="p-4 flex flex-col gap-3 max-h-[520px]">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-sm font-mono font-semibold text-slate-100 truncate">{selectedAlpha.alpha.id}</h3>
                    <p className="text-[11px] text-slate-400 truncate">{selectedAlpha.alpha.relativePath}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedAlpha(null)}
                    className="p-1 text-slate-400 hover:text-slate-100"
                    aria-label="Close source viewer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                {selectedAlpha.alpha.formulaLatex && (
                  <p className="text-[11px] font-mono text-[#afddff] bg-[#090e1a] rounded-lg p-2.5 break-all">
                    {selectedAlpha.alpha.formulaLatex}
                  </p>
                )}
                <pre className="flex-1 overflow-auto thin-scrollbar rounded-lg bg-[#090e1a] p-3 text-[11px] font-mono leading-relaxed text-slate-300 whitespace-pre">
                  {selectedAlpha.sourceCode}
                </pre>
              </Panel>
            )}
          </div>
        </div>
      )}

      {view === 'evaluator' && (
        <div className="space-y-4">
          <Panel className="p-5 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">Live Alpha Factor Evaluator</h3>
              <p className="text-xs text-slate-400">
                Computes 10 verbatim HKUDS/Vibe-Trading formulas on live OHLCV candles with causal rolling z-score, Spearman IC, and quantile returns.
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-3 text-xs">
              <label className="flex-1 min-w-[240px] space-y-1">
                <span className="text-slate-400">Upstream Formula</span>
                <select
                  value={evalAlphaId}
                  onChange={(e) => setEvalAlphaId(e.target.value)}
                  className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-3 py-2 font-mono text-slate-100"
                >
                  {computable.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.id} · {a.nickname}
                    </option>
                  ))}
                </select>
              </label>
              <label className="w-32 space-y-1">
                <span className="text-slate-400">Symbol</span>
                <select
                  value={evalSymbol}
                  onChange={(e) => setEvalSymbol(e.target.value)}
                  className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-3 py-2 font-mono text-slate-100"
                >
                  {(vibeState?.symbols ?? ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT']).map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
              <label className="w-24 space-y-1">
                <span className="text-slate-400">Timeframe</span>
                <select
                  value={evalInterval}
                  onChange={(e) => setEvalInterval(e.target.value as MarketInterval)}
                  className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-3 py-2 font-mono text-slate-100"
                >
                  {TIMEFRAMES.map((tf) => (
                    <option key={tf} value={tf}>
                      {tf}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                disabled={evalBusy}
                onClick={() => void handleEvaluate()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1d4ed8] hover:bg-[#2563eb] disabled:opacity-50 text-xs font-semibold text-white whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                {evalBusy ? 'Evaluating…' : 'Evaluate Factor'}
              </button>
            </div>
            {evalErr && <p className="text-xs text-rose-300">{evalErr}</p>}
          </Panel>

          {evalReport && (
            <Panel className="p-5 space-y-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold text-slate-100">
                    {evalReport.spec.id} · {evalReport.symbol} ({evalReport.interval})
                  </h4>
                  <p className="text-xs font-mono text-slate-400 mt-0.5">{evalReport.spec.formula}</p>
                </div>
                <span
                  className={`font-mono text-xs font-semibold ${
                    evalReport.signalDirection === 'BULLISH'
                      ? 'text-emerald-400'
                      : evalReport.signalDirection === 'BEARISH'
                        ? 'text-rose-400'
                        : 'text-slate-300'
                  }`}
                >
                  {evalReport.signalDirection} · z={evalReport.latestZScore?.toFixed(2) ?? '—'}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 border-t border-slate-800/70 pt-3 text-xs">
                <div>
                  <p className="text-slate-400">Spearman IC</p>
                  <p className="font-mono tabular-nums text-sm text-slate-100">{evalReport.spearmanIc?.toFixed(4) ?? '—'}</p>
                </div>
                <div>
                  <p className="text-slate-400">ICIR</p>
                  <p className="font-mono tabular-nums text-sm text-slate-100">{evalReport.icir?.toFixed(3) ?? '—'}</p>
                </div>
                <div>
                  <p className="text-slate-400">Hit Rate</p>
                  <p className="font-mono tabular-nums text-sm text-slate-100">
                    {evalReport.hitRatePct !== null ? `${evalReport.hitRatePct.toFixed(1)}%` : '—'}
                  </p>
                </div>
                <div>
                  <p className="text-slate-400">Top Q Fwd ({evalReport.forwardBars}b)</p>
                  <p className="font-mono tabular-nums text-sm text-emerald-400">
                    {evalReport.topQuantileAvgFwdPct !== null ? `${evalReport.topQuantileAvgFwdPct.toFixed(3)}%` : '—'}
                  </p>
                </div>
                <div>
                  <p className="text-slate-400">Bottom Q Fwd ({evalReport.forwardBars}b)</p>
                  <p className="font-mono tabular-nums text-sm text-rose-400">
                    {evalReport.bottomQuantileAvgFwdPct !== null ? `${evalReport.bottomQuantileAvgFwdPct.toFixed(3)}%` : '—'}
                  </p>
                </div>
              </div>
              <AlphaZScoreChart series={evalReport.series} />
              <p className="text-[11px] text-slate-500">
                Source: {evalReport.spec.relativePath} · {evalReport.barsUsed} bars ({evalReport.validObservations} paired observations) · {evalReport.spec.singleAssetNote}
              </p>
            </Panel>
          )}
        </div>
      )}

      {view === 'backtest' && (
        <div className="space-y-4">
          <Panel className="p-5 space-y-4">
            <div className="flex flex-wrap items-end gap-3 text-xs">
              <label className="flex-1 min-w-[240px] space-y-1">
                <span className="text-slate-400">Strategy</span>
                <select
                  value={selectedStratId}
                  onChange={(e) => setSelectedStratId(e.target.value)}
                  className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-3 py-2 text-slate-100"
                >
                  {(vibeState?.strategies ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.config.name} · {s.config.symbol} ({s.config.timeframe})
                    </option>
                  ))}
                </select>
              </label>
              <label className="w-28 space-y-1">
                <span className="text-slate-400">Candles</span>
                <input
                  type="number"
                  min={120}
                  max={1000}
                  value={btLimit}
                  onChange={(e) => setBtLimit(Number(e.target.value) || 400)}
                  className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-3 py-2 font-mono tabular-nums text-slate-100"
                />
              </label>
              <label className="inline-flex items-center gap-2 text-slate-300 py-2">
                <input type="checkbox" checked={btMaker} onChange={(e) => setBtMaker(e.target.checked)} />
                Maker fee tier
              </label>
              <button
                type="button"
                disabled={btRunning || !selectedStratId}
                onClick={() => void handleRunBacktest()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1d4ed8] hover:bg-[#2563eb] disabled:opacity-50 font-semibold text-white whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                {btRunning ? 'Running…' : 'Run Backtest'}
              </button>
              {lastBt && (
                <button
                  type="button"
                  disabled={valBusy}
                  onClick={() => void handleValidate()}
                  className="px-4 py-2 rounded-lg border border-slate-700/80 bg-[#090e1a] hover:bg-[#141f35] disabled:opacity-50 font-medium text-[#afddff] whitespace-nowrap shrink-0"
                >
                  {valBusy ? 'Validating…' : 'Validate (MC / Bootstrap / WF)'}
                </button>
              )}
            </div>
            {btErr && <p className="text-xs text-rose-300">{btErr}</p>}
          </Panel>

          {lastBt && (
            <Panel className="p-5 space-y-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold text-slate-100">
                    {lastBt.strategyName} · {lastBt.symbol} ({lastBt.interval})
                  </h4>
                  <p className="text-xs text-slate-400">
                    Source: {lastBt.source} · {lastBt.candleCount} bars · Fees {fmtUsdPlain(lastBt.metrics.totalFeesUsd, 2)} · Slippage {fmtUsdPlain(lastBt.metrics.totalSlippageUsd, 2)} · Funding {fmtUsdPlain(lastBt.metrics.totalFundingUsd, 2)}
                  </p>
                </div>
                <span className="font-mono text-xs text-slate-400">
                  Sharpe {lastBt.metrics.sharpeRatio !== null ? lastBt.metrics.sharpeRatio.toFixed(2) : '—'}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 border-t border-slate-800/70 pt-3">
                <div>
                  <p className="text-[11px] text-slate-400">Net P&amp;L</p>
                  <p className={`text-lg font-mono tabular-nums font-semibold ${lastBt.metrics.netProfitUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {fmtUsdSigned(lastBt.metrics.netProfitUsd, 2)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-400">Return</p>
                  <p className={`text-lg font-mono tabular-nums font-semibold ${lastBt.metrics.returnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {lastBt.metrics.returnPct >= 0 ? '+' : ''}
                    {lastBt.metrics.returnPct.toFixed(2)}%
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-400">Win Rate · Trades</p>
                  <p className="text-lg font-mono tabular-nums font-semibold text-slate-100">
                    {lastBt.metrics.winRatePct.toFixed(1)}% · {lastBt.metrics.totalTrades}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-400">Max DD · PF</p>
                  <p className="text-lg font-mono tabular-nums font-semibold text-slate-100">
                    {lastBt.metrics.maxDrawdownPct.toFixed(2)}% · {lastBt.metrics.profitFactor !== null ? lastBt.metrics.profitFactor.toFixed(2) : '—'}
                  </p>
                </div>
              </div>
            </Panel>
          )}

          {valReport && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-4 gap-4">
                <Panel className="p-5 space-y-3">
                  <h4 className="text-sm font-semibold text-slate-100">Monte Carlo Permutation Test</h4>
                  {valReport.monteCarlo.ok ? (
                    <>
                      <p className="text-xs font-mono tabular-nums text-slate-300">
                        p(Sharpe) {valReport.monteCarlo.pValueSharpe.toFixed(3)} · p(DD) {valReport.monteCarlo.pValueMaxDd.toFixed(3)} · {valReport.monteCarlo.nSimulations} shuffles
                      </p>
                      <MonteCarloFanChart report={valReport.monteCarlo} />
                    </>
                  ) : (
                    <p className="text-xs text-amber-300">{valReport.monteCarlo.error}</p>
                  )}
                </Panel>

                <Panel className="p-5 space-y-3">
                  <h4 className="text-sm font-semibold text-slate-100">Bootstrap Drawdown Risk</h4>
                  {valReport.bootstrapRisk.ok ? (
                    <>
                      <div className="grid grid-cols-2 gap-3 text-xs">
                        <div>
                          <p className="text-slate-400">Probability of ending loss</p>
                          <p className="font-mono tabular-nums text-lg text-slate-100">{valReport.bootstrapRisk.probabilityOfLossPct.toFixed(1)}%</p>
                        </div>
                        <div>
                          <p className="text-slate-400">Chance of ≥ {(valReport.bootstrapRisk.drawdownThresholdPct * 100).toFixed(0)}% drawdown</p>
                          <p className="font-mono tabular-nums text-lg text-slate-100">{valReport.bootstrapRisk.probabilityOfDrawdownBreachPct.toFixed(1)}%</p>
                        </div>
                        <div>
                          <p className="text-slate-400">Median ending equity</p>
                          <p className="font-mono tabular-nums text-sm text-slate-100">{fmtUsdPlain(valReport.bootstrapRisk.endingEquity.median, 2)}</p>
                        </div>
                        <div>
                          <p className="text-slate-400">P95 maximum drawdown</p>
                          <p className="font-mono tabular-nums text-sm text-rose-300">{valReport.bootstrapRisk.maxDrawdownPct.p95.toFixed(2)}%</p>
                        </div>
                      </div>
                      <p className="text-[11px] text-slate-500">{valReport.bootstrapRisk.simulations.toLocaleString()} resampled paths · {valReport.bootstrapRisk.tradesPerSimulation} trades/path. Resamples observed net dollar PnL; diagnostic, not a forecast.</p>
                    </>
                  ) : (
                    <p className="text-xs text-amber-300">{valReport.bootstrapRisk.error}</p>
                  )}
                </Panel>

                <Panel className="p-5 space-y-3">
                  <h4 className="text-sm font-semibold text-slate-100">Moving-Block Drawdown Risk</h4>
                  {valReport.blockBootstrapRisk?.ok ? (
                    <>
                      <div className="grid grid-cols-2 gap-3 text-xs">
                        <div>
                          <p className="text-slate-400">Probability of ending loss</p>
                          <p className="font-mono tabular-nums text-lg text-slate-100">{(valReport.blockBootstrapRisk?.probabilityOfLossPct ?? 0).toFixed(1)}%</p>
                        </div>
                        <div>
                          <p className="text-slate-400">Chance of ≥ {((valReport.blockBootstrapRisk?.drawdownThresholdPct ?? 0.2) * 100).toFixed(0)}% drawdown</p>
                          <p className="font-mono tabular-nums text-lg text-slate-100">{(valReport.blockBootstrapRisk?.probabilityOfDrawdownBreachPct ?? 0).toFixed(1)}%</p>
                        </div>
                        <div>
                          <p className="text-slate-400">Median ending equity</p>
                          <p className="font-mono tabular-nums text-sm text-slate-100">{fmtUsdPlain(valReport.blockBootstrapRisk?.endingEquity.median ?? 0, 2)}</p>
                        </div>
                        <div>
                          <p className="text-slate-400">P95 maximum drawdown</p>
                          <p className="font-mono tabular-nums text-sm text-rose-300">{(valReport.blockBootstrapRisk?.maxDrawdownPct.p95 ?? 0).toFixed(2)}%</p>
                        </div>
                      </div>
                      <p className="text-[11px] text-slate-500">{(valReport.blockBootstrapRisk?.simulations ?? 0).toLocaleString()} paths · {valReport.blockBootstrapRisk?.blockLength ?? '—'} contiguous trades/block. Preserves local trade ordering; still a diagnostic, not a forecast.</p>
                    </>
                  ) : (
                    <p className="text-xs text-amber-300">{valReport.blockBootstrapRisk?.error ?? 'This saved validation predates moving-block analysis. Run validation again to generate it.'}</p>
                  )}
                </Panel>

                <Panel className="p-5 space-y-3">
                  <h4 className="text-sm font-semibold text-slate-100">Bootstrap Sharpe 95% CI</h4>
                  {valReport.bootstrapSharpe.ok ? (
                    <div className="grid grid-cols-2 gap-4 text-xs pt-2">
                      <div>
                        <p className="text-slate-400">Observed Sharpe</p>
                        <p className="font-mono tabular-nums text-lg text-slate-100">
                          {valReport.bootstrapSharpe.observedSharpe.toFixed(3)}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-400">P(Sharpe &gt; 0)</p>
                        <p className="font-mono tabular-nums text-lg text-slate-100">
                          {(valReport.bootstrapSharpe.probPositive * 100).toFixed(1)}%
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-400">95% CI Lower</p>
                        <p className="font-mono tabular-nums text-sm text-rose-300">
                          {valReport.bootstrapSharpe.ciLower.toFixed(3)}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-400">95% CI Upper</p>
                        <p className="font-mono tabular-nums text-sm text-emerald-300">
                          {valReport.bootstrapSharpe.ciUpper.toFixed(3)}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-amber-300">{valReport.bootstrapSharpe.error}</p>
                  )}
                  <p className="text-[11px] text-slate-500 pt-2">Parity: {valReport.sourceParity}</p>
                </Panel>
              </div>

              <Panel className="overflow-hidden">
                <div className="px-5 py-3 border-b border-slate-800/80 flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-slate-100">Walk-Forward Window Consistency</h4>
                  {valReport.walkForward.ok && (
                    <span className="text-xs font-mono tabular-nums text-slate-400">
                      {valReport.walkForward.profitableWindows}/{valReport.walkForward.nWindows} profitable ({valReport.walkForward.consistencyRatePct.toFixed(0)}%)
                    </span>
                  )}
                </div>
                {valReport.walkForward.ok ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="border-b border-slate-800/80 text-slate-400">
                        <tr>
                          <th className="py-2 px-4 text-left font-medium">Window</th>
                          <th className="py-2 px-3 text-right font-medium">Return</th>
                          <th className="py-2 px-3 text-right font-medium">Sharpe</th>
                          <th className="py-2 px-3 text-right font-medium">Max DD</th>
                          <th className="py-2 px-3 text-right font-medium">Trades</th>
                          <th className="py-2 px-4 text-right font-medium">Win Rate</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60">
                        {valReport.walkForward.windows.map((w) => (
                          <tr key={w.window} className="h-9">
                            <td className="py-1.5 px-4 font-mono text-slate-200">Window {w.window}</td>
                            <td className={`py-1.5 px-3 text-right font-mono tabular-nums ${w.returnPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {w.returnPct >= 0 ? '+' : ''}
                              {w.returnPct.toFixed(2)}%
                            </td>
                            <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-200">{w.sharpe.toFixed(2)}</td>
                            <td className="py-1.5 px-3 text-right font-mono tabular-nums text-rose-300">{w.maxDdPct.toFixed(2)}%</td>
                            <td className="py-1.5 px-3 text-right font-mono tabular-nums text-slate-300">{w.trades}</td>
                            <td className="py-1.5 px-4 text-right font-mono tabular-nums text-slate-300">{w.winRatePct.toFixed(1)}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="p-5 text-xs text-amber-300">{valReport.walkForward.error}</p>
                )}
              </Panel>
            </div>
          )}
        </div>
      )}

      {view === 'strategies' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Panel className="p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-100">AI Strategy Generator</h3>
              <p className="text-xs text-slate-400">
                Requires server-side GEMINI_API_KEY. Saves new strategies in DRAFT status until you backtest and enable PAPER.
              </p>
              <div className="flex gap-2 text-xs">
                <select
                  value={genSymbol}
                  onChange={(e) => setGenSymbol(e.target.value)}
                  className="bg-[#090e1a] border border-slate-800/80 rounded-lg px-2.5 py-2 font-mono text-slate-100"
                >
                  {(vibeState?.symbols ?? ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']).map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <select
                  value={genTf}
                  onChange={(e) => setGenTf(e.target.value as MarketInterval)}
                  className="bg-[#090e1a] border border-slate-800/80 rounded-lg px-2.5 py-2 font-mono text-slate-100"
                >
                  {TIMEFRAMES.map((tf) => (
                    <option key={tf} value={tf}>
                      {tf}
                    </option>
                  ))}
                </select>
              </div>
              <textarea
                rows={2}
                value={genPrompt}
                onChange={(e) => setGenPrompt(e.target.value)}
                placeholder="Describe entry/exit logic, e.g. mean reversion when RSI < 30 below lower Bollinger band..."
                className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500"
              />
              <button
                type="button"
                disabled={genBusy || !genPrompt.trim()}
                onClick={() => void handleGenerate()}
                className="px-4 py-2 rounded-lg bg-[#1d4ed8] hover:bg-[#2563eb] disabled:opacity-50 text-xs font-semibold text-white whitespace-nowrap shrink-0"
              >
                {genBusy ? 'Generating…' : 'Generate Strategy'}
              </button>
              {genMsg && <p className="text-xs text-emerald-300">{genMsg}</p>}
            </Panel>

            <Panel className="p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-100">Research Brief</h3>
              <p className="text-xs text-slate-400">
                Grounded in live OHLCV indicators, your Vibe-Trading PAPER ledger, and the cloned Alpha Zoo catalog.
              </p>
              <textarea
                rows={3}
                value={resQuestion}
                onChange={(e) => setResQuestion(e.target.value)}
                placeholder="Ask about current market regime, risk exposure, or factor families..."
                className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500"
              />
              <button
                type="button"
                disabled={resBusy || !resQuestion.trim()}
                onClick={() => void handleAskResearch()}
                className="px-4 py-2 rounded-lg border border-slate-700/80 bg-[#090e1a] hover:bg-[#141f35] disabled:opacity-50 text-xs font-medium text-slate-100 whitespace-nowrap shrink-0"
              >
                {resBusy ? 'Analyzing…' : 'Analyze'}
              </button>
              {resErr && <p className="text-xs text-rose-300">{resErr}</p>}
            </Panel>
          </div>

          {resAnswer && (
            <Panel className="p-5">
              <div className="text-xs leading-relaxed text-slate-200 whitespace-pre-wrap">{resAnswer}</div>
            </Panel>
          )}

          <Panel className="overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-800/80 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-100">Strategy Library</h3>
              <span className="text-xs text-slate-400">Enable PAPER TRADING to automate on each tick</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="border-b border-slate-800/80 text-slate-400">
                  <tr>
                    <th className="py-2.5 px-4 text-left font-medium">Strategy</th>
                    <th className="py-2.5 px-3 text-left font-medium">Market</th>
                    <th className="py-2.5 px-3 text-left font-medium">Status</th>
                    <th className="py-2.5 px-3 text-right font-medium">Last Return</th>
                    <th className="py-2.5 px-3 text-right font-medium">Last Net</th>
                    <th className="py-2.5 px-4 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {(vibeState?.strategies ?? []).map((s) => (
                    <tr key={s.id} className="h-10 hover:bg-[#141f35]/50">
                      <td className="py-2 px-4 text-slate-100 font-medium">{s.config.name}</td>
                      <td className="py-2 px-3 font-mono text-slate-300">
                        {s.config.symbol} · {s.config.timeframe}
                      </td>
                      <td className="py-2 px-3 font-mono text-slate-300">{s.status}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-300">
                        {s.lastBacktestSummary ? `${s.lastBacktestSummary.returnPct.toFixed(2)}%` : '—'}
                      </td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-200">
                        {s.lastBacktestSummary ? fmtUsdSigned(s.lastBacktestSummary.netProfitUsd, 2) : '—'}
                      </td>
                      <td className="py-2 px-4 text-right space-x-3 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            const next = s.status === 'PAPER TRADING' ? 'PAUSED' : 'PAPER TRADING';
                            void setVibeStrategyStatus(s.id, next).then((r) => onUpdateVibeState(r.state));
                          }}
                          className="text-[#afddff] hover:underline font-medium"
                        >
                          {s.status === 'PAPER TRADING' ? 'Pause' : 'Enable PAPER'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteVibeStrategy(s.id).then((r) => onUpdateVibeState(r.state))}
                          className="text-slate-500 hover:text-rose-300"
                          aria-label={`Delete ${s.config.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5 inline" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </div>
      )}

      {view === 'quant' && (
        <div className="space-y-4">
          <Panel className="p-5 flex flex-wrap items-end gap-3 text-xs">
            <label className="w-28 space-y-1">
              <span className="text-slate-400">Timeframe</span>
              <select
                value={quantTf}
                onChange={(e) => setQuantTf(e.target.value as MarketInterval)}
                className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-3 py-2 font-mono text-slate-100"
              >
                {TIMEFRAMES.map((tf) => (
                  <option key={tf} value={tf}>
                    {tf}
                  </option>
                ))}
              </select>
            </label>
            <label className="w-44 space-y-1">
              <span className="text-slate-400">Optimizer Method</span>
              <select
                value={optMethod}
                onChange={(e) => setOptMethod(e.target.value as OptimizerMethod)}
                className="w-full bg-[#090e1a] border border-slate-800/80 rounded-lg px-3 py-2 font-mono text-slate-100"
              >
                <option value="risk_parity">risk_parity</option>
                <option value="equal_volatility">equal_volatility</option>
                <option value="min_variance">min_variance</option>
              </select>
            </label>
            <button
              type="button"
              disabled={quantBusy}
              onClick={() => void handleRunQuant()}
              className="px-4 py-2 rounded-lg bg-[#1d4ed8] hover:bg-[#2563eb] disabled:opacity-50 font-semibold text-white whitespace-nowrap shrink-0"
            >
              {quantBusy ? 'Running…' : 'Compute Regime & Weights'}
            </button>
            {quantErr && <span className="text-rose-300">{quantErr}</span>}
          </Panel>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <Panel className="p-5 space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <h4 className="text-sm font-semibold text-slate-100">Correlation Regime Timeline</h4>
                {regime && (
                  <span
                    className={`font-mono text-xs font-semibold ${
                      regime.currentState === 'FUSED' ? 'text-amber-300' : 'text-emerald-400'
                    }`}
                  >
                    {regime.currentState}
                  </span>
                )}
              </div>
              {regime ? (
                <>
                  <RegimeTimelineChart report={regime} />
                  <p className="text-[11px] font-mono text-slate-400">
                    Fused {regime.fusedBarPct.toFixed(1)}% of bars · Enter {regime.enterThreshold} / Exit {regime.exitThreshold}
                  </p>
                </>
              ) : (
                <p className="text-xs text-slate-500">Click Compute Regime &amp; Weights to fetch overlapping bars.</p>
              )}
            </Panel>

            <Panel className="p-5 space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <h4 className="text-sm font-semibold text-slate-100">Portfolio Optimizer</h4>
                {optReport && (
                  <span className="font-mono text-xs text-slate-400">
                    Sharpe {optReport.portfolioSharpe.toFixed(2)} · Vol {optReport.portfolioAnnualizedVolPct.toFixed(1)}%
                  </span>
                )}
              </div>
              {optReport ? (
                <table className="w-full text-xs">
                  <thead className="border-b border-slate-800/80 text-slate-400">
                    <tr>
                      <th className="py-2 text-left font-medium">Symbol</th>
                      <th className="py-2 text-right font-medium">Weight</th>
                      <th className="py-2 text-right font-medium">Ann. Vol</th>
                      <th className="py-2 text-right font-medium">Risk Share</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {optReport.assets.map((a) => (
                      <tr key={a.symbol} className="h-9">
                        <td className="py-1.5 font-mono text-slate-100">{a.symbol}</td>
                        <td className="py-1.5 text-right font-mono tabular-nums text-[#afddff]">{a.weightPct.toFixed(2)}%</td>
                        <td className="py-1.5 text-right font-mono tabular-nums text-slate-300">{a.annualizedVolPct.toFixed(1)}%</td>
                        <td className="py-1.5 text-right font-mono tabular-nums text-slate-300">{a.riskContributionPct.toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="text-xs text-slate-500">Long-only risk parity, equal volatility, and minimum variance weights.</p>
              )}
            </Panel>
          </div>
        </div>
      )}

      {view === 'skills' && (
        <div className="space-y-4">
          <input
            type="text"
            value={skillsQuery}
            onChange={(e) => setSkillsQuery(e.target.value)}
            placeholder="Filter upstream Vibe-Trading skills..."
            className="w-full max-w-md bg-[#0f1729] border border-slate-800/80 rounded-lg px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500"
          />
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <Panel className={`overflow-hidden ${selectedSkill ? 'xl:col-span-2' : 'xl:col-span-3'}`}>
              <div className="overflow-x-auto max-h-[500px] overflow-y-auto thin-scrollbar">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-[#0f1729] border-b border-slate-800/80 text-slate-400">
                    <tr>
                      <th className="py-2.5 px-4 text-left font-medium">Skill</th>
                      <th className="py-2.5 px-3 text-left font-medium">Description</th>
                      <th className="py-2.5 px-4 text-right font-medium">View</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {filteredSkills.map((sk) => (
                      <tr key={sk.slug} className="hover:bg-[#141f35]/50">
                        <td className="py-2 px-4 font-mono text-slate-100 whitespace-nowrap">{sk.slug}</td>
                        <td className="py-2 px-3 text-slate-300">{sk.description || sk.name}</td>
                        <td className="py-2 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => void fetchVibeSkillDetail(sk.slug).then(setSelectedSkill)}
                            className="text-[#afddff] hover:underline font-medium"
                          >
                            Read
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
            {selectedSkill && (
              <Panel className="p-4 flex flex-col gap-3 max-h-[500px]">
                <div className="flex items-start justify-between gap-2">
                  <h4 className="text-sm font-mono font-semibold text-slate-100 truncate">{selectedSkill.skill.slug}</h4>
                  <button
                    type="button"
                    onClick={() => setSelectedSkill(null)}
                    className="p-1 text-slate-400 hover:text-slate-100"
                    aria-label="Close skill viewer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <pre className="flex-1 overflow-auto thin-scrollbar rounded-lg bg-[#090e1a] p-3 text-[11px] font-mono leading-relaxed text-slate-300 whitespace-pre-wrap">
                  {selectedSkill.content}
                </pre>
              </Panel>
            )}
          </div>
        </div>
      )}

      {view === 'routes' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-400">
              {routes
                ? `${routes.totalRoutes} endpoints across ${routes.moduleCount} upstream FastAPI modules (vendor/vibe-trading/agent/src/api/)`
                : 'Loading upstream API catalog…'}
            </p>
            <input
              type="text"
              value={routesQuery}
              onChange={(e) => setRoutesQuery(e.target.value)}
              placeholder="Filter module or path..."
              className="w-64 bg-[#0f1729] border border-slate-800/80 rounded-lg px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
            />
          </div>
          <Panel className="overflow-hidden">
            <div className="divide-y divide-slate-800/70 max-h-[500px] overflow-y-auto thin-scrollbar">
              {(routes?.modules ?? [])
                .filter((m) =>
                  routesQuery.trim()
                    ? m.module.toLowerCase().includes(routesQuery.toLowerCase()) ||
                      m.routes.some((r) => r.path.toLowerCase().includes(routesQuery.toLowerCase()))
                    : true
                )
                .map((m) => (
                  <div key={m.module} className="px-5 py-3 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono text-slate-100">{m.module}</span>
                      <span className="font-mono tabular-nums text-slate-500">{m.count} routes</span>
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-slate-400">
                      {m.routes.slice(0, 12).map((r, i) => (
                        <span key={i}>
                          {r.method} {r.path}
                        </span>
                      ))}
                      {m.routes.length > 12 && <span className="text-slate-500">+{m.routes.length - 12} more</span>}
                    </div>
                  </div>
                ))}
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
