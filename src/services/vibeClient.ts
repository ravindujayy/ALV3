import type { BacktestResult, BacktestSummaryMetrics, ExchangeSource, MarketInterval, StrategyConfig, StrategyRecord, StrategyStatus } from '../aiTypes';

export interface AccountNamespace {
  botId: 'arbitrage' | 'vibe_trading';
  mode: 'PAPER' | 'LIVE';
  accountId: string;
}

export interface VibeAlphaMeta {
  id: string;
  zoo: 'alpha101' | 'gtja191' | 'qlib158' | 'academic' | 'fundamental';
  file: string;
  relativePath: string;
  nickname: string | null;
  theme: string[];
  formulaLatex: string;
  columnsRequired: string[];
  extrasRequired: string[];
  requiresSector: boolean;
  universe: string[];
  frequency: string[];
  decayHorizon: number;
  minWarmupBars: number;
  notes: string;
  summary: string;
}

export interface VibeRepoStatus {
  repoInstalled: boolean;
  vendorPath: string | null;
  upstreamUrl: string;
  version: string;
  totalAlphas: number;
  zooCounts: Record<string, number>;
  engineCount: number;
  loaderCount: number;
  skillCount: number;
  engines: string[];
  loaders: string[];
  skills: string[];
  runtime: {
    pythonVersion: string;
    pythonExecutable: string;
    pipAvailable: boolean;
    installedPackages: string[];
    missingPackages: string[];
    fastApiReady: boolean;
  };
  externalApi: {
    configured: boolean;
    urlRedacted: string | null;
    connected: boolean;
    statusMessage: string;
    checkedAt: string | null;
  };
}

export interface VibeSkillMeta {
  slug: string;
  name: string;
  description: string;
  relativePath: string;
}

export interface VibePaperPosition {
  id: string;
  namespace: AccountNamespace;
  strategyId: string;
  strategyName: string;
  symbol: string;
  interval: MarketInterval;
  side: 'LONG' | 'SHORT';
  marketType: 'spot' | 'perp';
  quantity: number;
  entryRawPrice: number;
  entryPrice: number;
  currentPrice: number;
  notionalUsd: number;
  entryFeeUsd: number;
  entrySlippageUsd: number;
  entrySpreadUsd: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  unrealizedPnlUsd: number;
  unrealizedPnlPct: number;
  openedAt: number;
  source: 'manual' | 'strategy';
}

export interface VibePaperTrade {
  id: string;
  namespace: AccountNamespace;
  strategyId: string;
  strategyName: string;
  symbol: string;
  interval: MarketInterval;
  side: 'LONG' | 'SHORT';
  marketType: 'spot' | 'perp';
  quantity: number;
  entryPrice: number;
  exitPrice: number;
  notionalUsd: number;
  grossPnlUsd: number;
  feesUsd: number;
  slippageUsd: number;
  spreadUsd: number;
  fundingUsd: number;
  totalCostsUsd: number;
  netPnlUsd: number;
  netPnlPct: number;
  exitReason: string;
  openedAt: number;
  closedAt: number;
  source: 'manual' | 'strategy';
}

export interface VibePendingOrder {
  id: string;
  namespace: AccountNamespace;
  symbol: string;
  interval: MarketInterval;
  side: 'LONG' | 'SHORT';
  marketType: 'spot' | 'perp';
  orderType: 'LIMIT';
  limitPrice: number;
  notionalUsd: number;
  stopLossPct: number;
  takeProfitPct: number;
  strategyId: string;
  strategyName: string;
  createdAt: number;
  expiresAt: number;
  status: 'PENDING' | 'FILLED' | 'CANCELLED' | 'EXPIRED';
  source: 'manual' | 'strategy';
}

export interface VibeExecutionReport {
  id: string;
  timestamp: number;
  symbol: string;
  action:
    | 'OPEN_MARKET'
    | 'PLACE_LIMIT'
    | 'FILL_LIMIT'
    | 'CANCEL_LIMIT'
    | 'EXPIRE_LIMIT'
    | 'CLOSE'
    | 'REJECTED'
    | 'CIRCUIT_BREAKER';
  detail: string;
  notionalUsd?: number;
  price?: number;
  feeUsd?: number;
}

export interface VibeAlphaStrategyRule {
  alphaId: string;
  symbol: string;
  interval: MarketInterval;
  zEntryThreshold: number;
  direction: 'LONG' | 'SHORT' | 'BOTH';
  stopLossPct: number;
  takeProfitPct: number;
  enabled: boolean;
}

export interface VibeAlphaStats {
  total: number;
  zooCounts: Record<string, number>;
  topThemes: Array<[string, number]>;
  universes: Array<[string, number]>;
  frequencies: Array<[string, number]>;
}

export interface ComputableAlphaSpec {
  id: string;
  zoo: 'alpha101' | 'academic';
  nickname: string;
  theme: string;
  formula: string;
  relativePath: string;
  minWarmupBars: number;
  singleAssetNote: string;
}

export interface AlphaEvaluationReport {
  spec: ComputableAlphaSpec;
  symbol: string;
  interval: MarketInterval;
  forwardBars: number;
  barsUsed: number;
  validObservations: number;
  latestRaw: number | null;
  latestZScore: number | null;
  signalDirection: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  spearmanIc: number | null;
  icir: number | null;
  hitRatePct: number | null;
  topQuantileAvgFwdPct: number | null;
  bottomQuantileAvgFwdPct: number | null;
  series: Array<{ time: number; zScore: number; close: number }>;
}

export interface VibeUpstreamApiCatalog {
  moduleCount: number;
  totalRoutes: number;
  modules: Array<{
    module: string;
    count: number;
    routes: Array<{ method: string; path: string }>;
  }>;
}

