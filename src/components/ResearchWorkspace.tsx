import { useMemo, useState } from 'react';
import {
  Activity, AlertTriangle, ArrowDownRight, ArrowUpRight, BarChart3, Beaker,
  BookOpen, Boxes, BrainCircuit, CheckCircle2, ChevronDown, ChevronRight,
  CircleDot, ClipboardCheck, Database, FileCheck2, FlaskConical, Gauge,
  GitBranch, Layers3, Menu, Microscope, Network, PanelLeftClose, Play,
  Radar, RefreshCw, Search, Shield, ShieldAlert, SlidersHorizontal,
  Sparkles, Target, TrendingDown, TrendingUp, Workflow, X
} from 'lucide-react';
import {
  Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
  BarChart, Bar
} from 'recharts';
import { ArbitrageTab } from './ArbitrageTab';

type Section =
  | 'overview' | 'strategy' | 'backtests' | 'validation' | 'risk'
  | 'data' | 'frameworks' | 'evidence' | 'arbitrage';

const sections: { id: Section; label: string; group: string; icon: typeof Activity }[] = [
  { id: 'overview', label: 'Research Overview', group: 'WORKSPACE', icon: Activity },
  { id: 'strategy', label: 'Strategy Research', group: 'RESEARCH', icon: BrainCircuit },
  { id: 'backtests', label: 'Backtesting Lab', group: 'RESEARCH', icon: BarChart3 },
  { id: 'validation', label: 'Walk-Forward & OOS', group: 'VALIDATION', icon: Workflow },
  { id: 'risk', label: 'Risk & Portfolio', group: 'VALIDATION', icon: Shield },
  { id: 'data', label: 'Market Data Quality', group: 'VALIDATION', icon: Database },
  { id: 'frameworks', label: 'Framework Connectors', group: 'ECOSYSTEM', icon: Boxes },
  { id: 'evidence', label: 'Evidence & Fragility', group: 'ECOSYSTEM', icon: FileCheck2 },
  { id: 'arbitrage', label: 'Arbitrage Trading', group: 'RESERVED', icon: Radar },
];

const equity = [
  { t: 'W1', v: 10000 }, { t: 'W2', v: 10080 }, { t: 'W3', v: 10025 },
  { t: 'W4', v: 10140 }, { t: 'W5', v: 10105 }, { t: 'W6', v: 10220 },
  { t: 'W7', v: 10190 }, { t: 'W8', v: 10305 }, { t: 'W9', v: 10280 },
  { t: 'W10', v: 10410 }, { t: 'W11', v: 10370 }, { t: 'W12', v: 10480 },
];

const regimes = [
  { name: 'Trending', value: 34 }, { name: 'Ranging', value: 26 },
  { name: 'High volatility', value: 18 }, { name: 'Low volatility', value: 22 },
];

const frameworks = [
  { name: 'Freqtrade', role: 'Strategy research & backtesting', status: 'Research source', note: 'Strategy lifecycle, backtest methodology and dry-run patterns.' },
  { name: 'CCXT', role: 'Exchange connectivity & market data', status: 'Adapter planned', note: 'Unified public market-data interfaces; private execution is excluded.' },
  { name: 'Riskfolio-Lib', role: 'Portfolio construction & risk', status: 'Adapter planned', note: 'Risk budgeting, portfolio optimisation and CVaR concepts.' },
  { name: 'StockSharp', role: 'Trading infrastructure patterns', status: 'Research source', note: 'Connectors, event-driven architecture and portfolio abstractions.' },
  { name: 'Howtrader', role: 'Quant trading framework', status: 'Research source', note: 'Event-driven strategy and execution modelling patterns.' },
  { name: 'EliteQuant', role: 'Quant platform architecture', status: 'Research source', note: 'Research workflows, strategy organisation and analytics.' },
  { name: 'quant-trading', role: 'Strategy and indicator reference', status: 'Research source', note: 'Reusable quantitative strategy ideas for independent validation.' },
  { name: 'Sunday Quant Scientist', role: 'Research education & notebooks', status: 'Research source', note: 'Experimental research patterns; every idea must pass independent tests.' },
  { name: 'Quant Developers Resources', role: 'Reference catalogue', status: 'Research source', note: 'Curated ecosystem references and implementation guidance.' },
];

