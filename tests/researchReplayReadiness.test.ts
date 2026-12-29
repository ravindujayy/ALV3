import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { OhlcvCandle } from '../src/aiTypes.ts';
import { hashResearchConfigManifest, validateResearchProposal, type ResearchProposalInput } from '../server/integrations/researchProposal.ts';
import { assessResearchReplayReadiness, buildResearchReplaySplit, validateReplayCandles } from '../server/integrations/researchReplayReadiness.ts';

const NOW = Date.UTC(2026, 11, 29, 9, 0, 0);
const manifest = { entry: { fast: 12, slow: 48 }, risk: { stopPct: 1.5 } };

function proposal(overrides: Partial<ResearchProposalInput> = {}) {
  const input: ResearchProposalInput = {
    proposalId: 'replay-proposal-1', source: 'tradingagents', adapterVersion: '1.0.0', upstreamRevision: 'commit-abc123',
    strategyId: 'momentum-breakout', strategyVersion: 'v1', configHash: hashResearchConfigManifest(manifest), configManifest: manifest,
    symbol: 'BTCUSDT', marketType: 'spot', timeframe: '1h', direction: 'LONG', confidence: 0.7,
    rationale: 'Independent momentum confirmation.', generatedAt: NOW - 30_000, expiresAt: NOW + 120_000,
    observedAt: NOW - 40_000, dataSource: 'binance-public-ohlcv', dataTimestamp: NOW - 45_000, sampleSize: 100,
    costModel: { feeBps: 5, slippageBps: 3, spreadBps: 2 }, ...overrides,
  };
  const result = validateResearchProposal(input, { now: NOW });
  if (result.ok === false) throw new Error(result.message);
  return result.proposal;
}

function candles(count = 300): OhlcvCandle[] {
  const step = 60 * 60_000;
  const lastOpen = NOW - step * 2;
  return Array.from({ length: count }, (_, i) => {
    const open = lastOpen - (count - 1 - i) * step;
    const price = 100 + i * 0.1;
    return { openTime: open, closeTime: open + step - 1, open: price, high: price + 1, low: price - 1, close: price + 0.2, volume: 1000, closed: true };
  });
}

describe('research replay readiness safeguards', () => {
  it('rejects a config manifest whose canonical hash does not match', () => {
    const bad = validateResearchProposal({ ...proposal(), configManifest: { changed: true } }, { now: NOW });
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.equal(bad.code, 'INVALID_HASH');
  });

  it('rechecks the stored manifest hash instead of trusting manifest presence', () => {
    const original = proposal();
    const tampered = { ...original, configManifest: { changedAfterIntake: true } };
    const result = assessResearchReplayReadiness({
      proposal: tampered,
      registeredAdapters: [{ source: 'tradingagents', strategyId: 'momentum-breakout', strategyVersion: 'v1' }],
      candles: candles(), now: NOW,
    });
    assert.equal(result.configHashVerified, false);
    assert.equal(result.reproducible, false);
    assert.ok(result.reasons.some((reason) => reason.includes('SHA-256')));
  });

  it('marks proposal NOT_REPRODUCIBLE when no local strategy mapping exists', () => {
    const result = assessResearchReplayReadiness({ proposal: proposal() });
    assert.equal(result.status, 'NOT_REPRODUCIBLE');
    assert.equal(result.reproducible, false);
    assert.equal(result.executionAllowed, false);
    assert.ok(result.reasons.some((reason) => reason.includes('locally registered')));
  });

  it('creates strictly chronological train, validation and holdout blocks with embargoes', () => {
    const split = buildResearchReplaySplit(candles(), '1h');
    assert.ok(split.train.endIndexExclusive <= split.validation.startIndex - split.embargoBars);
    assert.ok(split.validation.endIndexExclusive <= split.holdout.startIndex - split.embargoBars);
    assert.ok(split.train.endTime < split.validation.startTime);
    assert.ok(split.validation.endTime < split.holdout.startTime);
  });

  it('requires a local mapping, verified manifest and valid historical data before replay readiness', () => {
    const result = assessResearchReplayReadiness({
      proposal: proposal(), registeredAdapters: [{ source: 'tradingagents', strategyId: 'momentum-breakout', strategyVersion: 'v1' }],
      candles: candles(), now: NOW,
    });
    assert.equal(result.status, 'READY_FOR_REPLAY');
    assert.equal(result.reproducible, true);
    assert.equal(result.configHashVerified, true);
    assert.equal(result.executionAllowed, false);
    assert.ok(result.split);
  });

  it('rejects contaminated holdout windows', () => {
    const series = candles();
    const split = buildResearchReplaySplit(series, '1h');
    const result = assessResearchReplayReadiness({
      proposal: proposal(), registeredAdapters: [{ source: 'tradingagents', strategyId: 'momentum-breakout', strategyVersion: 'v1' }],
      candles: series, consumedRanges: [{ timeframe: '1h', startMs: split.holdout.startTime, endMs: split.holdout.endTime, id: 'already-consumed-test' }], now: NOW,
    });
    assert.equal(result.status, 'HOLDOUT_CONTAMINATED');
    assert.equal(result.reproducible, false);
  });

  it('rejects duplicate, gapped, unclosed and stale candle series', () => {
    const clean = candles();
    assert.deepEqual(validateReplayCandles(clean, '1h', NOW), []);
    const duplicate = clean.slice(); duplicate[20] = { ...duplicate[19] };
    assert.ok(validateReplayCandles(duplicate, '1h', NOW).some((reason) => reason.includes('duplicated')));
    const gapped = clean.map((c, i) => i >= 20 ? { ...c, openTime: c.openTime + 60 * 60_000, closeTime: c.closeTime + 60 * 60_000 } : c);
    assert.ok(validateReplayCandles(gapped, '1h', NOW).some((reason) => reason.includes('missing candle')));
    const unclosed = clean.slice(); unclosed[10] = { ...unclosed[10], closed: false };
    assert.ok(validateReplayCandles(unclosed, '1h', NOW).some((reason) => reason.includes('unclosed')));
    const badBoundary = clean.slice(); badBoundary[10] = { ...badBoundary[10], closeTime: badBoundary[10].closeTime - 1 };
    assert.ok(validateReplayCandles(badBoundary, '1h', NOW).some((reason) => reason.includes('invalid OHLCV')));
    const stale = clean.map((c) => ({ ...c, closeTime: c.closeTime - 10 * 60 * 60_000 }));
    assert.ok(validateReplayCandles(stale, '1h', NOW).some((reason) => reason.includes('stale')));
  });
});