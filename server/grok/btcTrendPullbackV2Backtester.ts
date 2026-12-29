import type { OhlcvCandle } from '../../src/aiTypes.ts';
import { computeEMA } from '../ai/indicators.ts';
import { computeBtcTrendPullbackV2 } from './btcTrendPullbackV2.ts';

export interface BtcTrendPullbackV2Options {
  candles: OhlcvCandle[];
  startingCapitalUsd?: number;
  riskPerTradePct?: number;
  maxNotionalPct?: number;
  takerFeeBps?: number;
  slippageBps?: number;
  spreadBps?: number;
  maxHoldBars?: number;
}

export interface BtcTrendPullbackV2Trade {
  entryTime: number;
  exitTime: number;
  entryPrice: number;
  averageExitPrice: number;
  initialStopPrice: number;
  quantity: number;
  notionalUsd: number;
  grossPnlUsd: number;
  costsUsd: number;
  netPnlUsd: number;
  returnOnNotionalPct: number;
  barsHeld: number;
  partialAtOneR: boolean;
  exitReason: 'STOP' | 'EMA_VWAP_EXIT' | 'MAX_HOLD' | 'END_OF_DATA';
}

export interface BtcTrendPullbackV2Report {
  strategy: 'btc_trend_pullback_v2';
  status: 'RESEARCH_ONLY';
  candleCount: number;
  firstCandleTime: number;
  lastCandleTime: number;
  startingCapitalUsd: number;
  endingCapitalUsd: number;
  netPnlUsd: number;
  returnPct: number;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  profitFactor: number | null;
  maxDrawdownPct: number;
  totalCostsUsd: number;
  buyAndHoldReturnPct: number;
  monthly: Array<{
    month: string;
    trades: number;
    netPnlUsd: number;
    returnOnStartingCapitalPct: number;
    winRatePct: number;
  }>;
  tradeLog: BtcTrendPullbackV2Trade[];
  warnings: string[];
}

interface ActiveTrade {
  entryIndex: number;
  entryTime: number;
  entryPrice: number;
  initialStopPrice: number;
  stopPrice: number;
  oneR: number;
  remainingQty: number;
  initialQty: number;
  entryCostUsd: number;
  grossRealizedUsd: number;
  exitCostsUsd: number;
  exitValueUsd: number;
  partialAtOneR: boolean;
  highestClose: number;
}

