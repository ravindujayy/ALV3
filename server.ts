import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = express();
const PORT = Number(process.env.PORT || 8080);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

// The fresh QuantLab server intentionally exposes no live-order, wallet-signing,
// exchange-private, or legacy bot-control endpoints.
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true, service: 'quantlab-research', mode: 'research-paper-only' });
});

app.get('/api/research/status', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    mode: 'research-paper-only',
    executionAllowed: false,
    liveTradingEnabled: false,
    runners: {
      marketData: 'not-connected',
      backtest: 'not-connected',
      walkForward: 'not-connected',
      portfolioRisk: 'not-connected',
      evidenceStore: 'not-connected',
    },
  });
});

app.get('/api/research/modules', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    modules: [
      'strategy-research',
      'historical-backtesting',
      'walk-forward-validation',
      'out-of-sample-testing',
      'portfolio-risk',
      'monte-carlo-drawdown',
      'market-data-integrity',
      'framework-adapters',
      'evidence-provenance',
      'fragility-audit',
      'execution-reconciliation',
    ],
  });
});

// Mount Vite middleware in development and the compiled SPA in production.
if (process.env.NODE_ENV !== 'production') {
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
  console.log(`QuantLab research server listening on http://0.0.0.0:${PORT}`);
});

const shutdown = () => {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
