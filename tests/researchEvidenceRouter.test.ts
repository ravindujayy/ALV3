import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import express from 'express';
import { after, before, describe, it } from 'node:test';
import { ResearchProposalStore } from '../server/integrations/researchProposalStore.ts';
import { ResearchReplayStore } from '../server/integrations/researchReplayStore.ts';
import { createResearchEvidenceRouter } from '../server/integrations/researchEvidenceRouter.ts';
import type { ResearchProposalInput } from '../server/integrations/researchProposal.ts';

const TOKEN = 'integration-test-research-token';
const NOW = Date.now();

function validProposal(id: string): ResearchProposalInput {
  return {
    proposalId: id, source: 'tradingagents', adapterVersion: '1.0.0',
    upstreamRevision: 'commit-abc123', strategyId: 'momentum-breakout',
    strategyVersion: 'v1', configHash: 'a'.repeat(64), symbol: 'BTCUSDT',
    marketType: 'spot', timeframe: '1h', direction: 'LONG', confidence: 0.72,
    rationale: 'Independent momentum confirmation across lookback windows.',
    generatedAt: NOW - 30_000, expiresAt: NOW + 120_000, observedAt: NOW - 40_000,
    dataSource: 'binance-public-ohlcv', dataTimestamp: NOW - 45_000,
    sampleSize: 120, costModel: { feeBps: 5, slippageBps: 3, spreadBps: 2 },
  };
}

describe('research evidence HTTP routes (isolated from trading execution)', () => {
  let directory = '';
  let proposalStore: ResearchProposalStore;
  let replayStore: ResearchReplayStore;
  let expectedToken: string | undefined = TOKEN;
  let server: ReturnType<express.Express['listen']>;
  let baseUrl = '';

  before(async () => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'alv3-research-http-'));
    proposalStore = new ResearchProposalStore(path.join(directory, 'proposals.json'));
    replayStore = new ResearchReplayStore(path.join(directory, 'replays.json'));
    const app = express();
    app.use(express.json({ limit: '256kb' }));
    app.use(createResearchEvidenceRouter({
      proposalStore, replayStore, getExpectedToken: () => expectedToken,
    }));
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Test server did not bind to a TCP port');
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    if (directory) fs.rmSync(directory, { recursive: true, force: true });
  });

  it('returns 503 when intake is not configured', async () => {
    expectedToken = undefined;
    const response = await fetch(`${baseUrl}/api/vibe/research-proposals`);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, 'RESEARCH_INGEST_DISABLED');
    expectedToken = TOKEN;
  });

  it('rejects missing and incorrect credentials on every evidence endpoint', async () => {
    for (const [method, route] of [
      ['GET', '/api/vibe/research-proposals'],
      ['GET', '/api/vibe/research-replays'],
      ['POST', '/api/vibe/research-proposals'],
    ] as const) {
      const missing = await fetch(baseUrl + route, { method, headers: method === 'POST' ? { 'content-type': 'application/json' } : {} , body: method === 'POST' ? '{}' : undefined });
      assert.equal(missing.status, 401, `${method} ${route} should reject missing token`);
      const wrong = await fetch(baseUrl + route, { method, headers: { 'x-research-ingest-token': 'wrong-token', ...(method === 'POST' ? { 'content-type': 'application/json' } : {}) }, body: method === 'POST' ? '{}' : undefined });
      assert.equal(wrong.status, 401, `${method} ${route} should reject incorrect token`);
    }
  });

  it('rejects malformed proposal payloads without persisting evidence', async () => {
    const response = await fetch(baseUrl + '/api/vibe/research-proposals', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-research-ingest-token': TOKEN },
      body: JSON.stringify({ ...validProposal('invalid'), configHash: 'bad' }),
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).executionAllowed, false);
    assert.equal(proposalStore.count, 0);
  });

  it('accepts authenticated research evidence and keeps it non-executable', async () => {
    const response = await fetch(baseUrl + '/api/vibe/research-proposals', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-research-ingest-token': TOKEN },
      body: JSON.stringify(validProposal('http-proposal-1')),
    });
    assert.equal(response.status, 201);
    const body = await response.json();
    assert.equal(body.executionAllowed, false);
    assert.equal(body.proposal.executionAllowed, false);
    assert.equal(proposalStore.count, 1);
    assert.equal(replayStore.count, 0);
  });

  it('lists evidence only through authenticated GET routes and never creates PAPER state', async () => {
    const proposals = await fetch(baseUrl + '/api/vibe/research-proposals', {
      headers: { 'x-research-ingest-token': TOKEN },
    });
    assert.equal(proposals.status, 200);
    const proposalBody = await proposals.json();
    assert.equal(proposalBody.count, 1);
    assert.equal(proposalBody.proposals[0].executionAllowed, false);

    const replays = await fetch(baseUrl + '/api/vibe/research-replays', {
      headers: { 'x-research-ingest-token': TOKEN },
    });
    assert.equal(replays.status, 200);
    const replayBody = await replays.json();
    assert.equal(replayBody.count, 0);
    assert.deepEqual(replayBody.replays, []);
    assert.equal(replayStore.count, 0);
  });
});
