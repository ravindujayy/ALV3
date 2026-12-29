import type { OhlcvCandle } from '../../src/aiTypes.ts';
import {
  computeADX,
  computeATR,
  computeEMA,
  computeRSI,
  computeSMA,
} from '../ai/indicators.ts';

export interface BtcTrendPullbackSignal {
  side: 'LONG' | null;
  atr: number | null;
  vwap: number | null;
}

/**
 * Research-only BTC spot signal prototype.
 * Every output at index i uses candles[0..i] only. Execution and exits are
 * intentionally NOT implemented here; do not treat this as a full backtest.
 */
export function computeBtcTrendPullbackV2(
  candles: OhlcvCandle[]
): BtcTrendPullbackSignal[] {
  const n = candles.length;
  const output: BtcTrendPullbackSignal[] = Array.from({ length: n }, () => ({
    side: null,
    atr: null,
    vwap: null,
  }));
  if (n === 0) return output;

  const closes = candles.map((c) => c.close);
  const volumes = candles.map((c) => c.volume);
  const ema20 = computeEMA(closes, 20);
  const ema50 = computeEMA(closes, 50);
  const ema200 = computeEMA(closes, 200);
  const rsi14 = computeRSI(closes, 14);
  const atr14 = computeATR(candles, 14);
  const adx = computeADX(candles, 14);
  const volumeSma20 = computeSMA(volumes, 20);

  let sessionKey = '';
  let cumulativePv = 0;
  let cumulativeVolume = 0;
  const vwapSeries: Array<number | null> = new Array(n).fill(null);

  for (let i = 0; i < n; i++) {
    const candle = candles[i];
    const date = new Date(candle.openTime);
    const key = `${date.getUTCFullYear()}-${date.getUTCMonth()}-${date.getUTCDate()}`;
    if (key !== sessionKey) {
      sessionKey = key;
      cumulativePv = 0;
      cumulativeVolume = 0;
    }

    const typicalPrice = (candle.high + candle.low + candle.close) / 3;
    if (Number.isFinite(candle.volume) && candle.volume > 0) {
      cumulativePv += typicalPrice * candle.volume;
      cumulativeVolume += candle.volume;
    }
    const vwap = cumulativeVolume > 0 ? cumulativePv / cumulativeVolume : null;
    vwapSeries[i] = vwap;

    output[i] = { side: null, atr: atr14[i], vwap };

    // Need completed history for EMA200, ADX and the six-bar RSI pullback window.
    if (i < 200 || vwap === null) continue;
    const e20 = ema20[i];
    const e50 = ema50[i];
    const e200 = ema200[i];
    const e20ThreeBarsAgo = ema20[i - 3];
    const currentRsi = rsi14[i];
    const currentAdx = adx.adx[i];
    const plusDi = adx.plusDi[i];
    const minusDi = adx.minusDi[i];
    const volAvg = volumeSma20[i];

    if (
      e20 === null || e50 === null || e200 === null ||
      e20ThreeBarsAgo === null || currentRsi === null ||
      currentAdx === null || plusDi === null || minusDi === null ||
      volAvg === null || volAvg <= 0
    ) continue;

    const hadPullback = Array.from({ length: 6 }, (_, offset) => rsi14[i - 6 + offset])
      .some((value) => value !== null && value >= 40 && value <= 50);

    const trendAligned =
      candle.close > e200 &&
      e20 > e50 &&
      e20 > e20ThreeBarsAgo;

    const momentumRecovered = hadPullback && currentRsi > 50;
    const directionalStrength = currentAdx >= 18 && plusDi > minusDi;
    const volumeConfirmed = candle.volume >= volAvg * 0.9;
    const aboveVwap = candle.close > vwap;

    if (
      trendAligned &&
      momentumRecovered &&
      directionalStrength &&
      volumeConfirmed &&
      aboveVwap
    ) {
      output[i] = { side: 'LONG', atr: atr14[i], vwap };
    }
  }

  return output;
}
