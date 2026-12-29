import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { OhlcvCandle } from '../src/aiTypes.ts';
import { hashResearchConfigManifest, validateResearchProposal, type ResearchProposalInput } from '../server/integrations/researchProposal.ts';
import { ALV3_RULE_ADAPTER_ID, ALV3_RULE_ADAPTER_VERSION, runNativeResearchReplay } from '../server/integrations/researchReplayEngine.ts';
import { ResearchReplayStore } from '../server/integrations/researchReplayStore.ts';

const NOW = Date.now();
const HOUR = 60 * 60_000;
const strategyConfig = {
  name: 'Native EMA Cross', description: 'Deterministic EMA crossover research configuration.',
  symbol: 'BTCUSDT', timeframe: '1h', direction: 'LONG', marketType: 'spot',
  entryLong: { logic: 'AND', conditions: [{ left: { kind: 'indicator', indicator: 'price' }, operator: 'crosses_above', right: { kind: 'indicator', indicator: 'ema', period: 20 } }] },
  exitLong: { logic: 'AND', conditions: [{ left: { kind: 'indicator', indicator: 'price' }, operator: 'crosses_below', right: { kind: 'indicator', indicator: 'ema', period: 20 } }] },
  risk: { stopLossType: 'percent', stopLossValue: 2, takeProfitType: 'percent', takeProfitValue: 4, riskPerTradePct: 1, maxPositionPct: 25 },
  fees: { makerBps: 5, takerBps: 5, slippageBps: 2, spreadBps: 1, fundingRate8hBps: 0 },
};
const manifest = { engine: 'alv3-rule-engine', engineVersion: ALV3_RULE_ADAPTER_VERSION, strategyConfig };

function makeProposal(overrides: Partial<ResearchProposalInput> = {}) {
  const input: ResearchProposalInput = {
    proposalId: 'native-replay-test-1', source: 'custom-research', adapterVersion: '1.0.0', upstreamRevision: 'commit-123abc',
    strategyId: ALV3_RULE_ADAPTER_ID, strategyVersion: ALV3_RULE_ADAPTER_VERSION, configHash: hashResearchConfigManifest(manifest), configManifest: manifest,
    symbol: 'BTCUSDT', marketType: 'spot', timeframe: '1h', direction: 'LONG', confidence: 0.75, rationale: 'Native EMA crossover configuration for deterministic replay.',
    generatedAt: NOW - 30_000, expiresAt: NOW + 120_000, observedAt: NOW - 35_000, dataSource: 'binance-public-ohlcv', dataTimestamp: NOW - 40_000, sampleSize: 500,
    costModel: { feeBps: 10, slippageBps: 3, spreadBps: 4 }, ...overrides,
  };
  const result = validateResearchProposal(input, { now: NOW });
  if (result.ok === false) throw new Error(result.message);
  return result.proposal;
}

function makeCandles(count = 2600): OhlcvCandle[] {
  const lastOpen = Math.floor((NOW - 2 * HOUR) / HOUR) * HOUR;
  const firstOpen = lastOpen - (count - 1) * HOUR;
  const out: OhlcvCandle[] = [];
  let previousClose = 100;
  for (let i = 0; i < count; i++) {
    const close = 100 + i * 0.004 + Math.sin(i * 0.09) * 5 + Math.sin(i * 0.021) * 2;
    const open = previousClose;
    const openTime = firstOpen + i * HOUR;
    out.push({ openTime, closeTime: openTime + HOUR - 1, open, high: Math.max(open, close) + 0.6, low: Math.min(open, close) - 0.6, close, volume: 1000 + (i % 7) * 20, closed: true });
    previousClose = close;
  }
  return out;
}

