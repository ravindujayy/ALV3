import type { MarketInterval } from '../aiTypes';

export type EpistemicCategory = 'VERIFIED' | 'INFERRED' | 'HYPOTHESIS' | 'UNAVAILABLE';

export type GrokExecutableStrategyId =
  | 'grok_trend_momentum'
  | 'grok_rsi_pullback'
  | 'grok_atr_breakout'
  | 'grok_atr_ema200'
  | 'grok_mean_reversion'
  | 'grok_200dma_rsi10';

export type GrokEngineStatus = 'running' | 'paused' | 'stopped' | 'emergency_stopped';

export interface GrokRuleDefinition {
  id: string;
  name: string;
  category: EpistemicCategory;
  executable: boolean;
  strategyId?: GrokExecutableStrategyId;
  summary: string;
  evidenceNote: string;
  parameters?: Record<string, number>;
  defaultStopLossPct?: number;
  defaultTakeProfitPct?: number;
}

export interface GrokRiskConfig {
  startingCapitalUsd: number;
  maxPositionPct: number;
  maxTotalExposurePct: number;
  maxOpenPositions: number;
  maxDrawdownPct: number;
  dailyLossLimitUsd: number;
  takerFeeBps: number;
  slippageBps: number;
  spreadBps: number;
  defaultStopLossPct: number;
  defaultTakeProfitPct: number;
}

export interface GrokPosition {
  id: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  strategyId: GrokExecutableStrategyId | 'manual';
  entryPrice: number;
  currentPrice: number;
  qty: number;
  notionalUsd: number;
  entryCostUsd: number;
  stopLossPrice: number;
  takeProfitPrice: number;
  unrealizedPnlUsd: number;
  openedAt: number;
  note?: string;
}

export interface GrokTrade {
  id: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  strategyId: GrokExecutableStrategyId | 'manual';
  entryPrice: number;
  exitPrice: number;
  qty: number;
  notionalUsd: number;
  grossPnlUsd: number;
  totalCostsUsd: number;
  netPnlUsd: number;
  exitReason: 'MANUAL' | 'STOP_LOSS' | 'TAKE_PROFIT' | 'EMERGENCY_STOP';
  openedAt: number;
  closedAt: number;
  note?: string;
}

export interface GrokEquityPoint {
  timestamp: number;
  equityUsd: number;
  drawdownPct: number;
}

export interface GrokSplitMetrics {
  split: 'TRAIN' | 'VALIDATION' | 'HOLDOUT';
  bars: number;
  startIso: string;
  endIso: string;
  trades: number;
  winRatePct: number;
  netPnlUsd: number;
  returnPct: number;
  totalCostsUsd: number;
  maxDrawdownPct: number;
  profitFactor: number | null;
  sharpeRatio: number;
}

