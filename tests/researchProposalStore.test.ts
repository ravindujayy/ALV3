import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { validateResearchProposal, type ResearchProposalInput } from '../server/integrations/researchProposal.ts';
import { ResearchProposalStore } from '../server/integrations/researchProposalStore.ts';

const NOW = Date.UTC(2026, 11, 29, 9, 0, 0);

function validProposal(id: string): ResearchProposalInput {
  return {
    proposalId: id,
    source: 'tradingagents',
    adapterVersion: '1.0.0',
    upstreamRevision: 'commit-abc123',
    strategyId: 'momentum-breakout',
    strategyVersion: 'v1',
    configHash: 'b'.repeat(64),
    symbol: 'BTCUSDT',
    marketType: 'spot',
    timeframe: '1h',
    direction: 'LONG',
    confidence: 0.7,
    rationale: 'Independent momentum confirmation.',
    generatedAt: NOW - 20_000,
    expiresAt: NOW + 60_000,
    observedAt: NOW - 30_000,
    dataSource: 'binance-public-ohlcv',
    dataTimestamp: NOW - 40_000,
    sampleSize: 80,
    costModel: { feeBps: 5, slippageBps: 3, spreadBps: 2 },
  };
}

function withTempStore(fn: (store: ResearchProposalStore, dir: string) => void) {
  return () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alv3-research-evidence-'));
    const file = path.join(dir, 'proposals.json');
    try {
      fn(new ResearchProposalStore(file), dir);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}

describe('research proposal evidence store', () => {
  it('persists validated proposals and reloads them without touching trading accounts', withTempStore((store, dir) => {
    const validated = validateResearchProposal(validProposal('proposal-store-1'), { now: NOW });
    assert.equal(validated.ok, true);
    if (!validated.ok) return;

    const appended = store.append(validated.proposal);
    assert.equal(appended.ok, true);
    assert.equal(store.count, 1);
    assert.equal(fs.existsSync(path.join(dir, 'proposals.json')), true);

    const reloaded = new ResearchProposalStore(path.join(dir, 'proposals.json'));
    assert.equal(reloaded.count, 1);
    assert.equal(reloaded.list(10)[0].executionAllowed, false);
    assert.equal(reloaded.list(10)[0].status, 'RECEIVED_RESEARCH_ONLY');
  }));

  it('rejects duplicate proposal IDs without overwriting the first record', withTempStore((store) => {
    const first = validateResearchProposal(validProposal('proposal-duplicate'), { now: NOW });
    const second = validateResearchProposal(validProposal('proposal-duplicate'), { now: NOW + 1 });
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    if (!first.ok || !second.ok) return;

    assert.equal(store.append(first.proposal).ok, true);
    const duplicate = store.append(second.proposal);
    assert.equal(duplicate.ok, false);
    if (!duplicate.ok) assert.equal(duplicate.code, 'DUPLICATE_PROPOSAL_ID');
    assert.equal(store.count, 1);
    assert.equal(store.list(1)[0].receivedAt, NOW);
  }));

  it('fails closed on corrupt or non-research-only persisted evidence', withTempStore((_store, dir) => {
    const file = path.join(dir, 'corrupt.json');
    fs.writeFileSync(file, JSON.stringify({ version: 1, proposals: [{ proposalId: 'unsafe', executionAllowed: true }] }));
    assert.throws(() => new ResearchProposalStore(file), /non-research-only/);
  }));

  it('returns newest-first bounded lists', withTempStore((store) => {
    for (const id of ['proposal-a', 'proposal-b', 'proposal-c']) {
      const result = validateResearchProposal(validProposal(id), { now: NOW });
      assert.equal(result.ok, true);
      if (result.ok) assert.equal(store.append(result.proposal).ok, true);
    }
    assert.deepEqual(store.list(2).map((p) => p.proposalId), ['proposal-c', 'proposal-b']);
    assert.equal(store.list(0).length, 1);
  }));
});