test('native ALV3 adapter independently replays train, validation and untouched holdout with conservative costs', () => {
  const proposal = makeProposal();
  const candles = makeCandles();
  const result = runNativeResearchReplay({ proposal, candles, dataSource: 'binance', datasetUpdatedAt: NOW, now: NOW });
  assert.equal(result.status, 'REPLAYED_RESEARCH_ONLY');
  assert.equal(result.executionAllowed, false);
  assert.equal(result.marketType, 'spot');
  assert.equal(result.strategyMapping, 'custom-research:alv3-rule-config@1.0.0');
  assert.ok(result.train.bars > result.validation.bars);
  assert.ok(result.validation.startTime > result.train.endTime);
  assert.ok(result.holdout.startTime > result.validation.endTime);
  assert.equal(result.costAssumptionsBps.feePerSide, 10);
  assert.equal(result.costAssumptionsBps.slippagePerSide, 3);
  assert.equal(result.costAssumptionsBps.spreadPerSide, 2);
  for (const window of [result.train, result.validation, result.holdout]) {
    assert.ok(Number.isFinite(window.metrics.returnPct));
    assert.ok(window.metrics.totalCostsUsd >= 0);
  }
});

test('native adapter rejects altered config manifests and silent strategy normalization', () => {
  const changed = { ...manifest, strategyConfig: { ...strategyConfig, name: 'Tampered' } };
  const badHash = { ...makeProposal(), configManifest: changed };
  assert.throws(() => runNativeResearchReplay({ proposal: badHash, candles: makeCandles(), dataSource: 'binance', datasetUpdatedAt: NOW, now: NOW }), /hash/);
  const nonCanonicalConfig = { ...strategyConfig, risk: { ...strategyConfig.risk, riskPerTradePct: 99 } };
  const nonCanonicalManifest = { ...manifest, strategyConfig: nonCanonicalConfig };
  const invalid = makeProposal({ configManifest: nonCanonicalManifest, configHash: hashResearchConfigManifest(nonCanonicalManifest) });
  assert.throws(() => runNativeResearchReplay({ proposal: invalid, candles: makeCandles(), dataSource: 'binance', datasetUpdatedAt: NOW, now: NOW }), /normalization/);
});

test('native spot adapter refuses short proposals and BOTH-side configurations', () => {
  const shortProposal = makeProposal({ direction: 'SHORT' });
  assert.throws(() => runNativeResearchReplay({ proposal: shortProposal, candles: makeCandles(), dataSource: 'binance', datasetUpdatedAt: NOW, now: NOW }), /long-only/);
  const bothConfig = { ...strategyConfig, direction: 'BOTH', entryShort: strategyConfig.entryLong };
  const bothManifest = { ...manifest, strategyConfig: bothConfig };
  const bothProposal = makeProposal({ configManifest: bothManifest, configHash: hashResearchConfigManifest(bothManifest) });
  assert.throws(() => runNativeResearchReplay({ proposal: bothProposal, candles: makeCandles(), dataSource: 'binance', datasetUpdatedAt: NOW, now: NOW }), /LONG-only/);
});

test('native adapter rejects perpetual proposals until funding and borrow replay are independently supported', () => {
  const perpConfig = { ...strategyConfig, marketType: 'perp' };
  const perpManifest = { ...manifest, strategyConfig: perpConfig };
  const proposal = makeProposal({ marketType: 'perp', configManifest: perpManifest, configHash: hashResearchConfigManifest(perpManifest) });
  assert.throws(() => runNativeResearchReplay({ proposal, candles: makeCandles(), dataSource: 'binance', datasetUpdatedAt: NOW, now: NOW }), /spot markets only/);
});

test('replay evidence store consumes each proposal holdout once and persists research-only records', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alv3-replay-store-'));
  const file = path.join(dir, 'replays.json');
  try {
    const result = runNativeResearchReplay({ proposal: makeProposal(), candles: makeCandles(), dataSource: 'binance', datasetUpdatedAt: NOW, now: NOW });
    const store = new ResearchReplayStore(file);
    assert.equal(store.append(result).ok, true);
    assert.equal(store.hasProposal(result.proposalId), true);
    assert.equal(store.consumedRanges().length, 1);
    assert.equal(store.append(result).ok, false);
    const reloaded = new ResearchReplayStore(file);
    assert.equal(reloaded.count, 1);
    assert.equal(reloaded.consumedRanges()[0].startMs, result.holdout.startTime);
    const secondProposal = makeProposal({ proposalId: 'native-replay-test-2' });
    assert.throws(() => runNativeResearchReplay({
      proposal: secondProposal, candles: makeCandles(), dataSource: 'binance',
      datasetUpdatedAt: NOW, consumedRanges: reloaded.consumedRanges(), now: NOW,
    }), /HOLDOUT_CONTAMINATED/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});