function Badge({ children, tone = 'slate' }: { children: React.ReactNode; tone?: 'slate' | 'blue' | 'green' | 'amber' | 'red' }) {
  const tones = {
    slate: 'border-slate-700 bg-slate-800/60 text-slate-300',
    blue: 'border-sky-400/20 bg-sky-400/10 text-sky-300',
    green: 'border-emerald-400/20 bg-emerald-400/10 text-emerald-300',
    amber: 'border-amber-400/20 bg-amber-400/10 text-amber-300',
    red: 'border-rose-400/20 bg-rose-400/10 text-rose-300',
  };
  return <span className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-semibold tracking-wide ${tones[tone]}`}>{children}</span>;
}

function Panel({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-white/[0.08] bg-[#0c131e] ${className}`}>{children}</section>;
}

function SectionHeading({ eyebrow, title, description, action }: { eyebrow: string; title: string; description: string; action?: React.ReactNode }) {
  return <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
    <div><p className="mb-2 text-[10px] font-bold tracking-[0.22em] text-sky-300/80">{eyebrow}</p><h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">{title}</h1><p className="mt-2 max-w-3xl text-sm leading-6 text-slate-400">{description}</p></div>
    {action}
  </div>;
}

function Metric({ label, value, sub, icon: Icon, tone = 'blue' }: { label: string; value: string; sub: string; icon: typeof Activity; tone?: 'blue' | 'green' | 'amber' }) {
  const color = tone === 'green' ? 'text-emerald-300 bg-emerald-400/10' : tone === 'amber' ? 'text-amber-300 bg-amber-400/10' : 'text-sky-300 bg-sky-400/10';
  return <Panel className="p-4 sm:p-5"><div className="flex items-start justify-between"><p className="text-xs text-slate-400">{label}</p><span className={`rounded-xl p-2 ${color}`}><Icon size={16}/></span></div><p className="mt-4 font-display text-2xl font-bold tracking-tight text-white">{value}</p><p className="mt-1 text-[11px] text-slate-500">{sub}</p></Panel>;
}

function Placeholder({ title, text }: { title: string; text: string }) {
  return <Panel className="flex min-h-[300px] flex-col items-center justify-center px-6 py-12 text-center">
    <div className="mb-4 rounded-2xl border border-sky-400/20 bg-sky-400/10 p-4 text-sky-300"><Microscope size={26}/></div>
    <h3 className="text-lg font-semibold text-white">{title}</h3><p className="mt-2 max-w-lg text-sm leading-6 text-slate-400">{text}</p>
    <Badge tone="amber">Research runner connection pending</Badge>
  </Panel>;
}

