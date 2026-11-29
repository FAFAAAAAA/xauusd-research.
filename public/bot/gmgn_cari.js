#!/usr/bin/env node
/*
 * GMGN strategy search on the data recorded by gmgn_rekam.js (read-only: nothing is bought, nothing is changed).
 *
 * For every recorded token it replays many "what if" rules on the 1-minute candles that were saved:
 *   entry  = buy at once / wait 15 or 60 min / buy a dip of 20-40% / buy only after +30% or +100% (momentum)
 *   exit   = stop loss, take profit, hold time, trailing stop
 *   filter = market cap, liquidity, holders, smart money, snipers, age, hour of day ... (from what GMGN said at the moment)
 * Cost 5% per trade (fees + slippage); a stop fills at most 10% below its level, or at the candle low when the price fell further (rug).
 * A rule "passes" only when it is plus in BOTH halves of the period, still plus without its best 2% trades, and still plus at double cost.
 *
 * Usage (in the gmgnbot folder, next to the data folder):
 *   node gmgn_cari.js
 * The best rules are printed; every passing rule is also written to cari_hasil.csv.
 */
'use strict';
const fs = require('fs'), path = require('path');
const DATA = path.join(__dirname, 'data');
const COST = 0.05, BAR = 300, MIN_N = 150;

const num = (v) => { const x = Number(v); return Number.isFinite(x) ? x : null; };
const sec = (v) => { const x = num(v); return x == null ? null : (x > 1e11 ? Math.floor(x / 1000) : x); };

// ---- entries: return { j (first bar to manage), p (entry price), T (entry time) } or null
const ENTRIES = [
  ['langsung', (r, b) => ({ j: 0, p: r.entry, T: r.t })],
  ['tunggu15m', (r, b) => wait(r, b, 15)],
  ['tunggu60m', (r, b) => wait(r, b, 60)],
  ['dip20%', (r, b) => dip(r, b, 0.2)],
  ['dip40%', (r, b) => dip(r, b, 0.4)],
  ['naik30%', (r, b) => up(r, b, 0.3)],
  ['naik100%', (r, b) => up(r, b, 1.0)],
];
function wait(r, b, m) { for (let i = 0; i < b.length; i++) if (b[i][0] >= r.t + m * 60) return { j: i + 1, p: b[i][3], T: b[i][0] }; return null; }
function dip(r, b, d) { const lv = r.entry * (1 - d); for (let i = 0; i < b.length && b[i][0] <= r.t + 6 * 3600; i++) if (b[i][2] <= lv) return { j: i + 1, p: lv, T: b[i][0] }; return null; }
function up(r, b, m) { const lv = r.entry * (1 + m); for (let i = 0; i < b.length && b[i][0] <= r.t + 3600; i++) if (b[i][1] >= lv) return { j: i + 1, p: Math.max(lv, b[i][3]), T: b[i][0] }; return null; }

// ---- exits: [label, sl, tp, hold hours, trail]
const EXITS = [];
for (const sl of [0, 0.3, 0.5]) for (const tp of [0, 0.5, 1, 2, 4]) for (const h of [1, 6, 24, 48]) EXITS.push([`SL${sl ? sl * 100 + '%' : '-'} TP${tp ? tp * 100 + '%' : '-'} ${h}j`, sl, tp, h, 0]);
for (const tr of [0.25, 0.4]) for (const h of [6, 48]) EXITS.push([`trail${tr * 100}% ${h}j`, 0, 0, h, tr]);

function manage(b, e, done, [, sl, tp, h, tr]) {
  const P = e.p, end = e.T + h * 3600; let peak = P, last = P, lastT = e.T;
  for (let i = e.j; i < b.length && b[i][0] <= end; i++) {
    const [t, hi, lo, c] = b[i];
    const stop = Math.max(sl ? P * (1 - sl) : 0, tr ? peak * (1 - tr) : 0);
    if (stop && lo <= stop) return Math.max(lo, stop * 0.9) / P - 1;   // stop first (conservative), slips up to 10%, more on a crash
    if (tp && hi >= P * (1 + tp)) return tp;
    peak = Math.max(peak, hi); last = c; lastT = t;
  }
  if (!done && lastT < end - 600) return NaN;            // not followed long enough yet
  return last / P - 1;                                     // time exit at the last price
}

