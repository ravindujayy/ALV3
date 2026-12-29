export interface MonteCarloRiskInput {
  /** Net realised PnL per completed trade, in account currency (after costs). */
  tradePnlsUsd: number[];
  startingEquity: number;
  simulations?: number;
  tradesPerSimulation?: number;
  /** Decimal fraction: 0.2 means a 20% peak-to-trough drawdown threshold. */
  drawdownThresholdPct?: number;
  /** IID resampling is the compatibility default; moving-block resampling preserves short-range trade order. */
  resamplingMethod?: 'iid' | 'moving-block';
  /** Contiguous trades per sampled block. Defaults to floor(sqrt(sample size)) for moving-block mode. */
  blockLength?: number;
  seed?: number;
}

export interface MonteCarloRiskReport {
  ok: true;
  method: 'bootstrap-with-replacement' | 'moving-block-bootstrap';
  blockLength: number | null;
  simulations: number;
  tradesPerSimulation: number;
  startingEquity: number;
  drawdownThresholdPct: number;
  probabilityOfLossPct: number;
  probabilityOfDrawdownBreachPct: number;
  endingEquity: { p5: number; median: number; p95: number };
  totalReturnPct: { p5: number; median: number; p95: number };
  maxDrawdownPct: { p50: number; p90: number; p95: number };
  seed: number;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const position = (sorted.length - 1) * p;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  const weight = position - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

function makeRandom(seed: number): () => number {
  let state = seed >>> 0;
  if (state === 0) state = 0x9e3779b9;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
}

/**
 * Resamples observed net dollar PnL with replacement and applies each sampled
 * trade additively to equity. This preserves the backtest's account-currency
 * PnL model instead of compounding per-trade returns on an invented notional.
 *
 * Diagnostic only: it assumes the observed trade sample is representative and
 * does not model serial dependence, changing regimes, market impact, or liquidity.
 */
export function runMonteCarloRisk(input: MonteCarloRiskInput): MonteCarloRiskReport {
  const pnls = input.tradePnlsUsd;
  if (!Array.isArray(pnls) || pnls.length < 2) {
    throw new Error('At least two observed net trade PnLs are required.');
  }
  if (pnls.some((value) => !Number.isFinite(value))) {
    throw new Error('Trade PnLs must all be finite numbers.');
  }
  const startingEquity = input.startingEquity;
  const simulations = input.simulations ?? 2_000;
  const tradesPerSimulation = input.tradesPerSimulation ?? pnls.length;
  const drawdownThresholdPct = input.drawdownThresholdPct ?? 0.2;
  const resamplingMethod = input.resamplingMethod ?? 'iid';
  const blockLength = resamplingMethod === 'moving-block'
    ? (input.blockLength ?? Math.max(2, Math.floor(Math.sqrt(pnls.length))))
    : null;
  const seed = Math.trunc(input.seed ?? 42) >>> 0;

  if (!Number.isFinite(startingEquity) || startingEquity <= 0) {
    throw new Error('Starting equity must be a positive finite number.');
  }
  if (!Number.isInteger(simulations) || simulations < 100 || simulations > 10_000) {
    throw new Error('Simulations must be an integer between 100 and 10,000.');
  }
  if (!Number.isInteger(tradesPerSimulation) || tradesPerSimulation < 2 || tradesPerSimulation > 10_000) {
    throw new Error('Trades per simulation must be an integer between 2 and 10,000.');
  }
  if (!Number.isFinite(drawdownThresholdPct) || drawdownThresholdPct <= 0 || drawdownThresholdPct >= 1) {
    throw new Error('Drawdown threshold must be greater than 0 and less than 1.');
  }
  if (resamplingMethod !== 'iid' && resamplingMethod !== 'moving-block') {
    throw new Error('Resampling method must be iid or moving-block.');
  }
  if (blockLength !== null && (!Number.isInteger(blockLength) || blockLength < 2 || blockLength > pnls.length)) {
    throw new Error('Block length must be an integer between 2 and the observed trade count.');
  }

  const random = makeRandom(seed);
  const endingEquities: number[] = [];
  const drawdowns: number[] = [];
  let lossCount = 0;
  let drawdownBreachCount = 0;

  for (let run = 0; run < simulations; run += 1) {
    let equity = startingEquity;
    let peak = startingEquity;
    let maxDrawdown = 0;

    let sampledTrades = 0;
    while (sampledTrades < tradesPerSimulation) {
      if (resamplingMethod === 'iid') {
        equity += pnls[Math.floor(random() * pnls.length)];
        sampledTrades += 1;
      } else {
        const length = blockLength as number;
        const start = Math.floor(random() * (pnls.length - length + 1));
        for (let offset = 0; offset < length && sampledTrades < tradesPerSimulation; offset += 1) {
          equity += pnls[start + offset];
          sampledTrades += 1;
          if (equity > peak) peak = equity;
          const drawdown = peak > 0 ? Math.max(0, (peak - equity) / peak) : 1;
          if (drawdown > maxDrawdown) maxDrawdown = drawdown;
          if (equity <= 0) {
            equity = 0;
            maxDrawdown = 1;
            sampledTrades = tradesPerSimulation;
            break;
          }
        }
        continue;
      }
      if (equity > peak) peak = equity;
      const drawdown = peak > 0 ? Math.max(0, (peak - equity) / peak) : 1;
      if (drawdown > maxDrawdown) maxDrawdown = drawdown;
      // Treat account insolvency as an absorbing state for the remainder of this path.
      if (equity <= 0) {
        equity = 0;
        maxDrawdown = 1;
        break;
      }
    }

    endingEquities.push(equity);
    drawdowns.push(maxDrawdown);
    if (equity < startingEquity) lossCount += 1;
    if (maxDrawdown >= drawdownThresholdPct) drawdownBreachCount += 1;
  }

  endingEquities.sort((a, b) => a - b);
  drawdowns.sort((a, b) => a - b);
  const p5 = percentile(endingEquities, 0.05);
  const median = percentile(endingEquities, 0.5);
  const p95 = percentile(endingEquities, 0.95);
  const toReturnPct = (equity: number) => ((equity / startingEquity) - 1) * 100;

  return {
    ok: true,
    method: resamplingMethod === 'moving-block' ? 'moving-block-bootstrap' : 'bootstrap-with-replacement',
    blockLength,
    simulations,
    tradesPerSimulation,
    startingEquity,
    drawdownThresholdPct,
    probabilityOfLossPct: (lossCount / simulations) * 100,
    probabilityOfDrawdownBreachPct: (drawdownBreachCount / simulations) * 100,
    endingEquity: { p5, median, p95 },
    totalReturnPct: { p5: toReturnPct(p5), median: toReturnPct(median), p95: toReturnPct(p95) },
    maxDrawdownPct: {
      p50: percentile(drawdowns, 0.5) * 100,
      p90: percentile(drawdowns, 0.9) * 100,
      p95: percentile(drawdowns, 0.95) * 100,
    },
    seed,
  };
}
