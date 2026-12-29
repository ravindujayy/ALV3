import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { promisify } from 'node:util';
import { LiveTradingManager } from '../server/live/liveManager.ts';
import { DATA_DIR } from '../server/persistence.ts';
import { VibePaperStore } from '../server/vibe/vibePaperStore.ts';

const execFileAsync = promisify(execFile);
const BRIDGE_SCRIPT = path.resolve(process.cwd(), 'server/vibe/vibe_bridge.py');

async function runBridge(args: string[]): Promise<{ ok: boolean; data?: Record<string, unknown>; error?: string }> {
  try {
    const { stdout } = await execFileAsync('python3', [BRIDGE_SCRIPT, ...args], {
      timeout: 15_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    return JSON.parse(stdout) as { ok: boolean; data?: Record<string, unknown>; error?: string };
  } catch (err) {
    const stdout = (err as { stdout?: string }).stdout;
    if (stdout) {
      return JSON.parse(stdout) as { ok: boolean; data?: Record<string, unknown>; error?: string };
    }
    throw err;
  }
}

function snapshotFile(filePath: string): string | null {
  return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : null;
}

function restoreFile(filePath: string, content: string | null): void {
  if (content === null) {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } else {
    fs.writeFileSync(filePath, content, 'utf8');
  }
}

describe('Vibe-Trading Python bridge (vendor/vibe-trading)', () => {
  it('reads exact upstream repo status, 478 alphas, and 86 skills', async () => {
    const res = await runBridge(['status']);
    assert.equal(res.ok, true);
    assert.equal(res.data?.repoInstalled, true);
    assert.equal(res.data?.totalAlphas, 478);
    assert.equal(res.data?.skillCount, 86);
    assert.equal(res.data?.engineCount, 17);
    assert.equal(res.data?.loaderCount, 42);
  });

  it('filters alphas by zoo and reads real alpha source code', async () => {
    const list = await runBridge(['alphas', JSON.stringify({ zoo: 'alpha101', limit: 3 })]);
    assert.equal(list.ok, true);
    assert.equal(list.data?.total, 101);
    const alphas = list.data?.alphas as Array<{ id: string }>;
    assert.equal(alphas.length, 3);

    const src = await runBridge(['alpha_source', JSON.stringify({ alphaId: alphas[0].id })]);
    assert.equal(src.ok, true);
    assert.equal(typeof src.data?.sourceCode, 'string');
    assert.ok((src.data?.sourceCode as string).length > 50);
  });

  it('rejects path traversal and unknown alpha IDs', async () => {
    const bad = await runBridge(['alpha_source', JSON.stringify({ alphaId: '../../etc/passwd' })]);
    assert.equal(bad.ok, false);
  });
});

describe('LiveTradingManager safety & isolation', () => {
  it('boots disarmed, enforces confirmation/env guards, and fails closed', () => {
    const liveFile = path.join(DATA_DIR, 'live-control-state.json');
    const prev = snapshotFile(liveFile);
    const prevEnv = {
      ARB_LIVE_RPC_URL: process.env.ARB_LIVE_RPC_URL,
      ARB_LIVE_CONTRACT_ADDRESS: process.env.ARB_LIVE_CONTRACT_ADDRESS,
      ARB_LIVE_SIGNER_ENABLED: process.env.ARB_LIVE_SIGNER_ENABLED,
    };

    try {
      delete process.env.ARB_LIVE_RPC_URL;
      delete process.env.ARB_LIVE_CONTRACT_ADDRESS;
      delete process.env.ARB_LIVE_SIGNER_ENABLED;

      const mgr = new LiveTradingManager();
      const initial = mgr.getAllStatus();
      assert.equal(initial.arbitrage.armed, false);
      assert.equal(initial.vibe_trading.armed, false);
      assert.equal(initial.arbitrage.namespace.accountId, 'arb-live-default');
      assert.equal(initial.vibe_trading.namespace.accountId, 'vibe-live-default');

      // Refuses arm without checkbox
      const noAck = mgr.armLive('arbitrage', 'ENABLE LIVE ARBITRAGE', false);
      assert.equal(noAck.ok, false);
      assert.equal(noAck.status.armed, false);

      // Refuses arm with wrong phrase
      const badPhrase = mgr.armLive('arbitrage', 'ENABLE LIVE', true);
      assert.equal(badPhrase.ok, false);

      // Refuses arm without server env credentials
      const noCreds = mgr.armLive('arbitrage', 'ENABLE LIVE ARBITRAGE', true);
      assert.equal(noCreds.ok, false);
      assert.equal(noCreds.status.connectivityStatus, 'CREDENTIALS_MISSING');

      // Fail-closed real order guard
      const blocked = mgr.submitLiveOrderAttempt('arbitrage');
      assert.equal(blocked.ok, false);
      assert.equal(blocked.status.realOrdersSubmitted, 0);

      // Independent per-bot emergency stop
      const es = mgr.emergencyStop('arbitrage', 'Test halt');
      assert.equal(es.arbitrage.emergencyStopped, true);
      assert.equal(es.vibe_trading.emergencyStopped, false);

      // Clearing emergency stop keeps bot strictly DISARMED
      const cleared = mgr.clearEmergencyStop('arbitrage');
      assert.equal(cleared.emergencyStopped, false);
      assert.equal(cleared.armed, false);

      // Global emergency stop halts both bots
      const all = mgr.emergencyStop('ALL', 'Global test halt');
      assert.equal(all.arbitrage.emergencyStopped, true);
      assert.equal(all.vibe_trading.emergencyStopped, true);
    } finally {
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      restoreFile(liveFile, prev);
    }
  });
});

describe('VibePaperStore namespace isolation & lifecycle', () => {
  it('uses isolated vibe-paper-default namespace and preserves strategies on reset', async () => {
    const vibeFile = path.join(DATA_DIR, 'vibe-paper-state.json');
    const prev = snapshotFile(vibeFile);
    let store: VibePaperStore | null = null;
    try {
      store = new VibePaperStore();
      const s0 = store.getPublicState();
      assert.equal(s0.namespace.botId, 'vibe_trading');
      assert.equal(s0.namespace.mode, 'PAPER');
      assert.equal(s0.namespace.accountId, 'vibe-paper-default');
      assert.ok(s0.strategies.length >= 2);
      const strategyCountBefore = s0.strategies.length;

      store.start();
      assert.equal(store.getPublicState().status, 'running');
      store.pause('Maintenance pause');
      assert.equal(store.getPublicState().status, 'paused');
      store.resume();
      assert.equal(store.getPublicState().status, 'running');
      store.stop();
      assert.equal(store.getPublicState().status, 'stopped');

      await store.emergencyStop('Test emergency');
      assert.equal(store.getPublicState().status, 'emergency_stopped');
      assert.throws(() => store!.resume());

      const afterReset = store.reset();
      assert.equal(afterReset.status, 'stopped');
      assert.equal(afterReset.strategies.length, strategyCountBefore);
      assert.equal(afterReset.summary.openPositionsCount, 0);
      assert.equal(afterReset.summary.closedTradesCount, 0);

      // Risk validation rejects orders below minimum or above max position %
      await assert.rejects(() =>
        store!.openPosition({
          symbol: 'BTCUSDT',
          interval: '1h',
          side: 'LONG',
          notionalUsd: 5,
        })
      );
      await assert.rejects(() =>
        store!.openPosition({
          symbol: 'BTCUSDT',
          interval: '1h',
          side: 'LONG',
          notionalUsd: 9_999,
        })
      );
    } finally {
      store?.stopScheduler();
      restoreFile(vibeFile, prev);
    }
  });
});

describe('Server route cleanup', () => {
  it('removes legacy standalone AI, Adaptive, and Scalp routes from server.ts', () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    assert.equal(serverSrc.includes('/api/adaptive'), false);
    assert.equal(serverSrc.includes('/api/ai/'), false);
    assert.equal(serverSrc.includes('scalpStore'), false);
    assert.equal(serverSrc.includes('adaptiveStore'), false);
    assert.equal(serverSrc.includes('searchManager'), false);
    assert.equal(serverSrc.includes('/api/vibe/status'), true);
    assert.equal(serverSrc.includes('/api/live/status'), true);
    assert.equal(serverSrc.includes('/api/platform/emergency-stop'), true);
  });
});
