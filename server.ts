import 'dotenv/config';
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
import { GrokStore, GROK_PAPER_NAMESPACE } from './server/grok/grokStore.ts';
import { GrokArenaStore } from './server/grok/grokArenaStore.ts';
import {
  GROK_ARENA_METHODOLOGY_MATRIX,
  buildGrokArenaWatchlist,
  evaluateGrokArenaComponentsIndependently,
  runGrokArenaBacktest,
} from './server/grok/grokArenaStrategy.ts';
import { getTradyticsConfigStatus, syncTradyticsArenaGrok } from './server/grok/tradyticsAdapter.ts';
import { GROK_RULE_CATALOG, type GrokExecutableStrategyId } from './server/grok/grokRules.ts';
import { validateCryptoSymbol } from './server/grok/grokCryptoGuard.ts';
import {
  REPO_RESEARCH_CATALOG,
  buildBtcContextMap,
  buildCryptoIndicatorFrame,
} from './server/ai/cryptoContext.ts';
import { VibeUnifiedStore } from './server/vibe/vibeUnifiedStore.ts';
import {
  VIBE_SETUP_SPECS,
  evaluateVibeBarSignal,
  evaluateVibeComponentsIndependently,
  runVibeUnifiedBacktest,
} from './server/vibe/vibeUnifiedStrategy.ts';
import {
  fetchAndCacheResearchCandles,
  listAllResearchDatasets,
  loadResearchCandlesFromDisk,
} from './server/research/dataQuality.ts';
import { runStrategyExperiment, type ExperimentRiskConfig } from './server/research/experimentEngine.ts';
import { VIBE_CANDIDATES } from './server/research/vibeCandidates.ts';
import { GROK_CANDIDATES } from './server/research/grokCandidates.ts';
import { ResearchStore, type PromotionStatus } from './server/research/researchStore.ts';
import {
  ORIGINAL_ATR_CHANNEL_BASELINE,
  runGrokAtrValidation,
  runGrokAtrValidationSweep,
  type ValidationExecutionProfile,
} from './server/grok/grokValidationEngine.ts';
import {
  ForwardPaperEngine,
  type ForwardExecutionProfile,
} from './server/research/forwardPaperEngine.ts';
import type { MarketInterval, OhlcvCandle, StrategyStatus } from './src/aiTypes.ts';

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
  vibeForwardShadow.startSchedulerIfActive({ runCatchUpTick: true, catchUpDelayMs: 3_000 });
  const grokStore = new GrokStore();
  const grokArenaStore = new GrokArenaStore();
  const vibeUnifiedStore = new VibeUnifiedStore();
  const researchStore = new ResearchStore();
  const forwardPaperEngine = new ForwardPaperEngine();
  const liveManager = new LiveTradingManager();

  // Helper: prefer real cached historical candles from data/vibe-history/*, else fetch live from exchange REST
  const loadCryptoCandles = async (
    symbol: string,
    interval: MarketInterval,
    limit = 1000
  ): Promise<{ candles: OhlcvCandle[]; source: string }> => {
    try {
      const cached = await loadHistoricalDataset(symbol, interval);
      if (cached && Array.isArray(cached.candles) && cached.candles.length >= 120) {
        return { candles: cached.candles.slice(-Math.max(120, Math.min(2000, limit))), source: 'cached-history' };
      }
    } catch {
      // fall back to live exchange REST
    }
    const resp = await fetchMarketKlines(symbol, interval, Math.min(1000, Math.max(120, limit)));
    return { candles: resp.candles, source: resp.source };
  };

  // Attach explicit namespace metadata to Arbitrage PAPER responses without altering disk format
  const getTaggedArbState = () => ({
    ...arbPaperBot.getPublicState(),
    namespace: ACCOUNTS.arbitrage.PAPER,
  });

  // -------------------------------------------------------------------------
  // Health & Platform Overview
  // -------------------------------------------------------------------------
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, systems: ['arbitrage', 'vibe_trading', 'grok_bot'] });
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
        grok_bot: grokStore.getStatus(),
      },
      geminiConfigured: isGeminiConfigured(),
      dataFiles: listDataFiles(),
    });
  });

  app.get('/api/platform/portfolio-summary', (_req: Request, res: Response) => {
    const arb = getTaggedArbState();
    const vibe = vibePaperStore.getPublicState();
    const grok = grokStore.getPublicState();
    const arbTrades = Array.isArray(arb.paperTrades) ? arb.paperTrades : [];
    const arbStartWeth = arb.paperConfig?.startingBalanceWeth ?? 1;
    const arbCurrentWeth =
      arbTrades.length > 0 ? arbTrades[0].runningBalanceWeth : arbStartWeth;
    const arbNetWeth = arbCurrentWeth - arbStartWeth;
    const arbRefUsd = typeof arb.refEthPriceUsdc === 'number' && arb.refEthPriceUsdc > 0
      ? arb.refEthPriceUsdc
      : null;
    const arbWins = arbTrades.filter((t) => t.status === 'SUCCESS').length;

    res.json({
      generatedAt: Date.now(),
      ledgersIsolated: true,
      engines: [
        {
          id: 'vibe_trading',
          label: 'Vibe Trading',
          mode: 'PAPER',
          namespace: ACCOUNTS.vibe_trading.PAPER,
          status: vibe.status,
          unit: 'USD',
          equity: vibe.summary.totalEquityUsd,
          startingCapital: vibe.summary.startingCapitalUsd,
          netPnl: vibe.summary.realizedPnlUsd + vibe.summary.unrealizedPnlUsd,
          returnPct: vibe.summary.totalReturnPct,
          drawdownPct: vibe.summary.currentDrawdownPct,
          winRatePct: vibe.summary.winRatePct,
          openPositions: vibe.summary.openPositionsCount,
          closedTrades: vibe.summary.closedTradesCount,
          note: 'Independent crypto research & paper ledger.',
        },
        {
          id: 'arbitrage',
          label: 'Arbitrage Trading',
          mode: 'PAPER',
          namespace: ACCOUNTS.arbitrage.PAPER,
          status: arb.botRunning && !arb.paperConfig.paused ? 'running' : arb.paperConfig.paused ? 'paused' : 'stopped',
          unit: 'WETH',
          equity: arbCurrentWeth,
          startingCapital: arbStartWeth,
          netPnl: arbNetWeth,
          netPnlUsdApprox: arbRefUsd !== null ? Number((arbNetWeth * arbRefUsd).toFixed(2)) : null,
          returnPct: arbStartWeth > 0 ? (arbNetWeth / arbStartWeth) * 100 : 0,
          drawdownPct: null,
          winRatePct: arbTrades.length > 0 ? (arbWins / arbTrades.length) * 100 : 0,
          openPositions: 0,
          closedTrades: arbTrades.length,
          note: 'Arbitrum One multi-DEX flash-loan simulation (preserved untouched).',
        },
        {
          id: 'grok_bot',
          label: 'Grok Bot Trading',
          mode: 'PAPER',
          namespace: GROK_PAPER_NAMESPACE,
          status: grok.status,
          unit: 'USD',
          equity: grok.summary.totalEquityUsd,
          startingCapital: grok.summary.startingCapitalUsd,
          netPnl: grok.summary.realizedPnlUsd + grok.summary.unrealizedPnlUsd,
          returnPct: grok.summary.totalReturnPct,
          drawdownPct: grok.summary.currentDrawdownPct,
          winRatePct: grok.summary.winRatePct,
          openPositions: grok.summary.openPositionsCount,
          closedTrades: grok.summary.closedTradesCount,
          note: 'Independent crypto-only causal rule & evidence engine.',
        },
      ],
    });
  });

  app.post('/api/platform/emergency-stop', async (req: Request, res: Response) => {
    const reason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim().slice(0, 200)
        : 'Global emergency stop triggered by user.';
    arbPaperBot.stop();
    const vibeState = await vibePaperStore.emergencyStop(reason);
    const grokState = grokStore.emergencyStop(reason);
    const liveStatus = liveManager.emergencyStop('ALL', reason);
    res.json({
      ok: true,
      arbitrage: getTaggedArbState(),
      vibe_trading: vibeState,
      grok_bot: grokState,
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
      if (vibeUnifiedStore.getState().config.executionMode === 'ANALYSIS') {
        res.status(403).json({ ok: false, error: 'Vibe Trading is in ANALYSIS mode (read-only) — limit order execution blocked.' });
        return;
      }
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
      if (vibeUnifiedStore.getState().config.executionMode === 'ANALYSIS') {
        res.status(403).json({ ok: false, error: 'Vibe Trading is in ANALYSIS mode (read-only) — order execution blocked.' });
        return;
      }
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

  // -------------------------------------------------------------------------
  // Grok Bot Trading Engine (Independent Crypto-Only PAPER Engine)
  // -------------------------------------------------------------------------
  app.get('/api/grok/status', (_req: Request, res: Response) => {
    res.json(grokStore.getStatus());
  });

  app.get('/api/grok/rules', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      cryptoOnly: true,
      rules: GROK_RULE_CATALOG,
      epistemicNotice:
        'Private Grok system prompts, internal weights, and proprietary X sentiment feeds are unavailable. Only explicit causal crypto rules and user-imported observable records are evaluated.',
    });
  });

  app.get('/api/grok/paper/state', (_req: Request, res: Response) => {
    res.json(grokStore.getPublicState());
  });

  app.post('/api/grok/paper/strategy', (req: Request, res: Response) => {
    try {
      const strategyId = String(req.body?.strategyId ?? '') as GrokExecutableStrategyId;
      res.json({ ok: true, state: grokStore.setActiveStrategy(strategyId) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid strategy ID.' });
    }
  });

  app.post('/api/grok/paper/risk', (req: Request, res: Response) => {
    try {
      res.json({ ok: true, state: grokStore.updateRisk(req.body ?? {}) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid risk settings.' });
    }
  });

  app.post('/api/grok/paper/symbols', (req: Request, res: Response) => {
    try {
      const raw = String(req.body?.symbol ?? '');
      const check = validateCryptoSymbol(raw);
      if (!check.ok) {
        res.status(400).json({ error: check.reason ?? 'Rejected non-crypto symbol.' });
        return;
      }
      res.json({ ok: true, state: grokStore.addSymbol(check.normalized) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add crypto pair.' });
    }
  });

  app.delete('/api/grok/paper/symbols/:symbol', (req: Request, res: Response) => {
    res.json({ ok: true, state: grokStore.removeSymbol(req.params.symbol) });
  });

  app.post('/api/grok/paper/order', async (req: Request, res: Response) => {
    try {
      const grokMode = grokArenaStore.getState().config.executionMode;
      if (grokMode === 'ANALYSIS') {
        res.status(403).json({ ok: false, error: 'Grok Bot is in ANALYSIS mode (read-only) — order execution blocked.' });
        return;
      }
      const result = await grokStore.openManualOrder({
        symbol: String(req.body?.symbol ?? ''),
        side: String(req.body?.side ?? '').toUpperCase() as 'LONG' | 'SHORT',
        notionalUsd: Number(req.body?.notionalUsd),
        stopLossPct: req.body?.stopLossPct !== undefined ? Number(req.body.stopLossPct) : undefined,
        takeProfitPct: req.body?.takeProfitPct !== undefined ? Number(req.body.takeProfitPct) : undefined,
        partialTpPct: req.body?.partialTpPct !== undefined ? Number(req.body.partialTpPct) : undefined,
        trailingStopPct: req.body?.trailingStopPct !== undefined ? Number(req.body.trailingStopPct) : undefined,
        strategyId: req.body?.strategyId,
        note: typeof req.body?.note === 'string' ? req.body.note : undefined,
        entryExplanation: typeof req.body?.entryExplanation === 'string' ? req.body.entryExplanation : undefined,
        invalidationReason: typeof req.body?.invalidationReason === 'string' ? req.body.invalidationReason : undefined,
        executionMode: grokMode === 'PAPER' ? 'PAPER' : 'ANALYSIS',
      });
      res.status(201).json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Order rejected.' });
    }
  });

  app.post('/api/grok/paper/trades/:id/review', (req: Request, res: Response) => {
    try {
      const state = grokStore.addTradeReview(req.params.id, String(req.body?.reviewNote ?? ''));
      res.json({ ok: true, state });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not save trade review.' });
    }
  });

  app.post('/api/grok/paper/positions/:id/close', async (req: Request, res: Response) => {
    try {
      const result = await grokStore.closePosition(req.params.id);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Position not found.' });
    }
  });

  app.post('/api/grok/paper/:action', async (req: Request, res: Response) => {
    try {
      const action = req.params.action;
      if (action === 'start') {
        res.json({ ok: true, state: grokStore.start() });
      } else if (action === 'stop') {
        res.json({ ok: true, state: grokStore.stop() });
      } else if (action === 'pause') {
        res.json({ ok: true, state: grokStore.pause(typeof req.body?.reason === 'string' ? req.body.reason : undefined) });
      } else if (action === 'resume') {
        res.json({ ok: true, state: grokStore.resume() });
      } else if (action === 'emergency-stop') {
        res.json({ ok: true, state: grokStore.emergencyStop('Grok Bot emergency stop triggered from UI.') });
      } else if (action === 'reset') {
        res.json({ ok: true, state: grokStore.reset() });
      } else if (action === 'tick') {
        const result = await grokStore.tick();
        res.json({ ok: true, ...result });
      } else {
        res.status(404).json({ error: `Unknown Grok Bot action: ${action}` });
      }
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Action failed.' });
    }
  });

  app.post('/api/grok/backtest', async (req: Request, res: Response) => {
    try {
      const strategyId = String(req.body?.strategyId ?? 'grok_atr_breakout') as GrokExecutableStrategyId;
      const symbol = String(req.body?.symbol ?? 'BTCUSDT');
      const interval = (String(req.body?.interval ?? '4h') as MarketInterval);
      const allowedIntervals: MarketInterval[] = ['1m', '3m', '5m', '15m', '1h', '4h', '1d'];
      if (!allowedIntervals.includes(interval)) {
        res.status(400).json({ error: `Unsupported interval: ${interval}` });
        return;
      }
      const result = await grokStore.runBacktest({
        strategyId,
        symbol,
        interval,
        limit: req.body?.limit !== undefined ? Number(req.body.limit) : 360,
        positionPct: req.body?.positionPct !== undefined ? Number(req.body.positionPct) : undefined,
        stopLossPct: req.body?.stopLossPct !== undefined ? Number(req.body.stopLossPct) : undefined,
        takeProfitPct: req.body?.takeProfitPct !== undefined ? Number(req.body.takeProfitPct) : undefined,
        takerFeeBps: req.body?.takerFeeBps !== undefined ? Number(req.body.takerFeeBps) : undefined,
        slippageBps: req.body?.slippageBps !== undefined ? Number(req.body.slippageBps) : undefined,
        spreadBps: req.body?.spreadBps !== undefined ? Number(req.body.spreadBps) : undefined,
      });
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Backtest failed.' });
    }
  });

  app.post('/api/grok/evidence/import', (req: Request, res: Response) => {
    try {
      const records = Array.isArray(req.body?.records) ? req.body.records : [];
      const result = grokStore.importEvidence(records);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Evidence import failed.' });
    }
  });

  app.delete('/api/grok/evidence/:id', (req: Request, res: Response) => {
    res.json({ ok: true, state: grokStore.deleteEvidence(req.params.id) });
  });

  // -------------------------------------------------------------------------
  // Vibe Trading Unified Strategy & Repository Research Endpoints
  // -------------------------------------------------------------------------
  app.get('/api/vibe/research/repos', (_req: Request, res: Response) => {
    res.json({ ok: true, repos: REPO_RESEARCH_CATALOG, setups: VIBE_SETUP_SPECS });
  });

  app.get('/api/vibe/unified/config', (_req: Request, res: Response) => {
    res.json({ ok: true, ...vibeUnifiedStore.getState(), setups: VIBE_SETUP_SPECS });
  });

  app.post('/api/vibe/unified/config', (req: Request, res: Response) => {
    try {
      const note = typeof req.body?.note === 'string' ? req.body.note : undefined;
      const patch = req.body?.config ?? req.body ?? {};
      const next = vibeUnifiedStore.updateConfig(patch, note);
      res.json({ ok: true, ...next, setups: VIBE_SETUP_SPECS });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid Vibe settings.' });
    }
  });

  app.post('/api/vibe/unified/backtest', async (req: Request, res: Response) => {
    try {
      const symbol = String(req.body?.symbol ?? 'BTCUSDT').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      const check = validateCryptoSymbol(symbol);
      if (!check.ok) {
        res.status(400).json({ error: check.reason ?? 'Crypto pairs only.' });
        return;
      }
      const interval = (String(req.body?.interval ?? vibeUnifiedStore.getState().config.interval) as MarketInterval);
      const [{ candles, source }, btcData] = await Promise.all([
        loadCryptoCandles(check.normalized, interval, Number(req.body?.limit ?? 1025)),
        check.normalized === 'BTCUSDT' ? Promise.resolve(null) : loadCryptoCandles('BTCUSDT', interval, 1025).catch(() => null),
      ]);
      const report = runVibeUnifiedBacktest({
        symbol: check.normalized,
        interval,
        candles,
        btcCandles: btcData?.candles,
        config: vibeUnifiedStore.getState().config,
      });
      vibeUnifiedStore.saveLastBacktest(report);
      res.json({ ok: true, source, report, state: vibeUnifiedStore.getState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Vibe Unified backtest failed.' });
    }
  });

  app.post('/api/vibe/unified/components', async (req: Request, res: Response) => {
    try {
      const symbol = String(req.body?.symbol ?? 'BTCUSDT').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      const check = validateCryptoSymbol(symbol);
      if (!check.ok) {
        res.status(400).json({ error: check.reason ?? 'Crypto pairs only.' });
        return;
      }
      const interval = (String(req.body?.interval ?? vibeUnifiedStore.getState().config.interval) as MarketInterval);
      const [{ candles, source }, btcData] = await Promise.all([
        loadCryptoCandles(check.normalized, interval, 1025),
        check.normalized === 'BTCUSDT' ? Promise.resolve(null) : loadCryptoCandles('BTCUSDT', interval, 1025).catch(() => null),
      ]);
      const components = evaluateVibeComponentsIndependently({
        symbol: check.normalized,
        interval,
        candles,
        btcCandles: btcData?.candles,
        config: vibeUnifiedStore.getState().config,
      });
      res.json({ ok: true, symbol: check.normalized, interval, source, components });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Component evaluation failed.' });
    }
  });

  app.post('/api/vibe/unified/scan', async (req: Request, res: Response) => {
    try {
      const cfg = vibeUnifiedStore.getState().config;
      const interval = (String(req.body?.interval ?? cfg.interval) as MarketInterval);
      const btcLoaded = await loadCryptoCandles('BTCUSDT', interval, 220).catch(() => null);
      const btcMap = btcLoaded ? buildBtcContextMap(btcLoaded.candles) : null;
      const signals: Array<Record<string, unknown>> = [];
      for (const sym of cfg.symbols.slice(0, 8)) {
        try {
          const { candles, source } = await loadCryptoCandles(sym, interval, 220);
          const closed = candles.filter((c) => c.closed !== false);
          if (closed.length < 60) continue;
          const frame = buildCryptoIndicatorFrame(closed, 24);
          const lastIdx = closed.length - 1;
          const btcBias = btcMap?.get(closed[lastIdx].openTime) ?? 'NEUTRAL';
          const sig = evaluateVibeBarSignal(closed, frame, lastIdx, cfg, undefined, btcBias);
          signals.push({
            symbol: sym,
            source,
            lastClose: closed[lastIdx].close,
            regime: frame.regimes[lastIdx],
            btcBias,
            signal: sig,
          });
        } catch {
          // skip unreachable symbol cleanly
        }
      }
      res.json({ ok: true, interval, scannedAt: new Date().toISOString(), signals });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Signal scan failed.' });
    }
  });

  // -------------------------------------------------------------------------
  // Grok Arena Crypto Adaptation & Tradytics Reference API
  // -------------------------------------------------------------------------
  app.get('/api/grok/arena/status', (_req: Request, res: Response) => {
    res.json({ ok: true, ...getTradyticsConfigStatus() });
  });

  app.get('/api/grok/arena/sync', async (req: Request, res: Response) => {
    const force = req.query.force === '1' || req.query.force === 'true';
    const result = await syncTradyticsArenaGrok(force);
    res.json(result);
  });

  app.get('/api/grok/arena/methodology', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      referenceUrl: 'https://tradytics.com/arena/grok',
      marketWarning:
        'Tradytics Arena documents intraday US stock trading, not cryptocurrency. Setups below are explicitly adapted to crypto market structure and require independent validation.',
      matrix: GROK_ARENA_METHODOLOGY_MATRIX,
    });
  });

  app.get('/api/grok/arena/config', (_req: Request, res: Response) => {
    res.json({ ok: true, ...grokArenaStore.getState(), matrix: GROK_ARENA_METHODOLOGY_MATRIX });
  });

  app.post('/api/grok/arena/config', (req: Request, res: Response) => {
    try {
      const note = typeof req.body?.note === 'string' ? req.body.note : undefined;
      const patch = req.body?.config ?? req.body ?? {};
      const next = grokArenaStore.updateConfig(patch, note);
      res.json({ ok: true, ...next, matrix: GROK_ARENA_METHODOLOGY_MATRIX });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid Grok Arena settings.' });
    }
  });

  app.post('/api/grok/arena/backtest', async (req: Request, res: Response) => {
    try {
      const check = validateCryptoSymbol(String(req.body?.symbol ?? 'BTCUSDT'));
      if (!check.ok) {
        res.status(400).json({ error: check.reason ?? 'Crypto pairs only.' });
        return;
      }
      const interval = (String(req.body?.interval ?? '1h') as MarketInterval);
      const [{ candles, source }, btcData] = await Promise.all([
        loadCryptoCandles(check.normalized, interval, Number(req.body?.limit ?? 1025)),
        check.normalized === 'BTCUSDT' ? Promise.resolve(null) : loadCryptoCandles('BTCUSDT', interval, 1025).catch(() => null),
      ]);
      const report = runGrokArenaBacktest({
        symbol: check.normalized,
        interval,
        candles,
        btcCandles: btcData?.candles,
        config: grokArenaStore.getState().config,
      });
      grokArenaStore.saveLastBacktest(report);
      res.json({ ok: true, source, report, state: grokArenaStore.getState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Grok Arena backtest failed.' });
    }
  });

  app.post('/api/grok/arena/components', async (req: Request, res: Response) => {
    try {
      const check = validateCryptoSymbol(String(req.body?.symbol ?? 'BTCUSDT'));
      if (!check.ok) {
        res.status(400).json({ error: check.reason ?? 'Crypto pairs only.' });
        return;
      }
      const interval = (String(req.body?.interval ?? '1h') as MarketInterval);
      const [{ candles, source }, btcData] = await Promise.all([
        loadCryptoCandles(check.normalized, interval, 1025),
        check.normalized === 'BTCUSDT' ? Promise.resolve(null) : loadCryptoCandles('BTCUSDT', interval, 1025).catch(() => null),
      ]);
      const components = evaluateGrokArenaComponentsIndependently({
        symbol: check.normalized,
        interval,
        candles,
        btcCandles: btcData?.candles,
        config: grokArenaStore.getState().config,
      });
      res.json({ ok: true, symbol: check.normalized, interval, source, components });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Arena component evaluation failed.' });
    }
  });

  app.post('/api/grok/arena/scan', async (req: Request, res: Response) => {
    try {
      const interval = (String(req.body?.interval ?? '1h') as MarketInterval);
      const grokState = grokStore.getPublicState();
      const rawSymbols: string[] = Array.isArray(req.body?.symbols) && req.body.symbols.length > 0
        ? req.body.symbols.map((s: unknown) => String(s))
        : grokState.symbols;
      const validSymbols = rawSymbols
        .map((s) => validateCryptoSymbol(s))
        .filter((r) => r.ok)
        .map((r) => r.normalized)
        .slice(0, 12);
      const btcLoaded = await loadCryptoCandles('BTCUSDT', interval, 220).catch(() => null);
      const entries: Array<{ symbol: string; source: string; candles: OhlcvCandle[] }> = [];
      for (const sym of validSymbols) {
        try {
          const { candles, source } = await loadCryptoCandles(sym, interval, 220);
          entries.push({ symbol: sym, source, candles });
        } catch {
          // skip unreachable symbol cleanly
        }
      }
      const watchlist = buildGrokArenaWatchlist({
        entries,
        btcCandles: btcLoaded?.candles,
        config: grokArenaStore.getState().config,
        equityUsd: grokState.summary.totalEquityUsd,
      });
      res.json({
        ok: true,
        interval,
        scannedAt: new Date().toISOString(),
        watchlist,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Grok Arena watchlist scan failed.' });
    }
  });

  // -------------------------------------------------------------------------
  // Side-by-Side Strategy Comparison (Vibe Trading vs Grok Bot Trading)
  // -------------------------------------------------------------------------
  app.get('/api/platform/compare', (_req: Request, res: Response) => {
    const vibeCfg = vibeUnifiedStore.getState();
    const grokCfg = grokArenaStore.getState();
    const vibePaper = vibePaperStore.getPublicState();
    const grokPaper = grokStore.getPublicState();

    res.json({
      generatedAt: new Date().toISOString(),
      engines: [
        {
          id: 'vibe_trading',
          label: 'Vibe Trading (Unified Research Strategy)',
          executionMode: vibeCfg.config.executionMode,
          paper: {
            equityUsd: vibePaper.summary.totalEquityUsd,
            netPnlUsd: Number((vibePaper.summary.realizedPnlUsd + vibePaper.summary.unrealizedPnlUsd).toFixed(2)),
            returnPct: vibePaper.summary.totalReturnPct,
            winRatePct: vibePaper.summary.winRatePct,
            maxDrawdownPct: vibePaper.summary.currentDrawdownPct,
            trades: vibePaper.summary.closedTradesCount,
            costsUsd: vibePaper.summary.totalFeesAndCostsUsd,
          },
          backtest: vibeCfg.lastBacktest
            ? {
                symbol: vibeCfg.lastBacktest.symbol,
                interval: vibeCfg.lastBacktest.interval,
                overall: vibeCfg.lastBacktest.overall,
                holdout: vibeCfg.lastBacktest.splits.holdout,
                byRegime: vibeCfg.lastBacktest.byRegime,
              }
            : null,
        },
        {
          id: 'grok_bot',
          label: 'Grok Bot (Arena Crypto Adaptation)',
          executionMode: grokCfg.config.executionMode,
          paper: {
            equityUsd: grokPaper.summary.totalEquityUsd,
            netPnlUsd: Number((grokPaper.summary.realizedPnlUsd + grokPaper.summary.unrealizedPnlUsd).toFixed(2)),
            returnPct: grokPaper.summary.totalReturnPct,
            winRatePct: grokPaper.summary.winRatePct,
            maxDrawdownPct: grokPaper.summary.maxDrawdownPct,
            trades: grokPaper.summary.closedTradesCount,
            costsUsd: grokPaper.summary.totalFeesAndCostsUsd,
          },
          backtest: grokCfg.lastBacktest
            ? {
                symbol: grokCfg.lastBacktest.symbol,
                interval: grokCfg.lastBacktest.interval,
                overall: grokCfg.lastBacktest.overall,
                holdout: grokCfg.lastBacktest.splits.holdout,
                byRegime: grokCfg.lastBacktest.byRegime,
              }
            : null,
        },
      ],
    });
  });

  // -------------------------------------------------------------------------
  // Phase 3: Strategy Research, Experimentation & Promotion Lab
  // -------------------------------------------------------------------------
  const ALL_RESEARCH_CANDIDATES = [...VIBE_CANDIDATES, ...GROK_CANDIDATES];

  app.get('/api/research/catalog', (_req: Request, res: Response) => {
    const state = researchStore.getState();
    res.json({
      ok: true,
      candidates: ALL_RESEARCH_CANDIDATES.map((c) => ({
        id: c.id,
        engine: c.engine,
        name: c.name,
        version: c.version,
        isBaseline: c.isBaseline,
        summary: c.summary,
      })),
      datasets: listAllResearchDatasets(),
      experiments: state.experiments,
      auditLog: state.auditLog,
    });
  });

  app.post('/api/research/data/fetch', async (req: Request, res: Response) => {
    try {
      const check = validateCryptoSymbol(String(req.body?.symbol ?? 'BTCUSDT'));
      if (!check.ok) {
        res.status(400).json({ error: check.reason ?? 'Crypto pairs only.' });
        return;
      }
      const interval = parseInterval(req.body?.interval ?? '4h');
      const defaultLimit = interval === '1h' ? 8760 : 1600;
      const limit = Math.max(200, Math.min(20_000, Number(req.body?.limit ?? defaultLimit)));
      const fetched = await fetchAndCacheResearchCandles(check.normalized, interval, limit);
      res.json({ ok: true, quality: fetched.quality, datasets: listAllResearchDatasets() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Research data fetch failed.' });
    }
  });

  app.post('/api/research/matrix', async (req: Request, res: Response) => {
    try {
      const engine = req.body?.engine === 'grok' ? 'grok' : 'vibe';
      const check = validateCryptoSymbol(String(req.body?.symbol ?? 'BTCUSDT'));
      if (!check.ok) {
        res.status(400).json({ error: check.reason ?? 'Crypto pairs only.' });
        return;
      }
      const interval = parseInterval(req.body?.interval ?? '4h');
      const loaded = loadResearchCandlesFromDisk(check.normalized, interval)
        ?? await fetchAndCacheResearchCandles(check.normalized, interval, interval === '1h' ? 8760 : 1600);
      const btcLoaded = check.normalized === 'BTCUSDT'
        ? null
        : (loadResearchCandlesFromDisk('BTCUSDT', interval)
          ?? await fetchAndCacheResearchCandles('BTCUSDT', interval, interval === '1h' ? 8760 : 1600).catch(() => null));

      const riskOverride: Partial<ExperimentRiskConfig> = {
        riskPerTradePct: req.body?.riskPerTradePct !== undefined ? Math.max(0.1, Math.min(2, Number(req.body.riskPerTradePct))) : 0.5,
        takerFeeBps: req.body?.takerFeeBps !== undefined ? Math.max(0, Math.min(40, Number(req.body.takerFeeBps))) : 6,
        slippageBps: req.body?.slippageBps !== undefined ? Math.max(0, Math.min(40, Number(req.body.slippageBps))) : 4,
        fundingRateBpsPer8h: req.body?.fundingRateBpsPer8h !== undefined ? Math.max(0, Math.min(10, Number(req.body.fundingRateBpsPer8h))) : 0,
        volatilityScaledSizing: Boolean(req.body?.volatilityScaledSizing),
        cooldownBarsAfterLoss: req.body?.cooldownBarsAfterLoss !== undefined ? Math.max(0, Math.min(24, Number(req.body.cooldownBarsAfterLoss))) : 0,
      };

      const pool = engine === 'grok' ? GROK_CANDIDATES : VIBE_CANDIDATES;
      const results = pool.map((candidate) =>
        runStrategyExperiment({
          candidate,
          symbol: check.normalized,
          interval,
          candles: loaded.candles,
          btcCandles: btcLoaded?.candles,
          riskOverride,
        })
      );

      if (req.body?.save !== false) {
        const baseline = results.find((r) => r.isBaseline);
        const bestCandidate = [...results]
          .filter((r) => !r.isBaseline)
          .sort((a, b) => b.splits.holdout.expectancyUsd - a.splits.holdout.expectancyUsd || b.overall.netPnlUsd - a.overall.netPnlUsd)[0];
        if (baseline) researchStore.saveExperiment(baseline, `Matrix baseline (${check.normalized} ${interval})`);
        if (bestCandidate) researchStore.saveExperiment(bestCandidate, `Top ${engine} research candidate (${check.normalized} ${interval})`);
      }

      res.json({
        ok: true,
        engine,
        symbol: check.normalized,
        interval,
        source: loaded.source,
        results,
        state: researchStore.getState(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Research matrix failed.' });
    }
  });

  app.post('/api/research/sensitivity', async (req: Request, res: Response) => {
    try {
      const candidateId = String(req.body?.candidateId ?? '');
      const candidate = ALL_RESEARCH_CANDIDATES.find((c) => c.id === candidateId);
      if (!candidate) {
        res.status(404).json({ error: 'Candidate strategy not found.' });
        return;
      }
      const check = validateCryptoSymbol(String(req.body?.symbol ?? 'BTCUSDT'));
      if (!check.ok) {
        res.status(400).json({ error: check.reason ?? 'Crypto pairs only.' });
        return;
      }
      const interval = parseInterval(req.body?.interval ?? '4h');
      const loaded = loadResearchCandlesFromDisk(check.normalized, interval)
        ?? await fetchAndCacheResearchCandles(check.normalized, interval, 1600);
      const btcLoaded = check.normalized === 'BTCUSDT' ? null : loadResearchCandlesFromDisk('BTCUSDT', interval);

      const scenarios = [
        { label: 'Low Cost (12 bps RT, 0 funding)', risk: { takerFeeBps: 4, slippageBps: 2, spreadBps: 0, fundingRateBpsPer8h: 0 } },
        { label: 'Standard (22 bps RT, 0 funding)', risk: { takerFeeBps: 6, slippageBps: 4, spreadBps: 2, fundingRateBpsPer8h: 0 } },
        { label: 'Realistic Perp (22 bps RT + 1 bps/8h funding)', risk: { takerFeeBps: 6, slippageBps: 4, spreadBps: 2, fundingRateBpsPer8h: 1 } },
        { label: 'Stress Test (34 bps RT + 1 bps/8h funding)', risk: { takerFeeBps: 10, slippageBps: 6, spreadBps: 2, fundingRateBpsPer8h: 1 } },
      ];
      const rows = scenarios.map((sc) => {
        const r = runStrategyExperiment({
          candidate,
          symbol: check.normalized,
          interval,
          candles: loaded.candles,
          btcCandles: btcLoaded?.candles,
          riskOverride: sc.risk,
        });
        return {
          label: sc.label,
          trades: r.overall.trades,
          grossPnlUsd: r.overall.grossPnlUsd,
          totalCostsUsd: r.overall.totalCostsUsd,
          fundingCostUsd: r.overall.fundingCostUsd,
          netPnlUsd: r.overall.netPnlUsd,
          holdoutNetPnlUsd: r.splits.holdout.netPnlUsd,
          profitFactor: r.overall.profitFactor,
          maxDrawdownPct: r.overall.maxDrawdownPct,
        };
      });
      res.json({ ok: true, candidateId, symbol: check.normalized, interval, rows });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Sensitivity sweep failed.' });
    }
  });

  app.post('/api/research/experiments/:id/status', (req: Request, res: Response) => {
    try {
      const target = String(req.body?.status ?? '') as PromotionStatus;
      if (!['RESEARCH', 'VALIDATED', 'CANDIDATE', 'APPROVED_PAPER', 'REJECTED'].includes(target)) {
        res.status(400).json({ error: 'Invalid promotion status.' });
        return;
      }
      const updated = researchStore.transitionStatus(
        req.params.id,
        target,
        typeof req.body?.note === 'string' ? req.body.note : undefined,
        Boolean(req.body?.explicitApproval)
      );
      res.json({ ok: true, experiment: updated, state: researchStore.getState() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Promotion transition rejected.' });
    }
  });

  // -------------------------------------------------------------------------
  // Grok Bot Validation Engine (ATR Channel Breakdown: 200 / 1000 / 2000 / 5000)
  // -------------------------------------------------------------------------
  app.post('/api/grok/validation/run', async (req: Request, res: Response) => {
    try {
      const check = validateCryptoSymbol(String(req.body?.symbol ?? 'BTCUSDT'));
      if (!check.ok) {
        res.status(400).json({ error: check.reason ?? 'Crypto pairs only.' });
        return;
      }
      const interval = parseInterval(req.body?.interval ?? '4h');
      const requestedCandles = Math.max(200, Math.min(5000, Math.round(Number(req.body?.candleCount ?? 1000))));
      const profileRaw = String(req.body?.executionProfile ?? 'taker');
      const executionProfile: ValidationExecutionProfile =
        profileRaw === 'maker' || profileRaw === 'mixed' ? profileRaw : 'taker';
      const fundingRateBpsPer8h =
        req.body?.fundingRateBpsPer8h !== undefined ? Math.max(0, Math.min(10, Number(req.body.fundingRateBpsPer8h))) : 0;

      const existing = loadResearchCandlesFromDisk(check.normalized, interval);
      const data = existing && existing.candles.length >= requestedCandles
        ? { candles: existing.candles, source: existing.source }
        : await fetchAndCacheResearchCandles(check.normalized, interval, requestedCandles);

      const report = runGrokAtrValidation({
        symbol: check.normalized,
        interval,
        candles: data.candles,
        requestedCandles,
        provider: data.source,
        isBaseline: req.body?.params ? false : true,
        params: req.body?.params && typeof req.body.params === 'object' ? req.body.params : ORIGINAL_ATR_CHANNEL_BASELINE,
        executionProfile,
        executionOverride: { fundingRateBpsPer8h },
      });
      res.json({ ok: true, report });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Grok validation run failed.' });
    }
  });

  app.post('/api/grok/validation/sweep', async (req: Request, res: Response) => {
    try {
      const check = validateCryptoSymbol(String(req.body?.symbol ?? 'BTCUSDT'));
      if (!check.ok) {
        res.status(400).json({ error: check.reason ?? 'Crypto pairs only.' });
        return;
      }
      const interval = parseInterval(req.body?.interval ?? '4h');
      const requestedCandles = Math.max(200, Math.min(5000, Math.round(Number(req.body?.candleCount ?? 1000))));
      const profileRaw = String(req.body?.executionProfile ?? 'mixed');
      const executionProfile: ValidationExecutionProfile =
        profileRaw === 'maker' || profileRaw === 'taker' ? profileRaw : 'mixed';
      const fundingRateBpsPer8h =
        req.body?.fundingRateBpsPer8h !== undefined ? Math.max(0, Math.min(10, Number(req.body.fundingRateBpsPer8h))) : 1;

      const existing = loadResearchCandlesFromDisk(check.normalized, interval);
      const data = existing && existing.candles.length >= requestedCandles
        ? { candles: existing.candles, source: existing.source }
        : await fetchAndCacheResearchCandles(check.normalized, interval, requestedCandles);

      const sweep = runGrokAtrValidationSweep({
        symbol: check.normalized,
        interval,
        candles: data.candles,
        requestedCandles,
        provider: data.source,
        executionProfile,
        executionOverride: { fundingRateBpsPer8h },
      });
      res.json({ ok: true, sweep });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Grok validation sweep failed.' });
    }
  });

  // -------------------------------------------------------------------------
  // Phase 4 Isolated Forward Paper Trading Experiments (PAPER ONLY)
  // -------------------------------------------------------------------------
  app.get('/api/phase4/experiments', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      executionMode: 'PAPER_ONLY',
      liveLocked: true,
      experiments: forwardPaperEngine.getAllSummaries(),
    });
  });

  app.post('/api/phase4/experiments/tick-all', async (_req: Request, res: Response) => {
    try {
      const experiments = await forwardPaperEngine.tickAllEnabled();
      res.json({ ok: true, executionMode: 'PAPER_ONLY', experiments });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Phase 4 tick-all failed.' });
    }
  });

  app.post('/api/phase4/experiments/:id/start', (req: Request, res: Response) => {
    try {
      const experiment = forwardPaperEngine.startExperiment(req.params.id);
      res.json({ ok: true, experiment, experiments: forwardPaperEngine.getAllSummaries() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to start experiment.' });
    }
  });

  app.post('/api/phase4/experiments/:id/pause', (req: Request, res: Response) => {
    try {
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
      const experiment = forwardPaperEngine.pauseExperiment(req.params.id, reason);
      res.json({ ok: true, experiment, experiments: forwardPaperEngine.getAllSummaries() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to pause experiment.' });
    }
  });

  app.post('/api/phase4/experiments/:id/reset-guard', (req: Request, res: Response) => {
    try {
      const experiment = forwardPaperEngine.resetCircuitBreaker(req.params.id);
      res.json({ ok: true, experiment, experiments: forwardPaperEngine.getAllSummaries() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to reset circuit breaker.' });
    }
  });

  app.post('/api/phase4/experiments/:id/config', (req: Request, res: Response) => {
    try {
      if (req.body?.mode && String(req.body.mode).toUpperCase() !== 'PAPER') {
        res.status(403).json({ error: 'LIVE trading is strictly locked. Phase 4 only permits PAPER mode.' });
        return;
      }
      const ep = req.body?.executionProfile;
      const executionProfile: ForwardExecutionProfile | undefined =
        ep === 'taker' || ep === 'maker' || ep === 'mixed' ? ep : undefined;
      const experiment = forwardPaperEngine.updateExecutionConfig(req.params.id, {
        mode: typeof req.body?.mode === 'string' ? req.body.mode : undefined,
        executionProfile,
        fundingRateBpsPer8h:
          req.body?.fundingRateBpsPer8h !== undefined ? Number(req.body.fundingRateBpsPer8h) : undefined,
        riskPerTradePct:
          req.body?.riskPerTradePct !== undefined ? Number(req.body.riskPerTradePct) : undefined,
        allowLong: typeof req.body?.allowLong === 'boolean' ? req.body.allowLong : undefined,
        allowShort: typeof req.body?.allowShort === 'boolean' ? req.body.allowShort : undefined,
      });
      res.json({ ok: true, experiment, experiments: forwardPaperEngine.getAllSummaries() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to update experiment config.' });
    }
  });

  app.post('/api/phase4/experiments/:id/tick', async (req: Request, res: Response) => {
    try {
      const experiment = await forwardPaperEngine.tickExperiment(req.params.id);
      res.json({ ok: true, experiment, experiments: forwardPaperEngine.getAllSummaries() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Phase 4 tick failed.' });
    }
  });

  app.post('/api/phase4/experiments/:id/orders/:orderId/cancel', (req: Request, res: Response) => {
    try {
      const experiment = forwardPaperEngine.cancelOrder(req.params.id, req.params.orderId);
      res.json({ ok: true, experiment, experiments: forwardPaperEngine.getAllSummaries() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to cancel order.' });
    }
  });

  app.post('/api/phase4/experiments/:id/positions/:posId/close', (req: Request, res: Response) => {
    try {
      const experiment = forwardPaperEngine.closePositionManually(req.params.id, req.params.posId);
      res.json({ ok: true, experiment, experiments: forwardPaperEngine.getAllSummaries() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Unable to close position.' });
    }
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

  // Grok Bot PAPER scheduler: evaluate closed 4h candles and manage open positions.
  // The store itself gates automatic entries on status === 'running'.
  // Keep the scheduler single-flight so a slow exchange request cannot overlap ticks.
  let grokPaperTickInFlight = false;
  const grokPaperScheduler = setInterval(() => {
    if (grokStore.getStatus().status !== 'running' || grokPaperTickInFlight) return;
    grokPaperTickInFlight = true;
    void grokStore.tick()
      .catch((err) => {
        console.error('[Grok PAPER] Scheduled tick failed:', err);
      })
      .finally(() => {
        grokPaperTickInFlight = false;
      });
  }, 60_000);
  grokPaperScheduler.unref();

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Arb Lab dual-bot server running on http://0.0.0.0:${PORT}`);
    arbPaperBot.resumeIfNeeded();
    vibePaperStore.startSchedulerIfRunning();
    forwardPaperEngine.startSchedulerIfNeeded();
  });

  const handleShutdown = () => {
    clearInterval(grokPaperScheduler);
    arbPaperBot.shutdown();
    vibePaperStore.stopScheduler();
    forwardPaperEngine.shutdown();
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