export interface MonteCarloReport {
  ok: true;
  actualSharpe: number;
  actualMaxDdPct: number;
  pValueSharpe: number;
  pValueMaxDd: number;
  simulatedSharpeMean: number;
  simulatedSharpeStd: number;
  simulatedSharpeP5: number;
  simulatedSharpeP95: number;
  nSimulations: number;
  nTrades: number;
  equityBands: {
    steps: number[];
    initialCapital: number;
    actual: number[];
    p5: number[];
    p25: number[];
    p50: number[];
    p75: number[];
    p95: number[];
  };
}

export interface BootstrapReport {
  ok: true;
  observedSharpe: number;
  ciLower: number;
  ciUpper: number;
  medianSharpe: number;
  probPositive: number;
  confidence: number;
  nBootstrap: number;
  nObservations: number;
}

export interface WalkForwardWindow {
  window: number;
  startTime: number;
  endTime: number;
  returnPct: number;
  sharpe: number;
  maxDdPct: number;
  trades: number;
  winRatePct: number;
}

export interface WalkForwardReport {
  ok: true;
  analysisType: 'window_consistency';
  nWindows: number;
  windows: WalkForwardWindow[];
  profitableWindows: number;
  consistencyRatePct: number;
  returnMeanPct: number;
  returnStdPct: number;
  sharpeMean: number;
  sharpeStd: number;
}

export interface ValidationError {
  ok: false;
  error: string;
}

export interface MonteCarloRiskReport {
  ok: true;
  method: 'bootstrap-with-replacement' | 'moving-block-bootstrap';
  blockLength: number | null;
  simulations: number;
  tradesPerSimulation: number;
  startingEquity: number;
  drawdownThresholdPct: number;
  probabilityOfLossPct: number;
  probabilityOfDrawdownBreachPct: number;
  endingEquity: { p5: number; median: number; p95: number };
  totalReturnPct: { p5: number; median: number; p95: number };
  maxDrawdownPct: { p50: number; p90: number; p95: number };
  seed: number;
}

export interface FullValidationReport {
  sourceParity: string;
  barsPerYear: number;
  generatedAt: string;
  monteCarlo: MonteCarloReport | ValidationError;
  bootstrapRisk: MonteCarloRiskReport | ValidationError;
  blockBootstrapRisk: MonteCarloRiskReport | ValidationError;
  bootstrapSharpe: BootstrapReport | ValidationError;
  walkForward: WalkForwardReport | ValidationError;
}

export interface RegimeReport {
  sourceParity: string;
  symbols: string[];
  interval: MarketInterval;
  corrWindow: number;
  edgeThreshold: number;
  enterThreshold: number;
  exitThreshold: number;
  currentState: 'FUSED' | 'DECOUPLED' | 'INSUFFICIENT_DATA';
  latestDensity: number | null;
  latestSmoothed: number | null;
  fusedBarPct: number;
  pairCorrelations: Array<{ pair: string; correlation: number }>;
  timeline: Array<{ time: number; density: number | null; smoothed: number | null; fused: boolean }>;
}

export type OptimizerMethod = 'equal_volatility' | 'risk_parity' | 'min_variance';

export interface PortfolioOptimizationReport {
  sourceParity: string;
  method: OptimizerMethod;
  interval: MarketInterval;
  observations: number;
  assets: Array<{
    symbol: string;
    weightPct: number;
    annualizedVolPct: number;
    annualizedReturnPct: number;
    riskContributionPct: number;
  }>;
  portfolioAnnualizedVolPct: number;
  portfolioAnnualizedReturnPct: number;
  portfolioSharpe: number;
}

export interface VibePerformanceReport {
  namespace: AccountNamespace;
  summary: VibePaperState['summary'];
  grossProfitUsd: number;
  grossLossUsd: number;
  avgWinUsd: number | null;
  avgLossUsd: number | null;
  totalVolumeUsd: number;
  avgHoldMinutes: number | null;
  dailyPnl: Array<{
    date: string;
    netPnlUsd: number;
    trades: number;
    wins: number;
    losses: number;
    cumulativePnlUsd: number;
    cumulativeRoiPct: number;
  }>;
  equityCurve: Array<{ timestamp: number; equityUsd: number; drawdownPct: number }>;
  strategyAttribution?: Array<{
    strategyId: string;
    strategyName: string;
    trades: number;
    winRatePct: number;
    netPnlUsd: number;
    costsUsd: number;
    openNotionalUsd: number;
  }>;
  executionReports: VibeExecutionReport[];
}

export interface VibePaperRiskConfig {
  startingCapitalUsd: number;
  defaultTimeframe?: MarketInterval;
  riskPerTradePct?: number;
  maxPositionPct: number;
  maxTotalExposurePct: number;
  maxDailyLossPct: number;
  maxDrawdownPct: number;
  maxSimultaneousPositions: number;
  takerFeeBps: number;
  makerFeeBps: number;
  slippageBps: number;
  spreadBps: number;
  fundingRate8hBps: number;
}