function Overview({ go }: { go: (s: Section) => void }) {
  return <>
    <SectionHeading eyebrow="QUANTITATIVE RESEARCH WORKSPACE" title="Research before execution." description="A single workspace for strategy discovery, realistic backtesting, out-of-sample validation, portfolio risk and evidence quality." action={<Badge tone="blue">PAPER / RESEARCH ONLY</Badge>}/>
    <div className="mb-5 flex items-start gap-3 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] p-4 text-sm text-amber-100/90"><AlertTriangle size={17} className="mt-0.5 shrink-0 text-amber-300"/><div><p className="font-semibold">Research environment — no live execution</p><p className="mt-1 text-xs leading-5 text-amber-100/60">Charts and figures marked as illustrative are interface previews, not measured trading results. Strategy claims require reproducible data, out-of-sample tests and forward PAPER evidence.</p></div></div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Metric label="Research strategies" value="—" sub="Connect strategy registry" icon={BrainCircuit}/>
      <Metric label="Validated backtests" value="—" sub="No verified runs loaded" icon={BarChart3} tone="green"/>
      <Metric label="Evidence coverage" value="—" sub="Awaiting evidence store" icon={FileCheck2} tone="amber"/>
      <Metric label="Data integrity" value="Not connected" sub="Feed validation not running" icon={Database}/>
    </div>
    <div className="mt-5 grid gap-4 xl:grid-cols-[1.55fr_1fr]">
      <Panel className="p-5">
        <div className="mb-4 flex items-center justify-between"><div><h2 className="text-sm font-semibold text-white">Research workflow</h2><p className="mt-1 text-xs text-slate-500">The validation path every candidate must pass</p></div><Badge>WORKFLOW MAP</Badge></div>
        <div className="grid gap-2 sm:grid-cols-4">
          {[
            ['01','Discover','Hypothesis & candidate rules',BrainCircuit],
            ['02','Backtest','Fees, spread, slippage & funding',BarChart3],
            ['03','Validate','Walk-forward, OOS & regimes',ClipboardCheck],
            ['04','Stress-test','CVaR, Monte Carlo & fragility',ShieldAlert],
          ].map(([n,t,d,I]) => { const Icon = I as typeof Activity; return <div key={n as string} className="rounded-xl border border-white/[0.07] bg-[#101a28] p-3"><span className="font-mono text-[10px] text-sky-300">{n as string}</span><Icon className="my-3 text-slate-400" size={18}/><p className="text-sm font-semibold text-white">{t as string}</p><p className="mt-1 text-[11px] leading-5 text-slate-500">{d as string}</p></div>; })}
        </div>
      </Panel>
      <Panel className="p-5">
        <div className="mb-4 flex items-center justify-between"><h2 className="text-sm font-semibold text-white">Research modules</h2><Badge tone="blue">9 AREAS</Badge></div>
        <div className="space-y-1">
          {sections.filter(s=>s.id!=='overview' && s.id!=='arbitrage').map(s=><button key={s.id} onClick={()=>go(s.id)} className="flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-xs text-slate-300 transition hover:bg-white/[0.04] hover:text-white"><span className="flex items-center gap-2.5"><s.icon size={15} className="text-sky-300/80"/>{s.label}</span><ChevronRight size={14} className="text-slate-600"/></button>)}
        </div>
      </Panel>
    </div>
    <div className="mt-5 grid gap-4 xl:grid-cols-2">
      <Panel className="p-5"><div className="mb-3 flex items-center justify-between"><div><h2 className="text-sm font-semibold">Illustrative equity path</h2><p className="mt-1 text-xs text-slate-500">Visual placeholder only — not a strategy result</p></div><Badge tone="amber">DEMO DATA</Badge></div><div className="h-52"><ResponsiveContainer width="100%" height="100%"><AreaChart data={equity}><defs><linearGradient id="eqFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#38bdf8" stopOpacity={0.24}/><stop offset="95%" stopColor="#38bdf8" stopOpacity={0}/></linearGradient></defs><CartesianGrid stroke="#ffffff" strokeOpacity={0.06} vertical={false}/><XAxis dataKey="t" tick={{fill:'#64748b',fontSize:10}} axisLine={false} tickLine={false}/><YAxis hide domain={['dataMin - 100','dataMax + 100']}/><Tooltip contentStyle={{background:'#101a28',border:'1px solid #263449',borderRadius:10,color:'#fff'}}/><Area type="monotone" dataKey="v" stroke="#38bdf8" strokeWidth={2} fill="url(#eqFill)"/></AreaChart></ResponsiveContainer></div></Panel>
      <Panel className="p-5"><div className="mb-3 flex items-center justify-between"><div><h2 className="text-sm font-semibold">Validation coverage model</h2><p className="mt-1 text-xs text-slate-500">Illustrative test dimensions</p></div><Badge tone="amber">NOT MEASURED</Badge></div><div className="h-52"><ResponsiveContainer width="100%" height="100%"><BarChart data={regimes} layout="vertical" margin={{left:10,right:12}}><CartesianGrid stroke="#ffffff" strokeOpacity={0.06} horizontal={false}/><XAxis type="number" hide/><YAxis type="category" dataKey="name" width={108} tick={{fill:'#94a3b8',fontSize:10}} axisLine={false} tickLine={false}/><Tooltip contentStyle={{background:'#101a28',border:'1px solid #263449',borderRadius:10,color:'#fff'}}/><Bar dataKey="value" fill="#60a5fa" radius={[0,5,5,0]} barSize={14}/></BarChart></ResponsiveContainer></div></Panel>
    </div>
  </>;
}

