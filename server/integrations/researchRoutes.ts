import { Router, type Request, type Response } from 'express';
import {
  getAcceptedFrameworkSignals,
  getFrameworkIntegrationStatus,
  getBinanceSpotUsdtSymbols,
  intakeFrameworkSignal,
} from './frameworkIntake.ts';
import {
  checkFrameworkAdapter,
  requestFrameworkBacktest,
  requestFrameworkResearchReport,
  requestFrameworkSignal,
} from './frameworkAdapters.ts';
import quantStackRoutes from './quantStackRoutes.ts';
import { collectFrameworkPaperEvidence } from './paperValidationEvidence.ts';
import { authenticateResearchRunner, authorizeResearchEvidenceAccess, parseResearchRunnerKeys, ResearchEvidenceStore } from './researchEvidenceStore.ts';
import { evaluateStoredResearchEvidence } from './storedEvidenceEvaluation.ts';

function authorizeResearchEvidenceRequest(req: Request, res: Response): boolean {
  const result = authorizeResearchEvidenceAccess(
    req.header('authorization'),
    req.header('x-research-runner-id') || '',
    process.env.RESEARCH_RUNNER_KEYS_JSON,
  );
  if (result.authorized) return true;
  res.status(401).json({
    error: result.reason === 'not_configured'
      ? 'Research evidence access is not configured.'
      : 'Research evidence access authentication failed.',
    failClosed: true,
    executionAllowed: false,
  });
  return false;
}