export interface VibePaperState {
  version: 1;
  namespace: AccountNamespace;
  status: 'stopped' | 'running' | 'paused' | 'emergency_stopped';
  pauseReason: string | null;
  intervalMs: number;
  symbols: string[];
  risk: VibePaperRiskConfig;
  cashBalanceUsd: number;
  peakEquityUsd: number;
  positions: VibePaperPosition[];
  pendingOrders?: VibePendingOrder[];
  trades: VibePaperTrade[];
  equityCurve: Array<{ timestamp: number; equityUsd: number; drawdownPct: number }>;
  strategies: StrategyRecord[];
  alphaRules?: VibeAlphaStrategyRule[];
  backtests: BacktestResult[];
  validations?: Record<string, FullValidationReport>;
  executionReports?: VibeExecutionReport[];
  logs: Array<{ id: string; timestamp: number; level: 'info' | 'warn' | 'error'; message: string }>;
  lastTickAt: number | null;
  lastError: string | null;
  summary: {
    startingCapitalUsd: number;
    cashBalanceUsd: number;
    openNotionalUsd: number;
    unrealizedPnlUsd: number;
    realizedPnlUsd: number;
    totalFeesAndCostsUsd: number;
    totalEquityUsd: number;
    totalReturnPct: number;
    peakEquityUsd: number;
    currentDrawdownPct: number;
    dailyLossUsd: number;
    winRatePct: number;
    profitFactor?: number | null;
    expectancyUsd?: number | null;
    closedTradesCount: number;
    openPositionsCount: number;
    pendingOrdersCount?: number;
  };
}

export interface LiveRiskLimits {
  maxPositionUsd: number;
  maxDailyLossUsd: number;
  maxTotalExposureUsd: number;
  maxDrawdownPct: number;
  maxOrderSizeWeth: number;
  maxGasPerTxWeth: number;
}

export interface LiveBotStatus {
  namespace: AccountNamespace;
  enabled: boolean;
  armed: boolean;
  confirmedByUser: boolean;
  confirmedAt: string | null;
  confirmationPhraseRequired: string;
  riskLimits: LiveRiskLimits;
  credentialsConfigured: boolean;
  credentialFieldsPresent: string[];
  credentialFieldsMissing: string[];
  connectivityStatus:
    | 'DISCONNECTED'
    | 'CREDENTIALS_MISSING'
    | 'READY_TO_ARM'
    | 'ARMED_ADAPTER_REQUIRED'
    | 'EMERGENCY_STOPPED';
  connectivityMessage: string;
  lastCheckedAt: string | null;
  executionAdapterStatus: string;
  realOrdersSubmitted: number;
  realOrdersBlocked: number;
  emergencyStopped: boolean;
  emergencyStoppedAt: string | null;
  emergencyReason: string | null;
  balances: { equityUsd: number | null; availableUsd: number | null; note: string };
  recentEvents: Array<{ id: string; timestamp: string; action: string; detail: string }>;
}

export interface LiveAllStatus {
  arbitrage: LiveBotStatus;
  vibe_trading: LiveBotStatus;
}

async function reqJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const fetchVibeStatus = (force = false) =>
  reqJson<{ ok: boolean; status: VibeRepoStatus }>(`/api/vibe/status${force ? '?force=1' : ''}`).then(
    (r) => r.status
  );

export const fetchVibeAlphas = (params: {
  zoo?: string;
  theme?: string;
  universe?: string;
  q?: string;
  limit?: number;
  offset?: number;
}) => {
  const qs = new URLSearchParams();
  if (params.zoo) qs.set('zoo', params.zoo);
  if (params.theme) qs.set('theme', params.theme);
  if (params.universe) qs.set('universe', params.universe);
  if (params.q) qs.set('q', params.q);
  if (params.limit) qs.set('limit', String(params.limit));
  if (params.offset) qs.set('offset', String(params.offset));
  return reqJson<{ ok: boolean; total: number; offset: number; limit: number; alphas: VibeAlphaMeta[] }>(
    `/api/vibe/alphas?${qs.toString()}`
  );
};

export const fetchVibeAlphaSource = (alphaId: string) =>
  reqJson<{ ok: boolean; alpha: VibeAlphaMeta; sourceCode: string }>(`/api/vibe/alphas/${encodeURIComponent(alphaId)}`);

export const fetchVibeSkills = () =>
  reqJson<{ ok: boolean; total: number; skills: VibeSkillMeta[] }>('/api/vibe/skills');

export const fetchVibePaperState = () => reqJson<VibePaperState>('/api/vibe/paper/state');

export const vibePaperAction = (action: 'start' | 'stop' | 'pause' | 'resume' | 'emergency-stop' | 'reset' | 'tick') =>
  reqJson<{ ok: boolean; state: VibePaperState; actions?: string[] }>(`/api/vibe/paper/${action}`, { method: 'POST' });

export const updateVibePaperRisk = (patch: Partial<VibePaperRiskConfig>) =>
  reqJson<{ ok: boolean; state: VibePaperState }>('/api/vibe/paper/risk', {
    method: 'POST',
    body: JSON.stringify(patch),
  });

export const addVibeSymbol = (symbol: string) =>
  reqJson<{ ok: boolean; symbols: string[]; state: VibePaperState }>('/api/vibe/paper/symbols', {
    method: 'POST',
    body: JSON.stringify({ symbol }),
  });