function Strategy({ go }: { go: (s: Section) => void }) {
  const [name,setName]=useState('Momentum + volatility filter');
  const [market,setMarket]=useState('BTC/USDT');
  const [timeframe,setTimeframe]=useState('1h');
  return <><SectionHeading eyebrow="IDEATION & CANDIDATE DESIGN" title="Strategy Research" description="Define a hypothesis, document its market assumptions and create a reproducible candidate for independent testing."/><div className="grid gap-4 xl:grid-cols-[1.2fr_0.8fr]"><Panel className="p-5"><h2 className="mb-4 text-sm font-semibold">New research hypothesis</h2><div className="grid gap-4 sm:grid-cols-2"><label className="text-xs text-slate-400 sm:col-span-2">Strategy name<input value={name} onChange={e=>setName(e.target.value)} className="mt-2 w-full rounded-lg border border-slate-700 bg-[#080e17] px-3 py-2.5 text-sm text-white outline-none focus:border-sky-400"/></label><label className="text-xs text-slate-400">Market / symbol<input value={market} onChange={e=>setMarket(e.target.value)} className="mt-2 w-full rounded-lg border border-slate-700 bg-[#080e17] px-3 py-2.5 text-sm text-white outline-none focus:border-sky-400"/></label><label className="text-xs text-slate-400">Timeframe<select value={timeframe} onChange={e=>setTimeframe(e.target.value)} className="mt-2 w-full rounded-lg border border-slate-700 bg-[#080e17] px-3 py-2.5 text-sm text-white"><option>5m</option><option>15m</option><option>1h</option><option>4h</option><option>1d</option></select></label></div><div className="mt-4 rounded-xl border border-white/[0.07] bg-[#101a28] p-4"><p className="text-xs font-semibold text-white">Research checklist</p><div className="mt-3 grid gap-2 sm:grid-cols-2">{['Economic rationale documented','Entry and exit rules explicit','Market regime assumptions defined','Fees and slippage model selected','No look-ahead or survivorship bias','Out-of-sample split reserved'].map(x=><p key={x} className="flex items-center gap-2 text-xs text-slate-400"><CircleDot size={13} className="text-slate-600"/>{x}</p>)}</div></div><div className="mt-4 flex flex-wrap items-center justify-between gap-3"><p className="text-[11px] text-slate-500">Draft fields are local to this preview; persistence is not connected.</p><button onClick={()=>go('backtests')} className="rounded-lg bg-sky-400 px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-sky-300">Continue to backtesting <ChevronRight className="ml-1 inline" size={14}/></button></div></Panel><Panel className="p-5"><div className="mb-4 flex items-center gap-2"><Sparkles size={16} className="text-sky-300"/><h2 className="text-sm font-semibold">Repository-derived research patterns</h2></div><div className="space-y-3">{[['Freqtrade','Separate strategy logic from backtest and dry-run execution.'],['quant-trading','Treat public strategy ideas as hypotheses, not validated alpha.'],['Sunday Quant Scientist','Use notebooks and statistical tests to challenge assumptions.'],['EliteQuant / StockSharp','Keep data, strategy, portfolio and execution layers modular.']].map(([a,b])=><div key={a} className="border-b border-white/[0.06] pb-3 last:border-0"><p className="text-xs font-semibold text-slate-200">{a}</p><p className="mt-1 text-xs leading-5 text-slate-500">{b}</p></div>)}</div></Panel></div></>;
}