const router = Router();
  router.use('/api/quant-stack', quantStackRoutes);

  // Research-framework signal intake is isolated from every existing paper ledger.
  router.get('/api/integrations/frameworks/status', (_req: Request, res: Response) => {
    res.json(getFrameworkIntegrationStatus());
  });

  router.get('/api/integrations/frameworks/symbols', async (_req: Request, res: Response) => {
    try {
      const symbols = await getBinanceSpotUsdtSymbols();
      res.json({ source: 'binance_spot_exchange_info', quoteAsset: 'USDT', count: symbols.size, symbols: [...symbols].sort() });
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : String(err),
        failClosed: true,
      });
    }
  });

  router.get('/api/integrations/frameworks/signals', (_req: Request, res: Response) => {
    res.json({ mode: 'PAPER_ONLY', signals: getAcceptedFrameworkSignals() });
  });

  router.get('/api/integrations/frameworks/adapters/health', async (_req: Request, res: Response) => {
    const sources = ['tradingagents', 'vibe-trading', 'autohedge'] as const;
    const checks = await Promise.all(sources.map(async (source) => {
      try { return { source, ...(await checkFrameworkAdapter(source)) }; }
      catch (err) { return { source, ok: false, error: err instanceof Error ? err.message : String(err) }; }
    }));
    res.json({ mode: 'PAPER_ONLY', adapters: checks });
  });

  router.post('/api/integrations/frameworks/analyze', async (req: Request, res: Response) => {
    try {
      const source = String(req.body?.source || '');
      const symbol = String(req.body?.symbol || '').trim().toUpperCase();
      const timeframe = String(req.body?.timeframe || '4h');
      const lookbackBars = Number(req.body?.lookbackBars ?? 500);
      const objective = typeof req.body?.objective === 'string' ? req.body.objective.slice(0, 1000) : undefined;
      if (source !== 'tradingagents') {
        res.status(400).json({ error: 'Research-only analysis is currently supported for TradingAgents.' }); return;
      }
      if (!/^[A-Z0-9]{2,15}USDT$/.test(symbol) || !['1m','3m','5m','15m','1h','4h','1d'].includes(timeframe) ||
          !Number.isInteger(lookbackBars) || lookbackBars < 50 || lookbackBars > 2000) {
        res.status(400).json({ error: 'Invalid symbol, timeframe or lookbackBars.' }); return;
      }
      const symbols = await getBinanceSpotUsdtSymbols();
      if (!symbols.has(symbol)) {
        res.status(422).json({ error: `${symbol} is not a currently trading Binance Spot USDT pair.` }); return;
      }
      const report = await requestFrameworkResearchReport('tradingagents', { symbol, timeframe, lookbackBars, objective });
      res.json({ ok: true, mode: 'RESEARCH_ONLY', report, signalGenerated: false, paperExecution: false, orderSubmitted: false });
    } catch (err) {
      res.status(503).json({ ok: false, error: err instanceof Error ? err.message : String(err), failClosed: true, signalGenerated: false, paperExecution: false });
    }
  });

  router.post('/api/integrations/frameworks/research', async (req: Request, res: Response) => {
    try {
      const source = String(req.body?.source || '');
      const symbol = String(req.body?.symbol || '').trim().toUpperCase();
      const timeframe = String(req.body?.timeframe || '1h');
      const lookbackBars = Number(req.body?.lookbackBars ?? 500);
      const objective = typeof req.body?.objective === 'string' ? req.body.objective.slice(0, 1000) : undefined;
      if (!['tradingagents', 'vibe-trading', 'autohedge'].includes(source)) {
        res.status(400).json({ error: 'Unsupported framework source.' }); return;
      }
      if (!/^[A-Z0-9]{2,15}USDT$/.test(symbol) || !['1m','3m','5m','15m','1h','4h','1d'].includes(timeframe) || !Number.isInteger(lookbackBars) || lookbackBars < 50 || lookbackBars > 2000) {
        res.status(400).json({ error: 'Invalid symbol, timeframe or lookbackBars.' }); return;
      }
      const symbols = await getBinanceSpotUsdtSymbols();
      if (!symbols.has(symbol)) {
        res.status(422).json({ error: `${symbol} is not a currently trading Binance Spot USDT pair.` }); return;
      }
      const proposed = await requestFrameworkSignal(source as 'tradingagents' | 'vibe-trading' | 'autohedge', { symbol, timeframe, lookbackBars, objective });
      const normalized = { ...(proposed as unknown as Record<string, unknown>), source, symbol };
      const result = await intakeFrameworkSignal(normalized);
      if (!result.gate.accepted) {
        res.status(422).json({ ok: false, mode: 'PAPER_ONLY', rejection: result.gate }); return;
      }
      res.status(202).json({ ok: true, mode: 'PAPER_ONLY', signal: result.gate.signal, paperExecution: result.paperExecution, orderSubmitted: false });
    } catch (err) {
      res.status(503).json({ ok: false, error: err instanceof Error ? err.message : String(err), failClosed: true });
    }
  });

  router.post('/api/integrations/frameworks/backtest', async (req: Request, res: Response) => {
    try {
      const source = String(req.body?.source || '');
      const symbol = String(req.body?.symbol || '').trim().toUpperCase();
      const timeframe = String(req.body?.timeframe || '1h');
      const startTime = String(req.body?.startTime || '');
      const endTime = String(req.body?.endTime || '');
      const strategy = typeof req.body?.strategy === 'string' ? req.body.strategy.trim().slice(0, 4000) : '';
      const initialCapitalUsd = Number(req.body?.initialCapitalUsd ?? 10_000);
      const nativeAction = typeof req.body?.nativeAction === 'string' ? req.body.nativeAction : undefined;
      const nativeRequest = req.body?.nativeRequest && typeof req.body.nativeRequest === 'object' &&
        !Array.isArray(req.body.nativeRequest) ? req.body.nativeRequest as Record<string, unknown> : undefined;
      const nativeActionAllowed = ['walk_forward', 'cost_sensitivity', 'factor_audit', 'replay'].includes(nativeAction || '');
      if (!['tradingagents', 'vibe-trading', 'autohedge'].includes(source) || !/^[A-Z0-9]{2,15}USDT$/.test(symbol) ||
          !['1m','3m','5m','15m','1h','4h','1d'].includes(timeframe) || !strategy ||
          !Number.isFinite(Date.parse(startTime)) || !Number.isFinite(Date.parse(endTime)) ||
          Date.parse(endTime) <= Date.parse(startTime) || !Number.isFinite(initialCapitalUsd) || initialCapitalUsd < 100 || initialCapitalUsd > 1_000_000 ||
          (nativeAction !== undefined && (source !== 'vibe-trading' || !nativeActionAllowed || !nativeRequest))) {
        res.status(400).json({ error: 'Invalid framework backtest request. Native research actions are Vibe-Trading-only and require an allowed action plus nativeRequest.' }); return;
      }
      const symbols = await getBinanceSpotUsdtSymbols();
      if (!symbols.has(symbol)) {
        res.status(422).json({ error: `${symbol} is not a currently trading Binance Spot USDT pair.` }); return;
      }
      const result = await requestFrameworkBacktest(source as 'tradingagents' | 'vibe-trading' | 'autohedge', {
        symbol, timeframe, startTime, endTime, strategy, initialCapitalUsd,
        ...(nativeAction ? { nativeAction: nativeAction as 'walk_forward' | 'cost_sensitivity' | 'factor_audit' | 'replay' } : {}),
        ...(nativeRequest ? { nativeRequest } : {}),
      });
      res.json({ ok: true, mode: 'BACKTEST_ONLY', source, symbol, result, liveOrdersAllowed: false });
    } catch (err) {
      res.status(503).json({ ok: false, error: err instanceof Error ? err.message : String(err), failClosed: true });
    }
  });

  // Authenticated runner-only evidence ingestion. Never connected to order execution.
  router.post('/api/research/evidence', (req: Request, res: Response) => {
    try {
      const input = req.body as import('./server/integrations/researchEvidenceProvenance.ts').ResearchEvidenceProvenanceInput;
      const keys = parseResearchRunnerKeys(process.env.RESEARCH_RUNNER_KEYS_JSON);
      const runnerId = typeof input?.runner?.id === 'string' ? input.runner.id : '';
      if (!authenticateResearchRunner(req.header('authorization'), runnerId, keys)) {
        res.status(401).json({ error: 'Research runner authentication failed.', failClosed: true });
        return;
      }
      const store = new ResearchEvidenceStore(process.env.RESEARCH_EVIDENCE_STORE_DIR);
      const envelope = store.save(input);
      res.status(201).json({ ok: true, mode: envelope.mode, executionAllowed: false, recordSha256: envelope.recordSha256 });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err), failClosed: true, executionAllowed: false });
    }
  });

  router.get('/api/research/evidence', (req: Request, res: Response) => {
    if (!authorizeResearchEvidenceRequest(req, res)) return;
    const limit = Number(req.query.limit ?? 50);
    try {
      const store = new ResearchEvidenceStore(process.env.RESEARCH_EVIDENCE_STORE_DIR);
      res.json({ mode: 'RESEARCH_EVIDENCE_PROVENANCE_ONLY', executionAllowed: false, records: store.list(limit) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err), failClosed: true });
    }
  });

  router.post('/api/research/evidence/:recordSha256/evaluate', (req: Request, res: Response) => {
    if (!authorizeResearchEvidenceRequest(req, res)) return;
    try {
      const store = new ResearchEvidenceStore(process.env.RESEARCH_EVIDENCE_STORE_DIR);
      const record = store.get(req.params.recordSha256);
      if (!record) {
        res.status(404).json({ error: 'Verified research evidence record not found.', failClosed: true, executionAllowed: false });
        return;
      }
      const result = evaluateStoredResearchEvidence(record, {
        candidateId: String(req.body?.candidateId ?? ''),
        strategyVersion: String(req.body?.strategyVersion ?? ''),
        strategySourceSha256: String(req.body?.strategySourceSha256 ?? ''),
      });
      res.json(result);
    } catch (err) {
      res.status(422).json({
        error: err instanceof Error ? err.message : String(err),
        failClosed: true,
        executionAllowed: false,
      });
    }
  });

  router.get('/api/research/evidence/:recordSha256', (req: Request, res: Response) => {
    if (!authorizeResearchEvidenceRequest(req, res)) return;
    const store = new ResearchEvidenceStore(process.env.RESEARCH_EVIDENCE_STORE_DIR);
    const record = store.get(req.params.recordSha256);
    if (!record) { res.status(404).json({ error: 'Verified research evidence record not found.' }); return; }
    res.json(record);
  });

  router.get('/api/integrations/frameworks/paper', (_req: Request, res: Response) => {
    res.json(getFrameworkIntegrationStatus().paper);
  });

  router.get('/api/integrations/frameworks/paper/evidence', (_req: Request, res: Response) => {
    try {
      const paper = getFrameworkIntegrationStatus().paper;
      res.json(collectFrameworkPaperEvidence(paper));
    } catch (err) {
      res.status(503).json({
        mode: 'PAPER_LEDGER_EVIDENCE_ONLY',
        executionAllowed: false,
        error: err instanceof Error ? err.message : String(err),
        failClosed: true,
      });
    }
  });

  router.post('/api/integrations/frameworks/paper/tick', async (_req: Request, res: Response) => {
    try {
      const { markFrameworkPaperToMarket } = await import('./server/integrations/frameworkIntake.ts');
      res.json(await markFrameworkPaperToMarket());
    } catch (err) {
      res.status(503).json({ error: err instanceof Error ? err.message : String(err), failClosed: true });
    }
  });

  router.post('/api/integrations/frameworks/signals', async (req: Request, res: Response) => {
    try {
      const result = await intakeFrameworkSignal(req.body);
      if (!result.gate.accepted) {
        res.status(422).json({ ok: false, mode: 'PAPER_ONLY', rejection: result.gate });
        return;
      }
      res.status(202).json({
        ok: true, mode: 'PAPER_ONLY', orderSubmitted: false,
        signal: result.gate.signal, paperExecution: result.paperExecution,
      });
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
        failClosed: true,
      });
    }
  });


export default router;
