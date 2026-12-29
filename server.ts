import 'dotenv/config';
import { timingSafeEqual } from 'node:crypto';
import express, { type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LocalPaperBot } from './server/paperBot.ts';
import { runMultiPairScan } from './server/multiPairScanner.ts';
import { fetchMarketKlines, fetchMarketTicker } from './server/ai/marketData.ts';
import { buildIndicatorSnapshot } from './server/ai/indicators.ts';
import { validateStrategyConfig } from './server/ai/strategyEngine.ts';
import {
  askResearchAssistant,
  generateStrategyFromPrompt,
  isGeminiConfigured,
} from './server/ai/geminiService.ts';
import {
  ALLOWED_RPC_METHODS,
  ARBITRUM_CHAIN_ID,
  DEFAULT_PUBLIC_RPC,
  checkRpcHealth,
  classifyHttpStatus,
  inspectSecretConfig,
  sanitizeCustomRpcUrl,
  sendJsonRpc,
  type RpcHealthStatus,
  type SecretDiagnostics,
} from './server/rpcConfig.ts';
import { ACCOUNTS, backupFileIfExists, DATA_DIR, listDataFiles, type BotId } from './server/persistence.ts';
import { LiveTradingManager } from './server/live/liveManager.ts';
import { VibePaperStore } from './server/vibe/vibePaperStore.ts';
import {
  getVibeAlphaSource,
  getVibeAlphaStats,
  getVibeRepoStatus,
  getVibeSkillDetail,
  getVibeUpstreamApiCatalog,
  listVibeAlphas,
  listVibeSkills,
} from './server/vibe/vibeService.ts';
import {
  COMPUTABLE_ALPHAS,
  computeRegimeTimeline,
  evaluateAlphaOnCandles,
  optimizePortfolio,
  type OptimizerMethod,
} from './server/vibe/vibeQuant.ts';
import { VibeDiscoveryStore, type LifecycleState } from './server/vibe/vibeDiscovery.ts';
import { VibeResearchScheduler } from './server/vibe/vibeResearchScheduler.ts';
import { DEFAULT_DEEP_TARGETS, listCachedHistoryMeta, loadHistoricalDataset } from './server/vibe/vibeHistory.ts';
import { loadHoldoutRegistry } from './server/vibe/vibeHoldout.ts';
import { VibePhase4Store } from './server/vibe/vibePhase4.ts';
import { VibeForwardShadowStore } from './server/vibe/vibeForwardShadow.ts';
import { validateResearchProposal } from './server/integrations/researchProposal.ts';
import { ResearchProposalStore } from './server/integrations/researchProposalStore.ts';
import { assessResearchReplayReadiness } from './server/integrations/researchReplayReadiness.ts';
import { nativeResearchAdapterKey, runNativeResearchReplay } from './server/integrations/researchReplayEngine.ts';
import { ResearchReplayStore } from './server/integrations/researchReplayStore.ts';
import type { ExchangeSource, MarketInterval, StrategyStatus } from './src/aiTypes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;

const VERIFY_WETH_ADDRESS = '0x82af49447d8a07e3bd95bd0d56f35241523fbab1';
const VERIFY_USDC_ADDRESS = '0xaf88d065e77c8cc2239327c5edb3a432268e5831';
const VERIFY_POOL_500_ADDRESS = '0xc6962004f452be9203591991d15f6b388e09e8d0';
const SEL_TOKEN0 = '0x0dfe1681';
const SEL_TOKEN1 = '0xd21220a7';
const SEL_FEE = '0xddca3f43';
const SEL_SLOT0 = '0x3850c7bd';

const VALID_INTERVALS = new Set<MarketInterval>(['1m', '3m', '5m', '15m', '1h', '4h', '1d']);
const VALID_STRAT_STATUSES = new Set<StrategyStatus>([
  'DRAFT',
  'TESTING',
  'VALIDATED',
  'PAPER TRADING',
  'PAUSED',
  'REJECTED',
]);

function hasResearchAdapterToken(req: Request): boolean {
  const expected = process.env.RESEARCH_ADAPTER_INGEST_TOKEN || '';
  const supplied = req.get('x-research-ingest-token') || '';
  if (!expected || !supplied) return false;
  const expectedBytes = Buffer.from(expected, 'utf8');
  const suppliedBytes = Buffer.from(supplied, 'utf8');
  return expectedBytes.length === suppliedBytes.length && timingSafeEqual(expectedBytes, suppliedBytes);
}

function parseInterval(raw: unknown): MarketInterval {
  return typeof raw === 'string' && VALID_INTERVALS.has(raw as MarketInterval)
    ? (raw as MarketInterval)
    : '1h';
}

function parseBotId(raw: string): BotId | null {
  if (raw === 'arbitrage' || raw === 'arb') return 'arbitrage';
  if (raw === 'vibe_trading' || raw === 'vibe' || raw === 'vibe-trading') return 'vibe_trading';
  return null;
}

function resolveUpstreamTarget(req: Request): {
  url: string;
  source: 'server-secret' | 'custom-https' | 'public-default';
  secretDiagnostics: SecretDiagnostics | null;
} {
  const headerVal = req.headers['x-rpc-target'];
  const customRaw = typeof headerVal === 'string' ? headerVal : '';
  const sanitizedCustom = sanitizeCustomRpcUrl(customRaw);
  if (sanitizedCustom) {
    return { url: sanitizedCustom, source: 'custom-https', secretDiagnostics: null };
  }
  const secretCheck = inspectSecretConfig(process.env.ARBITRUM_RPC_URL);
  if (secretCheck.diagnostics.configured) {
    if (!secretCheck.sanitizedUrl) {
      const err = new Error(
        secretCheck.errorMessage || 'ARBITRUM_RPC_URL secret is malformed.'
      ) as Error & { healthStatus?: RpcHealthStatus; secretDiagnostics?: SecretDiagnostics };
      err.healthStatus = 'config_error';
      err.secretDiagnostics = secretCheck.diagnostics;
      throw err;
    }
    return {
      url: secretCheck.sanitizedUrl,
      source: 'server-secret',
      secretDiagnostics: secretCheck.diagnostics,
    };
  }
  return { url: DEFAULT_PUBLIC_RPC, source: 'public-default', secretDiagnostics: null };
}

function validateJsonRpcBody(body: unknown): { id: string | number | null; method: string; params: unknown[] } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new Error('Expected a single JSON-RPC 2.0 request object.');
  }
  const obj = body as Record<string, unknown>;
  const method = typeof obj.method === 'string' ? obj.method : '';
  if (!ALLOWED_RPC_METHODS.has(method)) {
    throw new Error(`RPC method "${method || 'unknown'}" is not allowed (read-only proxy).`);
  }
  const params = Array.isArray(obj.params) ? obj.params : [];
  const rawId = obj.id;
  const id = typeof rawId === 'number' || typeof rawId === 'string' || rawId === null ? rawId : 1;
  return { id, method, params };
}

function decodeAddressWord(hex: string): string | null {
  if (typeof hex !== 'string' || !hex.startsWith('0x') || hex.length < 66) return null;
  return `0x${hex.slice(26, 66).toLowerCase()}`;
}