function Backtests() {
  const [market,setMarket]=useState('BTC/USDT');
  const [timeframe,setTimeframe]=useState('1h');
  const [capital,setCapital]=useState('10000');
  return <><SectionHeading eyebrow="HISTORICAL SIMULATION" title="Backtesting Lab" description="Run causal, bar-by-bar simulations with realistic trading frictions. The runner is not connected in this first UI build."/><Panel className="p-5"><div className="mb-4 flex items-center justify-between"><h2 className="text-sm font-semibold">Backtest configuration</h2><Badge tone="amber">RUNNER NOT CONNECTED</Badge></div><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{[['Symbol',market,setMarket,['BTC/USDT','ETH/USDT','SOL/USDT']],['Timeframe',timeframe,setTimeframe,['5m','15m','1h','4h','1d']]].map(([l,v,set,opts])=><label key={l as string} className="text-xs text-slate-400">{l as string}<select value={v as string} onChange={e=>(set as (v:string)=>void)(e.target.value)} className="mt-2 w-full rounded-lg border border-slate-700 bg-[#080e17] px-3 py-2.5 text-sm text-white">{(opts as string[]).map(o=><option key={o}>{o}</option>)}</select></label>)}<label className="text-xs text-slate-400">Starting capital (USD)<input value={capital} onChange={e=>setCapital(e.target.value)} type="number" min="100" className="mt-2 w-full rounded-lg border border-slate-700 bg-[#080e17] px-3 py-2.5 text-sm text-white"/></label><label className="text-xs text-slate-400">Execution model<select className="mt-2 w-full rounded-lg border border-slate-700 bg-[#080e17] px-3 py-2.5 text-sm text-white"><option>Conservative taker</option><option>Maker with fill assumptions</option></select></label></div><div className="mt-4 grid gap-2 sm:grid-cols-3">{['Trading fees + spread','Slippage / market impact','Funding / borrow costs'].map(x=><div key={x} className="rounded-lg border border-white/[0.06] bg-[#101a28] px-3 py-3 text-xs text-slate-300"><CheckCircle2 className="mb-2 text-sky-300" size={15}/>{x}</div>)}</div><div className="mt-4 rounded-lg border border-amber-400/15 bg-amber-400/[0.05] p-3 text-xs leading-5 text-amber-100/70">A backtest must not be interpreted as a prediction. The connected runner must validate candle integrity, prevent look-ahead, model costs and report warnings before a result can be accepted.</div></Panel><div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><Metric label="Net return" value="—" sub="Awaiting validated run" icon={TrendingUp}/><Metric label="Max drawdown" value="—" sub="Awaiting validated run" icon={TrendingDown} tone="amber"/><Metric label="Profit factor" value="—" sub="Awaiting validated run" icon={Gauge}/><Metric label="Trade count" value="—" sub="Awaiting validated run" icon={Activity}/></div><div className="mt-4"><Placeholder title="No backtest results yet" text="Connect the research API and historical market-data provider to run the selected configuration. Results will be stored with the data snapshot, code version, assumptions and validation report."/></div></>;
}

