import fs from 'node:fs';
import path from 'node:path';
import { analyzeCandleQuality, fetchAndCacheResearchCandles } from '../server/research/dataQuality.ts';
import { runStrategyExperiment } from '../server/research/experimentEngine.ts';
import { VIBE_CANDIDATES } from '../server/research/vibeCandidates.ts';

const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'TAOUSDT', 'HYPEUSDT', 'APTUSDT'];
const CANDIDATE_IDS = [
  'vibe_v1_baseline',
  'adaptive_ema_a_9_21',
  'adaptive_ema_b_20_50',
  'adaptive_ema_c_hybrid',
  'adaptive_donchian_ema200_breakout',
];
const START_TIME_MS = Date.UTC(2026, 0, 1);
const END_EXCLUSIVE_MS = Date.UTC(2026, 11, 30);
const WARMUP_START_MS = Date.UTC(2025, 11, 20);
const STARTING_CAPITAL_USD = 10_000;

function assessCoverage(candles: Array<{ openTime: number }>) {
  const first = candles[0]?.openTime ?? 0;
  const last = candles[candles.length - 1]?.openTime ?? 0;
  const daysCovered = candles.length > 1 ? (last - first) / 86_400_000 : 0;
  const full2026 =
    candles.length >= 8_500 &&
    first <= WARMUP_START_MS + 2 * 3_600_000 &&
    last >= Date.UTC(2026, 11, 27) &&
    daysCovered >= 370;
  return {
    full2026,
    firstCandle: first ? new Date(first).toISOString() : null,
    lastCandle: last ? new Date(last).toISOString() : null,
    daysCovered: Number(daysCovered.toFixed(1)),
    warning: full2026 ? null : 'Partial 2026 history only; do not compare this result directly with full-year assets.',
  };
}

async function main(): Promise<void> {
  const candidates = VIBE_CANDIDATES.filter((candidate) => CANDIDATE_IDS.includes(candidate.id));
  const missing = CANDIDATE_IDS.filter((id) => !candidates.some((candidate) => candidate.id === id));
  if (missing.length) throw new Error(`Missing research candidates: ${missing.join(', ')}`);

  const datasets = new Map<string, Awaited<ReturnType<typeof fetchAndCacheResearchCandles>>>();
  for (const symbol of SYMBOLS) {
    console.log(`Fetching ${symbol} 1h history from Binance...`);
    const fetched = await fetchAndCacheResearchCandles(symbol, '1h', 20_000);
    const candles = fetched.candles
      .filter((candle) => candle.openTime >= WARMUP_START_MS && candle.openTime < END_EXCLUSIVE_MS)
      .sort((a, b) => a.openTime - b.openTime);
    if (candles.length < 500) {
      console.warn(`${symbol}: only ${candles.length} candles; skipping due to insufficient sample.`);
      continue;
    }
    const coverage = assessCoverage(candles);
    const quality = analyzeCandleQuality(symbol, '1h', candles, fetched.source);
    if (quality.duplicateTimestamps > 0 || quality.invalidOhlcCount > 0) {
      throw new Error(`${symbol}: duplicate or invalid candles detected; refusing to backtest.`);
    }
    datasets.set(symbol, { ...fetched, candles, quality });
    console.log(`${symbol}: ${candles.length} candles, ${quality.startIso} to ${quality.endIso}, full2026=${coverage.full2026}, source=${fetched.source}, gaps=${quality.gapSegments}`);
  }

  const btcCandles = datasets.get('BTCUSDT')?.candles;
  if (!btcCandles || btcCandles.length < 500) throw new Error('BTCUSDT reference candles unavailable; cannot run the cross-market context test.');
  const reports = [];
  for (const symbol of SYMBOLS) {
    const dataset = datasets.get(symbol);
    if (!dataset) {
      reports.push({ symbol, availability: 'unavailable', reason: 'Insufficient Binance historical candles for a reliable test.' });
      continue;
    }
    for (const candidate of candidates) {
      const result = runStrategyExperiment({
        candidate,
        symbol,
        interval: '1h',
        candles: dataset.candles,
        btcCandles,
        startingCapitalUsd: STARTING_CAPITAL_USD,
        startTimeMs: START_TIME_MS,
        // Alpaca-compatible spot constraint: long-only. Costs are deliberately conservative.
        riskOverride: {
          allowLong: true,
          allowShort: false,
          takerFeeBps: 10,
          slippageBps: 5,
          spreadBps: 2,
          fundingRateBpsPer8h: 0,
        },
      });
      reports.push({
        symbol,
        source: dataset.source,
        dataQuality: dataset.quality,
        coverage: assessCoverage(dataset.candles),
        strategyId: result.strategyId,
        strategyName: result.strategyName,
        candleCount: result.candleCount,
        roundTripCostBps: result.roundTripCostBps,
        riskConfig: result.riskConfig,
        overall: result.overall,
        splits: result.splits,
        monthlyReturns: result.monthlyReturns.filter((month) => month.month.startsWith('2026-')),
        walkForward: result.walkForward,
        baselines: result.baselines,
        promotionEligible: result.promotionEligible,
        promotionReason: result.promotionReason,
      });
      const o = result.overall;
      console.log(`${symbol} | ${candidate.id} | trades=${o.trades} | win=${o.winRatePct}% | net=${o.netPnlUsd} | PF=${o.profitFactor} | DD=${o.maxDrawdownPct}%`);
    }
  }

  const output = {
    generatedAt: new Date().toISOString(),
    period: { start: '2026-01-01', end: '2026-12-29', timeframe: '1h' },
    dataProvider: 'Binance public spot OHLCV (not Alpaca market data)',
    coveragePolicy: 'Full-year results are flagged only when 2026 coverage plus pre-year warmup is present. Partial-history assets are included with explicit warnings and must not be ranked against full-year assets.',
    executionAssumptions: {
      mode: 'long-only spot simulation',
      startingCapitalUsd: STARTING_CAPITAL_USD,
      takerFeeBpsPerSide: 10,
      slippageBpsPerSide: 5,
      spreadBpsRoundTripAssumption: 2,
      funding: 'not applied; spot simulation',
    },
    reports,
  };

  const outputDir = path.resolve('artifacts');
  fs.mkdirSync(outputDir, { recursive: true });
  const outputPath = path.join(outputDir, 'adaptive-ema-2026-backtest.json');
  fs.writeFileSync(outputPath, JSON.stringify(output, null, 2));
  console.log(`Saved complete results to ${outputPath}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
});