// ---- filters on what GMGN said at the moment of the record
const f = (r) => r.feat || {};
const age = (r) => { const o = sec(f(r).open_timestamp) ?? sec(f(r).creation_timestamp); return o ? (r.t - o) / 3600 : null; };
const mc = (r) => num(f(r).market_cap) ?? num(f(r).trigger_mc);
const FILTERS = [
  ['semua', () => true],
  ['MC<100rb', (r) => mc(r) != null && mc(r) < 1e5], ['MC 100rb-1jt', (r) => mc(r) >= 1e5 && mc(r) < 1e6],
  ['MC 1-10jt', (r) => mc(r) >= 1e6 && mc(r) < 1e7], ['MC>10jt', (r) => mc(r) >= 1e7],
  ['liq/MC>=10%', (r) => mc(r) > 0 && num(f(r).liquidity) / mc(r) >= 0.1], ['liq/MC<10%', (r) => mc(r) > 0 && num(f(r).liquidity) / mc(r) < 0.1],
  ['holder>=1000', (r) => num(f(r).holder_count) >= 1000], ['holder<300', (r) => num(f(r).holder_count) != null && num(f(r).holder_count) < 300],
  ['smartdegen>=2', (r) => num(f(r).smart_degen_count) >= 2], ['KOL>=1', (r) => num(f(r).renowned_count) >= 1],
  ['top10<20%', (r) => num(f(r).top_10_holder_rate) != null && num(f(r).top_10_holder_rate) < 0.2],
  ['bundler<10%', (r) => num(f(r).bundler_rate) != null && num(f(r).bundler_rate) < 0.1],
  ['sniper<=5', (r) => num(f(r).sniper_count) != null && num(f(r).sniper_count) <= 5],
  ['naik1j>50%', (r) => num(f(r).price_change_percent1h) > 50], ['turun1j', (r) => num(f(r).price_change_percent1h) != null && num(f(r).price_change_percent1h) < 0],
  ['naik5m>10%', (r) => num(f(r).price_change_percent5m) > 10], ['turun5m', (r) => num(f(r).price_change_percent5m) != null && num(f(r).price_change_percent5m) < 0],
  ['umur<1j', (r) => age(r) != null && age(r) < 1], ['umur1-24j', (r) => age(r) >= 1 && age(r) < 24], ['umur>24j', (r) => age(r) >= 24],
  ['smart 3+ dompet', (r) => num(f(r).wallets) >= 3],
  ['jam 00-08 UTC', (r) => new Date(r.t * 1000).getUTCHours() < 8], ['jam 08-16 UTC', (r) => { const x = new Date(r.t * 1000).getUTCHours(); return x >= 8 && x < 16; }],
  ['jam 16-24 UTC', (r) => new Date(r.t * 1000).getUTCHours() >= 16],
];
const groupsOf = (s) => { const g = ['semua', s]; if (s.startsWith('sinyal_')) g.push('sinyal (semua)'); return g; };

// ---- replay every record once
const files = fs.existsSync(DATA) ? fs.readdirSync(DATA).filter((x) => x.endsWith('.json')) : [];
if (!files.length) { console.log('Folder data kosong. Jalankan di folder gmgnbot (sebelah folder data).'); process.exit(0); }
const NC = ENTRIES.length * EXITS.length;
const rows = [];                  // { t, groups, fmask, ret: Float32Array(NC) }
let seen = 0;
for (const fn of files) {
  let r; try { r = JSON.parse(fs.readFileSync(path.join(DATA, fn), 'utf8')); } catch (e) { continue; }
  seen++; if (!r.k || !r.k.length || !(r.entry > 0)) continue;
  const b = []; let cur = null;   // 5-minute bars [end time, high, low, close]
  for (const [t, h, l, c] of r.k) {
    const id = Math.floor((t - r.t) / BAR);
    if (!cur || cur.id !== id) { cur = { id, a: [r.t + (id + 1) * BAR, h, l, c] }; b.push(cur.a); } else { const a = cur.a; a[1] = Math.max(a[1], h); a[2] = Math.min(a[2], l); a[3] = c; }
  }
  const ret = new Float32Array(NC).fill(NaN);
  ENTRIES.forEach(([, fe], ei) => { const e = fe(r, b); if (!e || !(e.p > 0)) return; EXITS.forEach((x, xi) => { ret[ei * EXITS.length + xi] = manage(b, e, r.done, x); }); });
  let fm = 0; FILTERS.forEach(([, ff], i) => { try { if (ff(r)) fm |= 1 << i; } catch (e) { /* missing field */ } });
  rows.push({ t: r.t, groups: groupsOf(r.strat), fm, ret });
  if (seen % 2000 === 0) process.stdout.write(`  dibaca ${seen}/${files.length}\r`);
}
const t0 = Math.min(...rows.map((x) => x.t)), t1 = Math.max(...rows.map((x) => x.t)), mid = (t0 + t1) / 2;