export interface GrokBootstrapReport {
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

export interface GrokBacktestReport {
  id: string;
  strategyId: GrokExecutableStrategyId;
  strategyName: string;
  epistemicCategory: EpistemicCategory;
  symbol: string;
  interval: MarketInterval;
  startingCapitalUsd: number;
  positionPct: number;
  stopLossPct: number;
  takeProfitPct: number;
  takerFeeBps: number;
  slippageBps: number;
  spreadBps: number;
  holdoutRangeKey: string;
  holdoutPreviouslyConsumed: boolean;
  ranAt: string;
  candleCount: number;
  splits: {
    train: GrokSplitMetrics;
    validation: GrokSplitMetrics;
    holdout: GrokSplitMetrics;
  };
  overall: {
    trades: number;
    winRatePct: number;
    netPnlUsd: number;
    returnPct: number;
    totalCostsUsd: number;
    maxDrawdownPct: number;
    profitFactor: number | null;
  };
  bootstrapRisk: GrokBootstrapReport | { ok: false; error: string };
  blockBootstrapRisk: GrokBootstrapReport | { ok: false; error: string };
  equityCurve: Array<{
    timestamp: number;
    equityUsd: number;
    drawdownPct: number;
    split: 'TRAIN' | 'VALIDATION' | 'HOLDOUT';
  }>;
  trades: Array<{
    id: string;
    split: 'TRAIN' | 'VALIDATION' | 'HOLDOUT';
    side: 'LONG' | 'SHORT';
    entryTime: number;
    exitTime: number;
    entryPrice: number;
    exitPrice: number;
    notionalUsd: number;
    grossPnlUsd: number;
    totalCostsUsd: number;
    netPnlUsd: number;
    exitReason: string;
    barsHeld: number;
  }>;
}

export interface GrokEvidenceRecord {
  id: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  exitPrice: number | null;
  netPnlUsd: number | null;
  returnPct: number | null;
  holdMinutes: number | null;
  timestamp: string;
  sourceLabel: string;
  note?: string;
}

export interface GrokEvidenceSummary {
  count: number;
  closedCount: number;
  winRatePct: number | null;
  longCount: number;
  shortCount: number;
  longBiasPct: number | null;
  avgReturnPct: number | null;
  medianHoldMinutes: number | null;
  totalNetPnlUsd: number | null;
  topSymbols: Array<{ symbol: string; count: number; sharePct: number }>;
}

export interface GrokPortfolioSummary {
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
  maxDrawdownPct: number;
  dailyLossUsd: number;
  winRatePct: number;
  profitFactor: number | null;
  closedTradesCount: number;
  openPositionsCount: number;
}

export interface GrokPaperState {
  version: 1;
  namespace: { botId: 'grok_bot'; mode: 'PAPER'; accountId: 'grok-paper-default' };
  status: GrokEngineStatus;
  pauseReason: string | null;
  activeStrategyId: GrokExecutableStrategyId;
  symbols: string[];
  risk: GrokRiskConfig;
  cashBalanceUsd: number;
  peakEquityUsd: number;
  dailyLossDate: string;
  dailyLossUsd: number;
  lastTickAt: number | null;
  lastTickError: string | null;
  positions: GrokPosition[];
  trades: GrokTrade[];
  equityCurve: GrokEquityPoint[];
  consumedHoldouts: string[];
  backtests: GrokBacktestReport[];
  evidence: GrokEvidenceRecord[];
  savedAt: number;
  summary: GrokPortfolioSummary;
  evidenceSummary: GrokEvidenceSummary;
  ruleCounts: Record<EpistemicCategory, number>;
}

export interface GrokStatusResponse {
  ok: boolean;
  namespace: { botId: 'grok_bot'; mode: 'PAPER'; accountId: 'grok-paper-default' };
  status: GrokEngineStatus;
  mode: 'PAPER';
  cryptoOnly: true;
  liveTradingEnabled: false;
  activeStrategyId: GrokExecutableStrategyId;
  symbolsCount: number;
  ruleCounts: Record<EpistemicCategory, number>;
  consumedHoldoutsCount: number;
  backtestsCount: number;
  evidenceCount: number;
  lastTickAt: number | null;
  lastTickError: string | null;
  summary: GrokPortfolioSummary;
}

export interface GrokRulesResponse {
  ok: boolean;
  cryptoOnly: true;
  rules: GrokRuleDefinition[];
  epistemicNotice: string;
}

export interface PlatformPortfolioEngine {
  id: 'vibe_trading' | 'arbitrage' | 'grok_bot';
  label: string;
  mode: 'PAPER';
  namespace: { botId: string; mode: string; accountId: string };
  status: string;
  unit: 'USD' | 'WETH';
  equity: number;
  startingCapital: number;
  netPnl: number;
  netPnlUsdApprox?: number | null;
  returnPct: number;
  drawdownPct: number | null;
  winRatePct: number;
  openPositions: number;
  closedTrades: number;
  note: string;
}

export interface PlatformPortfolioSummary {
  generatedAt: number;
  ledgersIsolated: true;
  engines: PlatformPortfolioEngine[];
}

async function reqJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : `Request failed (${res.status})`);
  }
  return data as T;
}

