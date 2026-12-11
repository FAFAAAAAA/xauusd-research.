/**
 * Radar coin sheet (12 Dec 2026): the bot's steps toward an entry for ONE coin, in plain words, from the radar item's live state.
 * Pure function (no fetch): which steps are done, which one the coin is on now (with the numbers it is waiting for), what comes next.
 * Rules mirror snr_bot.py 2026.12.12.x: P12S = strong red H4 close below the 10-candle low -> green H1 within 6 h -> H1 close below
 * its low within 8 h; P12B = BTC +1.8% in 2 h -> BUY Top-8 RS24; L8 = BTC +1%/2h + smart money -> coin closes above its 4h high ->
 * the bot also needs >= 3 L8 signals in 60 min.
 */
export type StepState = 'done' | 'now' | 'todo';
export interface RadarStepInput {
  strat: 'xs' | 'xb' | 'l8';
  stage?: 'near' | 'wait_green' | 'rtx' | 'l8_gate' | 'l8_ready';
  price: number | null;
  level: number;
  trigger: number;
  sl: number;
  tp: number;
  at?: number;
  held?: string;
}
export interface RadarSteps {
  steps: Array<{ label: string; state: StepState }>;
  now: string;
  next: string;
  deadline?: number;     // ms: the step in progress expires at this time
}

const H = 3_600_000;
const pctTo = (from: number, to: number) => `${(Math.abs(to / from - 1) * 100).toFixed(1).replace('.', ',')}%`;
const mark = (labels: string[], cur: number) => labels.map((label, i) => ({ label, state: (i < cur ? 'done' : i === cur ? 'now' : 'todo') as StepState }));

export function radarSteps(it: RadarStepInput, fmt: (n: number) => string): RadarSteps {
  const p = it.price;
  if (it.strat === 'xs') {
    const L = ['Tren turun', 'Jebol low 10 candle H4', 'Pantulan H1 hijau', 'SELL'];
    if (it.stage === 'rtx') {
      const below = p != null && p < it.trigger;
      return {
        steps: mark(L, 3),
        now: below
          ? `Harga ${fmt(p)} sudah di bawah ${fmt(it.trigger)}. SELL jika candle H1 tutup di bawahnya.`
          : `Pantulan H1 sudah ada. Menunggu candle H1 tutup di bawah low-nya ${fmt(it.trigger)}${p != null ? ` (harga ${fmt(p)}, kurang ${pctTo(p, it.trigger)})` : ''}.`,
        next: `SELL otomatis · SL ${fmt(it.sl)} · TP ${fmt(it.tp)}`,
        deadline: it.at ? it.at + 8 * H : undefined,
      };
    }
    if (it.stage === 'wait_green') {
      return {
        steps: mark(L, 2),
        now: 'Low 10 candle sudah jebol kuat. Menunggu 1 candle H1 tutup hijau (pantulan kecil).',
        next: 'Setelah H1 hijau: SELL saat candle H1 berikutnya tutup di bawah low candle hijau itu.',
        deadline: it.at ? it.at + 6 * H : undefined,
      };
    }
    const below = p != null && p < it.level;
    return {
      steps: mark(L, 1),
      now: below
        ? `Harga ${fmt(p)} sudah di bawah low 10 candle ${fmt(it.level)}. Menunggu candle H4 tutup merah kuat (body ≥ 1,2 ATR) di bawahnya.`
        : `Harga ${p != null ? fmt(p) + ' ' : ''}masih ${p != null ? pctTo(p, it.level) + ' ' : ''}di atas low 10 candle ${fmt(it.level)}. Menunggu candle H4 merah kuat tutup di bawahnya.`,
      next: 'Kalau jebol kuat: tunggu 1 candle H1 hijau (maks 6 jam), lalu SELL saat H1 tutup di bawah low-nya.',
    };
  }
  if (it.strat === 'xb') {
    const L = ['BTC tren naik', 'BTC +1,8% dalam 2 jam', 'BUY 8 koin terkuat'];
    const above = p != null && p >= it.trigger;
    return {
      steps: mark(L, 1),
      now: above
        ? `BTC ${fmt(p)} sudah di atas pemicu ${fmt(it.trigger)}. BUY jika candle H1 tutup di atasnya.`
        : `BTC ${p != null ? fmt(p) + ' ' : ''}perlu naik ke ${fmt(it.trigger)}${p != null ? ` (+${pctTo(p, it.trigger)})` : ''} sebelum candle H1 tutup.`,
      next: 'Bot BUY 8 altcoin terkuat 24 jam terakhir · SL 2 ATR · TP 1:2.',
    };
  }
  const L = ['BTC +1% & smart money', 'Tembus high 4 jam', 'Ramai: ≥ 3 sinyal / jam'];
  if (it.stage !== 'l8_ready') {
    return {
      steps: mark(L, 0),
      now: 'Pemicu BTC belum lengkap: BTC perlu naik ≥ 1% dalam 2 jam dan smart money BTC ≥ 0,55. Angkanya ada di Info radar.',
      next: `Kalau pemicu lengkap: BUY saat candle 5 menit tutup di atas ${fmt(it.trigger)} dengan pembeli agresif.`,
    };
  }
  const above = p != null && p > it.trigger;
  return {
    steps: mark(L, above ? 2 : 1),
    now: above
      ? `Harga ${fmt(p)} di atas high 4 jam ${fmt(it.trigger)}. Menunggu candle 5 menit tutup di atasnya (taker ≥ 56%, volume ≥ 1,5×).`
      : `Pemicu BTC lengkap. Menunggu harga tembus high 4 jam ${fmt(it.trigger)}${p != null ? ` (kurang ${pctTo(p, it.trigger)})` : ''}.`,
    next: 'Bot BUY kalau dalam 1 jam terakhir sudah ada ≥ 3 sinyal L8 · SL 2 ATR · TP 1:2.',
  };
}
