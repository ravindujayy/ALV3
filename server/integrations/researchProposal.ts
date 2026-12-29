import { createHash } from 'node:crypto';
import type { MarketInterval } from '../../src/aiTypes.ts';

export const RESEARCH_ADAPTER_SOURCES = [
  'tradingagents',
  'vibe-trading',
  'autohedge',
  'freqtrade',
  'howtrader',
  'ccxt',
  'riskfolio',
  'custom-research',
] as const;

export type ResearchAdapterSource = (typeof RESEARCH_ADAPTER_SOURCES)[number];
export type ResearchMarketType = 'spot' | 'perp';
export type ResearchDirection = 'LONG' | 'SHORT' | 'FLAT';

export interface ResearchProposalInput {
  proposalId: string;
  source: string;
  adapterVersion: string;
  upstreamRevision: string;
  strategyId: string;
  strategyVersion: string;
  configHash: string;
  symbol: string;
  marketType: string;
  timeframe: string;
  direction: string;
  confidence: number;
  rationale: string;
  generatedAt: number;
  expiresAt: number;
  observedAt: number;
  dataSource: string;
  dataTimestamp: number;
  sampleSize: number;
  configManifest?: Record<string, unknown>;
  costModel: {
    feeBps: number;
    slippageBps: number;
    spreadBps: number;
    fundingBps?: number;
    borrowBps?: number;
  };
}

export interface NormalizedResearchProposal extends Omit<
  ResearchProposalInput,
  'source' | 'marketType' | 'timeframe' | 'direction' | 'symbol'
> {
  source: ResearchAdapterSource;
  marketType: ResearchMarketType;
  timeframe: MarketInterval;
  direction: ResearchDirection;
  symbol: string;
  receivedAt: number;
  status: 'RECEIVED_RESEARCH_ONLY';
  executionAllowed: false;
}

export type ResearchProposalValidationCode =
  | 'INVALID_SCHEMA'
  | 'UNSUPPORTED_SOURCE'
  | 'INVALID_IDENTIFIER'
  | 'INVALID_HASH'
  | 'UNSUPPORTED_INSTRUMENT'
  | 'UNSUPPORTED_TIMEFRAME'
  | 'INVALID_DIRECTION'
  | 'INVALID_NUMERIC_VALUE'
  | 'INVALID_TIMESTAMP'
  | 'STALE_PROPOSAL'
  | 'EXPIRED_PROPOSAL'
  | 'FUTURE_TIMESTAMP'
  | 'MISSING_PROVENANCE'
  | 'INSUFFICIENT_SAMPLE'
  | 'INVALID_COST_MODEL';

export type ResearchProposalValidation =
  | { ok: true; proposal: NormalizedResearchProposal }
  | { ok: false; code: ResearchProposalValidationCode; message: string };

export interface ResearchProposalValidationOptions {
  now?: number;
  maxAgeMs?: number;
  maxFutureSkewMs?: number;
  minSampleSize?: number;
  allowedSymbols?: readonly string[];
  allowedTimeframes?: readonly MarketInterval[];
  allowedSources?: readonly ResearchAdapterSource[];
}

const VALID_TIMEFRAMES = new Set<MarketInterval>(['1m', '3m', '5m', '15m', '1h', '4h', '1d']);
const IDENTIFIER = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,119}$/;
const SHA256 = /^[a-f0-9]{64}$/i;
const DEFAULT_SYMBOL = /^[A-Z0-9]{2,30}USDT$/;

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Config manifest numbers must be finite.');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return '{' + Object.keys(record).filter((key) => record[key] !== undefined).sort().map((key) => JSON.stringify(key) + ':' + canonicalJson(record[key])).join(',') + '}';
  }
  throw new Error('Config manifest must contain JSON-compatible values only.');
}

export function hashResearchConfigManifest(manifest: Record<string, unknown>): string {
  return createHash('sha256').update(canonicalJson(manifest)).digest('hex');
}

