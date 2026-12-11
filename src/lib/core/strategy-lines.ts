/**
 * The bot's own trend lines for the radar chart (owner, 12 Dec 2026: "EMA sesuai strateginya"), drawn on any timeframe.
 *   P12S: EMA50 of D1 (SELL only while D1 closes below it)
 *   P12B: EMA50 of D1 and EMA200 of H1 on BTC (trigger only while BTC is above both)
 *   L8  : SuperTrend+ of H4 (ATR120 SMA x 3, flips after 2 closes; BUY only while it is up)
 * A higher-timeframe value is shown from the moment its candle closed, so the line steps like the bot sees it.
 */
import type { Candle } from './types';

export interface StratLine { color: 'ink' | 'mute' | 'up' | 'down'; width: 1 | 2; dashed?: boolean; values: Array<number | null> }
export interface StratStudy { key: string; label: string; lines: StratLine[] }

export function emaSeries(v: number[], n: number): number[] {
  const k = 2 / (n + 1), o: number[] = [];
  let e = v[0];
  for (let i = 0; i < v.length; i++) { e = i ? v[i] * k + e * (1 - k) : v[0]; o.push(e); }
  return o;
}

/** SuperTrend+ per bar (same loop as snr_bot.py supertrend_plus): the active band and the trend (1 up / -1 down, 0 = warm-up) */
export function supertrendPlusSeries(h: number[], l: number[], c: number[], per = 120, mult = 3, need = 2): { line: number[]; trend: number[] } {
  const n = c.length, line = new Array<number>(n).fill(NaN), trend = new Array<number>(n).fill(0);
  if (n < per + 1) return { line, trend };
  const tr = c.map((_, i) => (i ? Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])) : h[i] - l[i]));
  let up = NaN, dn = NaN, t = 1, cnt = 0, s = 0;
  for (let i = 0; i < per; i++) s += tr[i];
  for (let i = per - 1; i < n; i++) {
    if (i >= per) s += tr[i] - tr[i - per];
    const atr = s / per, src = (h[i] + l[i]) / 2, u = src - mult * atr, d = src + mult * atr;
    if (Number.isNaN(up)) { up = u; dn = d; continue; }
    const u1 = up, d1 = dn;
    up = c[i - 1] > u1 ? Math.max(u, u1) : u;
    dn = c[i - 1] < d1 ? Math.min(d, d1) : d;
    if ((t === 1 && c[i] < u1) || (t === -1 && c[i] > d1)) { cnt++; if (cnt >= need) { t = -t; cnt = 0; } } else cnt = 0;
    trend[i] = t; line[i] = t === 1 ? up : dn;
  }
  return { line, trend };
}

/** value of a higher-timeframe series at each chart candle: the last HTF bar closed by the chart candle's close */
function project(chart: Candle[], chartMs: number, htf: Candle[], htfMs: number, vals: number[], from: number): Array<number | null> {
  const out: Array<number | null> = [];
  let j = -1;
  for (const k of chart) {
    const end = k.time + chartMs;
    while (j + 1 < htf.length && htf[j + 1].time + htfMs <= end) j++;
    out.push(j >= from && Number.isFinite(vals[j]) ? vals[j] : null);
  }
  return out;
}

const D1 = 86_400_000, H1 = 3_600_000, H4 = 4 * H1;

export function strategyStudies(strat: 'xs' | 'xb' | 'l8', chart: Candle[], chartMs: number, htf: { d1?: Candle[]; h1?: Candle[]; h4?: Candle[] }): StratStudy[] {
  const out: StratStudy[] = [];
  const ema = (key: string, label: string, src: Candle[] | undefined, ms: number, n: number, line: Omit<StratLine, 'values'>) => {
    if (!src || src.length < n + 2) return;
    // drop the forming HTF candle: the bot reads closed candles only
    const closed = src.filter((k) => k.time + ms <= Date.now());
    const e = emaSeries(closed.map((k) => k.close), n);
    out.push({ key, label, lines: [{ ...line, values: project(chart, chartMs, closed, ms, e, Math.min(2 * n, closed.length - 1)) }] });
  };
  if (strat === 'xs' || strat === 'xb') ema('d1e50', 'EMA 50 · D1', htf.d1, D1, 50, { color: 'ink', width: 2 });
  if (strat === 'xb') ema('h1e200', 'EMA 200 · H1', htf.h1, H1, 200, { color: 'mute', width: 1 });
  if (strat === 'l8' && htf.h4 && htf.h4.length > 150) {
    const k = htf.h4.filter((x) => x.time + H4 <= Date.now());
    const st = supertrendPlusSeries(k.map((x) => x.high), k.map((x) => x.low), k.map((x) => x.close));
    const upV = st.line.map((v, i) => (st.trend[i] === 1 ? v : NaN)), dnV = st.line.map((v, i) => (st.trend[i] === -1 ? v : NaN));
    out.push({ key: 'stp', label: 'SuperTrend+ · H4', lines: [
      { color: 'up', width: 2, values: project(chart, chartMs, k, H4, upV, 0) },
      { color: 'down', width: 2, values: project(chart, chartMs, k, H4, dnV, 0) },
    ] });
  }
  return out;
}