function decodeUintWord(hex: string, wordIndex = 0): bigint | null {
  const start = 2 + wordIndex * 64;
  if (typeof hex !== 'string' || !hex.startsWith('0x') || hex.length < start + 64) return null;
  try {
    return BigInt(`0x${hex.slice(start, start + 64)}`);
  } catch {
    return null;
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));

  // Independent dual-bot instances & isolated optional LIVE control plane
  const arbPaperBot = new LocalPaperBot(() => {
    const check = inspectSecretConfig(process.env.ARBITRUM_RPC_URL);
    return check.sanitizedUrl;
  });
  const vibePaperStore = new VibePaperStore();
  const vibeDiscoveryStore = new VibeDiscoveryStore();
  const vibeResearchScheduler = new VibeResearchScheduler(vibeDiscoveryStore);
  const vibePhase4Store = new VibePhase4Store();
  const vibeForwardShadow = new VibeForwardShadowStore();
  const researchProposalStore = new ResearchProposalStore();
  const researchReplayStore = new ResearchReplayStore();
  vibeForwardShadow.startSchedulerIfActive({ runCatchUpTick: true, catchUpDelayMs: 3_000 });
  const liveManager = new LiveTradingManager();

  // Attach explicit namespace metadata to Arbitrage PAPER responses without altering disk format
  const getTaggedArbState = () => ({
    ...arbPaperBot.getPublicState(),
    namespace: ACCOUNTS.arbitrage.PAPER,
  });

  // -------------------------------------------------------------------------
  // Health & Platform Overview
  // -------------------------------------------------------------------------
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, systems: ['arbitrage', 'vibe_trading'] });
  });

  app.get('/api/platform/overview', async (_req: Request, res: Response) => {
    const arb = getTaggedArbState();
    const vibe = vibePaperStore.getPublicState();
    const live = liveManager.getAllStatus();
    let vibeRepo = null;
    try {
      vibeRepo = await getVibeRepoStatus(false);
    } catch {
      vibeRepo = null;
    }
    res.json({
      systems: {
        arbitrage: {
          paperNamespace: ACCOUNTS.arbitrage.PAPER,
          liveNamespace: ACCOUNTS.arbitrage.LIVE,
          paperRunning: arb.botRunning && !arb.paperConfig.paused,
          paperPaused: arb.paperConfig.paused,
          liveArmed: live.arbitrage.armed,
          liveStatus: live.arbitrage.connectivityStatus,
        },
        vibe_trading: {
          paperNamespace: ACCOUNTS.vibe_trading.PAPER,
          liveNamespace: ACCOUNTS.vibe_trading.LIVE,
          paperStatus: vibe.status,
          paperRunning: vibe.status === 'running',
          liveArmed: live.vibe_trading.armed,
          liveStatus: live.vibe_trading.connectivityStatus,
          repoInstalled: vibeRepo?.repoInstalled ?? false,
          repoVersion: vibeRepo?.version ?? 'unknown',
          totalAlphas: vibeRepo?.totalAlphas ?? 0,
        },
      },
      geminiConfigured: isGeminiConfigured(),
      dataFiles: listDataFiles(),
    });
  });

  app.post('/api/platform/emergency-stop', async (req: Request, res: Response) => {
    const reason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim().slice(0, 200)
        : 'Global emergency stop triggered by user.';
    arbPaperBot.stop();
    const vibeState = await vibePaperStore.emergencyStop(reason);
    const liveStatus = liveManager.emergencyStop('ALL', reason);
    res.json({
      ok: true,
      arbitrage: getTaggedArbState(),
      vibe_trading: vibeState,
      live: liveStatus,
    });
  });

  app.post('/api/platform/backup', (_req: Request, res: Response) => {
    const files = listDataFiles();
    const created: string[] = [];
    for (const f of files) {
      const bp = backupFileIfExists(path.join(DATA_DIR, f.name), 'manual');
      if (bp) created.push(path.basename(bp));
    }
    res.json({ ok: true, backupsCreated: created, dataFiles: listDataFiles() });
  });

  // -------------------------------------------------------------------------
  // Arbitrum Read-Only RPC Proxy & Diagnostics (Arbitrage Trading)
  // -------------------------------------------------------------------------
  app.get('/api/rpc/status', (_req: Request, res: Response) => {
    const secretCheck = inspectSecretConfig(process.env.ARBITRUM_RPC_URL);
    res.json({
      hasServerRpc: secretCheck.diagnostics.configured,
      activeSource: secretCheck.sanitizedUrl ? 'server-secret' : 'public-default',
      usingFallback: !secretCheck.sanitizedUrl,
      chainId: ARBITRUM_CHAIN_ID,
      readOnlyProxy: true,
      secretDiagnostics: secretCheck.diagnostics.configured ? secretCheck.diagnostics : null,
    });
  });

  app.get('/api/rpc/health', async (_req: Request, res: Response) => {
    const { statusCode, body } = await checkRpcHealth({
      rawSecretUrl: process.env.ARBITRUM_RPC_URL,
    });
    res.status(statusCode).json(body);
  });

  app.post('/api/rpc/test', async (req: Request, res: Response) => {
    const start = Date.now();
    let target: ReturnType<typeof resolveUpstreamTarget>;
    try {
      target = resolveUpstreamTarget(req);
    } catch (err) {
      const typedErr = err as Error & {
        healthStatus?: RpcHealthStatus;
        secretDiagnostics?: SecretDiagnostics;
      };
      res.status(400).json({
        ok: false,
        source: typedErr.secretDiagnostics ? 'server-secret' : 'custom-https',
        healthStatus: typedErr.healthStatus ?? 'config_error',
        chainId: null,
        blockNumber: null,
        poolCheck: null,
        upstreamHint: null,
        secretDiagnostics: typedErr.secretDiagnostics ?? null,
        latencyMs: Date.now() - start,
        error: typedErr.message || 'Invalid RPC URL.',
      });
      return;
    }

    try {
      const [chainResp, blockResp, token0Resp, token1Resp, feeResp, slot0Resp] = await Promise.all([
        sendJsonRpc(target.url, { jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
        sendJsonRpc(target.url, { jsonrpc: '2.0', id: 2, method: 'eth_blockNumber', params: [] }),
        sendJsonRpc(target.url, {
          jsonrpc: '2.0',
          id: 3,
          method: 'eth_call',
          params: [{ to: VERIFY_POOL_500_ADDRESS, data: SEL_TOKEN0 }, 'latest'],
        }),
        sendJsonRpc(target.url, {
          jsonrpc: '2.0',
          id: 4,
          method: 'eth_call',
          params: [{ to: VERIFY_POOL_500_ADDRESS, data: SEL_TOKEN1 }, 'latest'],
        }),
        sendJsonRpc(target.url, {
          jsonrpc: '2.0',
          id: 5,
          method: 'eth_call',
          params: [{ to: VERIFY_POOL_500_ADDRESS, data: SEL_FEE }, 'latest'],
        }),
        sendJsonRpc(target.url, {
          jsonrpc: '2.0',
          id: 6,
          method: 'eth_call',
          params: [{ to: VERIFY_POOL_500_ADDRESS, data: SEL_SLOT0 }, 'latest'],
        }),
      ]);

      const chainBody = chainResp.data as { result?: string; error?: { message?: string } };
      if (chainResp.status !== 200 || chainBody.error || !chainBody.result) {
        const health: RpcHealthStatus =
          chainResp.healthStatus ?? (chainResp.status === 200 ? 'invalid_response' : classifyHttpStatus(chainResp.status));
        res.status(chainResp.status === 200 ? 502 : chainResp.status).json({
          ok: false,
          source: target.source,
          healthStatus: health,
          chainId: null,
          blockNumber: null,
          poolCheck: null,
          upstreamHint: chainResp.upstreamHint,
          secretDiagnostics: target.secretDiagnostics,
          latencyMs: Date.now() - start,
          error: chainBody.error?.message || 'eth_chainId check failed.',
        });
        return;
      }

      const chainId = Number.parseInt(chainBody.result, 16);
      if (chainId !== ARBITRUM_CHAIN_ID) {
        res.status(400).json({
          ok: false,
          source: target.source,
          healthStatus: 'chain_mismatch',
          chainId,
          blockNumber: null,
          poolCheck: null,
          upstreamHint: null,
          secretDiagnostics: target.secretDiagnostics,
          latencyMs: Date.now() - start,
          error: `Connected endpoint returned chain ID ${chainId}, expected Arbitrum One (${ARBITRUM_CHAIN_ID}).`,
        });
        return;
      }

      const blockBody = blockResp.data as { result?: string; error?: { message?: string } };
      const blockNumber = blockBody.result ? Number.parseInt(blockBody.result, 16) : NaN;
      const t0 = decodeAddressWord((token0Resp.data as { result?: string }).result || '');
      const t1 = decodeAddressWord((token1Resp.data as { result?: string }).result || '');
      const feeVal = decodeUintWord((feeResp.data as { result?: string }).result || '', 0);
      const sqrtPriceX96 = decodeUintWord((slot0Resp.data as { result?: string }).result || '', 0);

      let spotPriceUsdc: number | null = null;
      if (sqrtPriceX96 && sqrtPriceX96 > 0n) {
        const scale = 1_000_000n;
        const scaled = (sqrtPriceX96 * sqrtPriceX96 * 1_000_000_000_000n * scale) / (1n << 192n);
        const val = Number(scaled) / Number(scale);
        spotPriceUsdc = Number.isFinite(val) && val > 0 ? val : null;
      }

      const verifiedTokens =
        t0 === VERIFY_WETH_ADDRESS && t1 === VERIFY_USDC_ADDRESS && feeVal === 500n && spotPriceUsdc !== null;

      res.json({
        ok: Number.isFinite(blockNumber) && blockNumber > 0 && verifiedTokens,
        source: target.source,
        healthStatus: verifiedTokens ? 'healthy' : 'invalid_response',
        chainId,
        blockNumber: Number.isFinite(blockNumber) ? blockNumber : null,
        poolCheck: {
          ok: verifiedTokens,
          address: VERIFY_POOL_500_ADDRESS,
          feeTier: 500,
          verifiedTokens,
          spotPriceUsdc,
          error: verifiedTokens ? null : 'Pool verification mismatch.',
        },
        upstreamHint: null,
        secretDiagnostics: target.secretDiagnostics,
        latencyMs: Date.now() - start,
        error: null,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        source: target.source,
        healthStatus: 'network_error',
        chainId: null,
        blockNumber: null,
        poolCheck: null,
        upstreamHint: null,
        secretDiagnostics: target.secretDiagnostics,
        latencyMs: Date.now() - start,
        error:
          err instanceof Error && err.name === 'AbortError'
            ? 'Upstream RPC request timed out after 12 seconds.'
            : 'Server proxy could not reach the upstream Arbitrum One RPC endpoint.',
      });
    }
  });

  app.post('/api/rpc', async (req: Request, res: Response) => {
    let target: ReturnType<typeof resolveUpstreamTarget>;
    try {
      target = resolveUpstreamTarget(req);
    } catch (err) {
      res.status(400).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32602, message: err instanceof Error ? err.message : 'Invalid RPC URL.' },
      });
      return;
    }

    let validated: ReturnType<typeof validateJsonRpcBody>;
    try {
      validated = validateJsonRpcBody(req.body);
    } catch (err) {
      res.status(400).json({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: err instanceof Error ? err.message : 'Invalid JSON-RPC request.' },
      });
      return;
    }

    try {
      const result = await sendJsonRpc(target.url, {
        jsonrpc: '2.0',
        id: validated.id,
        method: validated.method,
        params: validated.params,
      });
      res.status(result.status).json(result.data);
    } catch (err) {
      const message =
        err instanceof Error && err.name === 'AbortError'
          ? 'Upstream RPC request timed out after 12 seconds.'
          : 'Server proxy could not reach the upstream Arbitrum One RPC endpoint.';
      res.status(502).json({
        jsonrpc: '2.0',
        id: validated.id,
        error: { code: -32000, message },
      });
    }
  });

  // -------------------------------------------------------------------------
  // SYSTEM 1: ARBITRAGE TRADING (PAPER — independent lifecycle)
  // -------------------------------------------------------------------------
  app.get('/api/bot/state', (_req: Request, res: Response) => {
    res.json(getTaggedArbState());
  });

  app.post('/api/bot/start', (req: Request, res: Response) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    arbPaperBot.start({
      intervalMs: body.intervalMs,
      rpcMode: body.rpcMode,
      settings: body.settings,
      paperConfig: body.paperConfig,
    });
    res.json(getTaggedArbState());
  });

  app.post('/api/bot/stop', (_req: Request, res: Response) => {
    arbPaperBot.stop();
    res.json(getTaggedArbState());
  });

  app.post('/api/bot/pause', (_req: Request, res: Response) => {
    arbPaperBot.updateConfig({ paperConfig: { paused: true, pauseReason: 'Paused manually.' } });
    res.json(getTaggedArbState());
  });

  app.post('/api/bot/resume', (_req: Request, res: Response) => {
    arbPaperBot.updateConfig({ paperConfig: { paused: false, pauseReason: null } });
    res.json(getTaggedArbState());
  });

  app.post('/api/bot/emergency-stop', (_req: Request, res: Response) => {
    arbPaperBot.stop();
    liveManager.emergencyStop('arbitrage', 'Arbitrage emergency stop triggered.');
    res.json({ ok: true, state: getTaggedArbState(), live: liveManager.getBotStatus('arbitrage') });
  });

  app.post('/api/bot/scan-once', async (_req: Request, res: Response) => {
    await arbPaperBot.scanOnce('Manual scan', true);
    res.json(getTaggedArbState());
  });

  app.post('/api/bot/config', (req: Request, res: Response) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    arbPaperBot.updateConfig({
      intervalMs: body.intervalMs,
      rpcMode: body.rpcMode,
      settings: body.settings,
      paperConfig: body.paperConfig,
    });
    res.json(getTaggedArbState());
  });

  app.post('/api/bot/simulate', (req: Request, res: Response) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const rowId = typeof body.rowId === 'string' ? body.rowId : '';
    const result = arbPaperBot.simulateTrade(rowId);
    res.status(result.ok ? 200 : 400).json({ ...result, state: getTaggedArbState() });
  });

  app.post('/api/bot/reset', (_req: Request, res: Response) => {
    backupFileIfExists(path.join(DATA_DIR, 'arb-lab-state.json'), 'pre-reset');
    arbPaperBot.reset();
    res.json(getTaggedArbState());
  });

  app.post('/api/bot/shadow/start', (req: Request, res: Response) => {
    arbPaperBot.startAutoShadow(req.body);
    res.json(getTaggedArbState());
  });

  app.post('/api/bot/shadow/stop', (_req: Request, res: Response) => {
    arbPaperBot.stopAutoShadow();
    res.json(getTaggedArbState());
  });

  app.post('/api/bot/shadow/simulate', async (req: Request, res: Response) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const deliberateTest =
      body.deliberateTest === 'slippage' ||
      body.deliberateTest === 'flashloan' ||
      body.deliberateTest === 'strict-repay' ||
      body.deliberateTest === 'rpc-failure'
        ? body.deliberateTest
        : null;
    if (deliberateTest) {
      const result = await arbPaperBot.runShadowDeliberateTest(deliberateTest);
      res.status(result.ok ? 200 : 400).json(result);
      return;
    }
    const rowId = typeof body.rowId === 'string' && body.rowId.trim() ? body.rowId.trim() : undefined;
    const result = await arbPaperBot.runShadowForRow(rowId, { enforceDedup: Boolean(body.enforceDedup) });
    res.status(result.ok ? 200 : result.suppressedDuplicate ? 409 : 400).json(result);
  });

  app.post('/api/bot/shadow/config', (req: Request, res: Response) => {
    arbPaperBot.updateShadowConfig(req.body);
    res.json(getTaggedArbState());
  });

  app.post('/api/bot/shadow/clear', (_req: Request, res: Response) => {
    arbPaperBot.clearShadowHistory();
    res.json(getTaggedArbState());
  });

  app.get('/api/scanner/multi-pair', async (req: Request, res: Response) => {
    const secretCheck = inspectSecretConfig(process.env.ARBITRUM_RPC_URL);
    const botState = arbPaperBot.getPublicState();
    const useSecret = Boolean(secretCheck.sanitizedUrl) && botState.rpcMode === 'server-secret';
    const rpcUrl = useSecret ? (secretCheck.sanitizedUrl as string) : DEFAULT_PUBLIC_RPC;
    const rpcSource = useSecret ? 'server-secret' : 'public-default';
    const force = req.query.force === '1' || req.query.force === 'true';
    const result = await runMultiPairScan({
      rpcUrl,
      rpcSource,
      force,
      refEthPriceUsdcFallback: botState.refEthPriceUsdc,
    });
    res.status(result.ok ? 200 : 502).json(result);
  });

  app.get('/api/bot/export', (_req: Request, res: Response) => {
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="arb-lab-arbitrage-backup-${stamp}.json"`);
    res.send(arbPaperBot.getExportJson());
  });

  // -------------------------------------------------------------------------
  // SYSTEM 2: VIBE-TRADING (HKUDS/Vibe-Trading v0.1.21 + independent PAPER)
  // -------------------------------------------------------------------------
  app.get('/api/vibe/status', async (req: Request, res: Response) => {
    try {
      const force = req.query.force === '1' || req.query.force === 'true';
      const status = await getVibeRepoStatus(force);
      res.json({ ok: true, status });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/vibe/alphas', async (req: Request, res: Response) => {
    try {
      const result = await listVibeAlphas({
        zoo: typeof req.query.zoo === 'string' ? req.query.zoo : undefined,
        theme: typeof req.query.theme === 'string' ? req.query.theme : undefined,
        universe: typeof req.query.universe === 'string' ? req.query.universe : undefined,
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        limit: Number(req.query.limit) || 120,
        offset: Number(req.query.offset) || 0,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/vibe/alphas/stats', async (_req: Request, res: Response) => {
    try {
      const stats = await getVibeAlphaStats();
      res.json({ ok: true, stats });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/vibe/alphas/computable', (_req: Request, res: Response) => {
    res.json({ ok: true, total: COMPUTABLE_ALPHAS.length, alphas: COMPUTABLE_ALPHAS });
  });

  app.post('/api/vibe/alphas/evaluate', async (req: Request, res: Response) => {
    try {
      const alphaId = String(req.body?.alphaId || 'alpha101_006');
      const symbol = String(req.body?.symbol || 'BTCUSDT').toUpperCase();
      const interval = parseInterval(req.body?.interval || '1h');
      const forwardBars = Number(req.body?.forwardBars) || 5;
      const limit = Math.max(120, Math.min(500, Number(req.body?.limit) || 320));
      const klines = await fetchMarketKlines(symbol, interval, limit);
      const report = evaluateAlphaOnCandles(alphaId, symbol, interval, klines.candles, forwardBars);
      res.json({ ok: true, source: klines.source, report });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/vibe/alphas/:id', async (req: Request, res: Response) => {
    try {
      const result = await getVibeAlphaSource(req.params.id);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(404).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/vibe/skills', async (_req: Request, res: Response) => {
    try {
      const result = await listVibeSkills();
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/vibe/skills/:slug', async (req: Request, res: Response) => {
    try {
      const result = await getVibeSkillDetail(req.params.slug);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(404).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/vibe/upstream/routes', async (_req: Request, res: Response) => {
    try {
      const catalog = await getVibeUpstreamApiCatalog();
      res.json({ ok: true, catalog });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/vibe/quant/regime', async (req: Request, res: Response) => {
    try {
      const vibeState = vibePaperStore.getPublicState();
      const rawSymbols = Array.isArray(req.body?.symbols) && req.body.symbols.length >= 2
        ? (req.body.symbols as unknown[]).map((s) => String(s).toUpperCase()).slice(0, 6)
        : vibeState.symbols.slice(0, 4);
      const interval = parseInterval(req.body?.interval || '1h');
      const limit = Math.max(80, Math.min(300, Number(req.body?.limit) || 180));
      const entries = await Promise.all(
        rawSymbols.map(async (sym) => [sym, (await fetchMarketKlines(sym, interval, limit)).candles] as const)
      );
      const map: Record<string, typeof entries[number][1]> = {};
      for (const [sym, candles] of entries) map[sym] = candles;
      const report = computeRegimeTimeline(map, interval, {
        corrWindow: Number(req.body?.corrWindow) || 20,
        edgeThreshold: Number(req.body?.edgeThreshold) || 0.5,
      });
      res.json({ ok: true, report });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/vibe/quant/optimize', async (req: Request, res: Response) => {
    try {
      const vibeState = vibePaperStore.getPublicState();
      const rawSymbols = Array.isArray(req.body?.symbols) && req.body.symbols.length >= 2
        ? (req.body.symbols as unknown[]).map((s) => String(s).toUpperCase()).slice(0, 8)
        : vibeState.symbols.slice(0, 4);
      const interval = parseInterval(req.body?.interval || '1h');
      const methodRaw = String(req.body?.method || 'risk_parity');
      const method: OptimizerMethod =
        methodRaw === 'equal_volatility' || methodRaw === 'min_variance' ? methodRaw : 'risk_parity';
      const limit = Math.max(80, Math.min(300, Number(req.body?.limit) || 180));
      const entries = await Promise.all(
        rawSymbols.map(async (sym) => [sym, (await fetchMarketKlines(sym, interval, limit)).candles] as const)
      );
      const map: Record<string, typeof entries[number][1]> = {};
      for (const [sym, candles] of entries) map[sym] = candles;
      const report = optimizePortfolio(map, interval, method);
      res.json({ ok: true, report });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/vibe/performance', (_req: Request, res: Response) => {
    res.json({ ok: true, performance: vibePaperStore.getPerformanceReport() });
  });

  app.delete('/api/vibe/paper/symbols/:symbol', (req: Request, res: Response) => {
    try {
      const symbols = vibePaperStore.removeSymbol(req.params.symbol);
      res.json({ ok: true, symbols, state: vibePaperStore.getPublicState() });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/vibe/paper/interval', (req: Request, res: Response) => {
    res.json({ ok: true, state: vibePaperStore.setIntervalMs(Number(req.body?.intervalMs) || 60_000) });
  });

  app.post('/api/vibe/paper/alpha-rules', (req: Request, res: Response) => {
    try {
      const alphaId = String(req.body?.alphaId || '');
      const enabled = Boolean(req.body?.enabled);
      const symbol = typeof req.body?.symbol === 'string' ? req.body.symbol : undefined;
      const interval = req.body?.interval ? parseInterval(req.body.interval) : undefined;
      const state = vibePaperStore.toggleAlphaRule(alphaId, enabled, symbol, interval);
      res.json({ ok: true, state });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/vibe/paper/orders/limit', (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const order = vibePaperStore.placeLimitOrder({
        symbol: String(body.symbol || 'BTCUSDT'),
        interval: parseInterval(body.interval || '1h'),
        side: body.side === 'SHORT' ? 'SHORT' : 'LONG',
        limitPrice: Number(body.limitPrice),
        notionalUsd: Number(body.notionalUsd) || 250,
        stopLossPct: body.stopLossPct !== undefined ? Number(body.stopLossPct) : 2,
        takeProfitPct: body.takeProfitPct !== undefined ? Number(body.takeProfitPct) : 4,
        marketType: body.marketType === 'spot' ? 'spot' : 'perp',
        ttlHours: Number(body.ttlHours) || 24,
      });
      res.status(201).json({ ok: true, order, state: vibePaperStore.getPublicState() });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete('/api/vibe/paper/orders/:id', (req: Request, res: Response) => {
    try {
      const order = vibePaperStore.cancelLimitOrder(req.params.id);
      res.json({ ok: true, order, state: vibePaperStore.getPublicState() });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/vibe/backtest/:id/validate', (req: Request, res: Response) => {
    try {
      const report = vibePaperStore.validateBacktest(req.params.id, {
        nSimulations: Number(req.body?.nSimulations) || 500,
        nBootstrap: Number(req.body?.nBootstrap) || 500,
        nWindows: Number(req.body?.nWindows) || 5,
      });
      res.json({ ok: true, report, state: vibePaperStore.getPublicState() });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Alpha Discovery, Historical Cache, Lifecycle & Research Scheduler
  app.get('/api/vibe/discovery/state', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      discovery: vibeDiscoveryStore.getState(),
      scheduler: vibeResearchScheduler.getStatus(),
      cachedDatasets: listCachedHistoryMeta(),
    });
  });

  app.get('/api/vibe/discovery/catalog', async (_req: Request, res: Response) => {
    try {
      const result = await vibeDiscoveryStore.buildCatalogCoverage();
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/vibe/discovery/run', async (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const symbols = Array.isArray(body.symbols) && body.symbols.length > 0
        ? (body.symbols as unknown[]).map((s) => String(s).toUpperCase()).slice(0, 4)
        : ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT'];
      const timeframe = parseInterval(body.timeframe || '1h');
      const targetBars = Math.max(300, Math.min(2000, Number(body.targetBars) || 1000));
      const zoos = Array.isArray(body.zoos) && body.zoos.length > 0
        ? (body.zoos as Array<'alpha101' | 'gtja191' | 'qlib158' | 'academic'>)
        : undefined;
      const run = await vibeResearchScheduler.runOnce('manual', { symbols, timeframe, targetBars, zoos });
      res.json({
        ok: true,
        run,
        discovery: vibeDiscoveryStore.getState(),
        scheduler: vibeResearchScheduler.getStatus(),
      });
    } catch (err) {
      res.status(409).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/vibe/discovery/strategies/:id', (req: Request, res: Response) => {
    const rec = vibeDiscoveryStore.getStrategyById(req.params.id);
    if (!rec) {
      res.status(404).json({ ok: false, error: 'Discovered strategy not found.' });
      return;
    }
    res.json({ ok: true, strategy: rec });
  });

  app.post('/api/vibe/discovery/strategies/:id/lifecycle', (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const target = String(body.lifecycle || '').toUpperCase() as LifecycleState;
      const allowed: LifecycleState[] = [
        'DISCOVERED',
        'RESEARCHING',
        'BACKTESTING',
        'VALIDATING',
        'PAPER_CANDIDATE',
        'PAPER_ACTIVE',
        'PAUSED',
        'REJECTED',
        'RETIRED',
      ];
      if (!allowed.includes(target)) {
        res.status(400).json({ ok: false, error: `Invalid lifecycle state: ${target}` });
        return;
      }
      const userApproved = Boolean(body.userApproved);
      const allocationPct = body.allocationPct !== undefined ? Number(body.allocationPct) : undefined;
      const rec = vibeDiscoveryStore.setLifecycle(req.params.id, target, { userApproved, allocationPct });

      // Sync rule into isolated PAPER store when user explicitly activates or pauses/retires
      if (target === 'PAPER_ACTIVE' && userApproved) {
        const primarySym = rec.symbols[0] ?? 'BTCUSDT';
        vibePaperStore.toggleAlphaRule(rec.alphaId, true, primarySym, rec.timeframe, {
          allocationPct: rec.allocationPct,
          polarity: rec.polarity,
          stopLossPct: rec.costModel.stopLossPct,
          takeProfitPct: rec.costModel.takeProfitPct,
          zEntryThreshold: rec.costModel.zEntryThreshold,
        });
      } else if (target === 'PAUSED' || target === 'RETIRED' || target === 'REJECTED') {
        const primarySym = rec.symbols[0] ?? 'BTCUSDT';
        try {
          vibePaperStore.toggleAlphaRule(rec.alphaId, false, primarySym, rec.timeframe);
        } catch {
          // rule not registered in PAPER yet
        }
      }

      res.json({
        ok: true,
        strategy: rec,
        discovery: vibeDiscoveryStore.getState(),
        paperState: vibePaperStore.getPublicState(),
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/vibe/discovery/history', (_req: Request, res: Response) => {
    res.json({ ok: true, datasets: listCachedHistoryMeta() });
  });

  app.post('/api/vibe/discovery/history/sync', async (req: Request, res: Response) => {
    try {
      const symbol = String(req.body?.symbol || 'BTCUSDT').toUpperCase();
      const interval = parseInterval(req.body?.interval || '1h');
      const targetBars = Math.max(300, Math.min(2500, Number(req.body?.targetBars) || 1000));
      const ds = await loadHistoricalDataset(symbol, interval, {
        targetBars,
        forceRefresh: Boolean(req.body?.forceRefresh),
      });
      res.json({ ok: true, meta: ds.meta, datasets: listCachedHistoryMeta() });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/vibe/discovery/scheduler', (_req: Request, res: Response) => {
    res.json({ ok: true, scheduler: vibeResearchScheduler.getStatus() });
  });

  app.post('/api/vibe/discovery/scheduler', (req: Request, res: Response) => {
    const body = req.body ?? {};
    if (body.intervalMs !== undefined || body.timeframe || body.symbols || body.targetBars !== undefined) {
      vibeResearchScheduler.configure({
        intervalMs: body.intervalMs !== undefined ? Number(body.intervalMs) : undefined,
        timeframe: body.timeframe ? parseInterval(body.timeframe) : undefined,
        symbols: Array.isArray(body.symbols) ? body.symbols.map((s: unknown) => String(s)) : undefined,
        targetBars: body.targetBars !== undefined ? Number(body.targetBars) : undefined,
      });
    }
    if (body.action === 'resume') vibeResearchScheduler.resume();
    else if (body.action === 'pause') vibeResearchScheduler.pause();
    else if (body.action === 'stop') vibeResearchScheduler.stop();
    res.json({ ok: true, scheduler: vibeResearchScheduler.getStatus() });
  });

  app.get('/api/vibe/discovery/phase4/state', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      phase4: vibePhase4Store.getState(),
      holdoutRegistry: loadHoldoutRegistry(),
      cachedDatasets: listCachedHistoryMeta(),
      running: vibePhase4Store.isRunning(),
    });
  });

  app.post('/api/vibe/discovery/phase4/run', async (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const timeframe = parseInterval(body.timeframe ?? '4h');
      const symbols = Array.isArray(body.symbols)
        ? body.symbols.map((s: unknown) => String(s).toUpperCase()).filter(Boolean)
        : undefined;
      const targetBars =
        body.targetBars !== undefined ? Number(body.targetBars) : DEFAULT_DEEP_TARGETS[timeframe];
      const run = await vibePhase4Store.runDeepResearch({ timeframe, symbols, targetBars });
      res.json({
        ok: true,
        run,
        phase4: vibePhase4Store.getState(),
        holdoutRegistry: loadHoldoutRegistry(),
        cachedDatasets: listCachedHistoryMeta(),
      });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/vibe/discovery/phase4/deep-sync', async (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const symbols = Array.isArray(body.symbols)
        ? body.symbols.map((s: unknown) => String(s).toUpperCase())
        : ['BTCUSDT', 'ETHUSDT', 'BNBUSDT', 'SOLUSDT'];
      const timeframes: MarketInterval[] = Array.isArray(body.timeframes)
        ? body.timeframes.map((tf: unknown) => parseInterval(tf))
        : ['1d', '4h', '1h', '15m'];
      const synced = [];
      for (const tf of timeframes) {
        const targetBars = body.targetBars !== undefined ? Number(body.targetBars) : DEFAULT_DEEP_TARGETS[tf];
        for (const sym of symbols) {
          const ds = await loadHistoricalDataset(sym, tf, { targetBars });
          synced.push(ds.meta);
        }
      }
      res.json({ ok: true, synced, datasets: listCachedHistoryMeta() });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/vibe/discovery/forward/state', (_req: Request, res: Response) => {
    res.json({ ok: true, forward: vibeForwardShadow.getPublicView() });
  });

  app.post('/api/vibe/discovery/forward/tick', async (_req: Request, res: Response) => {
    try {
      const result = await vibeForwardShadow.runTick();
      res.json({ ok: true, result, forward: vibeForwardShadow.getPublicView() });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/vibe/discovery/forward/control', (req: Request, res: Response) => {
    const action = String(req.body?.action ?? '');
    if (action === 'pause') vibeForwardShadow.pause();
    else if (action === 'resume') vibeForwardShadow.resume();
    res.json({ ok: true, forward: vibeForwardShadow.getPublicView() });
  });

  app.post('/api/vibe/discovery/forward/candidates/:id/approve', (req: Request, res: Response) => {
    try {
      const userApproved = Boolean(req.body?.userApproved);
      vibeForwardShadow.approveCandidateForTransfer(req.params.id, userApproved);
      res.json({ ok: true, forward: vibeForwardShadow.getPublicView() });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/vibe/market/klines', async (req: Request, res: Response) => {
    try {
      const data = await fetchMarketKlines(
        String(req.query.symbol || 'BTCUSDT'),
        parseInterval(req.query.interval),
        Number(req.query.limit) || 200,
        req.query.force === '1'
      );
      res.json(data);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/vibe/market/ticker', async (req: Request, res: Response) => {
    try {
      const data = await fetchMarketTicker(String(req.query.symbol || 'BTCUSDT'), req.query.force === '1');
      res.json(data);
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/vibe/market/indicators', async (req: Request, res: Response) => {
    try {
      const klines = await fetchMarketKlines(
        String(req.query.symbol || 'BTCUSDT'),
        parseInterval(req.query.interval),
        Number(req.query.limit) || 200,
        req.query.force === '1'
      );
      res.json(buildIndicatorSnapshot(klines));
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/vibe/paper/state', (_req: Request, res: Response) => {
    res.json(vibePaperStore.getPublicState());
  });

  app.post('/api/vibe/paper/start', (_req: Request, res: Response) => {
    res.json({ ok: true, state: vibePaperStore.start() });
  });

  app.post('/api/vibe/paper/stop', (_req: Request, res: Response) => {
    res.json({ ok: true, state: vibePaperStore.stop() });
  });

  app.post('/api/vibe/paper/pause', (req: Request, res: Response) => {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.slice(0, 200) : undefined;
    res.json({ ok: true, state: vibePaperStore.pause(reason) });
  });

  app.post('/api/vibe/paper/resume', (_req: Request, res: Response) => {
    try {
      res.json({ ok: true, state: vibePaperStore.resume() });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/vibe/paper/emergency-stop', async (_req: Request, res: Response) => {
    const state = await vibePaperStore.emergencyStop('Vibe-Trading emergency stop triggered.');
    liveManager.emergencyStop('vibe_trading', 'Vibe-Trading emergency stop triggered.');
    res.json({ ok: true, state, live: liveManager.getBotStatus('vibe_trading') });
  });

  app.post('/api/vibe/paper/tick', async (_req: Request, res: Response) => {
    const result = await vibePaperStore.runTick();
    res.json({ ok: true, ...result });
  });

  app.post('/api/vibe/paper/reset', (_req: Request, res: Response) => {
    backupFileIfExists(path.join(DATA_DIR, 'vibe-paper-state.json'), 'pre-reset');
    res.json({ ok: true, state: vibePaperStore.reset() });
  });

  app.post('/api/vibe/paper/risk', (req: Request, res: Response) => {
    res.json({ ok: true, state: vibePaperStore.updateRiskConfig(req.body ?? {}) });
  });

  app.post('/api/vibe/paper/symbols', (req: Request, res: Response) => {
    try {
      const symbols = vibePaperStore.addSymbol(String(req.body?.symbol || ''));
      res.json({ ok: true, symbols, state: vibePaperStore.getPublicState() });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/vibe/paper/order', async (req: Request, res: Response) => {
    try {
      const body = req.body ?? {};
      const pos = await vibePaperStore.openPosition({
        symbol: String(body.symbol || 'BTCUSDT'),
        interval: parseInterval(body.interval || '1h'),
        side: body.side === 'SHORT' ? 'SHORT' : 'LONG',
        notionalUsd: Number(body.notionalUsd) || 250,
        stopLossPct: body.stopLossPct !== undefined ? Number(body.stopLossPct) : 2,
        takeProfitPct: body.takeProfitPct !== undefined ? Number(body.takeProfitPct) : 4,
        marketType: body.marketType === 'spot' ? 'spot' : 'perp',
        strategyId: typeof body.strategyId === 'string' ? body.strategyId : 'manual_vibe',
        strategyName: typeof body.strategyName === 'string' ? body.strategyName : 'Manual Vibe-Trading Order',
        source: 'manual',
      });
      res.status(201).json({ ok: true, position: pos, state: vibePaperStore.getPublicState() });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/vibe/paper/positions/:id/close', async (req: Request, res: Response) => {
    try {
      const trade = await vibePaperStore.closePosition(req.params.id, 'MANUAL');
      res.json({ ok: true, trade, state: vibePaperStore.getPublicState() });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/vibe/strategies', (req: Request, res: Response) => {
    try {
      const config = validateStrategyConfig(req.body?.config);
      const strategy = vibePaperStore.saveStrategy({
        config,
        explanation: req.body?.explanation,
        source: req.body?.source === 'ai-generated' ? 'ai-generated' : 'manual',
        originalPrompt: typeof req.body?.originalPrompt === 'string' ? req.body.originalPrompt : undefined,
      });
      res.status(201).json({ ok: true, strategy, state: vibePaperStore.getPublicState() });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/vibe/strategies/generate', async (req: Request, res: Response) => {
    try {
      const prompt = String(req.body?.prompt || '').trim();
      if (prompt.length < 10) {
        res.status(400).json({ error: 'Please describe your strategy in at least 10 characters.' });
        return;
      }
      const symbol = String(req.body?.symbol || 'BTCUSDT').toUpperCase();
      const timeframe = parseInterval(req.body?.timeframe || '1h');
      const generated = await generateStrategyFromPrompt(prompt, { symbol, timeframe });
      res.json({ ok: true, ...generated, originalPrompt: prompt });
    } catch (err) {
      res.status(isGeminiConfigured() ? 502 : 503).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post('/api/vibe/strategies/:id/status', (req: Request, res: Response) => {
    try {
      const status = String(req.body?.status || '') as StrategyStatus;
      if (!VALID_STRAT_STATUSES.has(status)) {
        res.status(400).json({ error: 'Invalid strategy status.' });
        return;
      }
      const strategy = vibePaperStore.setStrategyStatus(req.params.id, status);
      res.json({ ok: true, strategy, state: vibePaperStore.getPublicState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete('/api/vibe/strategies/:id', (req: Request, res: Response) => {
    vibePaperStore.deleteStrategy(req.params.id);
    res.json({ ok: true, state: vibePaperStore.getPublicState() });
  });

  app.post('/api/vibe/backtest', async (req: Request, res: Response) => {
    try {
      const result = await vibePaperStore.runBacktest({
        strategyId: typeof req.body?.strategyId === 'string' ? req.body.strategyId : undefined,
        config: req.body?.config,
        limit: Number(req.body?.limit) || 450,
        startingBalanceUsd: Number(req.body?.startingBalanceUsd) || undefined,
        useMakerFees: Boolean(req.body?.useMakerFees),
        includeFunding: req.body?.includeFunding,
      });
      res.json({ ok: true, result, state: vibePaperStore.getPublicState() });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // External framework intake is disabled unless a server-side token is configured.
  // These endpoints accept and list research evidence only; they never invoke PAPER or LIVE execution.
  app.get('/api/vibe/research-proposals', (req: Request, res: Response) => {
    if (!process.env.RESEARCH_ADAPTER_INGEST_TOKEN) {
      res.status(503).json({ ok: false, code: 'RESEARCH_INGEST_DISABLED', executionAllowed: false });
      return;
    }
    if (!hasResearchAdapterToken(req)) {
      res.status(401).json({ ok: false, code: 'UNAUTHORIZED', executionAllowed: false });
      return;
    }
    const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 100;
    res.json({ ok: true, count: researchProposalStore.count, proposals: researchProposalStore.list(rawLimit), executionAllowed: false });
  });

  app.get('/api/vibe/research-replays', (req: Request, res: Response) => {
    if (!process.env.RESEARCH_ADAPTER_INGEST_TOKEN) {
      res.status(503).json({ ok: false, code: 'RESEARCH_INGEST_DISABLED', executionAllowed: false });
      return;
    }
    if (!hasResearchAdapterToken(req)) {
      res.status(401).json({ ok: false, code: 'UNAUTHORIZED', executionAllowed: false });
      return;
    }
    const rawLimit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 50;
    res.json({ ok: true, count: researchReplayStore.count, replays: researchReplayStore.list(rawLimit), executionAllowed: false });
  });

  app.post('/api/vibe/research-proposals', (req: Request, res: Response) => {
    if (!process.env.RESEARCH_ADAPTER_INGEST_TOKEN) {
      res.status(503).json({ ok: false, code: 'RESEARCH_INGEST_DISABLED', executionAllowed: false });
      return;
    }
    if (!hasResearchAdapterToken(req)) {
      res.status(401).json({ ok: false, code: 'UNAUTHORIZED', executionAllowed: false });
      return;
    }
    const validation = validateResearchProposal(req.body, { now: Date.now() });
    if (!validation.ok) {
      res.status(400).json({ ok: false, code: validation.code, error: validation.message, executionAllowed: false });
      return;
    }
    const appended = researchProposalStore.append(validation.proposal);
    if (!appended.ok) {
      res.status(409).json({ ok: false, code: appended.code, error: appended.message, executionAllowed: false });
      return;
    }
    res.status(201).json({ ok: true, proposal: appended.proposal, total: appended.total, executionAllowed: false });
  });

  app.get('/api/vibe/research-proposals/:id/replay-readiness', (req: Request, res: Response) => {
    if (!process.env.RESEARCH_ADAPTER_INGEST_TOKEN) {
      res.status(503).json({ ok: false, code: 'RESEARCH_INGEST_DISABLED', executionAllowed: false });
      return;
    }
    if (!hasResearchAdapterToken(req)) {
      res.status(401).json({ ok: false, code: 'UNAUTHORIZED', executionAllowed: false });
      return;
    }
    const proposal = researchProposalStore.get(req.params.id);
    if (!proposal) { res.status(404).json({ ok: false, code: 'PROPOSAL_NOT_FOUND', executionAllowed: false }); return; }
    // The native ALV3 rule adapter is a local, versioned strategy implementation;
    // no upstream framework code is executed inside this process.
    const adapter = nativeResearchAdapterKey(proposal.source);
    const readiness = assessResearchReplayReadiness({ proposal, registeredAdapters: adapter ? [adapter] : [], consumedRanges: researchReplayStore.consumedRanges() });
    res.json({ ok: true, proposalId: proposal.proposalId, readiness, executionAllowed: false });
  });

  app.post('/api/vibe/research-proposals/:id/replay', async (req: Request, res: Response) => {
    if (!process.env.RESEARCH_ADAPTER_INGEST_TOKEN) {
      res.status(503).json({ ok: false, code: 'RESEARCH_INGEST_DISABLED', executionAllowed: false });
      return;
    }
    if (!hasResearchAdapterToken(req)) {
      res.status(401).json({ ok: false, code: 'UNAUTHORIZED', executionAllowed: false });
      return;
    }
    const proposal = researchProposalStore.get(req.params.id);
    if (!proposal) { res.status(404).json({ ok: false, code: 'PROPOSAL_NOT_FOUND', executionAllowed: false }); return; }
    if (researchReplayStore.hasProposal(proposal.proposalId)) {
      res.status(409).json({ ok: false, code: 'HOLDOUT_ALREADY_CONSUMED', error: 'This proposal has already consumed its one-time replay holdout.', executionAllowed: false });
      return;
    }
    try {
      if (proposal.marketType !== 'spot') {
        res.status(422).json({ ok: false, code: 'UNSUPPORTED_MARKET_TYPE', error: 'The first native replay adapter supports spot markets only.', executionAllowed: false });
        return;
      }
      const dataset = await loadHistoricalDataset(proposal.symbol, proposal.timeframe, { targetBars: 3000 });
      const meta = dataset.meta;
      if (meta.closedBars < 1200 || meta.gapCount > 0 || meta.missingBars > 0 || meta.duplicateCount > 0 ||
          meta.invalidCount > 0 || !meta.monotonic || meta.coveragePct < 99.99 || meta.tailRefreshError) {
        res.status(422).json({
          ok: false, code: 'HISTORICAL_DATA_QUALITY_REJECTED',
          error: 'Historical dataset did not pass strict replay integrity requirements.',
          dataset: { bars: meta.closedBars, coveragePct: meta.coveragePct, gaps: meta.gapCount, duplicates: meta.duplicateCount, invalid: meta.invalidCount, monotonic: meta.monotonic, tailRefreshError: meta.tailRefreshError ?? null },
          executionAllowed: false,
        });
        return;
      }
      const holdouts = loadHoldoutRegistry();
      const consumedRanges = [
        ...holdouts.consumedRanges.map((range) => ({ timeframe: range.timeframe, startMs: range.startMs, endMs: range.endMs, id: range.id })),
        ...holdouts.frozenHoldouts.map((range) => ({ timeframe: range.timeframe, startMs: range.startMs, endMs: range.endMs, id: 'frozen:' + range.id })),
        ...researchReplayStore.consumedRanges(),
      ];
      const replay = runNativeResearchReplay({
        proposal, candles: dataset.candles, dataSource: meta.source as ExchangeSource,
        datasetUpdatedAt: meta.updatedAt, consumedRanges, now: Date.now(),
      });
      const appended = researchReplayStore.append(replay);
      if (!appended.ok) {
        res.status(409).json({ ok: false, code: appended.code, error: appended.message, executionAllowed: false });
        return;
      }
      res.json({
        ok: true, replay: appended.replay,
        evidence: { stored: true, total: appended.total, holdoutConsumed: true },
        executionAllowed: false,
      });
    } catch (err) {
      res.status(422).json({ ok: false, code: 'REPLAY_REJECTED', error: err instanceof Error ? err.message : String(err), executionAllowed: false });
    }
  });

  app.post('/api/vibe/research', async (req: Request, res: Response) => {
    try {
      const question = String(req.body?.question || '').trim();
      if (!question) {
        res.status(400).json({ error: 'Research question cannot be empty.' });
        return;
      }
      const symbol = String(req.body?.symbol || 'BTCUSDT');
      const interval = parseInterval(req.body?.interval || '1h');
      let snapshot = null;
      try {
        snapshot = await vibePaperStore.getMarketSnapshot(symbol, interval);
      } catch {
        snapshot = null;
      }
      const vibeState = vibePaperStore.getPublicState();
      const repoStatus = await getVibeRepoStatus(false);
      const { answer, groundingNotes } = await askResearchAssistant(question, {
        system: 'Vibe-Trading (HKUDS/Vibe-Trading v' + repoStatus.version + ')',
        totalAlphaFactors: repoStatus.totalAlphas,
        zooCounts: repoStatus.zooCounts,
        marketSnapshot: snapshot ? { symbol: snapshot.symbol, interval: snapshot.interval, regime: snapshot.regime, latest: snapshot.latest } : null,
        paperSummary: vibeState.summary,
        strategies: vibeState.strategies.map((s) => ({
          name: s.config.name,
          status: s.status,
          symbol: s.config.symbol,
          timeframe: s.config.timeframe,
          lastBacktest: s.lastBacktestSummary ?? null,
        })),
      });
      res.json({ ok: true, answer, groundingNotes });
    } catch (err) {
      res.status(isGeminiConfigured() ? 502 : 503).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // -------------------------------------------------------------------------
  // OPTIONAL LIVE TRADING CONTROL PLANE (ISOLATED — ALWAYS BOOTS DISARMED)
  // -------------------------------------------------------------------------
  app.get('/api/live/status', (_req: Request, res: Response) => {
    res.json({ ok: true, live: liveManager.getAllStatus() });
  });

  app.post('/api/live/:bot/risk', (req: Request, res: Response) => {
    const botId = parseBotId(req.params.bot);
    if (!botId) {
      res.status(400).json({ error: 'Unknown bot identifier.' });
      return;
    }
    const status = liveManager.updateRiskLimits(botId, req.body ?? {});
    res.json({ ok: true, status, live: liveManager.getAllStatus() });
  });

  app.post('/api/live/:bot/check', (req: Request, res: Response) => {
    const botId = parseBotId(req.params.bot);
    if (!botId) {
      res.status(400).json({ error: 'Unknown bot identifier.' });
      return;
    }
    const status = liveManager.checkConnectivity(botId);
    res.json({ ok: true, status, live: liveManager.getAllStatus() });
  });

  app.post('/api/live/:bot/arm', (req: Request, res: Response) => {
    const botId = parseBotId(req.params.bot);
    if (!botId) {
      res.status(400).json({ error: 'Unknown bot identifier.' });
      return;
    }
    const result = liveManager.armLive(
      botId,
      String(req.body?.confirmationPhrase || ''),
      Boolean(req.body?.acknowledged)
    );
    res.status(result.ok ? 200 : 400).json({ ...result, live: liveManager.getAllStatus() });
  });

  app.post('/api/live/:bot/disarm', (req: Request, res: Response) => {
    const botId = parseBotId(req.params.bot);
    if (!botId) {
      res.status(400).json({ error: 'Unknown bot identifier.' });
      return;
    }
    const status = liveManager.disarmLive(botId);
    res.json({ ok: true, status, live: liveManager.getAllStatus() });
  });

  app.post('/api/live/:bot/emergency-stop', (req: Request, res: Response) => {
    const botId = parseBotId(req.params.bot);
    if (!botId) {
      res.status(400).json({ error: 'Unknown bot identifier.' });
      return;
    }
    const live = liveManager.emergencyStop(botId, 'Per-bot LIVE emergency stop triggered.');
    res.json({ ok: true, live });
  });

  app.post('/api/live/:bot/clear-emergency', (req: Request, res: Response) => {
    const botId = parseBotId(req.params.bot);
    if (!botId) {
      res.status(400).json({ error: 'Unknown bot identifier.' });
      return;
    }
    const status = liveManager.clearEmergencyStop(botId);
    res.json({ ok: true, status, live: liveManager.getAllStatus() });
  });

  app.post('/api/live/:bot/order', (req: Request, res: Response) => {
    const botId = parseBotId(req.params.bot);
    if (!botId) {
      res.status(400).json({ error: 'Unknown bot identifier.' });
      return;
    }
    const result = liveManager.submitLiveOrderAttempt(botId);
    res.status(403).json({ ...result, live: liveManager.getAllStatus() });
  });

  // Mount Vite middleware in dev, static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Arb Lab dual-bot server running on http://0.0.0.0:${PORT}`);
    arbPaperBot.resumeIfNeeded();
    vibePaperStore.startSchedulerIfRunning();
  });

  const handleShutdown = () => {
    arbPaperBot.shutdown();
    vibePaperStore.stopScheduler();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on('SIGTERM', handleShutdown);
  process.on('SIGINT', handleShutdown);
}

startServer().catch((err) => {
  console.error('Failed to start Arb Lab server:', err);
  process.exit(1);
});
