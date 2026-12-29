/**
 * Strict cryptocurrency-only symbol guard for Grok Bot Trading.
 * Rejects stocks, ETFs, indices, forex, and non-crypto tickers.
 */

const KNOWN_STOCK_OR_ETF_TICKERS = new Set([
  'AAPL', 'MSFT', 'NVDA', 'GOOG', 'GOOGL', 'AMZN', 'META', 'TSLA', 'BRK', 'BRKB',
  'SPY', 'QQQ', 'IWM', 'DIA', 'VTI', 'VOO', 'AMD', 'INTC', 'NFLX', 'PLTR',
  'COIN', 'MSTR', 'GME', 'AMC', 'BABA', 'JPM', 'BAC', 'GS', 'WMT', 'DIS',
  'EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD', 'USDCHF', 'XAUUSD', 'XAGUSD',
]);

const ALLOWED_QUOTES = ['USDT', 'USDC', 'BUSD', 'FDUSD', 'USD'] as const;

const KNOWN_CRYPTO_BASES = new Set([
  'BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'DOGE', 'ADA', 'AVAX', 'LINK', 'DOT',
  'ARB', 'OP', 'SUI', 'APT', 'NEAR', 'ATOM', 'LTC', 'BCH', 'UNI', 'AAVE',
  'INJ', 'RNDR', 'FET', 'TRX', 'TON', 'PEPE', 'SHIB', 'WIF', 'BONK', 'TAO',
  'HYPE', 'MATIC', 'POL', 'FIL', 'ICP', 'ETC', 'XLM', 'HBAR', 'RUNE', 'SEI',
  'TIA', 'JUP', 'ENA', 'WLD', 'STX', 'GRT', 'MKR', 'LDO', 'CRV', 'SNX',
]);

export interface CryptoSymbolValidation {
  ok: boolean;
  normalized: string;
  base: string | null;
  quote: string | null;
  reason?: string;
}

export function validateCryptoSymbol(raw: string): CryptoSymbolValidation {
  const cleaned = String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[-/_:\s]/g, '');

  if (!cleaned) {
    return { ok: false, normalized: '', base: null, quote: null, reason: 'Symbol is required.' };
  }

  if (KNOWN_STOCK_OR_ETF_TICKERS.has(cleaned)) {
    return {
      ok: false,
      normalized: cleaned,
      base: null,
      quote: null,
      reason: `${cleaned} is a stock, ETF, or forex ticker. Grok Bot trades cryptocurrency pairs only.`,
    };
  }

  const matchedQuote = ALLOWED_QUOTES.find((q) => cleaned.endsWith(q) && cleaned.length > q.length);
  if (!matchedQuote) {
    return {
      ok: false,
      normalized: cleaned,
      base: null,
      quote: null,
      reason: `${cleaned} must use a crypto quote currency (${ALLOWED_QUOTES.join(', ')}). Equities and stock tickers are blocked.`,
    };
  }

  const base = cleaned.slice(0, -matchedQuote.length);
  if (KNOWN_STOCK_OR_ETF_TICKERS.has(base)) {
    return {
      ok: false,
      normalized: cleaned,
      base,
      quote: matchedQuote,
      reason: `${cleaned} references equity/ETF ticker ${base}. Grok Bot trades cryptocurrency only.`,
    };
  }

  if (!/^[A-Z0-9]{2,10}$/.test(base)) {
    return {
      ok: false,
      normalized: cleaned,
      base: null,
      quote: matchedQuote,
      reason: `Invalid crypto base asset in ${cleaned}.`,
    };
  }

  return {
    ok: true,
    normalized: cleaned,
    base,
    quote: matchedQuote,
    reason: KNOWN_CRYPTO_BASES.has(base) ? undefined : 'Custom crypto pair accepted (non-equity quote verified).',
  };
}

export function isKnownCryptoSymbol(raw: string): boolean {
  const v = validateCryptoSymbol(raw);
  return v.ok && v.base !== null && KNOWN_CRYPTO_BASES.has(v.base);
}

export const DEFAULT_GROK_CRYPTO_SYMBOLS = [
  'BTCUSDT',
  'ETHUSDT',
  'SOLUSDT',
  'BNBUSDT',
  'XRPUSDT',
  'AVAXUSDT',
] as const;
