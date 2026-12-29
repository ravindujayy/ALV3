export interface MonteCarloRiskInput {
  /** Net per-trade returns as decimal fractions: 0.02 = +2%, -0.01 = -1%. */
  tradeReturns: number[];
  startingEquity?: number;
  simulations?: number;
  tradesPerSimulation?: number;
  ruinDrawdownPct?: number;
  seed?: number;
}

export interface MonteCarloRiskReport {
  method: 'bootstrap-with-replacement';
  simulations: number;
  tradesPerSimulation: number;
  startingEquity: number;
  ruinDrawdownPct: number;
  probabilityOfLossPct: number;
  probabilityOfRuinPct: number;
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
 * Estimates path risk by resampling observed net trade returns with replacement.
 * This is a diagnostic, not a forecast: it assumes the supplied trade sample is
 * representative and does not model changing regimes or serial dependence.
 */
export function runMonteCarloRisk(input: MonteCarloRiskInput): MonteCarloRiskReport {
  const returns = input.tradeReturns;
  if (!Array.isArray(returns) || returns.length < 2) {
    throw new Error('At least two observed trade returns are required.');
  }
  if (returns.some((value) => !Number.isFinite(value) || value <= -1)) {
    throw new Error('Trade returns must be finite decimal fractions greater than -1.');
  }

  const startingEquity = input.startingEquity ?? 10_000;
  const simulations = input.simulations ?? 2_000;
  const tradesPerSimulation = input.tradesPerSimulation ?? returns.length;
  const ruinDrawdownPct = input.ruinDrawdownPct ?? 0.5;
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
  if (!Number.isFinite(ruinDrawdownPct) || ruinDrawdownPct <= 0 || ruinDrawdownPct >= 1) {
    throw new Error('Ruin drawdown must be greater than 0 and less than 1.');
  }

  const random = makeRandom(seed);
  const endingEquities: number[] = [];
  const drawdowns: number[] = [];
  let lossCount = 0;
  let ruinCount = 0;

  for (let run = 0; run < simulations; run += 1) {
    let equity = startingEquity;
    let peak = startingEquity;
    let maxDrawdown = 0;

    for (let trade = 0; trade < tradesPerSimulation; trade += 1) {
      const sampledReturn = returns[Math.floor(random() * returns.length)];
      equity *= 1 + sampledReturn;
      if (equity > peak) peak = equity;
      const drawdown = peak > 0 ? (peak - equity) / peak : 1;
      if (drawdown > maxDrawdown) maxDrawdown = drawdown;
    }

    endingEquities.push(equity);
    drawdowns.push(maxDrawdown);
    if (equity < startingEquity) lossCount += 1;
    if (maxDrawdown >= ruinDrawdownPct) ruinCount += 1;
  }

  endingEquities.sort((a, b) => a - b);
  drawdowns.sort((a, b) => a - b);
  const toReturnPct = (equity: number) => ((equity / startingEquity) - 1) * 100;
  const p5 = percentile(endingEquities, 0.05);
  const median = percentile(endingEquities, 0.5);
  const p95 = percentile(endingEquities, 0.95);

  return {
    method: 'bootstrap-with-replacement',
    simulations,
    tradesPerSimulation,
    startingEquity,
    ruinDrawdownPct,
    probabilityOfLossPct: (lossCount / simulations) * 100,
    probabilityOfRuinPct: (ruinCount / simulations) * 100,
    endingEquity: { p5, median, p95 },
    totalReturnPct: {
      p5: toReturnPct(p5),
      median: toReturnPct(median),
      p95: toReturnPct(p95),
    },
    maxDrawdownPct: {
      p50: percentile(drawdowns, 0.5) * 100,
      p90: percentile(drawdowns, 0.9) * 100,
      p95: percentile(drawdowns, 0.95) * 100,
    },
    seed,
  };
}
