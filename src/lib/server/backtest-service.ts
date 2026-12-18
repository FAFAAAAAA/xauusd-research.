import { BROKER } from '../core/broker';
import type { Db } from './db';
import { HttpError } from './db';
import * as repo from './repo';
import { loadNewsWindow, snapshotAt, summarizeNews } from './news-service';
import { getAdapter } from '../core/strategy/registry';
import { runStrategyGuarded, type NewsSnapshot } from '../core/strategy/adapter';
import { simulateTrade, fillPrice, type CostConfig } from '../core/tradesim';
import { sessionOf } from '../core/time';
import { TIMEFRAME_MS, type Candle, type Timeframe } from '../core/types';
import { instrumentCosts, usdPerPoint } from '../core/instruments';
import { datasets, fileProvider, parseFileSource } from './market-files';

const DAY = 86_400_000;
export const MAX_RANGE_DAYS = 370;
const M15_WINDOW = 500;
const HTF_WINDOW = 400;
const WARMUP_M15 = 500;          // M15 candles before `from` used only as history
const HTF_WARMUP_DAYS = 120;     // H4/H1 history before `from` (pivots/trend need it)
const EXIT_TAIL_DAYS = 21;       // candles after `to` used only to resolve open trades
const MAX_ENTRY_GAP_MS = 60 * 60_000; // signal close → next open further apart (weekend) → skip, the setup is stale

// A strategy may report a zone whose edges come from two timeframes (e.g. H4 bottom above H1 top) or NaN — store it ordered and finite.
const fin = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const zoneLo = (z?: { low: number; high: number } | null) => { const a = fin(z?.low), b = fin(z?.high); return a == null || b == null ? a ?? b : Math.min(a, b); };
const zoneHi = (z?: { low: number; high: number } | null) => { const a = fin(z?.low), b = fin(z?.high); return a == null || b == null ? b ?? a : Math.max(a, b); };

export const BACKTEST_DEFAULT_COSTS: CostConfig = {
  spread: BROKER.spread, slippage: BROKER.slippage, commissionPerUnit: BROKER.commissionPerLot, ambiguityPolicy: 'worst', contractSize: 100,   // owner's Exness Raw Spread account (2 Nov 2026); swap comes from the form
};

export interface BacktestInput {
  sourceId: string; from: number; to: number; strategyVersionId?: string | null;
  rrList?: number[]; costs?: Partial<CostConfig>; size?: number; name?: string | null;
  /** Strategy switches (e.g. breakout parts, allowSell). */
  params?: Record<string, unknown>;
  /** Fixed dollar risk per trade (entry→SL). When set, the lot is computed per trade; `size` is ignored. */
  riskUsd?: number | null;
  /** Starting capital the owner entered (display only: % growth on the results page; does not change the simulation). */
  capital?: number | null;
  /** SL → entry: 'strategy' (default) = the strategy's own rule; 'on' = after +1R for every trade; 'off' = never. */
  breakeven?: 'strategy' | 'on' | 'off';
  /** true = simulate without spread, slippage, commission and swap. */
  noCosts?: boolean;
}

const EMPTY_NEWS: NewsSnapshot = { archiveAvailable: false, items: [], upcoming: [] };

/**
 * Historical backtest of an M15 strategy that reads H1/H4.
 * Walks M15 candles in time order; at each candle CLOSE the strategy only sees closed M15/H1/H4 candles.
 * A SETUP_CONFIRMED event opens one trade per RR at the NEXT M15 open. One backtest session per RR.
 */
