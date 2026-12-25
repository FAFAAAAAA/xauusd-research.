// Unit tests for framework-free core logic. All fixtures here are synthetic TEST data,
// not market history.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatInTz, normalizeTimeframe, parseTimestamp, sessionOf, tzOffsetMinutes, zonedWallTimeToUtc } from '../src/lib/core/time';
import { parseOhlcCsv } from '../src/lib/core/csv';
import { aggregateCandles, bucketStart } from '../src/lib/core/timeframes';
import { runStrategyGuarded, type StrategyAdapter, type StrategyContext } from '../src/lib/core/strategy/adapter';
import { notConfiguredAdapter, testZoneProximityAdapter } from '../src/lib/core/strategy/registry';
import { eventAsOf, surpriseSentiment, type EconomicEventRecord } from '../src/lib/core/news';
import { validateWebhookPayload, safeEqual, SlidingWindowLimiter } from '../src/lib/core/webhook';
import { computeMetrics } from '../src/lib/core/metrics';
import { simulateTrade, DEFAULT_COSTS } from '../src/lib/core/tradesim';
import { buildEventMessage } from '../src/lib/core/telegram-format';
import { encryptSecret, decryptSecret, maskToken, signSession, verifySession } from '../src/lib/core/crypto';
import type { Candle } from '../src/lib/core/types';

const H = 3_600_000;
const T0 = Date.UTC(2030, 0, 7, 0, 0); // synthetic date, deliberately not a real market period

test('time: New York DST offsets are correct', () => {
  assert.equal(tzOffsetMinutes(Date.UTC(2019, 0, 15, 12), 'America/New_York'), -300); // EST
  assert.equal(tzOffsetMinutes(Date.UTC(2019, 6, 15, 12), 'America/New_York'), -240); // EDT
  assert.equal(tzOffsetMinutes(Date.UTC(2019, 6, 15, 12), 'Asia/Seoul'), 540);
  assert.equal(formatInTz(Date.UTC(2019, 6, 15, 14, 30), 'America/New_York'), '2019-07-15 10:30');
});

test('time: wall clock → UTC handles DST and fixed offsets', () => {
  assert.equal(zonedWallTimeToUtc(2019, 7, 15, 10, 0, 0, 'America/New_York'), Date.UTC(2019, 6, 15, 14));
  assert.equal(zonedWallTimeToUtc(2019, 1, 15, 10, 0, 0, 'America/New_York'), Date.UTC(2019, 0, 15, 15));
  assert.equal(zonedWallTimeToUtc(2019, 7, 15, 10, 0, 0, 'UTC+3'), Date.UTC(2019, 6, 15, 7));
  // fall-back overlap 2019-11-03 01:30 NY → earlier instant (EDT)
  assert.equal(zonedWallTimeToUtc(2019, 11, 3, 1, 30, 0, 'America/New_York'), Date.UTC(2019, 10, 3, 5, 30));
});

test('time: sessions and TradingView interval normalization', () => {
  assert.equal(sessionOf(Date.UTC(2019, 6, 15, 14)), 'new_york');
  assert.equal(sessionOf(Date.UTC(2019, 6, 15, 9)), 'london');
  assert.equal(sessionOf(Date.UTC(2019, 6, 15, 2)), 'asia');
  assert.equal(normalizeTimeframe('60'), 'H1');
  assert.equal(normalizeTimeframe('240'), 'H4');
  assert.equal(normalizeTimeframe('D'), 'D1');
  assert.equal(normalizeTimeframe('7'), null);
  assert.equal(parseTimestamp('2019-07-15T10:00:00'), null, 'ISO without zone must be rejected');
  assert.equal(parseTimestamp('2019-07-15T10:00:00Z'), Date.UTC(2019, 6, 15, 10));
  assert.equal(parseTimestamp(1563184800), 1563184800000);
});

test('csv: TradingView, MetaTrader and Dukascopy formats', () => {
  const tv = parseOhlcCsv('time,open,high,low,close,Volume\n1893974400,10,12,9,11,5\n1893978000,11,13,10,12,6\n', { fileTimezone: 'UTC' });
  assert.equal(tv.candles.length, 2);
  assert.equal(tv.candles[0].time, 1893974400000);

  const mt = parseOhlcCsv('2030.01.07,00:00,10,12,9,11,5\n2030.01.07,01:00,11,13,10,12,6', { fileTimezone: 'UTC+2' });
  assert.equal(mt.candles[0].time, Date.UTC(2030, 0, 6, 22));

  const duk = parseOhlcCsv('Gmt time,Open,High,Low,Close,Volume\n07.01.2030 00:00:00.000,10,12,9,11,5', { fileTimezone: 'UTC' });
  assert.equal(duk.candles[0].time, T0);
});

test('csv: invalid rows are reported, not fixed; duplicates removed', () => {
  const r = parseOhlcCsv('time,open,high,low,close\n2030-01-07T00:00:00Z,10,9,8,9\n2030-01-07T01:00:00Z,abc,1,1,1\n2030-01-07T02:00:00Z,10,11,9,10\n2030-01-07T02:00:00Z,10,11,9,10', { fileTimezone: 'UTC' });
  assert.equal(r.candles.length, 1);
  assert.equal(r.issues.length, 3);
});

test('timeframes: aggregation keeps only complete buckets', () => {
  const m: Candle[] = [];
  for (let i = 0; i < 90; i++) m.push({ time: T0 + i * 60_000, open: 100 + i, high: 101 + i, low: 99 + i, close: 100.5 + i });
  const h1 = aggregateCandles(m, 'M1', 'H1');
  assert.equal(h1.length, 1, 'second hour is incomplete and must be dropped');
  assert.deepEqual([h1[0].open, h1[0].high, h1[0].low, h1[0].close], [100, 160, 99, 159.5]);
  // NY-close daily alignment: 17:00 New York (EDT → 21:00 UTC)
  assert.equal(bucketStart(Date.UTC(2019, 6, 16, 10), 'D1', 'ny_close'), Date.UTC(2019, 6, 15, 21));
});

function ctx(candles: Candle[], extra: Partial<StrategyContext> = {}): StrategyContext {
  const last = candles[candles.length - 1];
  return {
    mode: 'BACKTEST', symbol: 'XAUUSD', timeframe: 'H1', candles, now: last.time + H, zones: [],
    news: { archiveAvailable: false, items: [], upcoming: [] }, params: {}, state: {}, ...extra,
  };
}

test('strategy: not-configured adapter never emits events', () => {
  const c: Candle[] = [{ time: T0, open: 10, high: 11, low: 9, close: 10 }];
  assert.equal(notConfiguredAdapter.configured, false);
  assert.deepEqual(runStrategyGuarded(notConfiguredAdapter, ctx(c)).events, []);
});

