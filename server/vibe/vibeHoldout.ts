import fs from 'node:fs';
import path from 'node:path';
import type { MarketInterval } from '../../src/aiTypes.ts';
import { DATA_DIR, writeJsonAtomic } from '../persistence.ts';

export interface ConsumedRangeRecord {
  id: string;
  label: string;
  timeframe: MarketInterval | 'ALL';
  startIso: string;
  endIso: string;
  startMs: number;
  endMs: number;
  reason: string;
  markedAt: string;
}

export interface FrozenHoldoutRecord {
  id: string;
  timeframe: MarketInterval;
  startIso: string;
  endIso: string;
  startMs: number;
  endMs: number;
  status: 'FROZEN' | 'INSPECTED_CONSUMED';
  frozenAt: string;
  note: string;
  evaluationCount: number;
  lastEvaluatedAt: string | null;
}

export interface HoldoutRegistryState {
  version: 1;
  updatedAt: string;
  consumedRanges: ConsumedRangeRecord[];
  frozenHoldouts: FrozenHoldoutRecord[];
}

const REGISTRY_FILE = path.join(DATA_DIR, 'vibe-holdout-registry.json');

/**
 * Exact Phase 3 inspected 1h range (from run drun_5db791fa):
 *   Full inspected dataset: 2026-11-14T22:00:00.000Z .. 2026-12-26T12:59:59.999Z
 *   Final test trades:      2026-12-19T07:00:00.000Z .. 2026-12-26T12:59:59.999Z
 * Permanently quarantined as CONSUMED_PHASE3 so it can never be reused as an untouched holdout.
 */
export const PHASE3_CONSUMED_START_MS = Date.parse('2026-11-14T22:00:00.000Z');
export const PHASE3_CONSUMED_END_MS = Date.parse('2026-12-26T12:59:59.999Z');

function defaultRegistry(): HoldoutRegistryState {
  const now = new Date().toISOString();
  return {
    version: 1,
    updatedAt: now,
    consumedRanges: [
      {
        id: 'consumed_phase3_1h',
        label: 'CONSUMED_PHASE3 (drun_5db791fa)',
        timeframe: '1h',
        startIso: '2026-11-14T22:00:00.000Z',
        endIso: '2026-12-26T12:59:59.999Z',
        startMs: PHASE3_CONSUMED_START_MS,
        endMs: PHASE3_CONSUMED_END_MS,
        reason: 'Phase 3 discovery & final test inspected this 999-bar 1h window (BTC/ETH/BNB/SOL). Permanently excluded from untouched holdout promotion.',
        markedAt: now,
      },
    ],
    frozenHoldouts: [],
  };
}

export function loadHoldoutRegistry(): HoldoutRegistryState {
  try {
    if (!fs.existsSync(REGISTRY_FILE)) {
      const def = defaultRegistry();
      writeJsonAtomic(REGISTRY_FILE, def);
      return def;
    }
    const raw = JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8')) as Partial<HoldoutRegistryState>;
    const consumed = Array.isArray(raw.consumedRanges) ? raw.consumedRanges : [];
    const hasP3 = consumed.some((c) => c.id === 'consumed_phase3_1h');
    const state: HoldoutRegistryState = {
      version: 1,
      updatedAt: raw.updatedAt ?? new Date().toISOString(),
      consumedRanges: hasP3 ? consumed : [...defaultRegistry().consumedRanges, ...consumed],
      frozenHoldouts: Array.isArray(raw.frozenHoldouts) ? raw.frozenHoldouts : [],
    };
    return state;
  } catch {
    return defaultRegistry();
  }
}

export function saveHoldoutRegistry(state: HoldoutRegistryState): void {
  state.updatedAt = new Date().toISOString();
  writeJsonAtomic(REGISTRY_FILE, state);
}

export function rangesOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

/**
 * Verifies a candidate holdout window does NOT overlap any previously consumed Phase 3 range.
 */
export function overlapsConsumedRange(
  state: HoldoutRegistryState,
  startMs: number,
  endMs: number,
  timeframe: MarketInterval
): ConsumedRangeRecord | null {
  for (const c of state.consumedRanges) {
    if (c.timeframe !== 'ALL' && c.timeframe !== timeframe) continue;
    if (rangesOverlap(startMs, endMs, c.startMs, c.endMs)) return c;
  }
  return null;
}