function Validation() {
  return <><SectionHeading eyebrow="GENERALISATION & OVERFITTING CONTROL" title="Walk-Forward & Out-of-Sample" description="Separate development from evaluation. Candidate selection must rely on validation and test performance—not training-period returns."/><div className="grid gap-4 lg:grid-cols-2"><Panel className="p-5"><h2 className="text-sm font-semibold">Validation protocol</h2><div className="mt-4 space-y-3">{[['Training window','Fit indicators and tune candidate parameters.'],['Validation window','Select candidates and compare parameter stability.'],['Out-of-sample test','One-time final evaluation on unseen data.'],['Walk-forward folds','Repeat chronological train / validate / test windows.']].map(([a,b],i)=><div key={a} className="flex gap-3"><span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-sky-400/10 font-mono text-xs text-sky-300">0{i+1}</span><div><p className="text-xs font-semibold text-slate-200">{a}</p><p className="mt-1 text-xs leading-5 text-slate-500">{b}</p></div></div>)}</div></Panel><Panel className="p-5"><h2 className="text-sm font-semibold">Required validation outputs</h2><div className="mt-4 grid gap-2 sm:grid-cols-2">{['Fold-by-fold returns','Parameter stability','Train / validation gap','OOS expectancy','Regime consistency','Trade-count adequacy','Multiple-testing warning','Final acceptance gate'].map(x=><div key={x} className="rounded-lg border border-white/[0.06] bg-[#101a28] px-3 py-2.5 text-xs text-slate-400"><ClipboardCheck className="mb-2 text-sky-300" size={15}/>{x}</div>)}</div></Panel></div><div className="mt-4"><Placeholder title="Validation runner not connected" text="Walk-forward orchestration and chronological split evaluation will be wired to the research engine. Until then, no candidate receives a validation or approval status."/></div></>;
}

function Risk() {
  return <><SectionHeading eyebrow="PORTFOLIO CONSTRUCTION & DOWNSIDE" title="Risk & Portfolio Lab" description="Evaluate drawdown, tail risk, concentration and portfolio interactions before any candidate is considered for forward PAPER testing."/><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><Metric label="Historical CVaR" value="—" sub="Riskfolio-Lib adapter pending" icon={ShieldAlert} tone="amber"/><Metric label="Monte Carlo paths" value="—" sub="No simulation loaded" icon={Activity}/><Metric label="Portfolio volatility" value="—" sub="Awaiting return series" icon={Gauge}/><Metric label="Concentration risk" value="—" sub="Awaiting portfolio weights" icon={Layers3}/></div><div className="mt-4 grid gap-4 lg:grid-cols-2"><Panel className="p-5"><h2 className="text-sm font-semibold">Risk methods</h2><div className="mt-4 space-y-3">{[['Historical CVaR / Expected Shortfall','Tail-loss estimate from historical return distribution.'],['Monte Carlo drawdown paths','Distribution of possible drawdowns under explicit resampling assumptions.'],['Regime-conditioned risk','Stress results across trend, range and volatility regimes.'],['Exposure & concentration','Capital, correlation and factor overlap across candidates.']].map(([a,b])=><div key={a}><p className="text-xs font-semibold text-slate-200">{a}</p><p className="mt-1 text-xs text-slate-500">{b}</p></div>)}</div></Panel><Panel className="p-5"><h2 className="text-sm font-semibold">Hard risk principles</h2><div className="mt-4 space-y-2">{['Fail closed when market data is stale or invalid','Cap leverage and position concentration','Pause on total market-data outage','Reject duplicate or conflicting intents','Never optimise on the final test window','No live order routing from research modules'].map(x=><p key={x} className="flex gap-2 text-xs leading-5 text-slate-400"><Shield size={14} className="mt-0.5 shrink-0 text-emerald-300"/>{x}</p>)}</div></Panel></div></>;
}

function DataQuality() {
  const checks = ['Missing OHLCV values','Duplicate timestamps','Out-of-order candles','Unfinished latest candle','Stale market-data snapshot','Impossible OHLC relationships','Gap / continuity checks','Cross-source price divergence'];
  return <><SectionHeading eyebrow="INPUT TRUST & DATA PROVENANCE" title="Market Data Quality" description="A strategy cannot be more reliable than its inputs. Validate and fingerprint every dataset before simulation or optimisation."/><Panel className="p-5"><div className="mb-4 flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-sm font-semibold">Integrity gate</h2><p className="mt-1 text-xs text-slate-500">Checks required before a dataset is accepted</p></div><Badge tone="amber">NO FEED CONNECTED</Badge></div><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{checks.map((x,i)=><div key={x} className="rounded-xl border border-white/[0.06] bg-[#101a28] p-3"><div className="mb-3 flex items-center justify-between"><Database size={15} className="text-sky-300"/><span className="font-mono text-[10px] text-slate-600">0{i+1}</span></div><p className="text-xs text-slate-300">{x}</p><p className="mt-2 text-[10px] text-slate-600">Awaiting dataset</p></div>)}</div></Panel><div className="mt-4 grid gap-4 lg:grid-cols-2"><Panel className="p-5"><h2 className="text-sm font-semibold">Source provenance</h2><p className="mt-2 text-xs leading-5 text-slate-500">Record exchange, symbol, market type, interval, retrieval time, candle count, data hash and any fallback source used. Never silently combine incompatible feeds.</p></Panel><Panel className="p-5"><h2 className="text-sm font-semibold">Fail-closed behaviour</h2><p className="mt-2 text-xs leading-5 text-slate-500">Invalid, stale, incomplete or contradictory inputs block the run and produce a human-readable diagnostic. No silent interpolation or fabricated candle repair.</p></Panel></div></>;
}

function Frameworks() {
  return <><SectionHeading eyebrow="OPEN-SOURCE RESEARCH ECOSYSTEM" title="Framework Connectors" description="Repository research is organised by capability. A listed framework is not represented as deployed or runtime-integrated until its adapter is implemented and tested."/><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{frameworks.map((f,i)=><Panel key={f.name} className="p-4"><div className="mb-3 flex items-start justify-between gap-2"><div className="flex items-center gap-2"><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-400/10 text-sky-300"><GitBranch size={16}/></span><h3 className="text-sm font-semibold text-white">{f.name}</h3></div><Badge tone={f.status==='Adapter planned'?'amber':'slate'}>{f.status}</Badge></div><p className="text-xs font-medium text-slate-300">{f.role}</p><p className="mt-2 text-xs leading-5 text-slate-500">{f.note}</p></Panel>)}</div></>;
}

function Evidence() {
  const items = ['Cost erosion under higher fees and slippage','Dependence on one or a few outsized winners','Performance concentration in one market regime','Insufficient trade count or regime coverage','Data integrity and provenance failures','Execution reconciliation anomalies','Parameter sensitivity and instability','Forward PAPER divergence from backtest'];
  return <><SectionHeading eyebrow="REPRODUCIBILITY & STRATEGY FRAGILITY" title="Evidence & Fragility Audit" description="A positive backtest is only a starting point. Each candidate must carry reproducible evidence and survive attempts to falsify its edge."/><div className="grid gap-4 lg:grid-cols-[1fr_0.85fr]"><Panel className="p-5"><h2 className="text-sm font-semibold">Fragility audit dimensions</h2><div className="mt-4 space-y-3">{items.map((x,i)=><div key={x} className="flex items-start gap-3 border-b border-white/[0.06] pb-3 last:border-0"><span className="mt-0.5 font-mono text-[10px] text-sky-300">F{i+1}</span><p className="text-xs leading-5 text-slate-300">{x}</p></div>)}</div></Panel><Panel className="p-5"><h2 className="text-sm font-semibold">Evidence record</h2><p className="mt-2 text-xs leading-5 text-slate-500">Every accepted result should be traceable to a versioned strategy, dataset fingerprint, code revision, parameter set, cost assumptions, runner version and validation report.</p><div className="mt-4 space-y-2">{['Strategy & parameter hash','Market data fingerprint','Backtest configuration','Execution-cost assumptions','Walk-forward / OOS report','Risk and fragility report','Forward PAPER comparison'].map(x=><div key={x} className="flex items-center gap-2 rounded-lg bg-[#101a28] px-3 py-2 text-xs text-slate-400"><FileCheck2 size={14} className="text-sky-300"/>{x}</div>)}</div></Panel></div><div className="mt-4"><Placeholder title="Evidence store not connected" text="Evidence records will be persisted and re-computed from stored inputs. A report without reproducible source data will be marked unverified."/></div></>;
}

function ArbitrageReserved() {
  const reserved = <Placeholder title="Arbitrage Trading is reserved" text="The existing Arbitrage Trading section is intentionally kept separate for later development. Research and validation modules in this workspace will not modify its scanner, execution logic or settings."/>;
  return <><SectionHeading eyebrow="SEPARATE WORKSTREAM" title="Arbitrage Trading" description="Preserved as a dedicated section for future development. The new research workspace does not alter or route orders through this area."/><ArbitrageTab scannerView={reserved} shadowView={reserved} analyticsView={reserved}/></>;
}

export function ResearchWorkspace() {
  const [active,setActive]=useState<Section>('overview');
  const [mobileOpen,setMobileOpen]=useState(false);
  const [query,setQuery]=useState('');
  const activeSection=sections.find(s=>s.id===active)!;
  const grouped=useMemo(()=>sections.filter(s=>s.id!=='arbitrage' || true).reduce((acc,s)=>{(acc[s.group]??=[]).push(s);return acc;},{} as Record<string,typeof sections>),[]);
  const filtered=sections.filter(s=>s.label.toLowerCase().includes(query.toLowerCase()));
  const go=(s:Section)=>{setActive(s);setMobileOpen(false);};
  const page = active==='overview'?<Overview go={go}/>:active==='strategy'?<Strategy go={go}/>:active==='backtests'?<Backtests/>:active==='validation'?<Validation/>:active==='risk'?<Risk/>:active==='data'?<DataQuality/>:active==='frameworks'?<Frameworks/>:active==='evidence'?<Evidence/>:<ArbitrageReserved/>;
  return <div className="min-h-screen bg-[#070b12] text-white" style={{fontFamily:'DM Sans, sans-serif'}}>
    <div className="flex min-h-screen">
      <aside className={`fixed inset-y-0 left-0 z-40 flex w-[260px] flex-col border-r border-white/[0.07] bg-[#090f18] transition-transform lg:static lg:translate-x-0 ${mobileOpen?'translate-x-0':'-translate-x-full'}`}>
        <div className="flex h-[76px] items-center gap-3 border-b border-white/[0.07] px-5"><div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-400 text-slate-950"><Activity size={19}/></div><div><p className="font-display text-sm font-extrabold tracking-wide">QUANT<span className="text-sky-300">LAB</span></p><p className="text-[9px] tracking-[0.2em] text-slate-500">RESEARCH PLATFORM</p></div><button onClick={()=>setMobileOpen(false)} className="ml-auto text-slate-500 lg:hidden"><X size={18}/></button></div>
        <div className="px-4 pt-5"><div className="relative"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-600" size={14}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Find a workspace..." className="w-full rounded-lg border border-white/[0.07] bg-[#0e1723] py-2 pl-9 pr-3 text-xs text-white outline-none placeholder:text-slate-600 focus:border-sky-400/40"/></div></div>
        <nav className="thin-scrollbar flex-1 overflow-y-auto px-3 py-5">{query?filtered.map(s=><button key={s.id} onClick={()=>go(s.id)} className={`mb-1 flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-xs ${active===s.id?'bg-sky-400/10 text-sky-200':'text-slate-400 hover:bg-white/[0.04] hover:text-white'}`}><s.icon size={15}/>{s.label}</button>):Object.entries(grouped).map(([group,items])=><div key={group} className="mb-6"><p className="mb-2 px-3 text-[9px] font-bold tracking-[0.2em] text-slate-600">{group}</p>{items.map(s=><button key={s.id} onClick={()=>go(s.id)} className={`mb-1 flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-xs transition ${active===s.id?'bg-sky-400/10 font-semibold text-sky-200':'text-slate-400 hover:bg-white/[0.04] hover:text-white'}`}><s.icon size={15}/>{s.label}{s.id==='arbitrage'&&<span className="ml-auto rounded bg-slate-800 px-1.5 py-0.5 text-[8px] text-slate-500">LATER</span>}</button>)}</div>)}</nav>
        <div className="border-t border-white/[0.07] p-4"><div className="rounded-xl border border-emerald-400/15 bg-emerald-400/[0.05] p-3"><div className="flex items-center gap-2 text-[10px] font-semibold text-emerald-300"><span className="h-1.5 w-1.5 rounded-full bg-emerald-400"/ >RESEARCH MODE ACTIVE</div><p className="mt-2 text-[10px] leading-4 text-slate-500">No live execution routes are exposed from this workspace.</p></div><p className="mt-3 text-center text-[9px] text-slate-700">QUANTLAB · FRESH WORKSPACE</p></div>
      </aside>
      {mobileOpen&&<button aria-label="Close navigation" onClick={()=>setMobileOpen(false)} className="fixed inset-0 z-30 bg-black/70 lg:hidden"/>}
      <main className="min-w-0 flex-1">
        <header className="sticky top-0 z-20 flex h-[76px] items-center justify-between border-b border-white/[0.07] bg-[#070b12]/90 px-4 backdrop-blur-xl sm:px-7"><div className="flex items-center gap-3"><button onClick={()=>setMobileOpen(true)} className="text-slate-400 lg:hidden"><Menu size={19}/></button><div><p className="text-[10px] font-semibold tracking-[0.18em] text-slate-500">WORKSPACE / {activeSection.group}</p><p className="mt-1 text-sm font-semibold text-white">{activeSection.label}</p></div></div><div className="flex items-center gap-2"><Badge tone="blue">RESEARCH ONLY</Badge><div className="hidden items-center gap-2 rounded-lg border border-white/[0.07] bg-[#0d1520] px-3 py-2 text-[10px] text-slate-400 sm:flex"><span className="h-1.5 w-1.5 rounded-full bg-amber-400"/ >Runners offline</div></div></header>
        <div className="mx-auto max-w-[1500px] px-4 py-7 sm:px-7 lg:px-9">{page}<footer className="mt-10 border-t border-white/[0.06] pt-5 text-[10px] leading-5 text-slate-600">QuantLab is a research and validation workspace. Interface preview values are illustrative. No strategy is represented as profitable or approved without reproducible out-of-sample and forward PAPER evidence.</footer></div>
      </main>
    </div>
  </div>;
}