test('strategy guard: future zones/news hidden and look-ahead output dropped', () => {
  let seenZones = -1, seenNews = -1;
  const cheater: StrategyAdapter = {
    key: 'x', name: 'x', configured: true, testOnly: true, warmupCandles: 0,
    evaluate(c) {
      seenZones = c.zones.length; seenNews = c.news.items.length;
      return [{ type: 'SNR_NEAR', candleTime: c.candles[c.candles.length - 1].time + H, price: 1 }];
    },
  };
  const c: Candle[] = [{ time: T0, open: 10, high: 11, low: 9, close: 10 }];
  const r = runStrategyGuarded(cheater, ctx(c, {
    zones: [{ kind: 'support', low: 9, high: 9.5, validFrom: T0 + 10 * H, origin: 'test' }],
    news: { archiveAvailable: true, upcoming: [], items: [{ kind: 'article', id: 'a', title: 't', category: 'OTHER', availableAt: T0 + 5 * H }] },
  }));
  assert.equal(seenZones, 0);
  assert.equal(seenNews, 0);
  assert.equal(r.events.length, 0);
  assert.equal(r.violations.length, 1);
});

test('TEST adapter is edge-triggered (no repeat while state unchanged)', () => {
  const zone = { id: 'z1', kind: 'support' as const, low: 95, high: 96, validFrom: 0, origin: 'test' as const };
  const state = {};
  const mk = (i: number, low: number, close: number): Candle => ({ time: T0 + i * H, open: close, high: close + 0.5, low, close });
  const seq = [mk(0, 99, 100), mk(1, 96.8, 97), mk(2, 96.6, 96.9), mk(3, 95.5, 96.2), mk(4, 99, 100)];
  const out: string[] = [];
  const hist: Candle[] = [];
  for (const c of seq) {
    hist.push(c);
    const r = runStrategyGuarded(testZoneProximityAdapter, ctx(hist, { zones: [zone], params: { near_distance: 1.5 }, state }));
    out.push(...r.events.map((e) => e.type));
  }
  assert.deepEqual(out, ['SNR_NEAR', 'SNR_TOUCH']);
});

test('news: actual hidden until available; sentiment rule', () => {
  const e: EconomicEventRecord = {
    id: 'e', title: 'TEST CPI', category: 'US_CPI', currency: 'USD', impact: 'high', scheduledAt: T0 + 12 * H,
    scheduleAvailableAt: T0 - 48 * H, forecast: 2.0, previous: 1.9, actual: 2.3, actualAvailableAt: T0 + 12 * H + 60_000,
    sourceUrl: null, provider: 'TEST',
  };
  assert.equal(eventAsOf(e, T0 - 72 * H), null, 'schedule unknown → hidden');
  assert.equal(eventAsOf(e, T0 + 12 * H)!.actual, null, 'at release minute, actual not yet available');
  assert.equal(eventAsOf(e, T0 + 13 * H)!.actual, 2.3);
  assert.equal(surpriseSentiment(e).label, 'Bearish');
  assert.equal(surpriseSentiment({ ...e, category: 'UNEMPLOYMENT' }).label, 'Bullish');
  assert.equal(surpriseSentiment({ ...e, category: 'FOMC' }).label, 'Unknown');
  assert.equal(surpriseSentiment({ ...e, forecast: null }).label, 'Unknown');
  assert.ok(surpriseSentiment(e).confidence! <= 0.6);
});

test('webhook: validation, freshness, secret compare, limiter', () => {
  const now = Date.UTC(2030, 0, 7, 12);
  const good = {
    secret: 's', event_id: 'tv-1', symbol: 'OANDA:XAUUSD', timeframe: '60', event_type: 'SNR_NEAR', timestamp: new Date(now - 60_000).toISOString(),
    price: 2000.5, zone: { low: 1995, high: 1998, kind: 'support' }, strategy_version: 'snr-dev', source: 'tradingview', mode: 'LIVE',
  };
  const ok = validateWebhookPayload(good, now);
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.value.timeframe, 'H1');
  const bad = validateWebhookPayload({ ...good, mode: 'BACKTEST', symbol: 'EURUSD', zone: { low: 3, high: 2 } }, now);
  assert.equal(bad.ok, false);
  const old = validateWebhookPayload({ ...good, timestamp: '2019-07-15T10:00:00Z' }, now);
  assert.equal(old.ok, false, 'historical timestamps are not accepted on the live webhook');
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  const lim = new SlidingWindowLimiter(2, 1000);
  assert.deepEqual([lim.allow('a', 0), lim.allow('a', 1), lim.allow('a', 2), lim.allow('a', 1500)], [true, true, false, true]);
});

test('metrics: empty → null, computed values correct', () => {
  assert.equal(computeMetrics([]), null);
  const mk = (i: number, pnl: number, r: number) => ({ id: String(i), entryTime: i, exitTime: i + 1, pnl, pnlR: r, plannedRr: 2, timeframe: 'H1', session: null, newsConfirmed: null, zoneOutcome: null });
  const m = computeMetrics([mk(1, 200, 2), mk(2, -100, -1), mk(3, -100, -1), mk(4, 200, 2)])!;
  assert.equal(m.totalTrades, 4);
  assert.equal(m.winRate, 0.5);
  assert.equal(m.totalPnl, 200);
  assert.equal(m.profitFactor, 2);
  assert.equal(m.expectancy, 50);
  assert.equal(m.expectancyR, 0.5);
  assert.equal(m.maxDrawdown, 200);
  assert.equal(m.maxConsecutiveLosses, 2);
  assert.deepEqual(m.lossStreaks, [0, 0, 1]);
  assert.deepEqual(m.winStreaks, [0, 2]);
  const winning = computeMetrics([mk(1, 20, 2), mk(2, 20, 2), mk(3, -0.3, -0.03), mk(4, 20, 2), mk(5, -10, -1), mk(6, 20, 2), mk(7, 20, 2)])!;
  assert.deepEqual(winning.winStreaks, [0, 0, 1, 1]);
  assert.equal(winning.maxConsecutiveWins, 3);
  assert.deepEqual(computeMetrics([mk(1, -10, -1)])!.winStreaks, [0]);
  // L L BE L W L → one streak of 3 (breakeven does not break it) and one streak of 1
  const s2 = computeMetrics([mk(1, -10, -1), mk(2, -10, -1), mk(3, -0.3, -0.03), mk(4, -10, -1), mk(5, 20, 2), mk(6, -10, -1)])!;
  assert.deepEqual(s2.lossStreaks, [0, 1, 0, 1]); assert.equal(s2.maxConsecutiveLosses, 3); assert.equal(s2.breakeven, 1); assert.equal(s2.losses, 4);
});