export const fetchGrokStatus = () => reqJson<GrokStatusResponse>('/api/grok/status');
export const fetchGrokRules = () => reqJson<GrokRulesResponse>('/api/grok/rules');
export const fetchGrokPaperState = () => reqJson<GrokPaperState>('/api/grok/paper/state');

export const grokLifecycleAction = (
  action: 'start' | 'stop' | 'pause' | 'resume' | 'emergency-stop' | 'reset' | 'tick',
  reason?: string
) =>
  reqJson<{ ok: boolean; state: GrokPaperState; updated?: number; closed?: number; opened?: number; error?: string | null }>(
    `/api/grok/paper/${action}`,
    { method: 'POST', body: JSON.stringify(reason ? { reason } : {}) }
  );

export const setGrokStrategy = (strategyId: GrokExecutableStrategyId) =>
  reqJson<{ ok: boolean; state: GrokPaperState }>('/api/grok/paper/strategy', {
    method: 'POST',
    body: JSON.stringify({ strategyId }),
  });

export const updateGrokRisk = (patch: Partial<GrokRiskConfig>) =>
  reqJson<{ ok: boolean; state: GrokPaperState }>('/api/grok/paper/risk', {
    method: 'POST',
    body: JSON.stringify(patch),
  });

export const addGrokSymbol = (symbol: string) =>
  reqJson<{ ok: boolean; state: GrokPaperState }>('/api/grok/paper/symbols', {
    method: 'POST',
    body: JSON.stringify({ symbol }),
  });

export const removeGrokSymbol = (symbol: string) =>
  reqJson<{ ok: boolean; state: GrokPaperState }>(
    `/api/grok/paper/symbols/${encodeURIComponent(symbol)}`,
    { method: 'DELETE' }
  );

export const openGrokPaperOrder = (input: {
  symbol: string;
  side: 'LONG' | 'SHORT';
  notionalUsd: number;
  stopLossPct?: number;
  takeProfitPct?: number;
  strategyId?: GrokExecutableStrategyId | 'manual';
  note?: string;
}) =>
  reqJson<{ ok: boolean; position: GrokPosition; state: GrokPaperState }>('/api/grok/paper/order', {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const closeGrokPosition = (id: string) =>
  reqJson<{ ok: boolean; trade: GrokTrade; state: GrokPaperState }>(
    `/api/grok/paper/positions/${encodeURIComponent(id)}/close`,
    { method: 'POST' }
  );

export const runGrokBacktestApi = (input: {
  strategyId: GrokExecutableStrategyId;
  symbol: string;
  interval: MarketInterval;
  limit?: number;
  positionPct?: number;
  stopLossPct?: number;
  takeProfitPct?: number;
  takerFeeBps?: number;
  slippageBps?: number;
  spreadBps?: number;
}) =>
  reqJson<{ ok: boolean; report: GrokBacktestReport; state: GrokPaperState }>('/api/grok/backtest', {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const importGrokEvidence = (
  records: Array<{
    symbol: string;
    side: 'LONG' | 'SHORT';
    entryPrice: number;
    exitPrice?: number | null;
    netPnlUsd?: number | null;
    returnPct?: number | null;
    holdMinutes?: number | null;
    timestamp?: string;
    sourceLabel?: string;
    note?: string;
  }>
) =>
  reqJson<{
    ok: boolean;
    importedCount: number;
    rejected: Array<{ index: number; symbol: string; reason: string }>;
    state: GrokPaperState;
  }>('/api/grok/evidence/import', {
    method: 'POST',
    body: JSON.stringify({ records }),
  });

export const deleteGrokEvidence = (id: string) =>
  reqJson<{ ok: boolean; state: GrokPaperState }>(`/api/grok/evidence/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });

export const fetchPlatformPortfolioSummary = () =>
  reqJson<PlatformPortfolioSummary>('/api/platform/portfolio-summary');