function utcMonth(timestamp: number): string {
  const d = new Date(timestamp);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Causal BTC/USD spot research replay. Long-only.
 *
 * Signal is evaluated after candle i closes; entry is candle i+1 open.
 * Stops are checked before intrabar profit events, so a bar touching both
 * a stop and a profit threshold is resolved conservatively as a stop.
 * Costs are charged on each executed notional; slippage/spread are not
 * double-counted in fill prices.
 */
export function runBtcTrendPullbackV2Backtest(
  opts: BtcTrendPullbackV2Options
): BtcTrendPullbackV2Report {
  const candles = opts.candles.filter((c) => c.closed !== false);
  if (candles.length < 250) {
    throw new Error('At least 250 closed candles are required to warm up EMA200 and evaluate this candidate.');
  }
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (
      !Number.isFinite(c.openTime) || !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) || !Number.isFinite(c.low) ||
      !Number.isFinite(c.close) || !Number.isFinite(c.volume) ||
      c.open <= 0 || c.low <= 0 || c.high < c.low ||
      c.high < Math.max(c.open, c.close) ||
      c.low > Math.min(c.open, c.close) || c.volume < 0
    ) {
      throw new Error(`Invalid OHLCV candle at index ${i}.`);
    }
    if (i > 0 && c.openTime <= candles[i - 1].openTime) {
      throw new Error('Candles must be strictly chronological and deduplicated.');
    }
  }

  const startingCapital = opts.startingCapitalUsd ?? 10_000;
  const riskPct = opts.riskPerTradePct ?? 0.5;
  const maxNotionalPct = opts.maxNotionalPct ?? 10;
  const feeBps = opts.takerFeeBps ?? 6;
  const slippageBps = opts.slippageBps ?? 4;
  const spreadBps = opts.spreadBps ?? 2;
  const maxHoldBars = opts.maxHoldBars ?? 36;
  const oneWayCostRate = (feeBps + slippageBps + spreadBps / 2) / 10_000;

  if (
    !Number.isFinite(startingCapital) || startingCapital <= 0 ||
    !Number.isFinite(riskPct) || riskPct <= 0 || riskPct > 1 ||
    !Number.isFinite(maxNotionalPct) || maxNotionalPct <= 0 || maxNotionalPct > 100 ||
    !Number.isFinite(feeBps) || feeBps < 0 ||
    !Number.isFinite(slippageBps) || slippageBps < 0 ||
    !Number.isFinite(spreadBps) || spreadBps < 0 ||
    !Number.isFinite(oneWayCostRate) || oneWayCostRate < 0 ||
    !Number.isInteger(maxHoldBars) || maxHoldBars < 1
  ) {
    throw new Error('Invalid capital, risk, cost, notional-cap, or holding-period options.');
  }

  const signals = computeBtcTrendPullbackV2(candles);
  const ema20 = computeEMA(candles.map((c) => c.close), 20);
  let equity = startingCapital;
  let peakEquity = startingCapital;
  let maxDrawdownPct = 0;
  let active: ActiveTrade | null = null;
  const tradeLog: BtcTrendPullbackV2Trade[] = [];
  let totalCostsUsd = 0;

  const recordExit = (
    qty: number,
    price: number,
    timestamp: number
  ) => {
    if (!active || qty <= 0) return;
    const gross = (price - active.entryPrice) * qty;
    const costs = qty * price * oneWayCostRate;
    active.grossRealizedUsd += gross;
    active.exitCostsUsd += costs;
    active.exitValueUsd += qty * price;
    active.remainingQty = Math.max(0, active.remainingQty - qty);
    totalCostsUsd += costs;
  };

  const finalizeTrade = (
    timestamp: number,
    index: number,
    reason: BtcTrendPullbackV2Trade['exitReason']
  ) => {
    if (!active || active.remainingQty > 1e-12) return;
    const costs = active.entryCostUsd + active.exitCostsUsd;
    const net = active.grossRealizedUsd - costs;
    equity += net;
    totalCostsUsd += active.entryCostUsd;
    const totalExitQty = active.initialQty;
    const averageExitPrice = totalExitQty > 0 ? active.exitValueUsd / totalExitQty : 0;
    const notional = active.entryPrice * active.initialQty;
    tradeLog.push({
      entryTime: active.entryTime,
      exitTime: timestamp,
      entryPrice: active.entryPrice,
      averageExitPrice,
      initialStopPrice: active.initialStopPrice,
      quantity: active.initialQty,
      notionalUsd: notional,
      grossPnlUsd: active.grossRealizedUsd,
      costsUsd: costs,
      netPnlUsd: net,
      returnOnNotionalPct: notional > 0 ? (net / notional) * 100 : 0,
      barsHeld: index - active.entryIndex,
      partialAtOneR: active.partialAtOneR,
      exitReason: reason,
    });
    active = null;
  };

  const markDrawdown = (markEquity: number) => {
    if (markEquity > peakEquity) peakEquity = markEquity;
    const dd = peakEquity > 0 ? ((peakEquity - markEquity) / peakEquity) * 100 : 100;
    maxDrawdownPct = Math.max(maxDrawdownPct, dd);
  };

  for (let i = 1; i < candles.length; i++) {
    const bar = candles[i];

    if (active) {
      const heldBars = i - active.entryIndex;
      // Existing stop is evaluated before any profit threshold on this candle.
      if (bar.open <= active.stopPrice || bar.low <= active.stopPrice) {
        const stopFill = Math.min(bar.open, active.stopPrice);
        recordExit(active.remainingQty, stopFill, bar.openTime);
        finalizeTrade(bar.openTime, i, 'STOP');
      } else {
        const oneRPrice = active.entryPrice + active.oneR;
        if (!active.partialAtOneR && bar.high >= oneRPrice) {
          const partialQty = active.remainingQty / 2;
          recordExit(partialQty, oneRPrice, bar.openTime);
          active.partialAtOneR = true;
          active.stopPrice = Math.max(active.stopPrice, active.entryPrice);

          // Conservative same-bar handling: after the partial fill, if price
          // returned to break-even within the same candle, exit the remainder.
          if (bar.low <= active.stopPrice) {
            recordExit(active.remainingQty, active.stopPrice, bar.openTime);
            finalizeTrade(bar.openTime, i, 'STOP');
          }
        }

        if (active && active.partialAtOneR) {
          // Trailing stop is updated only after this candle has completed,
          // so the new stop cannot be hit by an earlier low in the same bar.
          active.highestClose = Math.max(active.highestClose, bar.close);
          const atr = signals[i].atr;
          if (bar.close >= active.entryPrice + 1.5 * active.oneR && atr !== null) {
            active.stopPrice = Math.max(active.stopPrice, active.highestClose - 2 * atr);
          }

          if (active && bar.close < (ema20[i] ?? Number.NEGATIVE_INFINITY) &&
              bar.close < (signals[i].vwap ?? Number.POSITIVE_INFINITY)) {
            recordExit(active.remainingQty, bar.close, bar.closeTime);
            finalizeTrade(bar.closeTime, i, 'EMA_VWAP_EXIT');
          }
        }

        if (active && heldBars >= maxHoldBars) {
          recordExit(active.remainingQty, bar.close, bar.closeTime);
          finalizeTrade(bar.closeTime, i, 'MAX_HOLD');
        }
      }
    }

    if (!active && i < candles.length - 1 && signals[i - 1].side === 'LONG') {
      const signalAtr = signals[i - 1].atr;
      if (signalAtr !== null && signalAtr > 0 && equity > 0) {
        const entryPrice = bar.open;
        const stopDistance = 1.5 * signalAtr;
        const riskBudget = equity * (riskPct / 100);
        const stopPrice = entryPrice - stopDistance;
        const priceRiskPct = stopDistance / entryPrice;
        const roundTripCostPct = oneWayCostRate * (1 + stopPrice / entryPrice);
        const riskSizedNotional = riskBudget / (priceRiskPct + roundTripCostPct);
        const notional = Math.min(riskSizedNotional, equity * (maxNotionalPct / 100));
        if (notional > 0) {
          const qty = notional / entryPrice;
          const entryCost = notional * oneWayCostRate;
          active = {
            entryIndex: i,
            entryTime: bar.openTime,
            entryPrice,
            initialStopPrice: stopPrice,
            stopPrice,
            oneR: stopDistance,
            remainingQty: qty,
            initialQty: qty,
            entryCostUsd: entryCost,
            grossRealizedUsd: 0,
            exitCostsUsd: 0,
            exitValueUsd: 0,
            partialAtOneR: false,
            highestClose: entryPrice,
          };
        }
      }
    }

    let markEquity = equity;
    if (active) {
      markEquity += (bar.close - active.entryPrice) * active.remainingQty +
        active.grossRealizedUsd - active.entryCostUsd - active.exitCostsUsd;
    }
    markDrawdown(markEquity);
  }

  if (active) {
    const last = candles[candles.length - 1];
    recordExit(active.remainingQty, last.close, last.closeTime);
    finalizeTrade(last.closeTime, candles.length - 1, 'END_OF_DATA');
  }

  const wins = tradeLog.filter((t) => t.netPnlUsd > 0);
  const losses = tradeLog.filter((t) => t.netPnlUsd < 0);
  const grossWins = wins.reduce((sum, t) => sum + t.netPnlUsd, 0);
  const grossLosses = Math.abs(losses.reduce((sum, t) => sum + t.netPnlUsd, 0));
  const profitFactor = grossLosses > 0 ? grossWins / grossLosses : grossWins > 0 ? null : 0;
  const firstClose = candles[0].close;
  const lastClose = candles[candles.length - 1].close;
  const buyAndHoldReturnPct = ((lastClose / firstClose) - 1) * 100;

  const months = new Map<string, BtcTrendPullbackV2Trade[]>();
  for (const trade of tradeLog) {
    const key = utcMonth(trade.entryTime);
    const group = months.get(key) ?? [];
    group.push(trade);
    months.set(key, group);
  }
  const firstMonth = utcMonth(candles[0].openTime);
  const lastMonth = utcMonth(candles[candles.length - 1].openTime);
  const [firstYear, firstMonthNumber] = firstMonth.split('-').map(Number);
  const [lastYear, lastMonthNumber] = lastMonth.split('-').map(Number);
  const allMonths: string[] = [];
  for (let year = firstYear, month = firstMonthNumber; year < lastYear || (year === lastYear && month <= lastMonthNumber);) {
    allMonths.push(`${year}-${String(month).padStart(2, '0')}`);
    month += 1;
    if (month > 12) { month = 1; year += 1; }
  }
  const monthly = allMonths.map((month) => {
    const trades = months.get(month) ?? [];
    const net = trades.reduce((sum, t) => sum + t.netPnlUsd, 0);
    return {
      month,
      trades: trades.length,
      netPnlUsd: Number(net.toFixed(4)),
      returnOnStartingCapitalPct: Number((net / startingCapital * 100).toFixed(4)),
      winRatePct: trades.length > 0
        ? Number((trades.filter((t) => t.netPnlUsd > 0).length / trades.length * 100).toFixed(2))
        : 0,
    };
  });

  const netPnlUsd = equity - startingCapital;
  const warnings: string[] = [
    'Research-only BTC/USD spot long-only simulation; not connected to PAPER or live execution.',
    'Fees, slippage and half-spread are modeled as per-side notional costs; validate the assumed rates against the selected venue.',
    'Monthly returns are trade-entry-month attribution on fixed starting capital; they are not monthly compounded equity returns.',
    'No funding is modeled because this candidate is spot-only.',
    'A partial take-profit and a stop touched in the same candle are resolved conservatively as stop-first.',
    'This replay does not perform walk-forward optimization or untouched holdout quarantine.',
  ];
  if (tradeLog.length < 30) warnings.push('Fewer than 30 trades: performance statistics are a small-sample diagnostic, not validation.');

  return {
    strategy: 'btc_trend_pullback_v2',
    status: 'RESEARCH_ONLY',
    candleCount: candles.length,
    firstCandleTime: candles[0].openTime,
    lastCandleTime: candles[candles.length - 1].openTime,
    startingCapitalUsd: startingCapital,
    endingCapitalUsd: Number(equity.toFixed(4)),
    netPnlUsd: Number(netPnlUsd.toFixed(4)),
    returnPct: Number((netPnlUsd / startingCapital * 100).toFixed(4)),
    trades: tradeLog.length,
    wins: wins.length,
    losses: losses.length,
    winRatePct: tradeLog.length > 0 ? Number((wins.length / tradeLog.length * 100).toFixed(2)) : 0,
    profitFactor: profitFactor === null ? null : Number(profitFactor.toFixed(3)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(4)),
    totalCostsUsd: Number(totalCostsUsd.toFixed(4)),
    buyAndHoldReturnPct: Number(buyAndHoldReturnPct.toFixed(4)),
    monthly,
    tradeLog,
    warnings,
  };
}
