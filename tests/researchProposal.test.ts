import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  validateResearchProposal,
  type ResearchProposalInput,
} from '../server/integrations/researchProposal.ts';

const NOW = Date.UTC(2026, 11, 29, 9, 0, 0);

function validProposal(overrides: Partial<ResearchProposalInput> = {}): ResearchProposalInput {
  return {
    proposalId: 'proposal-001',
    source: 'tradingagents',
    adapterVersion: '1.0.0',
    upstreamRevision: 'commit-abc123',
    strategyId: 'momentum-breakout',
    strategyVersion: 'v1',
    configHash: 'a'.repeat(64),
    symbol: 'BTCUSDT',
    marketType: 'spot',
    timeframe: '1h',
    direction: 'LONG',
    confidence: 0.72,
    rationale: 'Momentum confirmation across independent lookback windows.',
    generatedAt: NOW - 30_000,
    expiresAt: NOW + 120_000,
    observedAt: NOW - 40_000,
    dataSource: 'binance-public-ohlcv',
    dataTimestamp: NOW - 45_000,
    sampleSize: 120,
    costModel: { feeBps: 5, slippageBps: 3, spreadBps: 2, fundingBps: 1 },
    ...overrides,
  };
}

describe('research proposal validation (research-only)', () => {
  it('accepts a complete allowlisted proposal and explicitly forbids execution', () => {
    const result = validateResearchProposal(validProposal(), { now: NOW });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.proposal.symbol, 'BTCUSDT');
    assert.equal(result.proposal.status, 'RECEIVED_RESEARCH_ONLY');
    assert.equal(result.proposal.executionAllowed, false);
    assert.equal(result.proposal.receivedAt, NOW);
  });

  it('rejects unknown sources and malformed identifiers', () => {
    assert.equal(validateResearchProposal(validProposal({ source: 'unknown-bot' }), { now: NOW }).ok, false);
    const bad = validateResearchProposal(validProposal({ strategyId: ' bad id ' }), { now: NOW });
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.equal(bad.code, 'INVALID_IDENTIFIER');
  });

  it('rejects invalid hashes, unsupported symbols and timeframes', () => {
    const hash = validateResearchProposal(validProposal({ configHash: '1234' }), { now: NOW });
    assert.equal(hash.ok, false);
    if (!hash.ok) assert.equal(hash.code, 'INVALID_HASH');

    const symbol = validateResearchProposal(validProposal({ symbol: 'BTCUSD' }), { now: NOW });
    assert.equal(symbol.ok, false);
    if (!symbol.ok) assert.equal(symbol.code, 'UNSUPPORTED_INSTRUMENT');

    const timeframe = validateResearchProposal(validProposal({ timeframe: '2h' }), { now: NOW });
    assert.equal(timeframe.ok, false);
    if (!timeframe.ok) assert.equal(timeframe.code, 'UNSUPPORTED_TIMEFRAME');
  });

  it('rejects stale, expired, future and chronologically inconsistent timestamps', () => {
    const stale = validateResearchProposal(validProposal({ generatedAt: NOW - 60 * 60_000, observedAt: NOW - 61 * 60_000, dataTimestamp: NOW - 62 * 60_000 }), { now: NOW });
    assert.equal(stale.ok, false);
    if (!stale.ok) assert.equal(stale.code, 'STALE_PROPOSAL');

    const expired = validateResearchProposal(validProposal({ expiresAt: NOW - 1 }), { now: NOW });
    assert.equal(expired.ok, false);
    if (!expired.ok) assert.equal(expired.code, 'EXPIRED_PROPOSAL');

    const future = validateResearchProposal(validProposal({ generatedAt: NOW + 5 * 60_000 }), { now: NOW });
    assert.equal(future.ok, false);
    if (!future.ok) assert.equal(future.code, 'FUTURE_TIMESTAMP');

    const inconsistent = validateResearchProposal(validProposal({ observedAt: NOW - 10_000 }), { now: NOW });
    assert.equal(inconsistent.ok, false);
    if (!inconsistent.ok) assert.equal(inconsistent.code, 'INVALID_TIMESTAMP');
  });

  it('rejects insufficient samples, non-finite confidence and missing rationale', () => {
    assert.equal(validateResearchProposal(validProposal({ sampleSize: 12 }), { now: NOW }).ok, false);
    assert.equal(validateResearchProposal(validProposal({ confidence: Number.NaN }), { now: NOW }).ok, false);
    const rationale = validateResearchProposal(validProposal({ rationale: 'no' }), { now: NOW });
    assert.equal(rationale.ok, false);
    if (!rationale.ok) assert.equal(rationale.code, 'MISSING_PROVENANCE');
  });

  it('rejects negative or non-finite transaction-cost assumptions', () => {
    const result = validateResearchProposal(
      validProposal({ costModel: { feeBps: 5, slippageBps: Number.POSITIVE_INFINITY, spreadBps: 2 } }),
      { now: NOW },
    );
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, 'INVALID_COST_MODEL');
  });

  it('honours stricter caller-supplied instrument and source allowlists', () => {
    const result = validateResearchProposal(validProposal(), {
      now: NOW,
      allowedSymbols: ['ETHUSDT'],
      allowedSources: ['ccxt'],
    });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, 'UNSUPPORTED_SOURCE');
  });
});
