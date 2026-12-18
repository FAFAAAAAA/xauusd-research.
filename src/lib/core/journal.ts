import { BROKER } from './broker';
import { swapNights } from './tradesim';
/** Live trading helpers: lot size and the owner's trade journal (manual trades, no broker connection). */

export interface LiveRisk { capital: number; riskPct: number }
export const DEFAULT_LIVE_RISK: LiveRisk = { capital: 1000, riskPct: 1 };

/** Gold: 1 lot = 100 oz, so $1 move = $100 per lot. Lot rounded DOWN to 0.01 so the risk never exceeds the plan. */
export function lotFor(riskUsd: number, entry: number, sl: number, contractSize = 100): { lot: number; risk: number; dist: number } | null {
  const dist = Math.abs(entry - sl);
  if (!(riskUsd > 0) || !(dist > 0) || !Number.isFinite(dist)) return null;
  const lot = Math.floor((riskUsd / (dist * contractSize)) * 100 + 1e-9) / 100;
  return { lot, risk: lot * dist * contractSize, dist };
}

export function readLiveRisk(v: unknown): LiveRisk {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const n = (x: unknown, d: number, max: number) => (typeof x === 'number' && Number.isFinite(x) && x > 0 && x <= max ? x : d);
  return { capital: n(o.capital, DEFAULT_LIVE_RISK.capital, 1e9), riskPct: n(o.riskPct, DEFAULT_LIVE_RISK.riskPct, 20) };
}

export type JournalSide = 'BUY' | 'SELL';
export type JournalResult = 'open' | 'tp' | 'sl' | 'be' | 'manual';
export interface JournalTrade {
  id: string; strategy: string; side: JournalSide; openedAt: number; entry: number; sl: number; tp: number; lot: number;
  closedAt: number | null; exit: number | null; result: JournalResult; pnl: number | null; note: string;
}

const STRATS = ['v1', 'v2', 'v3', 'nas', 'ibs', 'n2', 'n1', 'btc', 'alt', 'snr', 'mb', 'lst', 'z7', 'bz', 'v2s', 'v2b', 'a2', 'iv', 'sq', 'bh', 'xs', 'xb', 'l8', 'ob', 'lain'];
const CRYPTO_STRATS = new Set(['btc', 'alt', 'snr', 'mb', 'lst', 'z7', 'bz', 'v2s', 'v2b', 'a2', 'iv', 'sq', 'bh', 'xs', 'xb', 'l8', 'ob']);
const UNIT_CONTRACT_STRATS = new Set([...CRYPTO_STRATS, 'nas', 'ibs', 'n2', 'n1']);
/** Contract multiplier for P&L and planned risk: 1 for crypto (coins) & Nasdaq indices, 100 for Gold (oz/lot). */
export function contractOf(strategy: string): number {
  return UNIT_CONTRACT_STRATS.has(strategy) ? 1 : 100;
}
/** Validates one journal entry from the browser. Returns an error message or the clean trade. */
export function cleanTrade(b: Record<string, unknown>, id: string): JournalTrade | string {
  const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : typeof x === 'string' && x.trim() !== '' && Number.isFinite(Number(x)) ? Number(x) : NaN);
  const side = b.side === 'SELL' ? 'SELL' : b.side === 'BUY' ? 'BUY' : null;
  if (!side) return 'Arah harus BUY atau SELL';
  const entry = num(b.entry), sl = num(b.sl), tp = num(b.tp), lot = num(b.lot);
  if (!(entry > 0) || !(sl > 0) || !(tp > 0)) return 'Entry, SL dan TP wajib diisi';
  if (side === 'BUY' ? !(sl < entry && tp > entry) : !(sl > entry && tp < entry)) return 'SL/TP tidak cocok dengan arah';
  const strat = STRATS.includes(String(b.strategy)) ? String(b.strategy) : 'lain';
  const crypto = CRYPTO_STRATS.has(strat);   // crypto: quantity in coins (can be large)
  const contract = contractOf(strat);
  if (!(lot > 0 && lot <= (crypto ? 1e12 : 100))) return crypto ? 'Jumlah koin tidak valid' : 'Lot harus 0,01–100';
  const openedAt = num(b.openedAt);
  if (!(openedAt > 0)) return 'Waktu buka tidak valid';
  const result = (['open', 'tp', 'sl', 'be', 'manual'] as const).includes(b.result as JournalResult) ? (b.result as JournalResult) : 'open';
  let exit = num(b.exit);
  // a trailing stop (BIG, 28 Nov 2026) can win far from the reference TP: keep the real exit when one is given
  if (result === 'tp' && !(exit > 0)) exit = tp; else if (result === 'sl' && !(exit > 0)) exit = sl; else if (result === 'be' && !(exit > 0)) exit = entry;
  if (result !== 'open' && !(exit > 0)) return 'Harga keluar wajib diisi';
  const closedAt = result === 'open' ? null : (num(b.closedAt) > 0 ? num(b.closedAt) : Date.now());
  const pnlIn = num(b.pnl);
  // manual trades: gross P&L minus the broker's commission and swap (Exness Raw Spread, gold only);
  // trades reported by the EA/bot keep the broker's real net profit (pnl given)
  const fees = result === 'open' || contract !== 100 ? 0 : BROKER.commissionPerLot * lot + (side === 'BUY' ? BROKER.swapLong : BROKER.swapShort) * swapNights(openedAt, closedAt ?? openedAt) * lot;
  const pnl = result === 'open' ? null : Number.isFinite(pnlIn) ? pnlIn : Math.round(((side === 'BUY' ? exit - entry : entry - exit) * lot * contract - fees) * 100) / 100;
  return {
    id, strategy: strat, side, openedAt, entry, sl, tp, lot,
    closedAt, exit: result === 'open' ? null : exit, result, pnl, note: typeof b.note === 'string' ? b.note.slice(0, 300) : '',
  };
}