function reject(code: ResearchProposalValidationCode, message: string): ResearchProposalValidation {
  return { ok: false, code, message };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function validIdentifier(value: unknown): value is string {
  return typeof value === 'string' && IDENTIFIER.test(value.trim());
}

/**
 * Validates an external strategy proposal as research evidence only.
 * It deliberately has no dependency on account state, risk sizing or order APIs.
 */
export function validateResearchProposal(
  rawInput: unknown,
  options: ResearchProposalValidationOptions = {},
): ResearchProposalValidation {
  if (!isRecord(rawInput) || !isRecord(rawInput.costModel)) {
    return reject('INVALID_SCHEMA', 'Proposal and costModel must be objects.');
  }
  // The runtime guards below validate every field before it is trusted.
  const input = rawInput as unknown as ResearchProposalInput;

  const now = options.now ?? Date.now();
  const maxAgeMs = options.maxAgeMs ?? 15 * 60_000;
  const maxFutureSkewMs = options.maxFutureSkewMs ?? 60_000;
  const minSampleSize = options.minSampleSize ?? 30;
  if (!finite(now) || !finite(maxAgeMs) || maxAgeMs <= 0 || !finite(maxFutureSkewMs) || maxFutureSkewMs < 0) {
    return reject('INVALID_NUMERIC_VALUE', 'Validation clock and freshness limits must be finite and valid.');
  }

  const source = typeof input.source === 'string' ? input.source.trim() : '';
  const allowedSources = options.allowedSources ?? RESEARCH_ADAPTER_SOURCES;
  if (!allowedSources.includes(source as ResearchAdapterSource)) {
    return reject('UNSUPPORTED_SOURCE', 'Research source is not allowlisted.');
  }

  const identifiers = [
    input.proposalId,
    input.adapterVersion,
    input.upstreamRevision,
    input.strategyId,
    input.strategyVersion,
    input.dataSource,
  ];
  if (!identifiers.every(validIdentifier)) {
    return reject('INVALID_IDENTIFIER', 'Proposal, adapter, revision, strategy and data-source identifiers are required.');
  }

  if (typeof input.configHash !== 'string' || !SHA256.test(input.configHash)) {
    return reject('INVALID_HASH', 'configHash must be a 64-character SHA-256 hex digest.');
  }

  let configManifest: Record<string, unknown> | undefined;
  if (input.configManifest !== undefined) {
    if (!isRecord(input.configManifest)) return reject('INVALID_SCHEMA', 'configManifest must be a JSON object when supplied.');
    try {
      const serialized = canonicalJson(input.configManifest);
      if (Buffer.byteLength(serialized, 'utf8') > 16_384) return reject('INVALID_SCHEMA', 'configManifest exceeds the 16 KiB limit.');
      const actualHash = createHash('sha256').update(serialized).digest('hex');
      if (actualHash !== input.configHash.toLowerCase()) return reject('INVALID_HASH', 'configManifest does not match the declared SHA-256 configHash.');
      configManifest = JSON.parse(serialized) as Record<string, unknown>;
    } catch (error) {
      return reject('INVALID_SCHEMA', error instanceof Error ? error.message : 'Invalid configManifest.');
    }
  }

  const symbol = typeof input.symbol === 'string' ? input.symbol.trim().toUpperCase() : '';
  const marketType = input.marketType;
  const allowedSymbols = options.allowedSymbols;
  const symbolAllowed = allowedSymbols
    ? allowedSymbols.includes(symbol)
    : DEFAULT_SYMBOL.test(symbol);
  if (!symbolAllowed || (marketType !== 'spot' && marketType !== 'perp')) {
    return reject('UNSUPPORTED_INSTRUMENT', 'Symbol or market type is not supported by this research intake.');
  }

  const timeframe = input.timeframe;
  const allowedTimeframes = options.allowedTimeframes ?? [...VALID_TIMEFRAMES];
  if (typeof timeframe !== 'string' || !VALID_TIMEFRAMES.has(timeframe as MarketInterval) ||
      !allowedTimeframes.includes(timeframe as MarketInterval)) {
    return reject('UNSUPPORTED_TIMEFRAME', 'Timeframe is not supported.');
  }

  if (input.direction !== 'LONG' && input.direction !== 'SHORT' && input.direction !== 'FLAT') {
    return reject('INVALID_DIRECTION', 'Direction must be LONG, SHORT or FLAT.');
  }

  if (!finite(input.confidence) || input.confidence < 0 || input.confidence > 1 ||
      !finite(input.sampleSize) || !Number.isInteger(input.sampleSize) || input.sampleSize < minSampleSize) {
    return reject('INVALID_NUMERIC_VALUE', 'Confidence must be 0..1 and sampleSize must be a sufficient positive integer.');
  }

  if (typeof input.rationale !== 'string' || input.rationale.trim().length < 8 || input.rationale.length > 2000) {
    return reject('MISSING_PROVENANCE', 'A concise, meaningful research rationale is required.');
  }

  const timestamps = [input.generatedAt, input.expiresAt, input.observedAt, input.dataTimestamp];
  if (!timestamps.every(finite) || timestamps.some((v) => v <= 0)) {
    return reject('INVALID_TIMESTAMP', 'All proposal timestamps must be positive finite Unix milliseconds.');
  }
  if (input.generatedAt > now + maxFutureSkewMs || input.observedAt > now + maxFutureSkewMs ||
      input.dataTimestamp > now + maxFutureSkewMs) {
    return reject('FUTURE_TIMESTAMP', 'Proposal or market-data timestamp is too far in the future.');
  }
  if (input.expiresAt <= now) {
    return reject('EXPIRED_PROPOSAL', 'Proposal has expired.');
  }
  if (input.generatedAt > input.expiresAt || input.observedAt > input.generatedAt ||
      input.dataTimestamp > input.observedAt) {
    return reject('INVALID_TIMESTAMP', 'Proposal timestamps are not in chronological order.');
  }
  if (now - input.generatedAt > maxAgeMs || now - input.dataTimestamp > maxAgeMs) {
    return reject('STALE_PROPOSAL', 'Proposal or its underlying market data is stale.');
  }

  const costModel = input.costModel;
  const costValues = [costModel.feeBps, costModel.slippageBps, costModel.spreadBps];
  if (!costValues.every((v) => finite(v) && v >= 0) ||
      (costModel.fundingBps !== undefined && (!finite(costModel.fundingBps) || costModel.fundingBps < 0)) ||
      (costModel.borrowBps !== undefined && (!finite(costModel.borrowBps) || costModel.borrowBps < 0))) {
    return reject('INVALID_COST_MODEL', 'Fee, slippage, spread, funding and borrow assumptions must be finite non-negative basis points.');
  }

  const proposal: NormalizedResearchProposal = {
    proposalId: input.proposalId.trim(),
    source: source as ResearchAdapterSource,
    adapterVersion: input.adapterVersion.trim(),
    upstreamRevision: input.upstreamRevision.trim(),
    strategyId: input.strategyId.trim(),
    strategyVersion: input.strategyVersion.trim(),
    configHash: input.configHash.toLowerCase(),
    ...(configManifest ? { configManifest } : {}),
    symbol,
    marketType,
    timeframe: timeframe as MarketInterval,
    direction: input.direction,
    confidence: input.confidence,
    rationale: input.rationale.trim(),
    generatedAt: input.generatedAt,
    expiresAt: input.expiresAt,
    observedAt: input.observedAt,
    dataSource: input.dataSource.trim(),
    dataTimestamp: input.dataTimestamp,
    sampleSize: input.sampleSize,
    costModel: {
      feeBps: costModel.feeBps as number,
      slippageBps: costModel.slippageBps as number,
      spreadBps: costModel.spreadBps as number,
      ...(costModel.fundingBps === undefined ? {} : { fundingBps: costModel.fundingBps as number }),
      ...(costModel.borrowBps === undefined ? {} : { borrowBps: costModel.borrowBps as number }),
    },
    receivedAt: now,
    status: 'RECEIVED_RESEARCH_ONLY',
    executionAllowed: false,
  };
  return { ok: true, proposal };
}
