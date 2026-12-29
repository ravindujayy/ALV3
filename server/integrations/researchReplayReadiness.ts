import type { MarketInterval, OhlcvCandle } from '../../src/aiTypes.ts';
import { hashResearchConfigManifest, type NormalizedResearchProposal } from './researchProposal.ts';
import { INTERVAL_MS } from '../ai/marketData.ts';

export interface ResearchReplayAdapterKey { source: string; strategyId: string; strategyVersion: string; }
export interface ResearchReplaySplit {
  train: { startIndex: number; endIndexExclusive: number; startTime: number; endTime: number };
  validation: { startIndex: number; endIndexExclusive: number; startTime: number; endTime: number };
  holdout: { startIndex: number; endIndexExclusive: number; startTime: number; endTime: number };
  embargoBars: number;
  totalBars: number;
}
export interface ResearchReplayConsumedRange { timeframe: MarketInterval | 'ALL'; startMs: number; endMs: number; id: string; }
export type ResearchReplayReadinessStatus = 'READY_FOR_REPLAY' | 'NOT_REPRODUCIBLE' | 'INVALID_HISTORICAL_DATA' | 'HOLDOUT_CONTAMINATED';
export interface ResearchReplayReadiness {
  status: ResearchReplayReadinessStatus;
  reproducible: boolean;
  reasons: string[];
  strategyMapping: string | null;
  configHashVerified: boolean;
  split: ResearchReplaySplit | null;
  executionAllowed: false;
}

function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

export function validateReplayCandles(candles: OhlcvCandle[], interval: MarketInterval, now = Date.now(), maxAgeIntervals = 3): string[] {
  const reasons: string[] = [];
  if (!Array.isArray(candles) || candles.length < 200) return ['At least 200 historical candles are required for a replay split.'];
  const step = INTERVAL_MS[interval];
  let previous = -1;
  let gaps = 0;
  for (let i = 0; i < candles.length; i++) {
    const candle = candles[i];
    if (!candle || !Number.isFinite(candle.openTime) || candle.openTime <= 0 || !Number.isFinite(candle.closeTime) || candle.closeTime !== candle.openTime + step - 1 ||
      ![candle.open, candle.high, candle.low, candle.close, candle.volume].every(Number.isFinite) ||
      candle.open <= 0 || candle.high <= 0 || candle.low <= 0 || candle.close <= 0 || candle.volume < 0 ||
      candle.high < Math.max(candle.open, candle.close, candle.low) || candle.low > Math.min(candle.open, candle.close, candle.high)) {
      reasons.push('Historical candles contain invalid OHLCV values.');
      break;
    }
    if (!candle.closed) { reasons.push('Historical series contains an unclosed candle.'); break; }
    if (previous >= 0) {
      if (candle.openTime <= previous) { reasons.push('Historical candles are duplicated or not strictly chronological.'); break; }
      if (candle.openTime - previous !== step) gaps++;
    }
    previous = candle.openTime;
  }
  if (gaps > 0) reasons.push('Historical series contains ' + gaps + ' missing candle intervals; gaps are never forward-filled.');
  const last = candles[candles.length - 1];
  if (last && now - last.closeTime > step * maxAgeIntervals) reasons.push('Latest historical candle is stale for the requested timeframe.');
  return reasons;
}

export function buildResearchReplaySplit(candles: OhlcvCandle[], interval: MarketInterval, embargoBars = 12): ResearchReplaySplit {
  const reasons = validateReplayCandles(candles, interval, Number.NEGATIVE_INFINITY);
  if (reasons.length) throw new Error(reasons.join(' '));
  const total = candles.length;
  const embargo = Math.max(4, Math.min(48, Math.floor(embargoBars)));
  const trainEnd = Math.floor(total * 0.55);
  const validationStart = trainEnd + embargo;
  const validationEnd = validationStart + Math.floor(total * 0.25);
  const holdoutStart = validationEnd + embargo;
  if (holdoutStart >= total - 20 || trainEnd < 60 || validationEnd - validationStart < 30 || total - holdoutStart < 30) {
    throw new Error('Insufficient candles for non-overlapping train, validation and holdout windows with embargo.');
  }
  const range = (startIndex: number, endIndexExclusive: number) => ({
    startIndex, endIndexExclusive, startTime: candles[startIndex].openTime, endTime: candles[endIndexExclusive - 1].closeTime,
  });
  return { train: range(0, trainEnd), validation: range(validationStart, validationEnd), holdout: range(holdoutStart, total), embargoBars: embargo, totalBars: total };
}

export function assessResearchReplayReadiness(params: {
  proposal: NormalizedResearchProposal;
  registeredAdapters?: readonly ResearchReplayAdapterKey[];
  candles?: OhlcvCandle[];
  consumedRanges?: readonly ResearchReplayConsumedRange[];
  now?: number;
}): ResearchReplayReadiness {
  const { proposal } = params;
  const mapping = (params.registeredAdapters ?? []).find((item) => item.source === proposal.source && item.strategyId === proposal.strategyId && item.strategyVersion === proposal.strategyVersion);
  const reasons: string[] = [];
  if (!mapping) reasons.push('No locally registered, version-matched strategy adapter exists for this proposal.');
  const hasManifest = Boolean(proposal.configManifest && Object.keys(proposal.configManifest).length > 0);
  if (!hasManifest) reasons.push('The proposal contains only a config hash; the reproducible configuration manifest is missing.');
  let configHashVerified = false;
  if (hasManifest) {
    try { configHashVerified = hashResearchConfigManifest(proposal.configManifest!) === proposal.configHash.toLowerCase(); }
    catch { configHashVerified = false; }
    if (!configHashVerified) reasons.push('Stored configuration manifest does not match the declared SHA-256 hash.');
  }
  let split: ResearchReplaySplit | null = null;
  let status: ResearchReplayReadinessStatus = 'NOT_REPRODUCIBLE';
  if (mapping && configHashVerified) {
    if (!params.candles) reasons.push('Validated ALV3 historical candles have not been supplied for this replay assessment.');
    else {
      const dataReasons = validateReplayCandles(params.candles, proposal.timeframe, params.now ?? Date.now());
      if (dataReasons.length) { reasons.push(...dataReasons); status = 'INVALID_HISTORICAL_DATA'; }
      else {
        try {
          split = buildResearchReplaySplit(params.candles, proposal.timeframe);
          const conflict = (params.consumedRanges ?? []).find((range) =>
            (range.timeframe === 'ALL' || range.timeframe === proposal.timeframe) &&
            overlaps(split!.holdout.startTime, split!.holdout.endTime, range.startMs, range.endMs));
          if (conflict) {
            reasons.push('Proposed holdout overlaps previously consumed range ' + conflict.id + '.');
            status = 'HOLDOUT_CONTAMINATED';
          } else status = 'READY_FOR_REPLAY';
        } catch (error) { reasons.push(error instanceof Error ? error.message : 'Unable to construct chronological replay splits.'); status = 'INVALID_HISTORICAL_DATA'; }
      }
    }
  }
  return { status, reproducible: status === 'READY_FOR_REPLAY', reasons, strategyMapping: mapping ? mapping.source + ':' + mapping.strategyId + '@' + mapping.strategyVersion : null, configHashVerified, split, executionAllowed: false };
}

// This module assesses whether a proposal can be reproduced. It intentionally does not
// run orders, mutate PAPER state, or promote strategies.