/**
 * Freeze a new untouched historical holdout block strictly outside any consumed Phase 3 range.
 */
export function freezeHoldoutWindow(params: {
  timeframe: MarketInterval;
  startMs: number;
  endMs: number;
  note: string;
}): { state: HoldoutRegistryState; holdout: FrozenHoldoutRecord } {
  const state = loadHoldoutRegistry();
  const conflict = overlapsConsumedRange(state, params.startMs, params.endMs, params.timeframe);
  if (conflict) {
    throw new Error(
      `Holdout window [${new Date(params.startMs).toISOString()}..${new Date(params.endMs).toISOString()}] overlaps consumed range '${conflict.id}'. Choose a non-overlapping range.`
    );
  }
  const existing = state.frozenHoldouts.find(
    (h) => h.timeframe === params.timeframe && h.startMs === params.startMs && h.endMs === params.endMs
  );
  if (existing) return { state, holdout: existing };

  const holdout: FrozenHoldoutRecord = {
    id: `holdout_${params.timeframe}_${Math.floor(params.startMs / 1000)}`,
    timeframe: params.timeframe,
    startIso: new Date(params.startMs).toISOString(),
    endIso: new Date(params.endMs).toISOString(),
    startMs: params.startMs,
    endMs: params.endMs,
    status: 'FROZEN',
    frozenAt: new Date().toISOString(),
    note: params.note,
    evaluationCount: 0,
    lastEvaluatedAt: null,
  };
  state.frozenHoldouts.push(holdout);
  saveHoldoutRegistry(state);
  return { state, holdout };
}

export function recordHoldoutEvaluation(holdoutId: string): void {
  const state = loadHoldoutRegistry();
  const h = state.frozenHoldouts.find((x) => x.id === holdoutId);
  if (!h) return;
  h.evaluationCount++;
  h.lastEvaluatedAt = new Date().toISOString();
  saveHoldoutRegistry(state);
}

/**
 * Splits a deep chronological candle array into:
 *   TRAIN (50%) -> EMBARGO -> PURGED_VAL (20%) -> EMBARGO -> FROZEN_HOLDOUT (30%, truncated strictly before Phase 3 consumed start!)
 * Quarantines any bars inside Phase 3's inspected window so they cannot leak into untouched holdout evaluation.
 */
export interface Phase4SplitBounds {
  trainStart: number;
  trainEnd: number;
  valStart: number;
  valEnd: number;
  holdoutStart: number;
  holdoutEnd: number;
  quarantinedStart: number | null;
  embargoBars: number;
  totalUsableBars: number;
}

export function computePhase4SplitBounds(
  openTimes: number[],
  timeframe: MarketInterval,
  embargoBars = 24
): Phase4SplitBounds {
  const state = loadHoldoutRegistry();
  // Exclude bars overlapping Phase 3 consumed window for this timeframe
  let usableEnd = openTimes.length;
  let quarantinedStart: number | null = null;
  for (let i = 0; i < openTimes.length; i++) {
    if (overlapsConsumedRange(state, openTimes[i], openTimes[i], timeframe)) {
      usableEnd = i;
      quarantinedStart = i;
      break;
    }
  }

  if (usableEnd < 180) {
    throw new Error(
      `Insufficient non-consumed history for ${timeframe}: ${usableEnd} usable bars before quarantined Phase 3 window (need >= 180).`
    );
  }

  const emb = Math.max(4, Math.min(48, Math.floor(embargoBars)));
  const trainEnd = Math.floor(usableEnd * 0.50);
  const valStart = trainEnd + emb;
  const valEnd = Math.min(usableEnd - emb - 40, Math.floor(usableEnd * 0.72));
  const holdoutStart = valEnd + emb;
  const holdoutEnd = usableEnd;

  if (valEnd <= valStart + 20 || holdoutEnd <= holdoutStart + 20) {
    throw new Error(`Invalid Phase 4 split geometry for ${usableEnd} usable bars with embargo=${emb}.`);
  }

  return {
    trainStart: 0,
    trainEnd,
    valStart,
    valEnd,
    holdoutStart,
    holdoutEnd,
    quarantinedStart,
    embargoBars: emb,
    totalUsableBars: usableEnd,
  };
}