export const openVibePaperOrder = (payload: {
  symbol: string;
  interval: MarketInterval;
  side: 'LONG' | 'SHORT';
  notionalUsd: number;
  stopLossPct: number;
  takeProfitPct: number;
  marketType: 'spot' | 'perp';
}) =>
  reqJson<{ ok: boolean; position: VibePaperPosition; state: VibePaperState }>('/api/vibe/paper/order', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const closeVibePaperPosition = (id: string) =>
  reqJson<{ ok: boolean; trade: VibePaperTrade; state: VibePaperState }>(
    `/api/vibe/paper/positions/${encodeURIComponent(id)}/close`,
    { method: 'POST' }
  );

export const runVibeBacktest = (payload: {
  strategyId?: string;
  config?: StrategyConfig;
  limit?: number;
  useMakerFees?: boolean;
  includeFunding?: boolean;
}) =>
  reqJson<{ ok: boolean; result: BacktestResult; state: VibePaperState }>('/api/vibe/backtest', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const setVibeStrategyStatus = (id: string, status: StrategyStatus) =>
  reqJson<{ ok: boolean; state: VibePaperState }>(`/api/vibe/strategies/${encodeURIComponent(id)}/status`, {
    method: 'POST',
    body: JSON.stringify({ status }),
  });

export const deleteVibeStrategy = (id: string) =>
  reqJson<{ ok: boolean; state: VibePaperState }>(`/api/vibe/strategies/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });

export const runVibeResearch = (question: string, symbol: string, interval: MarketInterval) =>
  reqJson<{ ok: boolean; answer: string; groundingNotes?: string[] }>('/api/vibe/research', {
    method: 'POST',
    body: JSON.stringify({ question, symbol, interval }),
  });

export const fetchVibeAlphaStats = () =>
  reqJson<{ ok: boolean; stats: VibeAlphaStats }>('/api/vibe/alphas/stats').then((r) => r.stats);

export const fetchVibeComputableAlphas = () =>
  reqJson<{ ok: boolean; total: number; alphas: ComputableAlphaSpec[] }>('/api/vibe/alphas/computable');

export const evaluateVibeAlpha = (payload: {
  alphaId: string;
  symbol: string;
  interval: MarketInterval;
  forwardBars?: number;
  limit?: number;
}) =>
  reqJson<{ ok: boolean; source: string; report: AlphaEvaluationReport }>('/api/vibe/alphas/evaluate', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const fetchVibeSkillDetail = (slug: string) =>
  reqJson<{ ok: boolean; skill: VibeSkillMeta; content: string }>(
    `/api/vibe/skills/${encodeURIComponent(slug)}`
  );

export const fetchVibeUpstreamRoutes = () =>
  reqJson<{ ok: boolean; catalog: VibeUpstreamApiCatalog }>('/api/vibe/upstream/routes').then((r) => r.catalog);

export const fetchVibeRegime = (payload: {
  symbols?: string[];
  interval: MarketInterval;
  corrWindow?: number;
  edgeThreshold?: number;
  limit?: number;
}) =>
  reqJson<{ ok: boolean; report: RegimeReport }>('/api/vibe/quant/regime', {
    method: 'POST',
    body: JSON.stringify(payload),
  }).then((r) => r.report);

export const optimizeVibePortfolio = (payload: {
  symbols?: string[];
  interval: MarketInterval;
  method: OptimizerMethod;
  limit?: number;
}) =>
  reqJson<{ ok: boolean; report: PortfolioOptimizationReport }>('/api/vibe/quant/optimize', {
    method: 'POST',
    body: JSON.stringify(payload),
  }).then((r) => r.report);

export const fetchVibePerformance = () =>
  reqJson<{ ok: boolean; performance: VibePerformanceReport }>('/api/vibe/performance').then((r) => r.performance);

export const removeVibeSymbol = (symbol: string) =>
  reqJson<{ ok: boolean; symbols: string[]; state: VibePaperState }>(
    `/api/vibe/paper/symbols/${encodeURIComponent(symbol)}`,
    { method: 'DELETE' }
  );

export const setVibeIntervalMs = (intervalMs: number) =>
  reqJson<{ ok: boolean; state: VibePaperState }>('/api/vibe/paper/interval', {
    method: 'POST',
    body: JSON.stringify({ intervalMs }),
  });

export const toggleVibeAlphaRule = (payload: {
  alphaId: string;
  enabled: boolean;
  symbol?: string;
  interval?: MarketInterval;
}) =>
  reqJson<{ ok: boolean; state: VibePaperState }>('/api/vibe/paper/alpha-rules', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const placeVibeLimitOrder = (payload: {
  symbol: string;
  interval: MarketInterval;
  side: 'LONG' | 'SHORT';
  limitPrice: number;
  notionalUsd: number;
  stopLossPct: number;
  takeProfitPct: number;
  marketType: 'spot' | 'perp';
  ttlHours?: number;
}) =>
  reqJson<{ ok: boolean; order: VibePendingOrder; state: VibePaperState }>('/api/vibe/paper/orders/limit', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const cancelVibeLimitOrder = (id: string) =>
  reqJson<{ ok: boolean; order: VibePendingOrder; state: VibePaperState }>(
    `/api/vibe/paper/orders/${encodeURIComponent(id)}`,
    { method: 'DELETE' }
  );

export const validateVibeBacktest = (
  backtestId: string,
  opts?: { nSimulations?: number; nBootstrap?: number; nWindows?: number }
) =>
  reqJson<{ ok: boolean; report: FullValidationReport; state: VibePaperState }>(
    `/api/vibe/backtest/${encodeURIComponent(backtestId)}/validate`,
    { method: 'POST', body: JSON.stringify(opts ?? {}) }
  );

export const generateVibeStrategy = (payload: { prompt: string; symbol: string; timeframe: MarketInterval }) =>
  reqJson<{ ok: boolean; strategy?: StrategyRecord; state?: VibePaperState; error?: string }>(
    '/api/vibe/strategies/generate',
    { method: 'POST', body: JSON.stringify(payload) }
  );

export type DiscoveryLifecycleState =
  | 'DISCOVERED'
  | 'RESEARCHING'
  | 'BACKTESTING'
  | 'VALIDATING'
  | 'PAPER_CANDIDATE'
  | 'PAPER_ACTIVE'
  | 'PAUSED'
  | 'REJECTED'
  | 'RETIRED';

export interface DiscoveredStrategyRecord {
  id: string;
  alphaId: string;
  nickname: string;
  sourceLibrary: string;
  formula: string;
  requiredInputs: string[];
  symbols: string[];
  timeframe: MarketInterval;
  polarity: 1 | -1;
  lifecycle: DiscoveryLifecycleState;
  validationStatus: 'PASSED' | 'REJECTED' | 'INSUFFICIENT_DATA';
  rejectionReasons: string[];
  rankScore: number;
  rank: number | null;
  sampleBars: number;
  dataCoveragePct: number;
  informationCoefficient: number | null;
  icStability: number | null;
  combinedOos: {
    trades: number;
    netPnlUsd: number;
    netRoiPct: number;
    netExpectancyUsd: number;
    sharpeRatio: number;
    sortinoRatio: number;
    maxDrawdownPct: number;
    winRatePct: number;
    profitFactor: number | null;
    totalCostsUsd: number;
    turnoverX: number;
  };
  finalTest: {
    bars: number;
    trades: number;
    netPnlUsd: number;
    netExpectancyUsd: number;
    sharpeRatio: number;
    maxDrawdownPct: number;
    winRatePct: number;
  };
  validationChecks: {
    embargoBars: number;
    rawPValue: number;
    bhAdjustedQValue: number;
    bootstrapSharpeCiLower: number | null;
    bootstrapSharpeCiUpper: number | null;
    bootstrapProbPositive: number | null;
    monteCarloPValueSharpe: number | null;
    walkForwardProfitableWindows: number;
    walkForwardTotalWindows: number;
    walkForwardConsistencyPct: number;
    symbolStabilityScore: number;
  };
  symbolBreakdown: Array<{
    symbol: string;
    trades: number;
    netPnlUsd: number;
    netExpectancyUsd: number;
    winRatePct: number;
    maxDrawdownPct: number;
    sharpeRatio: number;
    dataCoveragePct: number;
  }>;
  regimeBreakdown: Array<{
    regime: string;
    trades: number;
    netPnlUsd: number;
    winRatePct: number;
    netExpectancyUsd: number;
  }>;
  oosTrades: Array<{
    id: string;
    split: string;
    symbol: string;
    side: 'LONG' | 'SHORT';
    entryTime: number;
    exitTime: number;
    entryPrice: number;
    exitPrice: number;
    notionalUsd: number;
    totalCostsUsd: number;
    netPnlUsd: number;
    exitReason: string;
    regime: string;
  }>;
  equityCurve: Array<{ time: number; equityUsd: number; drawdownPct: number; split: string }>;
  monthlyPerformance: Array<{ month: string; netPnlUsd: number; returnPct: number; trades: number }>;
  userApprovedForPaper: boolean;
  approvedAt: string | null;
  allocationPct: number;
  evaluatedAt: string;
}

export interface DiscoveryCatalogEntry {
  id: string;
  zoo: string;
  nickname: string | null;
  formula: string;
  requiredInputs: string[];
  extrasRequired: string[];
  executionStatus: 'EXECUTABLE' | 'MISSING_INPUT_DATA' | 'UNSUPPORTED_CROSS_SECTIONAL' | 'NOT_PORTED';
  reason: string;
}

export interface HistoricalDatasetMeta {
  symbol: string;
  interval: MarketInterval;
  source: string;
  totalBars: number;
  closedBars: number;
  firstOpenTime: number | null;
  lastOpenTime: number | null;
  coveragePct: number;
  gapCount: number;
  missingBars: number;
  duplicateCount: number;
  invalidCount: number;
  monotonic: boolean;
  updatedAt: number;
}

export interface ResearchSchedulerStatus {
  enabled: boolean;
  paused: boolean;
  running: boolean;
  intervalMs: number;
  timeframe: MarketInterval;
  symbols: string[];
  targetBars: number;
  lastRunAt: string | null;
  lastError: string | null;
  nextRunAt: string | null;
  runsCompleted: number;
}

export interface DiscoveryState {
  version: 1;
  updatedAt: string;
  catalogCoverage: {
    totalIndexed: number;
    executableCount: number;
    missingInputCount: number;
    crossSectionalCount: number;
    notPortedCount: number;
    byZoo: Record<string, { indexed: number; executable: number; missingInput: number; crossSectional: number; notPorted: number }>;
  };
  strategies: DiscoveredStrategyRecord[];
  runs: Array<{
    id: string;
    startedAt: string;
    finishedAt: string;
    durationMs: number;
    trigger: string;
    symbols: string[];
    timeframes: MarketInterval[];
    factorsEvaluated: number;
    passedCount: number;
    rejectedCount: number;
    insufficientDataCount: number;
    error: string | null;
  }>;
  datasets: HistoricalDatasetMeta[];
}

export const fetchDiscoveryState = () =>
  reqJson<{
    ok: boolean;
    discovery: DiscoveryState;
    scheduler: ResearchSchedulerStatus;
    cachedDatasets: HistoricalDatasetMeta[];
  }>('/api/vibe/discovery/state');

export const fetchDiscoveryCatalog = () =>
  reqJson<{
    ok: boolean;
    summary: DiscoveryState['catalogCoverage'];
    entries: DiscoveryCatalogEntry[];
  }>('/api/vibe/discovery/catalog');

export const runDiscoveryScan = (payload: {
  symbols?: string[];
  timeframe: MarketInterval;
  targetBars: number;
  zoos?: Array<'alpha101' | 'gtja191' | 'qlib158' | 'academic'>;
}) =>
  reqJson<{
    ok: boolean;
    discovery: DiscoveryState;
    scheduler: ResearchSchedulerStatus;
  }>('/api/vibe/discovery/run', { method: 'POST', body: JSON.stringify(payload) });

export const setDiscoveryLifecycle = (
  id: string,
  payload: { lifecycle: DiscoveryLifecycleState; userApproved?: boolean; allocationPct?: number }
) =>
  reqJson<{
    ok: boolean;
    strategy: DiscoveredStrategyRecord;
    discovery: DiscoveryState;
    paperState: VibePaperState;
  }>(`/api/vibe/discovery/strategies/${encodeURIComponent(id)}/lifecycle`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const updateDiscoveryScheduler = (payload: {
  action?: 'resume' | 'pause' | 'stop';
  intervalMs?: number;
  timeframe?: MarketInterval;
  targetBars?: number;
}) =>
  reqJson<{ ok: boolean; scheduler: ResearchSchedulerStatus }>('/api/vibe/discovery/scheduler', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const syncDiscoveryHistory = (payload: { symbol: string; interval: MarketInterval; targetBars: number }) =>
  reqJson<{ ok: boolean; meta: HistoricalDatasetMeta; datasets: HistoricalDatasetMeta[] }>(
    '/api/vibe/discovery/history/sync',
    { method: 'POST', body: JSON.stringify(payload) }
  );

export interface Phase4RegimePerfRow {
  regime: string;
  trades: number;
  netPnlUsd: number;
  netExpectancyUsd: number;
  winRatePct: number;
}

export interface Phase4StressResult {
  level: 'BASE' | 'STRESS_1_5X' | 'STRESS_2_0X';
  costMultiplier: number;
  trades: number;
  netPnlUsd: number;
  netExpectancyUsd: number;
  sharpeRatio: number;
  maxDrawdownPct: number;
  totalCostsUsd: number;
  survives: boolean;
}

export interface Phase4StrategyResult {
  id: string;
  kind: 'FACTOR' | 'COMBINATION';
  name: string;
  sourceLibrary: string;
  components: string[];
  description: string;
  timeframe: MarketInterval;
  symbols: string[];
  polarity: 1 | -1;
  paramCount: number;
  complexityPenalty: number;
  validationStatus: 'PASSED' | 'REJECTED' | 'INSUFFICIENT_DATA';
  rejectionReasons: string[];
  rankScore: number;
  rank: number | null;
  trainTrades: number;
  trainExpectancyUsd: number;
  valTrades: number;
  valNetPnlUsd: number;
  valExpectancyUsd: number;
  valSharpe: number;
  valMaxDdPct: number;
  holdoutTrades: number;
  holdoutNetPnlUsd: number;
  holdoutExpectancyUsd: number;
  holdoutSharpe: number;
  holdoutMaxDdPct: number;
  combinedOosTrades: number;
  combinedOosNetPnlUsd: number;
  combinedOosExpectancyUsd: number;
  combinedOosSharpe: number;
  combinedOosMaxDdPct: number;
  combinedOosWinRatePct: number;
  combinedOosCostsUsd: number;
  rawPValue: number;
  bhAdjustedQValue: number;
  bootstrapCiLower: number | null;
  bootstrapCiUpper: number | null;
  walkForwardConsistencyPct: number;
  positiveTrendRegimes: number;
  regimeBreakdown: Phase4RegimePerfRow[];
  costStress: Phase4StressResult[];
  evaluatedAt: string;
}

export interface Phase4State {
  version: 1;
  updatedAt: string;
  datasets: Array<HistoricalDatasetMeta & { spanDays?: number; retriesUsed?: number }>;
  holdoutRegistry: {
    consumedRanges: Array<{ id: string; label: string; timeframe: string; startIso: string; endIso: string; reason: string }>;
    frozenHoldouts: Array<{ id: string; timeframe: string; startIso: string; endIso: string; status: string; frozenAt: string; evaluationCount: number; note: string }>;
  };
  runs: Array<{
    id: string;
    startedAt: string;
    finishedAt: string;
    durationMs: number;
    timeframe: MarketInterval;
    symbols: string[];
    targetBars: number;
    totalUsableBarsPerSymbol: number;
    quarantinedBarsPerSymbol: number;
    holdoutId: string | null;
    holdoutStartIso: string | null;
    holdoutEndIso: string | null;
    factorsTested: number;
    combosTested: number;
    totalHypotheses: number;
    passedCount: number;
    rejectedCount: number;
    insufficientDataCount: number;
    error: string | null;
  }>;
  results: Phase4StrategyResult[];
  correlationMatrix: { factorIds: string[]; values: number[][] } | null;
}

export const fetchPhase4State = () =>
  reqJson<{
    ok: boolean;
    phase4: Phase4State;
    cachedDatasets: Array<HistoricalDatasetMeta & { spanDays?: number; retriesUsed?: number }>;
    running: boolean;
  }>('/api/vibe/discovery/phase4/state');

export const runPhase4Research = (payload: { timeframe: MarketInterval; symbols?: string[]; targetBars?: number }) =>
  reqJson<{
    ok: boolean;
    phase4: Phase4State;
    cachedDatasets: Array<HistoricalDatasetMeta & { spanDays?: number; retriesUsed?: number }>;
  }>('/api/vibe/discovery/phase4/run', { method: 'POST', body: JSON.stringify(payload) });

export const syncPhase4DeepHistory = (payload?: { timeframes?: MarketInterval[]; symbols?: string[] }) =>
  reqJson<{
    ok: boolean;
    datasets: Array<HistoricalDatasetMeta & { spanDays?: number; retriesUsed?: number }>;
  }>('/api/vibe/discovery/phase4/deep-sync', { method: 'POST', body: JSON.stringify(payload ?? {}) });

export type ForwardCandidateStatus =
  | 'OBSERVING'
  | 'INSUFFICIENT SAMPLE'
  | 'UNDERPERFORMING'
  | 'PROMISING — NOT VALIDATED'
  | 'VALIDATION COMPLETE'
  | 'REJECTED';

export interface ForwardCandidateView {
  config: {
    id: string;
    name: string;
    timeframe: MarketInterval;
    kind: 'FACTOR' | 'COMBINATION';
    components: string[];
    polarity: 1 | -1;
    description: string;
    phase4RankSummary: string;
    sourceRepoVersion: string;
    symbols: string[];
    executionAssumptions: Record<string, number>;
    frozenAt: string;
    configHashSha256: string;
  };
  firstObservationAt: string | null;
  userApprovedForMainPaper: boolean;
  metrics: {
    signalsObserved: number;
    skippedSignals: number;
    completedTrades: number;
    openPositions: number;
    cashBalanceUsd: number;
    equityUsd: number;
    netPnlUsd: number;
    unrealizedPnlUsd: number;
    netExpectancyUsd: number | null;
    winRatePct: number | null;
    profitFactor: number | null;
    sharpeRatio: number | null;
    sortinoRatio: number | null;
    maxDrawdownPct: number;
    avgHoldMinutes: number | null;
    turnoverX: number;
    totalCostsUsd: number;
    feesUsd: number;
    slippageUsd: number;
    spreadUsd: number;
    fundingUsd: number;
    ciLower: number | null;
    ciUpper: number | null;
    statisticallyMeaningful: boolean;
    costSensitivity: { baseNetPnlUsd: number; stress15xNetPnlUsd: number; stress20xNetPnlUsd: number };
    bySymbol: Array<{ symbol: string; trades: number; netPnlUsd: number; openNotionalUsd: number }>;
    byRegime: Array<{ regime: string; trades: number; netPnlUsd: number }>;
    status: ForwardCandidateStatus;
    statusNote: string;
  };
  recentSignals: Array<{
    id: string;
    symbol: string;
    timeframe: MarketInterval;
    barOpenTime: number;
    barCloseTime?: number;
    recordedAt: string;
    action: string;
    skipReason: string | null;
    signalValue: number;
    marketPrice: number;
    trendRegime: string;
    volRegime: string;
  }>;
  openPositions: Array<{
    id: string;
    symbol: string;
    side: 'LONG' | 'SHORT';
    entryPrice: number;
    currentPrice: number;
    notionalUsd: number;
    unrealizedPnlUsd: number;
    barsHeld: number;
  }>;
  recentTrades: Array<{
    id: string;
    symbol: string;
    side: 'LONG' | 'SHORT';
    entryPrice: number;
    exitPrice: number;
    totalCostsUsd: number;
    netPnlUsd: number;
    exitReason: string;
    holdMinutes: number;
  }>;
  equityCurve: Array<{ time: number; equityUsd: number }>;
}

export interface ForwardCandleProgress {
  symbol: string;
  timeframe: MarketInterval;
  openTime: number;
  closeTime: number;
  closePrice: number;
  processedAt: string;
}

export interface ForwardMonitoringView {
  schedulerActive: boolean;
  lastHeartbeatAt: string | null;
  lastDataRefreshAt: string | null;
  lastDataSource: Record<string, string>;
  lastProcessedCandle: ForwardCandleProgress[];
  nextExpectedCandleClose: Record<string, string>;
  missedOrDelayedCandleCount: number;
  duplicateProcessingCount: number;
  duplicatePreventedCount: number;
  schedulerErrorCount: number;
  recoveryEventCount: number;
  candidateCounters: Array<{
    candidateId: string;
    name: string;
    timeframe: MarketInterval;
    signalsObserved: number;
    skippedSignals: number;
  }>;
  configHashesValid: boolean;
}

export interface ForwardShadowPublicView {
  namespace: { botId: 'vibe_trading'; mode: 'PAPER'; accountId: 'vibe-forward-shadow' };
  paused: boolean;
  running: boolean;
  pollIntervalMs: number;
  createdAt: string;
  updatedAt: string;
  lastTickAt: string | null;
  lastError: string | null;
  candidates: ForwardCandidateView[];
  baselines: Array<{
    id: 'BUY_AND_HOLD' | 'SIMPLE_TREND' | 'CASH_BASELINE';
    label: string;
    equityUsd: number;
    netPnlUsd: number;
    returnPct: number;
    maxDrawdownPct: number;
    trades: number;
    costsUsd: number;
    note: string;
  }>;
  auditLogs: Array<{ id: string; timestamp: string; level: string; message: string }>;
  monitoring?: ForwardMonitoringView;
}

export const fetchForwardShadowState = () =>
  reqJson<{ ok: boolean; forward: ForwardShadowPublicView }>('/api/vibe/discovery/forward/state').then((r) => r.forward);

export const triggerForwardShadowTick = () =>
  reqJson<{
    ok: boolean;
    result: { signalsAdded: number; tradesClosed: number; errors: string[] };
    forward: ForwardShadowPublicView;
  }>('/api/vibe/discovery/forward/tick', { method: 'POST' });

export const controlForwardShadow = (action: 'pause' | 'resume') =>
  reqJson<{ ok: boolean; forward: ForwardShadowPublicView }>('/api/vibe/discovery/forward/control', {
    method: 'POST',
    body: JSON.stringify({ action }),
  });

export const approveForwardCandidate = (id: string, userApproved: boolean) =>
  reqJson<{ ok: boolean; forward: ForwardShadowPublicView }>(
    `/api/vibe/discovery/forward/candidates/${encodeURIComponent(id)}/approve`,
    { method: 'POST', body: JSON.stringify({ userApproved }) }
  );

export const fetchLiveStatus = () =>
  reqJson<{ ok: boolean; live: LiveAllStatus }>('/api/live/status').then((r) => r.live);

export const updateLiveRisk = (bot: 'arbitrage' | 'vibe_trading', limits: Partial<LiveRiskLimits>) =>
  reqJson<{ ok: boolean; status: LiveBotStatus; live: LiveAllStatus }>(`/api/live/${bot}/risk`, {
    method: 'POST',
    body: JSON.stringify(limits),
  });

export const checkLiveConnectivity = (bot: 'arbitrage' | 'vibe_trading') =>
  reqJson<{ ok: boolean; status: LiveBotStatus; live: LiveAllStatus }>(`/api/live/${bot}/check`, {
    method: 'POST',
  });

export const armLiveBot = (bot: 'arbitrage' | 'vibe_trading', confirmationPhrase: string, acknowledged: boolean) =>
  reqJson<{ ok: boolean; status: LiveBotStatus; live: LiveAllStatus }>(`/api/live/${bot}/arm`, {
    method: 'POST',
    body: JSON.stringify({ confirmationPhrase, acknowledged }),
  });

export const disarmLiveBot = (bot: 'arbitrage' | 'vibe_trading') =>
  reqJson<{ ok: boolean; status: LiveBotStatus; live: LiveAllStatus }>(`/api/live/${bot}/disarm`, {
    method: 'POST',
  });

export const emergencyStopLiveBot = (bot: 'arbitrage' | 'vibe_trading') =>
  reqJson<{ ok: boolean; live: LiveAllStatus }>(`/api/live/${bot}/emergency-stop`, { method: 'POST' });

export const clearEmergencyLiveBot = (bot: 'arbitrage' | 'vibe_trading') =>
  reqJson<{ ok: boolean; status: LiveBotStatus; live: LiveAllStatus }>(`/api/live/${bot}/clear-emergency`, {
    method: 'POST',
  });

export const triggerGlobalEmergencyStop = (reason: string) =>
  reqJson<{ ok: boolean; live: LiveAllStatus; vibe_trading: VibePaperState }>('/api/platform/emergency-stop', {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });

export const triggerDataBackup = () =>
  reqJson<{ ok: boolean; backupsCreated: string[]; dataFiles: Array<{ name: string; sizeBytes: number; updatedAt: string }> }>(
    '/api/platform/backup',
    { method: 'POST' }
  );


export interface ResearchProposalRecord {
  proposalId: string;
  source: string;
  adapterVersion: string;
  upstreamRevision: string;
  strategyId: string;
  strategyVersion: string;
  configHash: string;
  configManifest?: Record<string, unknown>;
  symbol: string;
  marketType: 'spot' | 'perp';
  timeframe: MarketInterval;
  direction: 'LONG' | 'SHORT' | 'FLAT';
  confidence: number;
  rationale: string;
  generatedAt: number;
  expiresAt: number;
  observedAt: number;
  dataSource: string;
  dataTimestamp: number;
  sampleSize: number;
  costModel: {
    feeBps: number;
    slippageBps: number;
    spreadBps: number;
    fundingBps?: number;
    borrowBps?: number;
  };
  receivedAt: number;
  status: 'RECEIVED_RESEARCH_ONLY';
  executionAllowed: false;
}

export const fetchResearchProposals = (token: string, limit = 100) =>
  reqJson<{
    ok: boolean;
    count: number;
    proposals: ResearchProposalRecord[];
    executionAllowed: false;
  }>(`/api/vibe/research-proposals?limit=${encodeURIComponent(String(limit))}`, {
    headers: { 'x-research-ingest-token': token },
  });


export interface ResearchReplayReadinessView {
  status: 'READY_FOR_REPLAY' | 'NOT_REPRODUCIBLE' | 'INVALID_HISTORICAL_DATA' | 'HOLDOUT_CONTAMINATED';
  reproducible: boolean;
  reasons: string[];
  strategyMapping: string | null;
  configHashVerified: boolean;
  split: {
    train: { startIndex: number; endIndexExclusive: number; startTime: number; endTime: number };
    validation: { startIndex: number; endIndexExclusive: number; startTime: number; endTime: number };
    holdout: { startIndex: number; endIndexExclusive: number; startTime: number; endTime: number };
    embargoBars: number;
    totalBars: number;
  } | null;
  executionAllowed: false;
}

export const assessResearchProposalReplayReadiness = (token: string, proposalId: string) =>
  reqJson<{ ok: boolean; proposalId: string; readiness: ResearchReplayReadinessView; executionAllowed: false }>(
    `/api/vibe/research-proposals/${encodeURIComponent(proposalId)}/replay-readiness`,
    { headers: { 'x-research-ingest-token': token } }
  );


export interface ResearchReplayWindowView {
  startTime: number;
  endTime: number;
  bars: number;
  metrics: BacktestSummaryMetrics;
}

export interface ResearchReplayResultView {
  status: 'REPLAYED_RESEARCH_ONLY';
  proposalId: string;
  strategyMapping: string;
  configHash: string;
  symbol: string;
  timeframe: string;
  marketType: 'spot';
  dataSource: ExchangeSource;
  datasetUpdatedAt: number;
  datasetBars: number;
  train: ResearchReplayWindowView;
  validation: ResearchReplayWindowView;
  holdout: ResearchReplayWindowView;
  costAssumptionsBps: { feePerSide: number; slippagePerSide: number; spreadPerSide: number };
  startingBalanceUsd: number;
  ranAt: string;
  executionAllowed: false;
}

export const runResearchProposalReplay = (token: string, proposalId: string) =>
  reqJson<{ ok: boolean; replay: ResearchReplayResultView; evidence: { stored: boolean; total: number; holdoutConsumed: boolean }; executionAllowed: false }>(
    `/api/vibe/research-proposals/${encodeURIComponent(proposalId)}/replay`,
    { method: 'POST', headers: { 'x-research-ingest-token': token } }
  );

export const fetchResearchReplays = (token: string, limit = 100) =>
  reqJson<{ ok: boolean; count: number; replays: ResearchReplayResultView[]; executionAllowed: false }>(
    `/api/vibe/research-replays?limit=${Math.max(1, Math.min(100, Math.floor(limit)))}`,
    { headers: { 'x-research-ingest-token': token } }
  );