export async function runBacktest(db: Db, v: BacktestInput) {
  if (!(v.to > v.from)) throw new HttpError(422, 'Tanggal selesai harus setelah tanggal mulai');
  if (v.to - v.from > MAX_RANGE_DAYS * DAY) throw new HttpError(422, `Maksimal ${MAX_RANGE_DAYS} hari per run — jalankan per tahun`);
  const rrList = (v.rrList?.length ? v.rrList : [1, 2, 3]).filter((x) => x > 0 && x <= 20).slice(0, 5);
  const size = v.size && v.size > 0 ? v.size : 0.01;
  const riskUsd = v.riskUsd && v.riskUsd > 0 ? v.riskUsd : null;

  await repo.ensureBuiltinStrategies(db);
  const source = (await repo.listSources(db)).find((s) => s.id === v.sourceId);
  if (!source) throw new HttpError(404, 'Sumber data tidak ditemukan');
  // Price data: a bundled file dataset (any symbol, base M15 or M30) or candles stored in the database (XAUUSD M15).
  const file = parseFileSource(source.broker_symbol);
  const symbol = file?.symbol ?? 'XAUUSD';
  const fp = file ? fileProvider(file.symbol, file.tf) : null;
  const P = {
    has: (t: Timeframe) => (fp ? Promise.resolve(fp.has(t)) : repo.hasCandles(db, v.sourceId, t)),
    upTo: (t: Timeframe, at: number, limit: number) => (fp ? Promise.resolve(fp.upTo(t, at, limit)) : repo.candlesUpTo(db, v.sourceId, t, at, limit)),
    between: (t: Timeframe, a: number, b: number) => (fp ? Promise.resolve(fp.between(t, a, b)) : repo.candlesBetween(db, v.sourceId, t, a, b)),
  };
  // Costs: XAUUSD keeps the editable website defaults; other instruments use their own estimates (only the TP/SL-ambiguity rule is editable).
  // 3 Nov 2026: the form's costs are the owner's gold (Exness) costs → used for XAUUSD only; other pairs use their own
  // spread/slippage/commission estimates (instruments.ts) and no swap, keeping only the TP/SL-ambiguity choice.
  const pairCosts = symbol.toUpperCase() === 'XAUUSD' ? (v.costs ?? {})
    : { ...instrumentCosts(symbol), swapLong: 0, swapShort: 0, ...(v.costs?.ambiguityPolicy ? { ambiguityPolicy: v.costs.ambiguityPolicy } : {}) };
  const costs: CostConfig = { ...BACKTEST_DEFAULT_COSTS, contractSize: instrumentCosts(symbol).contractSize, ...pairCosts,
    ...(v.noCosts ? { spread: 0, slippage: 0, commissionPerUnit: 0, commissionPct: 0, swapLong: 0, swapShort: 0, swapLongPct: 0, swapShortPct: 0 } : {}) };
  const beMode = v.breakeven === 'on' || v.breakeven === 'off' ? v.breakeven : 'strategy';
  const sv = v.strategyVersionId ? await repo.getStrategyVersion(db, v.strategyVersionId) : await repo.defaultStrategyVersion(db);
  const adapter = getAdapter(sv?.adapter_key);
  if (!sv || !adapter.configured) throw new HttpError(422, 'Strategi belum dikonfigurasi');
  const tf: Timeframe = file?.tf ?? 'M15';
  // custom strategies keep their rules in the database; they are passed to the adapter as params.definition
  let runParams: Record<string, unknown> = v.params ?? {};
  if (adapter.key === 'custom_v1') {
    const definition = await repo.strategyDefinition(db, sv.id);
    if (!definition) throw new HttpError(422, 'Definisi strategi tidak ditemukan');
    runParams = { definition };
  }
  const htfList = adapter.requiredTimeframes ?? [];
  for (const t of [tf, ...htfList]) {
    if (!(await P.has(t))) {
      throw new HttpError(422, file ? `Strategi ini butuh data ${t}, tidak bisa dibentuk dari data ${file.tf}.` : `Data ${t} belum ada untuk sumber ini. Impor M15 lalu buka Atur → Data harga → tekan "Bentuk H1, H4 & D1".`);
    }
  }

  const tfMs = TIMEFRAME_MS[tf];
  const history = await P.upTo(tf, v.from - 1, WARMUP_M15);
  const body = await P.between(tf, v.from, v.to + EXIT_TAIL_DAYS * DAY);
  const m15 = history.concat(body);
  const firstIdx = history.length;
  const signalEnd = v.to; // only candles with open_time < to may produce signals
  if (!body.length || body[0].time >= signalEnd) throw new HttpError(422, `Tidak ada candle ${tf} pada rentang ini`);

  const htf: Partial<Record<Timeframe, Candle[]>> = {};
  for (const t of htfList) {
    // enough closed history for the strategy's window (weekends ≈ ×1.5), at least HTF_WARMUP_DAYS
    const days = Math.max(HTF_WARMUP_DAYS, Math.ceil(((adapter.htfWindow?.[t] ?? HTF_WINDOW) * TIMEFRAME_MS[t] * 1.5) / DAY));
    htf[t] = await P.between(t, v.from - days * DAY, v.to);
  }
  // reference instrument (BTC for ALTS / BIGB): its own closed candles, aligned on the same clock as the traded coin
  const refDef = adapter.ref;
  const refArr: Partial<Record<Timeframe, Candle[]>> = {};
  if (refDef) {
    const ds = datasets().filter((d) => d.symbol === refDef.symbol);
    const base = ds.find((d) => d.tf === 'M30') ?? ds[0];
    if (!base) throw new HttpError(422, `Strategi ini butuh data ${refDef.symbol} di folder data/market.`);
    const rp = refDef.symbol === symbol && fp ? fp : fileProvider(refDef.symbol, base.tf);
    for (const t of refDef.timeframes) {
      const days = Math.max(HTF_WARMUP_DAYS, Math.ceil(((refDef.window?.[t] ?? HTF_WINDOW) * TIMEFRAME_MS[t] * 1.5) / DAY));
      refArr[t] = rp.between(t, v.from - days * DAY, v.to);
    }
  }
  const refPtr: Partial<Record<Timeframe, number>> = {}, refView: Partial<Record<Timeframe, readonly Candle[]>> = {};
  for (const t of refDef?.timeframes ?? []) refPtr[t] = 0;
  const ptr: Partial<Record<Timeframe, number>> = {};
  const view: Partial<Record<Timeframe, readonly Candle[]>> = {};   // reused until a new HTF candle closes (fast on M1/M5 bases)
  for (const t of htfList) ptr[t] = 0;

  const instrumentId = await repo.getInstrumentId(db, symbol);
  const label = `${sv.strategy_key} ${sv.version}`;
  const isTest = source.is_test || adapter.testOnly;
  const news = await loadNewsWindow(db, v.from, v.to);

  // ---- 1. walk candles, collect signals (pure; nothing persisted yet)
  const state: Record<string, unknown> = {};
  const signals: Array<{ i: number; now: number; ev: ReturnType<typeof runStrategyGuarded>['events'][number] }> = [];
  let nearCount = 0, violations = 0;
  for (let i = firstIdx; i < m15.length && m15[i].time < signalEnd; i++) {
    const now = m15[i].time + tfMs;
    const ctxHtf: Partial<Record<Timeframe, readonly Candle[]>> = {};
    for (const t of htfList) {
      const arr = htf[t]!;
      let p = ptr[t]!;
      while (p < arr.length && arr[p].time + TIMEFRAME_MS[t] <= now) p++; // closed HTF candles only
      if (p !== ptr[t] || !view[t]) view[t] = arr.slice(Math.max(0, p - (adapter.htfWindow?.[t] ?? HTF_WINDOW)), p);
      ptr[t] = p;
      ctxHtf[t] = view[t];
    }
    const ctxRef: Partial<Record<Timeframe, readonly Candle[]>> = {};
    for (const t of refDef?.timeframes ?? []) {
      const arr = refArr[t]!;
      let p = refPtr[t]!;
      while (p < arr.length && arr[p].time + TIMEFRAME_MS[t] <= now) p++;
      if (p !== refPtr[t] || !refView[t]) refView[t] = arr.slice(Math.max(0, p - (refDef?.window?.[t] ?? HTF_WINDOW)), p);
      refPtr[t] = p;
      ctxRef[t] = refView[t];
    }
    const window = m15.slice(Math.max(0, i + 1 - M15_WINDOW), i + 1);
    if (window.length < adapter.warmupCandles) continue;
    const res = runStrategyGuarded(adapter, {
      mode: 'BACKTEST', symbol, timeframe: tf, candles: window, now, zones: [], news: EMPTY_NEWS,
      htf: ctxHtf, ref: refDef ? ctxRef : undefined, params: runParams, state,
    });
    violations += res.violations.length;
    for (const ev of res.events) {
      if (ev.type === 'SNR_NEAR') nearCount++;
      if (ev.type === 'SETUP_CONFIRMED') signals.push({ i, now, ev });
    }
  }

  // ---- 2. sessions (one per RR), linked by run_id so the UI can group them
  const runId = globalThis.crypto.randomUUID();
  const sessions: Array<{ rr: number; id: string }> = [];
  for (const rr of rrList) {
    const id = await repo.createBacktestSession(db, {
      name: v.name?.trim() || `${symbol} ${tf} ${new Date(v.from).toISOString().slice(0, 10)} → ${new Date(v.to).toISOString().slice(0, 10)} RR 1:${rr}`,
      strategyVersionId: sv.id, sourceId: v.sourceId, instrumentId, timeframe: tf, profile: 'snr_trend_momentum',
      costConfig: { run_id: runId, strategy_params: v.params ?? {}, symbol, data_tf: tf, ...costs, ...(riskUsd ? { risk_usd: riskUsd, lot: 'dihitung per trade dari jarak SL' } : { size }), ...(v.capital && v.capital > 0 ? { capital: v.capital } : {}), rr, entry: `open ${tf} berikutnya`, max_entry_gap_minutes: MAX_ENTRY_GAP_MS / 60_000,
        ...(beMode !== 'strategy' ? { breakeven_mode: beMode } : {}), ...(v.noCosts ? { no_costs: true } : {}) },
      isTest, notes: `Mesin backtest website. Strategi ${label}. RR 1:${rr}.`,
    });
    sessions.push({ rr, id });
  }

  // ---- 3. persist events (one row per RR session so each session is self-contained)
  const completedIds = new Set<string>();
  const summary: Array<{ rr: number; backtestSessionId: string; trades: number; skipped: Record<string, number> }> = [];
  try {
  const eventRows: repo.NewEvent[] = [];
  const meta = signals.map((s) => {
    const snap = snapshotAt(news, s.now);
    const sum = summarizeNews(snap);
    const side = (s.ev.details?.side as 'long' | 'short') ?? 'long';
    const sent = snap.items.find((x) => x.sentiment && x.sentiment.label !== 'Unknown')?.sentiment?.label ?? null;
    const highNews = snap.items.some((x) => x.kind === 'economic' && x.impact === 'high') || snap.upcoming.some((u) => u.impact === 'high');
    return {
      ...s, side, sum,
      newsConfirmed: snap.archiveAvailable ? highNews : null,
      sentimentConfirmed: !snap.archiveAvailable || !sent || sent === 'Neutral' ? null : (sent === 'Bullish') === (side === 'long'),
      newsItems: snap.items.length,
    };
  });
  for (const ses of sessions) {
    for (const m of meta) {
      const uid = `${m.ev.type}:${m.ev.candleTime}:${m.ev.details?.slot ?? `${m.ev.zone?.low}-${m.ev.zone?.high}`}`;
      eventRows.push({
        mode: 'BACKTEST', eventUid: uid, dedupeKey: `btrun:${ses.id}:${uid}`, instrumentId, timeframe: tf, eventType: m.ev.type,
        eventTime: m.now, price: m.ev.price, zoneLow: zoneLo(m.ev.zone), zoneHigh: zoneHi(m.ev.zone), zoneKind: m.ev.zone?.kind ?? null,
        zoneId: null, strategyVersionId: sv.id, strategyLabel: label, source: 'replay_engine', replaySessionId: null, runNumber: null,
        confirmations: { trend: m.ev.confirmations?.trend ?? '-', momentum: 'tidak dipakai (v0.1)', news: m.sum.news, sentiment: m.sum.sentiment },
        payload: { status: m.ev.status ?? null, details: m.ev.details ?? {}, candle_open_time: m.ev.candleTime, rr: ses.rr },
        isTest, backtestSessionId: ses.id,
      });
    }
  }
  // File datasets (multi-pair runs) skip the per-signal event rows to keep the free database small; trades keep their setup reason.
  const eventIds = file ? new Map<string, string>() : await repo.insertEventsBulk(db, eventRows);

  // ---- 4. simulate trades
  for (const ses of sessions) {
    const trades: repo.TradeInsert[] = [];
    const skipped: Record<string, number> = { posisi_masih_terbuka: 0, gap_weekend: 0, sl_tidak_valid: 0, tanpa_candle_berikut: 0 };
    // one open position per slot (SNR: a single slot; breakout: one BUY + one SELL per part); value = exit candle time
    const busy = new Map<string, number>();
    for (const m of meta) {
      const entryIdx = m.i + 1;
      const entryBar = m15[entryIdx];
      if (!entryBar) { skipped.tanpa_candle_berikut++; continue; }
      const slot = String(m.ev.details?.slot ?? 'all');
      if (entryBar.time <= (busy.get(slot) ?? -Infinity)) { skipped.posisi_masih_terbuka++; continue; }
      if (entryBar.time - m.now > MAX_ENTRY_GAP_MS) { skipped.gap_weekend++; continue; }
      const sl = Number(m.ev.details?.stop_loss);
      const entry = fillPrice(m.side, entryBar.open, costs);
      const risk = m.side === 'long' ? entry - sl : sl - entry;
      if (!Number.isFinite(sl) || risk <= 0) { skipped.sl_tidak_valid++; continue; }
      const tp = m.side === 'long' ? entry + ses.rr * risk : entry - ses.rr * risk;
      // Fixed $ risk: lot so that (entry fill → SL) × lot × contract = riskUsd. Not rounded to broker lot steps.
      // Quote-currency P&L of USD-base pairs (USDJPY, USDCHF, USDCAD) is converted at the entry price.
      const cs = usdPerPoint(symbol, costs.contractSize, entry);
      const lot = riskUsd ? Math.round((riskUsd / (risk * cs)) * 1e6) / 1e6 : size;
      if (!(lot > 0)) { skipped.sl_tidak_valid++; continue; }
      const maxBars = Number(m.ev.details?.max_bars) || undefined; // strategy time exit (e.g. Pine maxHoldBars)
      const ruleBe = Number(m.ev.details?.breakeven_r) || undefined;   // strategy rule: SL → entry after +beR (v2 volbreak-v5)
      const beR = beMode === 'off' ? undefined : beMode === 'on' ? ruleBe ?? 1 : ruleBe;   // owner's override from the form
      const r = simulateTrade(m15, { side: m.side, entryBarIndex: entryIdx, stopLoss: sl, takeProfit: tp, size: lot, maxBarsInTrade: maxBars, breakevenR: beR }, { ...costs, contractSize: cs });
      busy.set(slot, r.exitTime ?? Infinity);
      const uid = `${m.ev.type}:${m.ev.candleTime}:${m.ev.details?.slot ?? `${m.ev.zone?.low}-${m.ev.zone?.high}`}`;
      trades.push({
        backtest_session_id: ses.id, strategy_version_id: sv.id, entry_event_id: eventIds.get(`btrun:${ses.id}:${uid}`) ?? null,
        origin: 'engine', side: m.side, timeframe: tf, entry_time: r.entryTime, entry_price: r.entryPrice, stop_loss: sl, take_profit: tp,
        exit_time: r.exitTime, exit_price: r.exitPrice, exit_reason: r.exitReason, pnl: r.pnl, pnl_r: r.pnlR, planned_rr: ses.rr,
        session_label: sessionOf(r.entryTime), news_confirmed: m.newsConfirmed, sentiment_confirmed: m.sentimentConfirmed,
        zone_outcome: r.exitReason === 'tp' ? 'respect' : r.exitReason === 'sl' ? 'breakout' : 'unknown',
        setup_reason: { lot, risk_usd: Number((risk * lot * cs).toFixed(2)), symbol, signal_close: new Date(m.now).toISOString(), status: m.ev.status, trend: m.ev.confirmations?.trend, zone: m.ev.zone, details: m.ev.details, news: m.sum.news, sentiment: m.sum.sentiment },
        costs: r.costs, is_test: isTest,
      });
    }
    await repo.insertTradesBulk(db, trades);
    await repo.finishBacktestSession(db, ses.id, { periodStart: v.from, periodEnd: v.to, status: 'completed' });
    completedIds.add(ses.id);
    summary.push({ rr: ses.rr, backtestSessionId: ses.id, trades: trades.length, skipped });
  }
  } catch (e) {
    for (const ses of sessions) {
      if (!completedIds.has(ses.id)) {
        await repo.finishBacktestSession(db, ses.id, { periodStart: v.from, periodEnd: v.to, status: 'failed' }).catch(() => {});
      }
    }
    throw e;
  }

  return {
    strategy: label, candlesProcessed: m15.filter((c, i) => i >= firstIdx && c.time < signalEnd).length,
    setups: signals.length, nearEvents: nearCount, guardViolations: violations,
    newsArchive: news.archiveAvailable, costs, size: riskUsd ? null : size, riskUsd, sessions: summary,
    note: 'Hasil simulasi historis, bukan jaminan profit. Strategi v0.1 masih draf.',
  };
}
