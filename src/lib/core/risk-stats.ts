/**
 * Risk statistics of the live strategies, from the website engine backtest (XAUUSD M15, 2004–2026, RR 1:2,
 * the owner's Exness Raw Spread costs: spread 0.12, slippage 0.10, commission $7/lot, swap BUY −$47.47 / SELL 0 per lot per night).
 * All "R" values are in units of the risk per trade (1R = the planned loss when SL is hit).
 * Generated 2 Nov 2026 from v1 = metode level-v3, v2 = metode volbreak-v5 (with breakeven: a trade closed at the entry counts
 * as neither win nor loss) and v3 = metode bos-h1-v1. Update when the strategies change.
 */
export interface RiskStats {
  trades: number; years: number; perMonth: number; winRate: number; avgR: number; perMonthR: number;
  maxDdR: number; maxLossStreak: number; worstMonthR: number; bestMonthR: number; negMonthsPct: number;
  worstYearR: number; worst12mR: number; maxOpen: number; medianSl: number; p25Sl: number; p75Sl: number;
}
export const RISK_STATS: Record<'v1' | 'v2' | 'v3' | 'v1v2' | 'v1v2v3' | 'nas' | 'btc' | 'alt' | 'snr' | 'bz' | 'p2' | 'xsxb', RiskStats> = {
  // P12S (SELL, only coins whose top-trader accounts are >= 2.5 long/short) + SQZ-A (BUY, not while the 72h spread between coins is >= 8%), at most 3 SELL + 3 BUY,
  // both checked every 15 minutes, 2 h between two SELL entries, Pure 1:2 TP/SL (bot 2026.12.26.1). 665 Binance USDT-M coins, 15-minute candles,
  // Jan 2021 – Dec 2026, real funding, 0.32% round-trip cost. medianSl / p25Sl / p75Sl = SL in % of price. 26 Dec 2026.
  "xsxb": {"trades": 1264, "years": 6.0, "perMonth": 17.64, "winRate": 0.4778, "avgR": 0.364, "perMonthR": 6.43, "maxDdR": 15.2, "maxLossStreak": 11, "worstMonthR": -12.4, "bestMonthR": 30.1, "negMonthsPct": 0.26, "worstYearR": 17.1, "worst12mR": 13.8, "maxOpen": 5, "medianSl": 3.75, "p25Sl": 2.79, "p75Sl": 5.28},
  // IQBA = IFVG + SQZ + BIGB + ALTS (bot 2026.12.06.2, equal risk per trade, max 3 per strategy, max 10 open),
  // 155 Binance coins M30, Jan 2021 - Oct 2026, fee + slippage + real funding (6 Dec 2026).
  // medianSl / p25Sl / p75Sl = SL in % of price.
  "p2": {"trades": 1936, "years": 5.8, "perMonth": 27.66, "winRate": 0.4721, "avgR": 0.225, "perMonthR": 6.223, "maxDdR": 24.4, "maxLossStreak": 19, "worstMonthR": -12.3, "bestMonthR": 39.2, "negMonthsPct": 0.24, "worstYearR": 24.4, "worst12mR": 39.5, "maxOpen": 10, "medianSl": 3.4, "p25Sl": 2.2, "p75Sl": 5.1},
  // BZ (Binance Futures, Bollinger squeeze SELL on EVERY liquid coin, bot part 'bz'): research portfolio max 2 open BZ positions, 1 per coin,
  // ~440 coins with 30-day volume >= $20M, 1h Binance data Jul 2020 – Nov 2026, fee+slippage 0.12%. Simultaneous signals in RANDOM order
  // (25 runs; this is the run with the median total). medianSl / p25Sl / p75Sl = SL in % of price. Generated 15 Nov 2026.
  "bz": {"trades": 1255, "years": 6.3, "perMonth": 16.48, "winRate": 0.3928, "avgR": 0.1519, "perMonthR": 2.504, "maxDdR": 31.1, "maxLossStreak": 24, "worstMonthR": -14.2, "bestMonthR": 53.5, "negMonthsPct": 0.39, "worstYearR": 2.4, "worst12mR": -9.4, "maxOpen": 2, "medianSl": 5.42, "p25Sl": 3.98, "p75Sl": 7.52},
  // v1 SNR (Binance Futures altcoins, support break SELL, metode snr-sell-v1): research portfolio max 3 open positions, 1 per coin,
  // 440 liquid coins, 1h Binance data 2020 – 6 Nov 2026, fee+slippage 0.12%. medianSl / p25Sl / p75Sl = SL in % of price. 7 Nov 2026.
  // Simultaneous signals are taken in RANDOM order (25 runs; this is the run with the median total) — the result depends on which coin is taken.
  "snr": {"trades": 4229, "years": 6.7, "perMonth": 52.51, "winRate": 0.42, "avgR": 0.2095, "perMonthR": 11.003, "maxDdR": 66.7, "maxLossStreak": 22, "worstMonthR": -21.6, "bestMonthR": 169.8, "negMonthsPct": 0.39, "worstYearR": 37.7, "worst12mR": 5.7, "maxOpen": 3, "medianSl": 2.79, "p25Sl": 1.88, "p75Sl": 4.28},
  // v2 ALT (Binance Futures, deep breakdown SELL on every liquid coin, metode alt-breakdown-v1): research portfolio max 3 open positions,
  // 1 per coin, 1h Binance data Jan 2020 – Nov 2026, fee+slippage 0.12% round turn. medianSl / p25Sl / p75Sl = SL in % of price. 7 Nov 2026.
  "alt": {"trades": 1443, "years": 6.7, "perMonth": 17.98, "winRate": 0.4699, "avgR": 0.3797, "perMonthR": 6.827, "maxDdR": 36.6, "maxLossStreak": 26, "worstMonthR": -12.6, "bestMonthR": 138.4, "negMonthsPct": 0.39, "worstYearR": 12.8, "worst12mR": -15.1, "maxOpen": 3, "medianSl": 4.5, "p25Sl": 3.14, "p75Sl": 6.73},
  // v1 BTC (Binance BTCUSDT futures, metode crypto-donchian-v1): website engine on M30 Feb 2018–Oct 2026 with Binance costs (fee 0.05%/side
  // + slippage = 0.12% round turn, funding 0.03%/day for BUY), RR 1:2, generated 7 Nov 2026. medianSl / p25Sl / p75Sl in USD of BTC price:
  // SL as a % of the price over the LAST 12 MONTHS × the last price (77,254). "Lot" = BTC quantity (Binance minimum 0.001 BTC).
  "btc": {
    "trades": 308,
    "years": 8.7,
    "perMonth": 2.96,
    "winRate": 0.4123,
    "avgR": 0.1717,
    "perMonthR": 0.508,
    "maxDdR": 17.8,
    "maxLossStreak": 16,
    "worstMonthR": -8.1,
    "bestMonthR": 19.0,
    "negMonthsPct": 0.39,
    "worstYearR": -8.6,
    "worst12mR": -8.6,
    "maxOpen": 6,
    "medianSl": 2065,
    "p25Sl": 2015,
    "p75Sl": 2181
  },
  // v1 NAS (US100, metode nas-donchian-v1): website engine on M30 2013–2026 with the website's US100 costs (spread 1.5 + slippage 0.5 +
  // commission 0.626 points, swap BUY 0.0218% of the price per night, Friday 3×), RR 1:2, generated 7 Nov 2026. medianSl / p25Sl / p75Sl
  // are SL distances in index points over the LAST 12 MONTHS (the price rose ~7× since 2013, so older SLs would understate the lot size).
  "nas": {
    "trades": 838,
    "years": 12.6,
    "perMonth": 5.56,
    "winRate": 0.4308,
    "avgR": 0.1819,
    "perMonthR": 1.012,
    "maxDdR": 26.3,
    "maxLossStreak": 15,
    "worstMonthR": -7.8,
    "bestMonthR": 16.0,
    "negMonthsPct": 0.382,
    "worstYearR": -14.6,
    "worst12mR": -16.8,
    "maxOpen": 5,
    "medianSl": 92.4,
    "p25Sl": 78.7,
    "p75Sl": 102.3
  },
  "v1": {
    "trades": 833,
    "years": 22.3,
    "perMonth": 3.11,
    "winRate": 0.4106,
    "avgR": 0.1348,
    "perMonthR": 0.419,
    "maxDdR": 25.3,
    "maxLossStreak": 9,
    "worstMonthR": -6.3,
    "bestMonthR": 10.3,
    "negMonthsPct": 0.398,
    "worstYearR": -11.6,
    "worst12mR": -23.1,
    "maxOpen": 3,
    "medianSl": 7.92,
    "p25Sl": 5.28,
    "p75Sl": 12.07
  },
  "v2": {
    "trades": 1302,
    "years": 21.7,
    "perMonth": 5.01,
    "winRate": 0.3402,
    "avgR": 0.1824,
    "perMonthR": 0.913,
    "maxDdR": 15.3,
    "maxLossStreak": 11,
    "worstMonthR": -6.4,
    "bestMonthR": 11.6,
    "negMonthsPct": 0.391,
    "worstYearR": -4.6,
    "worst12mR": -10.8,
    "maxOpen": 4,
    "medianSl": 7.35,
    "p25Sl": 5.2,
    "p75Sl": 10.52
  },
  "v3": {
    "trades": 1073,
    "years": 21.7,
    "perMonth": 4.13,
    "winRate": 0.4045,
    "avgR": 0.142,
    "perMonthR": 0.586,
    "maxDdR": 24.8,
    "maxLossStreak": 12,
    "worstMonthR": -6.4,
    "bestMonthR": 13.6,
    "negMonthsPct": 0.479,
    "worstYearR": -15.2,
    "worst12mR": -15.8,
    "maxOpen": 4,
    "medianSl": 8.66,
    "p25Sl": 5.64,
    "p75Sl": 13.14
  },
  "v1v2": {
    "trades": 2135,
    "years": 22.4,
    "perMonth": 7.96,
    "winRate": 0.3677,
    "avgR": 0.1638,
    "perMonthR": 1.304,
    "maxDdR": 30.3,
    "maxLossStreak": 12,
    "worstMonthR": -9.4,
    "bestMonthR": 21.4,
    "negMonthsPct": 0.401,
    "worstYearR": -11.6,
    "worst12mR": -29.2,
    "maxOpen": 6,
    "medianSl": 7.48,
    "p25Sl": 5.23,
    "p75Sl": 10.95
  },
  "v1v2v3": {
    "trades": 3208,
    "years": 22.4,
    "perMonth": 11.96,
    "winRate": 0.38,
    "avgR": 0.1565,
    "perMonthR": 1.872,
    "maxDdR": 33.2,
    "maxLossStreak": 17,
    "worstMonthR": -11.4,
    "bestMonthR": 30.0,
    "negMonthsPct": 0.42,
    "worstYearR": -11.6,
    "worst12mR": -30.1,
    "maxOpen": 8,
    "medianSl": 7.85,
    "p25Sl": 5.34,
    "p75Sl": 11.73
  }
};
export const RISK_LABEL: Record<keyof typeof RISK_STATS, string> = { v1: 'v1 Level', v2: 'v1 XAU', v3: 'v3 BOS', v1v2: 'v1 + v2 bersamaan', v1v2v3: 'v1 + v2 + v3 bersamaan', nas: 'v1 NAS', btc: 'BIG', alt: 'v2 ALT (lama)', snr: 'ALT', bz: 'BZ', p2: 'IFVG + SQZ + BIGB + ALTS', xsxb: 'P12S + SQZ-A (PAIR A)' };
/** Instrument facts per entry: USD per 1.00 price move per 1 lot, the broker's minimum lot (Exness) and the backtest period. */
export const RISK_META: Record<keyof typeof RISK_STATS, { contract: number; minLot: number; period: string; unit: string; dp?: number; broker?: string; noLot?: boolean }> = {
  v1: { contract: 100, minLot: 0.01, period: '2004–2026', unit: '$' }, v2: { contract: 100, minLot: 0.01, period: '2004–2026', unit: '$' },
  v3: { contract: 100, minLot: 0.01, period: '2004–2026', unit: '$' }, v1v2: { contract: 100, minLot: 0.01, period: '2004–2026', unit: '$' },
  v1v2v3: { contract: 100, minLot: 0.01, period: '2004–2026', unit: '$' }, nas: { contract: 1, minLot: 0.05, period: '2014–2026', unit: ' poin' },
  btc: { contract: 1, minLot: 0.001, period: '2018–2026', unit: '$', dp: 3, broker: 'Binance' },
  alt: { contract: 1, minLot: 0, period: '2020–2026', unit: '%', broker: 'Binance', noLot: true },
  snr: { contract: 1, minLot: 0, period: '2020–2026', unit: '%', broker: 'Binance', noLot: true },   // many coins → no single lot; % risk only
  bz: { contract: 1, minLot: 0, period: '2020–2026', unit: '%', broker: 'Binance', noLot: true },
  p2: { contract: 1, minLot: 0, period: '2021–2026', unit: '%', broker: 'Binance', noLot: true },
  xsxb: { contract: 1, minLot: 0, period: '2021–2026', unit: '%', broker: 'Binance', noLot: true },
};
/** Owner-facing rule: the historical max drawdown should stay at or below this share of the capital. */
export const IDEAL_DD_SHARE = 0.4;