test('tradesim: costs and ambiguous TP/SL policy', () => {
  const c: Candle[] = [
    { time: T0, open: 100, high: 100.5, low: 99.5, close: 100 },
    { time: T0 + H, open: 100, high: 103, low: 98, close: 100 }, // both SL and TP inside
  ];
  const costs = { ...DEFAULT_COSTS, spread: 0.2, slippage: 0.1, commissionPerUnit: 7, contractSize: 100 };
  const intent = { side: 'long' as const, entryBarIndex: 0, stopLoss: 98.5, takeProfit: 102.5, size: 1 };
  const worst = simulateTrade(c, intent, { ...costs, ambiguityPolicy: 'worst' });
  assert.equal(worst.entryPrice, 100.3);
  assert.equal(worst.exitReason, 'ambiguous_worst');
  assert.ok(worst.pnl! < 0);
  assert.equal(simulateTrade(c, intent, { ...costs, ambiguityPolicy: 'skip' }).pnl, null);
  assert.ok(simulateTrade(c, intent, { ...costs, ambiguityPolicy: 'best' }).pnl! > 0);
});

test('telegram format: BACKTEST label is unmistakable and HTML is escaped', () => {
  const m = buildEventMessage({
    mode: 'BACKTEST', eventType: 'SNR_NEAR', timeframe: 'H1', eventTime: Date.UTC(2019, 6, 15, 14), price: 1412.3, zoneLow: 1405, zoneHigh: 1408,
    zoneKind: 'support', confirmations: { news: '<b>x</b>' }, status: 'TEST', displayTimezone: 'America/New_York', replaySessionId: 'abc',
    strategyLabel: 'test', isTest: true, linkUrl: 'http://localhost:3000',
  });
  assert.match(m.text, /BACKTEST 2019/);
  assert.match(m.text, /SIMULASI HISTORIS — BUKAN SINYAL LIVE/);
  assert.match(m.text, /Tanggal pasar:<\/b> 15\.07\.2019/);
  assert.match(m.text, /Waktu pasar:<\/b> 10:00/);
  assert.match(m.text, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.match(m.text, /Trend: Not configured/);
  assert.equal(m.button, undefined, 'non-https links are not attached');
  const live = buildEventMessage({ mode: 'LIVE', eventType: 'SNR_TOUCH', timeframe: 'H4', eventTime: 0, price: 1, zoneLow: 1, zoneHigh: 2, zoneKind: 'resistance', confirmations: {}, status: 's', displayTimezone: 'UTC', strategyLabel: 'v', linkUrl: 'https://x.y' });
  assert.match(live.text, /XAUUSD — LIVE/);
  assert.doesNotMatch(live.text, /BACKTEST/);
  assert.equal(live.button?.text, 'Buka Chart');
});

test('crypto: secret encryption round-trip, masking, sessions', async () => {
  const key = btoa(String.fromCharCode(...new Uint8Array(32).map((_, i) => i)));
  const blob = await encryptSecret('123456:ABCDEF-secret', key);
  assert.ok(!blob.includes('ABCDEF'));
  assert.equal(await decryptSecret(blob, key), '123456:ABCDEF-secret');
  assert.equal(maskToken('123456789:AAEabcdefghijklmnop'), '1234…mnop');
  const tok = await signSession(Date.now() + 1000, 'sec');
  assert.equal(await verifySession(tok, 'sec', Date.now()), true);
  assert.equal(await verifySession(tok, 'other', Date.now()), false);
  assert.equal(await verifySession(tok.replace(/.$/, 'x'), 'sec', Date.now()), false);
  assert.equal(await verifySession(tok, 'sec', Date.now() + 5000), false);
});

test('swap: rollover 21:00 UTC Mon–Fri, Wednesday counts 3, charged per lot per night', async () => {
  const { swapNights, simulateTrade } = await import('../src/lib/core/tradesim');
  const H = 3_600_000, mon = Date.UTC(2024, 0, 1); // Monday
  assert.equal(swapNights(mon + 10 * H, mon + 20 * H), 0);
  assert.equal(swapNights(mon + 10 * H, mon + 22 * H), 1);
  assert.equal(swapNights(mon + 10 * H, mon + 7 * 24 * H + 10 * H), 7); // a full week = 7 nights
  assert.equal(swapNights(mon + 2 * 24 * H + 20 * H, mon + 2 * 24 * H + 22 * H), 3); // Wednesday
  const bars = [0, 1, 2].map((d) => ({ time: mon + d * 24 * H + 12 * H, open: 100, high: d === 2 ? 103 : 100.5, low: 99.5, close: 100, volume: 0 }));
  const cost = { spread: 0, slippage: 0, commissionPerUnit: 0, ambiguityPolicy: 'worst' as const, contractSize: 100, swapLong: 20 };
  const r = simulateTrade(bars as any, { side: 'long', entryBarIndex: 0, stopLoss: 99, takeProfit: 102, size: 0.1 }, cost);
  assert.equal(r.costs.nights, 2);
  assert.ok(Math.abs((r.pnl ?? 0) - (20 - 2 * 20 * 0.1)) < 1e-9);
});

test('live trading: lot, journal validation, signal from alert extra, Telegram trade message', async () => {
  const J = await import('../src/lib/core/journal');
  const { buildEventMessage } = await import('../src/lib/core/telegram-format');
  const l = J.lotFor(10, 2650, 2645)!;            // $5 SL → $500 per lot → 0.02 lot
  assert.equal(l.lot, 0.02); assert.equal(l.risk, 10);
  assert.equal(J.lotFor(10, 2650, 2600)!.lot, 0); // too small → 0 (rounded down)
  assert.equal(J.lotFor(10, 2650, 2650), null);
  assert.equal(typeof J.cleanTrade({ side: 'BUY', entry: 100, sl: 101, tp: 102, lot: 0.1, openedAt: 1 }, 'x'), 'string');
  const t = J.cleanTrade({ strategy: 'v1', side: 'SELL', entry: 100, sl: 101, tp: 98, lot: 0.1, openedAt: 1, result: 'tp' }, 'x') as any;
  assert.equal(t.exit, 98); assert.equal(t.pnl, 19.3);   // 20 gross − commission 7 × 0.1 lot (SELL swap 0)
  const D = 86_400_000, mon = Date.UTC(2030, 5, 3);
  const tb = J.cleanTrade({ strategy: 'v2', side: 'BUY', entry: 100, sl: 99, tp: 102, lot: 0.1, openedAt: mon + 10 * 3_600_000, closedAt: mon + D + 10 * 3_600_000, result: 'tp' }, 'b') as any;
  assert.equal(tb.pnl, Math.round((20 - 0.7 - 4.747) * 100) / 100);   // one night of BUY swap 47.47 × 0.1
  const s = J.journalStats([{ ...t, pnl: 20 }, { ...t, id: 'y', result: 'sl', exit: 101, pnl: -10 }, { ...t, id: 'z', result: 'open', pnl: null }], 'v1');
  assert.equal(s.closed, 2); assert.equal(s.open, 1); assert.equal(s.winRate, 0.5); assert.equal(s.pnl, 10);
  assert.ok(Math.abs((s.avgR ?? 0) - 0.5) < 1e-9);
  assert.deepEqual(J.liveSignalFrom({ side: 'buy', sl: 95, tp: 110 }, 100), { side: 'BUY', entry: 100, sl: 95, tp: 110 });
  assert.equal(J.liveSignalFrom({ side: 'BUY', sl: 105, tp: 110 }, 100), null);
  assert.equal(J.liveSignalFrom(null, 100), null);
  assert.deepEqual(J.readLiveRisk({ capital: -5, riskPct: 2 }), { capital: 1000, riskPct: 2 });
  const msg = buildEventMessage({ mode: 'LIVE', eventType: 'SETUP_CONFIRMED', timeframe: 'M15', eventTime: Date.UTC(2026, 0, 5), price: 100, zoneLow: 99, zoneHigh: 99,
    zoneKind: 'resistance', confirmations: {}, status: 'x', displayTimezone: 'UTC', strategyLabel: 'v2 · Breakout volatilitas',
    trade: { side: 'BUY', entry: 100, sl: 95, tp: 110, lot: 0.02, riskUsd: 10, riskPct: 1 } });
  assert.match(msg.text, /BUY/); assert.match(msg.text, /SL:<\/b> <code>95\.00<\/code>/); assert.match(msg.text, /TP:<\/b> <code>110\.00<\/code>/); assert.match(msg.text, /Lot:<\/b> <code>0\.02<\/code>/);
  assert.deepEqual(msg.copy?.map((c) => c.value), ['100.00', '95.00', '110.00', '0.02']);
  assert.match(msg.text, /RR 1:2\.0/);
});

test('tradesim breakeven: SL moves to entry after +1R from the next bar; exit at entry is flagged', async () => {
  const { simulateTrade } = await import('../src/lib/core/tradesim');
  const c = (t: number, o: number, h: number, l: number, cl: number) => ({ time: t * 900_000, open: o, high: h, low: l, close: cl, volume: 0 });
  const bars = [c(0, 100, 100, 100, 100), c(1, 100, 100.5, 99.5, 100), c(2, 100, 101.2, 99.8, 101), c(3, 101, 101.1, 99.9, 100), c(4, 100, 103, 99, 102)];
  const cost = { spread: 0, slippage: 0, commissionPerUnit: 0, ambiguityPolicy: 'worst' as const, contractSize: 100 };
  const be = simulateTrade(bars, { side: 'long', entryBarIndex: 1, stopLoss: 99, takeProfit: 102, size: 1, breakevenR: 1 }, cost);
  assert.equal(be.exitTime, bars[3].time); assert.equal(be.exitPrice, 100); assert.equal(be.pnl, 0); assert.equal(be.costs.breakeven, true);
  const plain = simulateTrade(bars, { side: 'long', entryBarIndex: 1, stopLoss: 99, takeProfit: 102, size: 1 }, cost);
  assert.equal(plain.exitReason, 'ambiguous_worst');   // bar 4 touches both 99 and 102
});

test('swap triple day is configurable (index CFDs charge Friday 3×) and v1 NAS uses New York time', async () => {
  const { nyHour } = await import('../src/lib/core/strategy/nas');
  const { swapNights } = await import('../src/lib/core/tradesim');
  const H = 3_600_000, fri = Date.UTC(2026, 10, 6);   // Friday 6 Nov 2026
  assert.equal(swapNights(fri + 20 * H, fri + 22 * H, 5), 3);
  assert.equal(swapNights(fri + 20 * H, fri + 22 * H), 1);
  assert.equal(nyHour(Date.UTC(2026, 10, 6, 15, 0)), 10);   // EST (UTC−5)
  assert.equal(nyHour(Date.UTC(2026, 6, 6, 14, 0)), 10);    // EDT (UTC−4)
});

test('bot control: values are clamped, missing means "use the VPS config"', async () => {
  const { cleanBotControl, cleanApplied, RETIRED_OFF } = await import('../src/lib/core/bot-control');
  const old = cleanApplied({ cfg: { risk_percent: 3, xs_enabled: true, max_xs_positions: 8, max_xb_positions: 6, gross_r_max: 12, leverage: 'x' }, version: '2026.12.19.1' });
  assert.deepEqual(old?.cfg, { risk_percent: 3, xs_enabled: true, max_xs_positions: 8, max_xb_positions: 6, gross_r_max: 12 });   // what an older bot really uses is shown as it is
  // BZ and older parts (incl. IQBA) are retired; active strategies are P12S + P12B (PAIR A FINAL).
  const off = { bz_enabled: false, max_bz_positions: 0, ...RETIRED_OFF };
  const c = cleanBotControl({ set: { risk_percent: 9, max_positions: 3, max_buy_positions: 7, risk_mode: 'x', buy_enabled: 'yes', mb_enabled: true, max_mb_positions: 9, max_a2_positions: 9, xs_enabled: true, max_xs_positions: 9, xb_enabled: false, max_xb_positions: 9, gross_r_max: 20, exclude: ['arbusdt', 'bad', 'ARBUSDT'], summary_hours_kst: [23, 8, 30] }, paused: 'yes' }, 5);
  assert.deepEqual(c, { set: { risk_percent: 5, max_buy_positions: 4, max_mb_positions: 4, max_a2_positions: 6, xs_enabled: true, max_xs_positions: 3, xb_enabled: false, max_xb_positions: 3, gross_r_max: 6, ...off, summary_hours_kst: [8, 23], exclude: ["ARBUSDT"] }, paused: false, resetAt: 0, closeAllAt: 0, updatedAt: 5 });
  assert.deepEqual(cleanBotControl({ riskPercent: '0.754', maxSell: null, paused: true }, 7), { set: { risk_mode: "percent", risk_percent: 0.75, ...off }, paused: true, resetAt: 0, closeAllAt: 0, updatedAt: 7 });
});

test('radar server: SELL list follows the coin ratio of the top traders, market numbers survive a missing candle (mocked Binance)', async () => {
  const { buildRadar, radarView } = await import('../src/lib/server/radar');
  const M15 = 900_000, H = 3_600_000, D = 24 * H;
  let hour = Math.ceil(Date.now() / H) * H; if (new Date(hour).getUTCHours() === 0) hour += H;      // buildRadar stops 45 s after `now`, and its coin list changes at 00:30 UTC
  const now = hour + 16 * 60_000, coins = Array.from({ length: 40 }, (_, i) => `C${i}USDT`);
  const row = (t: number, iv: number, o: number, h: number, l: number, c: number, qv: number) => [t, o, h, l, c, 1, t + iv - 1, qv, 1, 1, qv / 2, 0];
  const big: Record<string, [ratio: string, age: number]> = { C0USDT: ['3.0', 0], C1USDT: ['2.3', 0], C2USDT: ['2.19', 0], C3USDT: ['3.0', 3 * H] };
  let clock = now, h1Calls = 0; const real = globalThis.fetch;
  globalThis.fetch = (async (u: string | URL) => {
    const url = new URL(String(u)), q = url.searchParams, sym = q.get('symbol') ?? '', path = url.pathname.split('/').pop()!, iv = q.get('interval');
    const answer = () => {
      if (path === 'exchangeInfo') return { symbols: [...coins, 'BTCUSDT', 'GONEUSDT'].map((symbol) => ({ symbol, contractType: 'PERPETUAL', quoteAsset: 'USDT', status: 'TRADING', underlyingType: 'COIN', deliveryDate: symbol === 'GONEUSDT' ? now + 3 * D : 4133404800000 })) };
      if (path === '24hr') return [...coins, 'BTCUSDT', 'GONEUSDT'].map((symbol) => ({ symbol, quoteVolume: '5e7' }));
      if (path === 'premiumIndex') return [...coins, 'BTCUSDT'].map((symbol) => ({ symbol, lastFundingRate: '0.0001' }));
      if (path === 'fundingRate') return [{ fundingTime: now - 2 * H, fundingRate: '0.0001' }];
      if (path === 'price') return [...coins.map((symbol) => ({ symbol, price: '99.5' })), { symbol: 'BTCUSDT', price: '49000' }];
      if (path === 'topLongShortPositionRatio') return [{ timestamp: clock, longShortRatio: '1.5' }];
      if (path === 'topLongShortAccountRatio') { const [r, age] = big[sym] ?? ['1.0', 0]; if (r === 'x') throw new Error('down'); return [{ timestamp: clock - age, longShortRatio: r }]; }
      if (path === 'globalLongShortAccountRatio') return [{ timestamp: clock, longShortRatio: '9.9' }];                                  // the SELL list must never look at this one
      if (sym === 'BTCUSDT') return Array.from({ length: 1000 }, (_, i) => row(hour + M15 - (1000 - i) * M15, M15, 50000 - i, 50001 - i, 49999 - i, 50000 - i, 1e9));
      if (iv === '1d') return Array.from({ length: 100 }, (_, i) => row(Math.floor(now / D) * D - (100 - i) * D, D, 200 - i, 201 - i, 199 - i, 200 - i, 5e7));
      h1Calls++;
      const f = 1 + (coins.indexOf(sym) / 39 - 0.5) * 0.12;                                                                            // price level until 72 hours ago: 72h returns from about -6% to +6%
      return Array.from({ length: 499 }, (_, i) => { const k = 498 - i, p = k >= 72 ? f : 1; return row(hour - (k + 1) * H, H, 100 * p, 101 * p, 99 * p, 100 * p, 2e6); }).filter((_, i) => i !== 498 - 40);      // one candle is missing for every coin
    };
    try { return new Response(JSON.stringify(answer())); } catch { return new Response('{}', { status: 500 }); }
  }) as typeof fetch;
  try {
    const on = { xs: true, xb: false, cf: true }, d = await buildRadar(now, on), names = (x: { items: Array<{ sym: string }> }) => x.items.map((i) => i.sym).sort();
    assert.equal(Object.keys(d.daily!.coins).length, 40, 'a coin that is delisted within 7 days is left out');
    assert.ok(d.market && d.market.n === 40 && Math.abs(d.market.spread - 0.06) < 0.002, 'market numbers in spite of the missing candle');
    assert.deepEqual(names(d), ['C0USDT', 'C1USDT', 'C3USDT'], 'coins far under 2,5 are left out');
    const by = Object.fromEntries((await radarView(d, now)).items.map((i) => [i.sym, i]));
    assert.equal(by.C0USDT.held, undefined); assert.equal(by.C0USDT.conf, true);
    assert.match(by.C1USDT.held!, /2,30 \(perlu ≥ 2,5\)/); assert.match(by.C3USDT.held!, /trader besar koin ini belum terbaca/, 'a row of 3 hours ago does not count');
    // 15 minutes later, same hour: the levels stay, only the ratio is read again; an unreadable answer keeps the last one
    const calls = h1Calls; clock = now + M15; big.C0USDT = ['2.4', 0]; big.C1USDT = ['x', 0];
    const e = await buildRadar(clock, on, d); assert.equal(h1Calls, calls);
    assert.deepEqual(e.items.map((i) => [i.sym, i.big]).sort(), [['C0USDT', 2.4], ['C1USDT', 2.3], ['C3USDT', null]]);
    assert.ok((await buildRadar(clock, on, { ...d, market: null })).market, 'unreadable market numbers are not kept for the hour');
  } finally { globalThis.fetch = real; }
});

test('radar P12S Direct + SQZ-A helpers (bot 2026.12.25.2): radarBar, xsCandidate (SL 1.2 ATR, Direct 6-bar), sqzBase / sqzCandidate (6h high every 15 minutes, vs1, tbr1, br1)', async () => {
  const { radarBar, donLevel, xsCandidate, xsRecentBreakdown, sqzBase, sqzCandidate, quantile, supertrendPlus, RADAR_VERSION } = await import('../src/lib/server/radar');
  type K = [number, number, number, number, number, number];
  type K7 = [number, number, number, number, number, number, number];
  const H = 3_600_000, H4 = 4 * H;
  assert.equal(RADAR_VERSION, 16);
  assert.equal(radarBar(Date.UTC(2026, 11, 8, 4, 5)), Date.UTC(2026, 11, 8, 4, 0));
  assert.equal(radarBar(Date.UTC(2026, 11, 8, 5, 59)), Date.UTC(2026, 11, 8, 5, 45));
  // 150 H4 candles drifting sideways around 100 (range ~1.0), lowest low of the last 6 candles = 99.0 at bar 145
  const mk = (rng: number, breakLast: boolean, low = 100 - rng): K[] => {
    const out: K[] = [];
    for (let i = 0; i < 150; i++) {
      const base = 100 + (i % 2 ? 0.1 : -0.1);
      let lo = base - rng * 0.5, hi = base + rng * 0.5;
      if (i === 145) lo = low;
      if (i === 149 && breakLast) { out.push([i * H4, 100.0, 100.1, 96.5, 96.6, 10]); continue; }   // strong red close below 98.0
      out.push([i * H4, base + 0.05, hi, lo, base - 0.05, 10]);
    }
    return out;
  };
  const h4 = mk(2.0, false);
  assert.equal(donLevel(h4, h4.length), 98.0, 'level = lowest low of the previous 6 candles');
  const near = xsCandidate(h4);
  assert.ok(near && near.stage === 'near' && near.level === 98.0, 'near the 6-candle low (Direct, no retest)');
  assert.ok(Math.abs((near!.sl - near!.level) - 1.2 * near!.atr) < 1e-6, 'SL = 1.2 ATR(H4)');
  assert.ok(Math.abs((near!.level - near!.tp) - 2 * (near!.sl - near!.level)) < 1e-6, 'Pure 1:2 TP/SL');
  assert.equal(xsCandidate(mk(10.0, false)), null, 'SL > 4.29% is rejected');
  assert.equal(xsCandidate(mk(1.0, false)), null, 'SL < 1.5% is rejected');
  const h4Brk = mk(2.0, true);
  const brk = xsRecentBreakdown(h4Brk);
  assert.ok(brk && brk.level === 98.0, 'strong red candle closing below the 6-candle low is a direct signal');
  // SQZ-A: 20-day high, ATR and average volume from H1, the breakout level from 15-minute candles
  const h1Sqz: K7[] = Array.from({ length: 490 }, (_, i) => [i * H, 100.0, i === 100 ? 104.0 : i === 2 ? 120.0 : 100.6, 99.4, 100.5, 1_000_000, 580_000] as K7);
  const base = sqzBase('SOLUSDT', h1Sqz)!;
  assert.equal(base.hh20, 104.0, '20-day high = the last 480 hours only');
  assert.equal(base.qv168, 1_000_000);
  assert.equal(sqzBase('NEWUSDT', h1Sqz.slice(-400))!.hh20, null, 'a coin younger than 20 days has no 20-day high');
  assert.equal(sqzBase('NEWUSDT', h1Sqz.slice(-100)), null);
  const Q = 900_000;   // 30 candles: the high of the 6 hours before the next window is 101.0, an older 103.0 is out of range, 102.0 is inside the window
  const m15: K7[] = Array.from({ length: 30 }, (_, i) => [i * Q, 100.0, i === 10 ? 101.0 : i === 1 ? 103.0 : i === 28 ? 102.0 : 100.6, 99.4, 100.5, 500_000, 290_000] as K7);
  const sqz = sqzCandidate(m15, base);
  assert.ok(sqz && sqz.stage === 'sqz' && sqz.level === 101.0, 'level = high of the 6 hours before the window');
  assert.ok(Math.abs((sqz!.tp - sqz!.level) - 2 * (sqz!.level - sqz!.sl)) < 1e-6, 'SQZ-A Pure 1:2 TP/SL');
  assert.ok(Math.abs((sqz!.level - sqz!.sl) - 2 * base.atr) < 1e-9, 'SL = 2 ATR(H1)');
  assert.ok(Math.abs(sqz!.vs1 - 2) < 1e-9 && Math.abs(sqz!.tbr1! - 0.58) < 1e-9, 'volume and taker share of the last 60 minutes');
  assert.ok(Math.abs(sqz!.br1! - (100.5 - 100.0) / (102.0 - 99.4)) < 1e-9, 'body/range of the last 60 minutes');
  assert.deepEqual(sqz!.win, { o: 100.0, hi: 102.0, lo: 99.4, qv: 1_500_000, tb: 870_000 }, 'first 45 minutes of the next window');
  assert.equal(sqzCandidate([...m15.slice(0, 20), ...m15.slice(21)], base), null, 'a gap in the candles gives nothing');
  assert.equal(quantile([4, 1, 3, 2], 0.25), 1.75);
  assert.equal(quantile([4, 1, 3, 2], 0.5), 2.5);
  // SuperTrend+: steady rise -> up, steady fall -> down
  const trend = (dir: number): K[] => Array.from({ length: 300 }, (_, i) => { const c = 100 + dir * i * 0.5; return [i * H4, c - dir * 0.2, c + 0.6, c - 0.6, c, 1] as K; });
  assert.equal(supertrendPlus(trend(1)), 1);
  assert.equal(supertrendPlus(trend(-1)), -1);
});

test('crypto strategy eras: active PAIR A is isolated from archived Alt Sell era', async () => {
  const { CRYPTO_ACTIVE, CRYPTO_ARCHIVES, inCryptoEra, flowInEra } = await import('../src/lib/core/markets');
  const altSell = CRYPTO_ARCHIVES.find((a) => a.id === 'alt-sell');
  assert.ok(altSell && altSell.name === 'Alt Sell', 'Alt Sell archive exists');
  const before = Date.UTC(2026, 11, 7, 12, 0), after = Date.UTC(2026, 11, 8, 12, 0);
  // Active PAIR A includes xs & xb only (never old strategies)
  assert.equal(inCryptoEra({ strategy: 'xs', openedAt: after }, CRYPTO_ACTIVE), true);
  assert.equal(inCryptoEra({ strategy: 'xb', openedAt: after }, CRYPTO_ACTIVE), true);
  assert.equal(inCryptoEra({ strategy: 'a2', openedAt: before }, CRYPTO_ACTIVE), false);
  assert.equal(inCryptoEra({ strategy: 'snr', openedAt: before }, CRYPTO_ACTIVE), false);
  // Alt Sell archive includes all previous crypto strategies (and never PAIR A)
  for (const k of ['iv', 'sq', 'bh', 'a2', 'v2s', 'v2b', 'snr', 'btc', 'alt', 'mb', 'lst', 'z7', 'bz']) {
    assert.equal(inCryptoEra({ strategy: k, openedAt: before }, altSell!), true, `Alt Sell includes ${k}`);
  }
  assert.equal(inCryptoEra({ strategy: 'xs', openedAt: after }, altSell!), false);
  assert.equal(inCryptoEra({ strategy: 'xb', openedAt: after }, altSell!), false);
  // Manual 'lain' trades and cashflows split cleanly by era boundary
  assert.equal(inCryptoEra({ strategy: 'lain', openedAt: before }, altSell!), true);
  assert.equal(inCryptoEra({ strategy: 'lain', openedAt: before }, CRYPTO_ACTIVE), false);
  assert.equal(inCryptoEra({ strategy: 'lain', openedAt: after }, CRYPTO_ACTIVE), true);
  assert.equal(flowInEra(before, altSell!), true);
  assert.equal(flowInEra(before, CRYPTO_ACTIVE), false);
  assert.equal(flowInEra(after, CRYPTO_ACTIVE), true);
});

test('radar gauge: P12S Direct & SQZ-A respect level breakout and dual funding fail-closed gate', async () => {
  const { radarGauge } = await import('../src/lib/core/radar-gauge');
  // P12S Direct: approaching -> yellow (0.55), broken + funding ok -> green (1.0), funding fail -> red (0.25)
  assert.equal(radarGauge({ strat: 'xs', stage: 'near', dist: 0.7, fundOk: true }).tone, 'far');
  assert.equal(radarGauge({ strat: 'xs', stage: 'near', dist: 0.2, fundOk: true }).tone, 'near');
  assert.equal(radarGauge({ strat: 'xs', stage: 'near', dist: -0.05, fundOk: true }).tone, 'go');
  assert.equal(radarGauge({ strat: 'xs', stage: 'near', dist: -0.05, fundOk: true }).fill, 1);
  assert.equal(radarGauge({ strat: 'xs', stage: 'near', dist: -0.05, fundOk: false }).tone, 'far');

  // SQZ-A Direct BUY: broken 24h high + funding <= 0 -> green (1.0), funding positive -> red (0.25)
  assert.equal(radarGauge({ strat: 'xb', stage: 'sqz', dist: -0.1, fundOk: true }).tone, 'go');
  assert.equal(radarGauge({ strat: 'xb', stage: 'sqz', dist: -0.1, fundOk: true }).fill, 1);
  assert.equal(radarGauge({ strat: 'xb', stage: 'sqz', dist: -0.1, fundOk: false }).tone, 'far');
  assert.equal(radarGauge({ strat: 'xb', stage: 'sqz', dist: 0.2, fundOk: true }).tone, 'near');
  assert.equal(radarGauge({ strat: 'xb', stage: 'sqz', dist: 0.2, fundOk: true }).fill, 0.75);
  assert.equal(radarGauge({ strat: 'xb', stage: 'sqz', dist: 0.8, fundOk: true }).tone, 'far');
  assert.equal(radarGauge({ strat: 'xb', stage: 'sqz', dist: 0.8, fundOk: true }).fill, 0.25);

  // L8 legacy: red while incomplete, yellow when ready, green when ready + above high
  assert.equal(radarGauge({ strat: 'l8', stage: 'l8_gate', dist: -0.2 }).tone, 'far');
  assert.equal(radarGauge({ strat: 'l8', stage: 'l8_ready', dist: 0.5 }).tone, 'near');
  assert.equal(radarGauge({ strat: 'l8', stage: 'l8_ready', dist: 0.2 }).fill, 0.75);
  assert.equal(radarGauge({ strat: 'l8', stage: 'l8_ready', dist: -0.01 }).tone, 'go');
});

test('radar live distance: same formula as /api/radar for each strategy and stage', async () => {
  const { radarDist } = await import('../src/lib/core/radar-gauge');
  assert.equal(radarDist({ strat: 'xs', stage: 'near', level: 100, trigger: 100, atr: 2 }, 99), -0.5);
  assert.equal(radarDist({ strat: 'xs', stage: 'rtx', level: 100, trigger: 98, atr: 2 }, 99), 0.5);
  assert.equal(radarDist({ strat: 'xs', stage: 'wait_green', level: 100, trigger: 100, atr: 2 }, 110), 0.25);
  assert.equal(radarDist({ strat: 'xb', level: 98, trigger: 102, atr: 2 }, 101), 0.5);
  assert.equal(radarDist({ strat: 'l8', level: 1, trigger: 1, atr: 0 }, 1), null);
  assert.equal(radarDist({ strat: 'l8', level: 1, trigger: 1, atr: 1 }, null), null);
});

test('radar OB: distance to the whole OB candle in SL units; yellow 50% very close, green 100% inside (owner 12 Dec 2026)', async () => {
  const { radarDist, radarGauge, radarShow } = await import('../src/lib/core/radar-gauge');
  // box = OB candle high / low (zh / zl); without it the body zone (zt / zb)
  assert.equal(radarDist({ strat: 'ob', side: 'SELL', level: 100, trigger: 100, atr: 2, zh: 101, zl: 99 }, 98), 0.5);
  assert.equal(radarDist({ strat: 'ob', side: 'BUY', level: 100, trigger: 100, atr: 2, zh: 101, zl: 99 }, 102), 0.5);
  assert.equal(radarDist({ strat: 'ob', side: 'SELL', level: 100, trigger: 100, atr: 2, zt: 100.5, zb: 99.5 }, 98.5), 0.5);
  assert.equal(radarDist({ strat: 'ob', side: 'SELL', level: 100, trigger: 100, atr: 2, zh: 101, zl: 99 }, 99.5), -0.25);
  assert.equal(radarGauge({ strat: 'ob', stage: 'ob_limit', dist: 0.3 }).tone, 'near');
  assert.equal(radarGauge({ strat: 'ob', stage: 'ob_limit', dist: 0.3 }).fill, 0.5);
  assert.equal(radarGauge({ strat: 'ob', stage: 'ob_limit', dist: 0 }).tone, 'go');
  assert.equal(radarGauge({ strat: 'ob', stage: 'ob_limit', dist: -0.2 }).fill, 1);
  assert.equal(radarShow({ strat: 'ob', stage: 'ob_held', dist: 0.1 }), false);   // no order resting: never listed
  assert.equal(radarShow({ strat: 'ob', stage: 'ob_limit', dist: 0.8 }), false);  // far, even with a limit: hidden
  assert.equal(radarShow({ strat: 'ob', stage: 'ob_limit', dist: null }), false);
  assert.equal(radarShow({ strat: 'ob', stage: 'ob_limit', dist: 0.5 }), true);
  assert.equal(radarShow({ strat: 'ob', stage: 'ob_limit', dist: -0.3 }), true);
});

test('radar visibility: P12S Direct within 0.35 ATR, SQZ-A within 1.2 ATR', async () => {
  const { radarShow } = await import('../src/lib/core/radar-gauge');
  assert.equal(radarShow({ strat: 'xs', stage: 'near', dist: 0.5 }), false);
  assert.equal(radarShow({ strat: 'xs', stage: 'near', dist: null }), false);
  assert.equal(radarShow({ strat: 'xs', stage: 'near', dist: 0.25 }), true);
  assert.equal(radarShow({ strat: 'xs', stage: 'near', dist: -0.01 }), true);
  assert.equal(radarShow({ strat: 'xb', stage: 'sqz', dist: 0.5 }), true);
  assert.equal(radarShow({ strat: 'xb', stage: 'sqz', dist: 1.5 }), false);
});

test('journal: contractOf uses 1 for crypto & NAS and 100 for gold (fixes 100x R & fallback PnL bug)', async () => {
  const { cleanTrade, contractOf, journalStats } = await import('../src/lib/core/journal');
  assert.equal(contractOf('xs'), 1);
  assert.equal(contractOf('xb'), 1);
  assert.equal(contractOf('nas'), 1);
  assert.equal(contractOf('v2'), 100);
  // Crypto SELL TP 2R: entry 10, sl 11, tp 8, lot 5 coins -> risk $5, profit $10 -> avgR = +2.0 (not 0.02!)
  const cryptoT = cleanTrade({ strategy: 'xs', side: 'SELL', entry: 10, sl: 11, tp: 8, lot: 5, openedAt: T0, closedAt: T0 + H, result: 'tp' }, 'c1');
  assert.equal(typeof cryptoT, 'object');
  if (typeof cryptoT === 'object') {
    assert.equal(cryptoT.pnl, 10);
    const st = journalStats([cryptoT], 'xs');
    assert.ok(st.avgR != null && Math.abs(st.avgR - 2.0) < 1e-9);
  }
  // NAS BUY TP 2R: entry 20000, sl 19950, tp 20100, lot 0.1 -> risk $5, profit $10 -> avgR = +2.0
  const nasT = cleanTrade({ strategy: 'nas', side: 'BUY', entry: 20000, sl: 19950, tp: 20100, lot: 0.1, openedAt: T0, closedAt: T0 + H, result: 'tp' }, 'n1');
  assert.equal(typeof nasT, 'object');
  if (typeof nasT === 'object') {
    assert.equal(nasT.pnl, 10);
    const st = journalStats([nasT], 'nas');
    assert.ok(st.avgR != null && Math.abs(st.avgR - 2.0) < 1e-9);
  }
  // Gold BUY with explicit net PnL: entry 2500, sl 2490, tp 2520, lot 0.01 -> risk $10, pnl $20 -> avgR = +2.0
  const goldT = cleanTrade({ strategy: 'v2', side: 'BUY', entry: 2500, sl: 2490, tp: 2520, lot: 0.01, openedAt: T0, closedAt: T0 + H, result: 'tp', pnl: 20 }, 'g1');
  assert.equal(typeof goldT, 'object');
  if (typeof goldT === 'object') {
    const st = journalStats([goldT], 'v2');
    assert.ok(st.avgR != null && Math.abs(st.avgR - 2.0) < 1e-9);
  }
});

test('radar gates: one copy of every hold rule of the pair (bot 2026.12.25.2), closed when a number is missing', async () => {
  const { xsHeld, xbHeld, sqzRoom } = await import('../src/lib/core/radar-gauge');
  const m = { btcDrop: -0.049, btcDistEma50: -0.001, btcDistEma20: 0.001, topOn: true, top: 1.15, median: 0.069, spread: 0.045 };
  assert.equal(xsHeld(m, true), undefined);
  assert.match(xsHeld({ ...m, btcDrop: -0.051 }, true)!, /24 jam/);
  assert.match(xsHeld({ ...m, btcDistEma50: 0 }, true)!, /EMA50/);
  assert.match(xsHeld({ ...m, spread: 0.0449 }, true)!, /terlalu tenang/);
  assert.match(xsHeld({ ...m, spread: null }, true)!, /belum terbaca/);
  assert.match(xsHeld({ ...m, top: 1.14 }, true)!, /top trader/);
  assert.equal(xsHeld({ ...m, top: 1.0, topOn: false }, true), undefined);
  assert.match(xsHeld(m, false)!, /funding/);
  assert.equal(xsHeld(m, true, 2.5), undefined);                                       // big accounts of the coin: 2.5 long for every short is enough
  assert.match(xsHeld(m, true, 2.49)!, /trader besar koin ini 2,49/);
  assert.match(xsHeld(m, true, null)!, /trader besar koin ini belum terbaca/);
  assert.match(xsHeld(m, true, 2.499)!, /2,49 /);                                     // never rounded up to the limit
  assert.match(xsHeld({ ...m, top: null }, true)!, /top trader BTC belum terbaca/);   // unreadable = the bot does not SELL
  const near = { level: 98.5, hh20: 100, ls: null }, far = { level: 90, hh20: 100, ls: 0.61 };
  assert.equal(xbHeld(m, near, 97, true), undefined);                                  // entry can only be at or above the level
  assert.match(xbHeld(m, far, 89, true)!, /20 hari/);
  assert.equal(xbHeld(m, { ...far, ls: 0.6 }, 89, true), undefined);                   // the crowd is short
  assert.equal(xbHeld(m, far, 98.1, true), undefined);                                 // the live price itself is near the 20-day high
  assert.match(xbHeld(m, { level: 90, hh20: null, ls: null }, 91, true)!, /riwayat/);
  assert.match(xbHeld({ ...m, btcDistEma20: 0 }, near, 97, true)!, /EMA20/);
  assert.match(xbHeld({ ...m, median: 0.07 }, near, 97, true)!, /terlalu tinggi/);
  assert.match(xbHeld({ ...m, median: null }, near, 97, true)!, /belum terbaca/);
  assert.equal(xbHeld({ ...m, spread: 0.0799 }, near, 97, true), undefined);
  assert.match(xbHeld({ ...m, spread: 0.08 }, near, 97, true)!, /terlalu liar .*8,0%, perlu < 8%/);
  assert.match(xbHeld({ ...m, spread: null }, near, 97, true)!, /belum terbaca/);
  assert.match(xbHeld(m, near, 97, false)!, /funding/);
  assert.equal(sqzRoom({ level: 98, hh20: 100 }, null).ok, false);                     // exactly 2% under is not enough, like the bot
});

test('radar gauge: held regime/shield flag forces red far state even when dist <= 0', async () => {
  const { radarGauge, compareRadar } = await import('../src/lib/core/radar-gauge');
  const g1 = radarGauge({ strat: 'xs', stage: 'near', dist: -0.2, fundOk: true, held: 'Ditahan: BTC H1 di atas EMA50' });
  assert.equal(g1.tone, 'far');
  assert.equal(g1.label, 'Ditahan: BTC H1 di atas EMA50');
  const g2 = radarGauge({ strat: 'xb', stage: 'sqz', dist: -0.1, fundOk: true, held: 'Ditahan: BTC H1 di bawah EMA20' });
  assert.equal(g2.tone, 'far');
  assert.equal(g2.label, 'Ditahan: BTC H1 di bawah EMA20');

  // P12S Body H4 gate + shared compareRadar ordering (identical on Kantor & Trade)
  const weak = { strat: 'xs' as const, stage: 'near' as const, dist: -0.2, fundOk: true, bodyAtr: 0.44, br4: 0.72 };
  const strong = { strat: 'xs' as const, stage: 'near' as const, dist: -0.2, fundOk: true, bodyAtr: 1.34, br4: 0.68 };
  const held = { strat: 'xs' as const, stage: 'near' as const, dist: -0.3, fundOk: true, bodyAtr: 1.5, br4: 0.8, held: 'Cooldown aktif' };
  assert.equal(radarGauge(weak).tone, 'near');
  assert.equal(radarGauge(strong).tone, 'go');
  assert.equal(radarGauge(held).tone, 'far');
  const sorted = [held, weak, strong].sort(compareRadar);
  assert.equal(sorted[0], strong);
  assert.equal(sorted[1], weak);
  assert.equal(sorted[2], held);
});
