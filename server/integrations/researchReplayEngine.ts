import type { BacktestSummaryMetrics, DataValidationReport, ExchangeSource, OhlcvCandle, StrategyConfig } from '../../src/aiTypes.ts';
import { runBacktestOnCandles } from '../ai/backtester.ts';
import { validateStrategyConfig } from '../ai/strategyEngine.ts';
import { hashResearchConfigManifest, type NormalizedResearchProposal } from './researchProposal.ts';
import { assessResearchReplayReadiness, type ResearchReplayConsumedRange, type ResearchReplayAdapterKey } from './researchReplayReadiness.ts';

export const ALV3_RULE_ADAPTER_ID = 'alv3-rule-config';
export const ALV3_RULE_ADAPTER_VERSION = '1.0.0';
export const RESEARCH_REPLAY_STARTING_BALANCE_USD = 10_000;
const ENGINE_ID = 'alv3-rule-engine';

export interface NativeResearchManifest {
  engine: typeof ENGINE_ID;
  engineVersion: typeof ALV3_RULE_ADAPTER_VERSION;
  strategyConfig: Record<string, unknown>;
}
export interface ResearchReplayWindowMetrics {
  startTime: number;
  endTime: number;
  bars: number;
  metrics: BacktestSummaryMetrics;
}
export interface NativeResearchReplayResult {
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
  train: ResearchReplayWindowMetrics;
  validation: ResearchReplayWindowMetrics;
  holdout: ResearchReplayWindowMetrics;
  costAssumptionsBps: { feePerSide: number; slippagePerSide: number; spreadPerSide: number };
  startingBalanceUsd: number;
  ranAt: string;
  executionAllowed: false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function resolveNativeStrategy(proposal: NormalizedResearchProposal): StrategyConfig {
  if (proposal.strategyId !== ALV3_RULE_ADAPTER_ID || proposal.strategyVersion !== ALV3_RULE_ADAPTER_VERSION) {
    throw new Error('No native ALV3 rule adapter matches this strategy ID and version.');
  }
  if (proposal.marketType !== 'spot') throw new Error('The first native replay adapter supports spot markets only; perpetual funding/borrow replay is not enabled.');
  if (proposal.direction === 'FLAT') throw new Error('A FLAT proposal does not contain an executable strategy configuration.');
  const manifest = proposal.configManifest;
  if (!isRecord(manifest) || Object.keys(manifest).sort().join(',') !== 'engine,engineVersion,strategyConfig' ||
      manifest.engine !== ENGINE_ID || manifest.engineVersion !== ALV3_RULE_ADAPTER_VERSION || !isRecord(manifest.strategyConfig)) {
    throw new Error('configManifest must contain exactly engine, engineVersion and strategyConfig for the ALV3 native adapter.');
  }
  if (hashResearchConfigManifest(manifest) !== proposal.configHash.toLowerCase()) {
    throw new Error('The stored configuration manifest no longer matches the proposal SHA-256 hash.');
  }
  const config = validateStrategyConfig(manifest.strategyConfig);
  const normalizedConfigJson = JSON.parse(JSON.stringify(config)) as Record<string, unknown>;
  if (hashResearchConfigManifest(normalizedConfigJson) !== hashResearchConfigManifest(manifest.strategyConfig)) {
    throw new Error('Strategy configuration is incomplete, non-canonical or requires silent normalization; replay refused.');
  }
  if (config.symbol !== proposal.symbol || config.timeframe !== proposal.timeframe || config.marketType !== 'spot') {
    throw new Error('Strategy configuration symbol, timeframe or market type does not match the proposal.');
  }
  if (proposal.direction === 'LONG' && config.direction !== 'LONG' && config.direction !== 'BOTH') {
    throw new Error('Proposal direction LONG conflicts with the native strategy configuration.');
  }
  if (proposal.direction === 'SHORT' && config.direction !== 'SHORT' && config.direction !== 'BOTH') {
    throw new Error('Proposal direction SHORT conflicts with the native strategy configuration.');
  }
  return {
    ...config,
    fees: {
      ...config.fees,
      takerBps: Math.max(config.fees.takerBps, proposal.costModel.feeBps),
      slippageBps: Math.max(config.fees.slippageBps, proposal.costModel.slippageBps),
      spreadBps: Math.max(config.fees.spreadBps ?? 0, proposal.costModel.spreadBps),
    },
  };
}

function requiredWarmupBars(config: StrategyConfig): number {
  let largest = 50;
  const visit = (value: unknown) => {
    if (Array.isArray(value)) { value.forEach(visit); return; }
    if (!isRecord(value)) return;
    for (const key of ['period', 'fastPeriod', 'slowPeriod', 'signalPeriod', 'emaPeriod']) {
      const candidate = value[key];
      if (typeof candidate === 'number' && Number.isFinite(candidate)) largest = Math.max(largest, candidate);
    }
    Object.values(value).forEach(visit);
  };
  visit(config);
  return largest + 30;
}

function validationForWindow(candles: OhlcvCandle[], intervalMs: number): DataValidationReport {
  const first = candles[0];
  const last = candles[candles.length - 1];
  return {
    totalCandles: candles.length, closedCandles: candles.filter((c) => c.closed).length,
    gapCount: 0, missingIntervals: 0, duplicateCount: 0, invalidCandleCount: 0,
    firstTimestamp: first?.openTime ?? null, lastTimestamp: last?.openTime ?? null,
    ageMs: 0, isStale: false, expectedIntervalMs: intervalMs, warnings: [],
  };
}

export function nativeResearchAdapterKey(source: string): ResearchReplayAdapterKey | null {
  return source ? { source, strategyId: ALV3_RULE_ADAPTER_ID, strategyVersion: ALV3_RULE_ADAPTER_VERSION } : null;
}

export function runNativeResearchReplay(params: {
  proposal: NormalizedResearchProposal;
  candles: OhlcvCandle[];
  dataSource: ExchangeSource;
  datasetUpdatedAt: number;
  consumedRanges?: readonly ResearchReplayConsumedRange[];
  now?: number;
}): NativeResearchReplayResult {
  const config = resolveNativeStrategy(params.proposal);
  const adapter = nativeResearchAdapterKey(params.proposal.source);
  const readiness = assessResearchReplayReadiness({
    proposal: params.proposal, registeredAdapters: adapter ? [adapter] : [],
    candles: params.candles, consumedRanges: params.consumedRanges, now: params.now,
  });
  if (!readiness.reproducible || !readiness.split) {
    throw new Error('Replay readiness rejected: ' + readiness.status + '. ' + readiness.reasons.join(' '));
  }
  const { split } = readiness;
  const windows = {
    train: params.candles.slice(split.train.startIndex, split.train.endIndexExclusive),
    validation: params.candles.slice(split.validation.startIndex, split.validation.endIndexExclusive),
    holdout: params.candles.slice(split.holdout.startIndex, split.holdout.endIndexExclusive),
  };
  const warmup = requiredWarmupBars(config);
  for (const [name, window] of Object.entries(windows)) {
    if (window.length < warmup + 30) throw new Error(name + ' window has ' + window.length + ' bars; native strategy requires at least ' + (warmup + 30) + ' bars including indicator warm-up.');
  }
  const intervalMs = params.proposal.timeframe === '1m' ? 60_000 : params.proposal.timeframe === '3m' ? 180_000 : params.proposal.timeframe === '5m' ? 300_000 : params.proposal.timeframe === '15m' ? 900_000 : params.proposal.timeframe === '1h' ? 3_600_000 : params.proposal.timeframe === '4h' ? 14_400_000 : 86_400_000;
  const evaluate = (window: OhlcvCandle[]): ResearchReplayWindowMetrics => {
    const report = runBacktestOnCandles({
      strategyId: params.proposal.strategyId, strategyName: config.name, config, candles: window,
      source: params.dataSource, validation: validationForWindow(window, intervalMs),
      startingBalanceUsd: RESEARCH_REPLAY_STARTING_BALANCE_USD, useMakerFees: false, includeFunding: false,
    });
    return { startTime: window[0].openTime, endTime: window[window.length - 1].closeTime, bars: window.length, metrics: report.metrics };
  };
  return {
    status: 'REPLAYED_RESEARCH_ONLY', proposalId: params.proposal.proposalId,
    strategyMapping: params.proposal.source + ':' + ALV3_RULE_ADAPTER_ID + '@' + ALV3_RULE_ADAPTER_VERSION,
    configHash: params.proposal.configHash, symbol: params.proposal.symbol, timeframe: params.proposal.timeframe,
    marketType: 'spot', dataSource: params.dataSource, datasetUpdatedAt: params.datasetUpdatedAt, datasetBars: params.candles.length,
    train: evaluate(windows.train), validation: evaluate(windows.validation), holdout: evaluate(windows.holdout),
    costAssumptionsBps: { feePerSide: config.fees.takerBps, slippagePerSide: config.fees.slippageBps, spreadPerSide: (config.fees.spreadBps ?? 0) / 2 },
    startingBalanceUsd: RESEARCH_REPLAY_STARTING_BALANCE_USD, ranAt: new Date(params.now ?? Date.now()).toISOString(), executionAllowed: false,
  };
}