export interface JournalStats { closed: number; open: number; wins: number; losses: number; winRate: number | null; pnl: number; avgR: number | null }
/** Win = closed with profit; R uses the planned risk (entry→SL × lot × contractOf(strategy)). */
export function journalStats(trades: readonly JournalTrade[], strategy?: string): JournalStats {
  const t = strategy ? trades.filter((x) => x.strategy === strategy) : trades;
  const closed = t.filter((x) => x.result !== 'open' && x.pnl != null);
  const wins = closed.filter((x) => (x.pnl ?? 0) > 0).length, losses = closed.filter((x) => (x.pnl ?? 0) < 0).length;
  const rs = closed.map((x) => (x.pnl ?? 0) / (Math.abs(x.entry - x.sl) * x.lot * contractOf(x.strategy))).filter(Number.isFinite);
  return {
    closed: closed.length, open: t.length - closed.length, wins, losses,
    winRate: closed.length ? wins / closed.length : null, pnl: closed.reduce((a, x) => a + (x.pnl ?? 0), 0),
    avgR: rs.length ? rs.reduce((a, x) => a + x, 0) / rs.length : null,
  };
}

export interface LiveSignal { side: JournalSide; entry: number; sl: number; tp: number; /** v2: move SL to entry at this price (+1R) */ be?: number }
/** Reads side / sl / tp sent by the v1/v2 Pine indicators in the alert `extra`. Entry = alert price (bar close; real fill is the next open). */
export function liveSignalFrom(extra: Record<string, unknown> | null | undefined, price: number): LiveSignal | null {
  if (!extra) return null;
  const side = String(extra.side ?? '').toUpperCase();
  const sl = Number(extra.sl), tp = Number(extra.tp);
  if ((side !== 'BUY' && side !== 'SELL') || !(sl > 0) || !(tp > 0) || !(price > 0)) return null;
  if (side === 'BUY' ? !(sl < price && tp > price) : !(sl > price && tp < price)) return null;
  const be = Number(extra.be);
  return { side, entry: price, sl, tp, ...(be > 0 ? { be } : {}) };
}

/** Drift check (research 28 Nov 2026): sum of R of the last 20 closed live trades of a bot part vs the backtest.
 *  limit = 5th percentile of 20 trades in a row in the backtest (crypto_final, 2021–Oct 2026, the lower of rolling and bootstrap).
 *  Below the limit = live is worse than 95% of the backtest stretches: look for the cause. Report only, the bot is never paused by this. */
// 16 Dec 2026 (bot 2026.12.16.2): active PAIR A + Perisai BTC H1 EMA (P12S-HF n6 >=$30M BTC H1<EMA50 cap 8 + SQZ-A CD4 BR>=45% BTC H1>EMA20 cap 6, Pure 1:2 TP/SL, M30 154 coins Jan 2023 - Nov 2026,
// 20-trade rolling 5th pct & median R)
export const DRIFT_LIMIT: Record<string, { limit: number; median: number }> = {
  xs: { limit: -11.7, median: 8.9 }, xb: { limit: -3.0, median: 6.3 },
};
export interface DriftRow { strategy: string; n: number; sumR: number | null; limit: number; median: number; status: 'ok' | 'waspada' | 'alarm' | 'kurang' }
export function driftReport(trades: readonly JournalTrade[]): DriftRow[] {
  return Object.entries(DRIFT_LIMIT).map(([k, d]) => {
    const rs = trades.filter((x) => x.strategy === k && x.result !== 'open' && x.pnl != null).sort((a, b) => (a.closedAt ?? 0) - (b.closedAt ?? 0))
      .map((x) => (x.pnl ?? 0) / (Math.abs(x.entry - x.sl) * x.lot)).filter(Number.isFinite).slice(-20);   // crypto: lot = coins, so risk = distance × coins
    const sumR = rs.length ? rs.reduce((a, x) => a + x, 0) : null;
    const status = rs.length < 20 ? 'kurang' : (sumR as number) < d.limit ? 'alarm' : (sumR as number) < d.median ? 'waspada' : 'ok';
    return { strategy: k, n: rs.length, sumR, limit: d.limit, median: d.median, status };
  });
}
const DRIFT_NAME: Record<string, string> = { xs: 'P12S', xb: 'SQZ-A', l8: 'L8', ob: 'OB', iv: 'IFVG', sq: 'SQZ', bh: 'BIGB', a2: 'ALTS' };
export function driftText(rows: readonly DriftRow[]): string {
  const f = (x: number) => { const v = Math.round(x * 10) / 10; return `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}R`; };
  const icon = { ok: '🟢', waspada: '🟡', alarm: '🔴', kurang: '⚪' } as const;
  const lines = rows.map((r) => `${icon[r.status]} ${DRIFT_NAME[r.strategy] ?? r.strategy}: ${r.sumR == null ? 'belum ada trade' : `${f(r.sumR)} dari ${r.n} trade`}` +
    (r.status === 'kurang' ? (r.n ? ' (belum 20)' : '') : ` · backtest biasa ${f(r.median)}, batas ${f(r.limit)}`));
  const bad = rows.filter((r) => r.status === 'alarm').map((r) => DRIFT_NAME[r.strategy] ?? r.strategy);
  return [`📐 <b>Live vs backtest</b> (20 trade terakhir)`, ...lines, bad.length ? `⚠️ ${bad.join(', ')} lebih buruk dari 95% masa backtest. Cari penyebabnya; bot tidak dijeda otomatis.` : ''].filter(Boolean).join('\n');
}