// ---- score every group x filter x entry x exit
const GROUPS = [...new Set(rows.flatMap((x) => x.groups))].sort();
const res = []; let tested = 0;
for (const g of GROUPS) {
  const gr = rows.filter((x) => x.groups.includes(g));
  FILTERS.forEach(([fl], fi) => {
    const sub = gr.filter((x) => x.fm & (1 << fi)); if (sub.length < MIN_N) return;
    for (let c = 0; c < NC; c++) {
      const v = [], h1 = [], h2 = [];
      for (const x of sub) { const y = x.ret[c]; if (Number.isNaN(y)) continue; v.push(y); (x.t < mid ? h1 : h2).push(y); }
      if (v.length < MIN_N) continue; tested++;
      const m = (a, k = COST) => a.reduce((s, y) => s + y - k, 0) / a.length;
      const all = m(v); if (!(all > 0)) continue;
      const s = [...v].sort((a, z) => a - z), trim = s.slice(0, Math.floor(s.length * 0.98));
      const med = s[Math.floor(s.length / 2)] - COST, win = v.filter((y) => y > COST).length / v.length;
      const ok = h1.length >= 30 && h2.length >= 30 && m(h1) > 0 && m(h2) > 0 && m(trim) > 0 && m(v, 2 * COST) > 0;
      res.push({ ok, g, fl, c, n: v.length, all, a1: m(h1), a2: m(h2), tr: m(trim), x2: m(v, 2 * COST), med, win });
    }
  });
}
const lab = (c) => `${ENTRIES[Math.floor(c / EXITS.length)][0]} | ${EXITS[c % EXITS.length][0]}`;
const pc = (y) => (Number.isFinite(y) ? (y >= 0 ? '+' : '') + (100 * y).toFixed(0) + '%' : '-').padStart(6);
const pass = res.filter((x) => x.ok).sort((a, z) => Math.min(z.a1, z.a2) - Math.min(a.a1, a.a2));
console.log(`GMGN cari · ${rows.length} token · ${new Date(t0 * 1000).toISOString().slice(0, 10)} s/d ${new Date(t1 * 1000).toISOString().slice(0, 10)} · biaya ${COST * 100}%/trade`);
console.log(`Aturan diuji: ${tested} · plus total: ${res.filter((x) => x.all > 0).length} · LOLOS semua cek: ${pass.length}`);
console.log('Angka = untung/rugi rata-rata per trade (dari modal per trade), sudah dipotong biaya.');
console.log('LOLOS = plus di paruh1 & paruh2, plus tanpa 2% trade terbaik, plus dengan biaya 2x.\n');
const show = pass.length ? pass : res.filter((x) => x.all > 0).sort((a, z) => z.all - a.all);
if (!pass.length) console.log(show.length ? 'Tidak ada yang lolos. Yang plus total (belum lolos cek):' : 'Tidak ada aturan yang plus sama sekali.');
const seenKey = new Set(); let shown = 0;
for (const x of show) {
  const key = x.g + x.fl + ENTRIES[Math.floor(x.c / EXITS.length)][0]; if (seenKey.has(key)) continue; seenKey.add(key);   // one line per idea
  console.log(`${x.g} · ${x.fl}\n   ${lab(x.c)}\n   n ${x.n}  rata ${pc(x.all)}  paruh1 ${pc(x.a1)}  paruh2 ${pc(x.a2)}  tanpa top2% ${pc(x.tr)}  biaya2x ${pc(x.x2)}  median ${pc(x.med)}  menang ${x.win != null ? (100 * x.win).toFixed(0) + '%' : '-'}`);
  if (++shown >= 15) break;
}
const csv = ['grup,filter,aturan,n,rata,paruh1,paruh2,tanpa_top2,biaya2x,median,menang'].concat(pass.map((x) => [x.g, x.fl, lab(x.c), x.n, x.all, x.a1, x.a2, x.tr, x.x2, x.med, x.win].map((v) => typeof v === 'number' ? v.toFixed(4) : `"${v}"`).join(',')));
fs.writeFileSync(path.join(__dirname, 'cari_hasil.csv'), csv.join('\n'));
console.log(`\n${pass.length} aturan lolos ditulis ke cari_hasil.csv. Catatan: dengan ${tested} aturan, sebagian "lolos" bisa kebetulan; yang dipercaya hanya yang tetap lolos setelah data 2-4 minggu.`);
