'use client';
import { RISK_STATS } from '@/lib/core/risk-stats';

/* Strategy sheet on the Trade page: the bot rules of one strategy and its research backtest (Binance Futures, RR 1:2, fee + slippage 0.12%).
 * Numbers come from the research of 9–15 Nov 2026 (1h Binance data Jul 2020 – Nov 2026). Not a promise: live results will differ. */
interface Info {
  name: string; side: 'SELL' | 'BUY'; coins: string; rules: string[];
  facts: Array<[string, string]>; years?: Array<[string, number]>; note: string; rr?: string;
}
const bz = RISK_STATS.bz;
const pct = (x: number) => `${Math.round(x * 100)}%`;
const r1 = (x: number) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toLocaleString('id-ID', { maximumFractionDigits: 2 })}R`;
export const STRATEGY_INFO: Record<string, Info> = {
  // 4 Dec 2026: the parts the bot runs (2026.12.05.1, profile alt2_bh1; ALTS SL 1.0 ATR since 5 Dec 2026). Same risk per trade on both, at most 10 open, 155 coins
  // M30 Jan 2021 - Oct 2026, fee 0.12% + slippage + real funding (scalping_lab/alt_sell_lab, live_numbers_a10.py).
  a2: {
    name: 'ALTS', side: 'SELL', coins: 'Semua altcoin likuid',
    rules: ['Koin sedang turun: close D1 di bawah EMA50 D1, dan EMA100 di bawah EMA400 (H4)', 'Volume 30 hari rata-rata ≥ $20 jt',
      'Candle H4 tutup menembus support (low terendah 5 candle kiri-kanan) dengan body merah ≥ 1,5 × ATR H4',
      'Dilewati bila BTC sudah turun > 4% dalam 24 jam', 'SL close + 1,0 × ATR H4 (jarak 1% sampai 15%) · TP 2 × risiko · tutup paksa setelah 21 hari',
      'Maks 6 posisi, yang body-nya paling besar duluan'],
    facts: [['Win', '44%'], ['Trade/bulan', '±15'], ['Rata-rata', '+0,25R'], ['Per tahun', '±+44R'], ['Turun terdalam', '33R'], ['Profit factor', '1,40']],
    years: [['2021', -10.2], ['2022', 77.5], ['2023', 37.4], ['2024', 47.1], ['2025', 96.3], ['2026', 5.8]],
    note: 'Pengganti ALT lama (4 Des 2026). Diuji di 155 koin tanpa memilih koin, 4 grid jam H4 dan data 5m asli. Rugi di 2021 (pasar naik): BIGB yang menutupinya. 2026 s/d Okt.',
  },
  bh: {
    name: 'BIGB', side: 'BUY', coins: 'BTC ETH SOL BNB XRP DOGE',
    rules: ['BTC naik ≥ 2,2% dalam 2 jam (candle H1 pertama yang melewati 2,2%)', 'BTC sedang naik: close D1 di atas EMA50 D1 dan close H1 di atas EMA200 H1',
      'BUY 6 koin besar sekaligus', 'SL close − 1,8 × ATR H1 (jarak 0,5% sampai 10%) · TP 2 × risiko', 'Tutup paksa setelah 12 jam bila TP/SL belum kena', 'Maks 6 posisi'],
    facts: [['Win', '51%'], ['Trade/bulan', '±15'], ['Rata-rata', '+0,20R'], ['Per tahun', '±+37R'], ['Turun terdalam', '26R'], ['Tutup 12 jam', '49%']],
    years: [['2021', 78.8], ['2022', 1.1], ['2023', 44.8], ['2024', 77.8], ['2025', -14.6], ['2026', 27.1]],
    note: 'Pasangan ALTS (4 Des 2026): untung saat pasar naik, justru saat ALTS sepi. Hampir separuh trade ditutup oleh batas 12 jam. 2026 s/d Okt.',
  },
  snr: {
    name: 'ALT', side: 'SELL', coins: '30 alt pilihan',
    rules: ['Koin sedang turun: close D1 di bawah EMA50 D1', 'Volume 30 hari rata-rata ≥ $20 jt', 'Candle H4 tutup menembus support (low terendah 5 candle kiri-kanan)',
      'Dilewati bila BTC sudah turun > 4% dalam 24 jam (sejak 22 Nov 2026)', 'SL di atas support + 0,5 × ATR H4 · TP 2 × risiko', 'Keluar hanya di TP atau SL'],
    facts: [['Win', '41%'], ['Trade/bulan', '±27'], ['Rata-rata', '+0,21R'], ['Per tahun', '±+77R'], ['Turun terdalam', '36R'], ['Tahun rugi', '0']],
    note: 'Mesin utama. Koin dipilih dari backtest, jadi hasil nyata bisa sedikit lebih rendah. Filter BTC −4%: SELL setelah BTC dump sering ikut tertarik saat BTC memantul (koin lain: −0,07R); turun terdalam bot 32R → 28R.',
  },
  btc: {
    name: 'BIG', side: 'BUY', coins: 'BTC ETH SOL BNB XRP DOGE',
    rules: ['Tren naik: close H4 di atas EMA200 H4, dan BTC juga di atas EMA200 H4', 'Close H4 pertama di atas high 50 candle H4 sebelumnya',
      'Tembus kuat: close minimal 0,5 × ATR14 H4 di atas high itu', 'SL close − 1 × ATR14 D1 · TP 2 × risiko', 'Maks 3 posisi BIG'],
    facts: [['Win', '46%'], ['Trade/bulan', '±4,3'], ['Rata-rata', '+0,34R'], ['Per tahun', '±+17,5R'], ['2021–23', '+0,46R'], ['2024–26', '+0,24R']],
    years: [['2021', 36.8], ['2022', 2.4], ['2023', 32.0], ['2024', 4.4], ['2025', 16.6], ['2026', 10.0]],
    note: 'Pengimbang saat pasar naik: untung justru saat ALT SELL rugi. Aturan 21 Nov 2026 (tembus kuat + filter BTC) menaikkan rata-rata dari +0,19R ke +0,34R per trade.',
  },
  lst: {
    name: 'LISTING', side: 'SELL', coins: 'Koin baru listing',
    rules: ['Koin baru listing di Binance Futures (USDT perpetual)', 'SELL di close candle 1 jam ke-25 (24 jam setelah candle pertama)',
      'SL +10% · TP −20% (RR 1:2)', 'Dicek tiap jam · tiap koin sekali · bot mati saat itu = tidak masuk telat', 'Maks 3 posisi LISTING'],
    facts: [['Win', '48%'], ['Trade/bulan', '±5,4'], ['Rata-rata', '+0,41R'], ['Short acak', '+0,06R'], ['Biaya ×2', '+0,40R'], ['Tahun rugi', '0']],
    years: [['2020', 46.2], ['2021', 13.3], ['2022', 16.6], ['2023', 24.1], ['2024', 48.3], ['2025', 29.5]],
    note: 'Baru 22 Nov 2026. 437 listing 2020–Mar 2026, tiap tahun plus. Bersama ALT + BIG + MACD: +124R/tahun, turun terdalam 32R. Koin baru bisa melonjak tiba-tiba: SL bisa terisi lebih buruk.',
  },
  mb: {
    name: 'MACD', side: 'BUY', coins: 'Semua altcoin likuid',
    rules: ['Volume 30 hari rata-rata ≥ $20 jt (altcoin USDT, bukan koin BIG)', 'MACD H4 (12, 26, signal SMA 9) di bawah 0',
      'Dua lembah MACD (MACD memotong signal ke atas) dengan kedalaman beda maks 8%, lembah terdalam salah satunya · sekali per zona',
      'Close H4 di atas EMA200 H4, maks 2 × ATR14 H4 di atasnya', 'SL low terendah zona − 0,1 × ATR14 H4 · TP 2 × risiko', 'Maks 3 posisi MACD'],
    facts: [['Win', '43%'], ['Trade/bulan', '±3,1'], ['Rata-rata', '+0,26R'], ['Per tahun', '±+9,7R'], ['Beli acak', '−0,06R'], ['Biaya ×2', '+0,22R']],
    years: [['2021', 12.6], ['2022', 4.7], ['2023', 13.3], ['2024', 8.0], ['2025', 10.1], ['2026', 8.0]],
    note: 'Baru 21 Nov 2026. Diuji di semua altcoin (tanpa memilih koin). Bersama ALT + BIG: +102R/tahun, turun terdalam 30R.',
  },
  v2: {
    name: 'v1 XAU', side: 'BUY', coins: 'Emas (XAUUSD) · BUY & SELL',
    rules: ['Level harian: open hari ini ± 0,5 × range kemarin (Senin pakai range Jumat)', 'Close M15 menembus level, badan candle ≥ 0,5 × ATR M15',
      'Tren H4 & D1 searah (H4 close > EMA50 > EMA200 dan D1 close > EMA50; SELL kebalikannya + EMA50 D1 < EMA200)', 'Maks 1 entry per arah per blok 4 jam, sinyal ke-2 searah di hari yang sama dilewati',
      'SL level ∓ 0,35 × ATR D1 · TP 2 × risiko · SL digeser ke entry setelah +1R (BEP)'],
    facts: [['Win', '34%'], ['Impas (BEP)', '23%'], ['Trade/bulan', '±5'], ['Rata-rata', '+0,19R'], ['Per tahun', '±+11R'], ['Turun terdalam', '17R'], ['Tahun rugi', '2 dari 22']],
    note: 'Biaya Exness Raw Spread + swap, 2004–2026. Paling stabil di semua periode dan saat emas turun.',
  },
  v1: {
    name: 'v1 Level', side: 'BUY', coins: 'Emas (XAUUSD) · BUY saja',
    rules: ['Swing high/low H1 (3 candle kiri-kanan) maksimal 119 candle lalu', 'Level sudah disentuh 2–3× (dalam 0,25 × ATR H1) dan belum pernah ditembus close',
      'Close H1 pertama menembus level, badan candle ≥ 1 × ATR H1', 'Tren H4 & D1 searah (sama dengan v1 XAU)', 'Sinyal ke-2 searah di hari yang sama dilewati',
      'SL level ∓ 1,5 × ATR H1 · TP 2 × risiko · tanpa BEP'],
    facts: [['Win', '47%'], ['Trade/bulan', '±2,5'], ['Rata-rata', '+0,33R'], ['Per tahun', '±+10R'], ['Turun terdalam', '10R'], ['Tahun rugi', '0 (2018–26)']],
    note: 'BUY saja sejak EA v1.06 (SELL dimatikan: rugi). Biaya Exness + swap, 2018–Okt 2026. Bersama v1 XAU + v1 NAS turun terdalam gabungan lebih kecil.',
  },
  nas: {
    name: 'v1 NAS', side: 'BUY', coins: 'Nasdaq (US100) · BUY & SELL',
    rules: ['Close H1 menembus high / low 20 candle H1 sebelumnya', 'Breakout lanjutan: breakout searah sebelumnya ≤ 2 candle H1', 'Tren H4 & D1 searah (aturan 1)',
      'Entry hanya 10:00–16:00 waktu New York', 'SL close ∓ 0,2 × ATR D1 · TP 2 × risiko · tanpa BEP'],
    facts: [['Win', '43%'], ['Trade/bulan', '±6'], ['Rata-rata', '+0,21R'], ['Per tahun', '±+15R'], ['Turun terdalam', '16R'], ['Tahun rugi', '0 (2018–26)']],
    note: 'Biaya USTEC Exness + swap, 2018–2026. Kuat saat Nasdaq naik maupun turun, lemah saat sideways.',
  },
  // EA v1.08 Nasdaq dip-buys (research 29 Nov 2026 with Gravity): Exness costs + swap, 2018–Oct 2026, each method alone
  ibs: {
    name: 'NAS IBS', side: 'BUY', coins: 'Nasdaq (US100) · BUY saja', rr: 'RR 1:0,5',
    rules: ['Hari New York (tutup 17:00 NY) ditutup dekat low: IBS = (close − low) / (high − low) ≤ 0,2', 'RSI 2 hari < 25', 'Masuk BUY 19:00 NY (1 jam setelah pasar buka lagi)',
      'SL 1,5 × ATR14 D1 · TP 0,5 × risiko', 'Maks 1 posisi Nasdaq untuk semua metode NAS'],
    facts: [['Win', '75%'], ['Trade/bulan', '±1,8'], ['Rata-rata', '+0,10R'], ['Per tahun', '±+2,2R'], ['Turun terdalam', '5R'], ['Tahun rugi', '1 (2022)']],
    years: [['2018', 0.9], ['2019', 1.1], ['2020', 5.2], ['2021', 0.5], ['2022', -2.3], ['2023', 5.8], ['2024', 2.0], ['2025', 3.7], ['2026', 2.4]],
    note: 'Beli Nasdaq setelah hari yang ditutup lemah. Sering menang kecil. Bersama v1 NAS (breakout) saling menutup: gabungan rasio untung/turun naik.',
  },
  n2: {
    name: 'NAS N2', side: 'BUY', coins: 'Nasdaq (US100) · BUY saja', rr: 'RR 1:1',
    rules: ['Candle H4 tutup jauh di bawah EMA20 H4: close < EMA20 − 2,2 × ATR14 H4', 'Tren besar naik: close D1 NY kemarin > EMA200 D1', 'Masuk BUY di open candle H4 berikutnya',
      'SL 2,5 × ATR14 H4 · TP 1 × risiko', 'Maks 1 posisi Nasdaq untuk semua metode NAS'],
    facts: [['Win', '58%'], ['Trade/bulan', '±1,9'], ['Rata-rata', '+0,12R'], ['Per tahun', '±+2,8R'], ['Turun terdalam', '7R'], ['Tahun rugi', '2 (2020, 2022)']],
    years: [['2018', 2.6], ['2019', 5.0], ['2020', -1.5], ['2021', 8.9], ['2022', -5.2], ['2023', 5.9], ['2024', 3.8], ['2025', 0.1], ['2026', 5.4]],
    note: 'Beli saat Nasdaq jatuh tajam di dalam tren naik. Lemah saat pasar turun panjang (2022).',
  },
  n1: {
    name: 'NAS N1', side: 'BUY', coins: 'Nasdaq (US100) · BUY saja', rr: 'RR 1:1',
    rules: ['Senin–Jumat, 13:00 → 16:00 NY Nasdaq turun ≥ 1,8 × ATR14 H1', 'Masuk BUY 16:00 NY (pasar saham AS tutup)', 'SL 1,2 × ATR14 D1 · TP 1 × risiko',
      'Maks 1 posisi Nasdaq untuk semua metode NAS'],
    facts: [['Win', '60%'], ['Trade/bulan', '±1,8'], ['Rata-rata', '+0,13R'], ['Per tahun', '±+2,9R'], ['Turun terdalam', '8R'], ['Tahun rugi', '2 (2018, 2026)']],
    years: [['2018', -1.4], ['2019', 2.9], ['2020', 16.6], ['2021', 0.3], ['2022', 0.9], ['2023', 3.3], ['2024', 1.8], ['2025', 2.3], ['2026', -0.8]],
    note: 'Beli setelah aksi jual sore hari. Edge paling tipis dari tiga metode baru; sebagian besar untung dari 2020.',
  },
  z7: {
    name: 'Z7', side: 'SELL', coins: 'Semua koin likuid',
    rules: ['Volume 30 hari rata-rata ≥ $20 jt (semua koin USDT Binance)', 'Pasar sepi: ATR5 / ATR50 H4 candle sebelumnya ≤ 0,65',
      'Candle H4 tutup di bawah low candle sebelumnya', 'Badan merah ≥ 1,5 × ATR14 H4', 'SL close + 1,5 × ATR14 H4 · TP 2 × risiko', 'Maks 3 posisi Z7'],
    facts: [['Win', '41%'], ['Trade/bulan', '±7,9'], ['Rata-rata', '+0,19R'], ['Per tahun', '±+18R'], ['Turun terdalam', '20R'], ['Kalah beruntun', '14×'],
      ['Bulan rugi', '44%'], ['Bulan terburuk', '−10,3R']],
    years: [['2020', 35.6], ['2021', 13.7], ['2022', 12.2], ['2023', -5.6], ['2024', 42.4], ['2025', 33.3], ['2026', -7.3]],
    note: 'Uji 448 koin termasuk yang sudah delist, 2020–Nov 2026: PF 1,29 (IS 1,29 / OOS 1,30), biaya ×3 PF 1,18. Dimatikan 28 Nov 2026: di semua koin likuid malah menaikkan turun terdalam bot (29,5R → 39,9R).',
  },
  bz: {
    name: 'BZ', side: 'SELL', coins: 'Semua koin likuid',
    rules: ['Volume 30 hari rata-rata ≥ $20 jt (semua koin USDT Binance)', 'Squeeze: lebar Bollinger H4 (20, 2) di 20% terendah dari 120 candle',
      'Candle H4 berikutnya tutup di bawah band bawah', 'Tanpa filter tren', 'SL close + 1,5 × ATR14 H4 · TP 2 × risiko', 'Maks 2 posisi BZ'],
    facts: [['Win', pct(bz.winRate)], ['Trade/bulan', `±${bz.perMonth.toLocaleString('id-ID', { maximumFractionDigits: 1 })}`], ['Rata-rata', r1(bz.avgR)],
      ['Per tahun', `±+${Math.round(bz.perMonthR * 12)}R`], ['Turun terdalam', `${String(bz.maxDdR).replace('.', ',')}R`], ['Kalah beruntun', `${bz.maxLossStreak}×`],
      ['Bulan rugi', pct(bz.negMonthsPct)], ['Bulan terburuk', r1(bz.worstMonthR)]],
    years: [['2021', 43.3], ['2022', 43.3], ['2023', 2.4], ['2024', 39.4], ['2025', 10.2], ['2026', 48.0]],
    note: 'Paling naik-turun: tanpa batas posisi tahun 2023 rugi. Turun terdalam sendirian ±27% saldo di risiko 1%, ±47% di risiko 2%. Bersama ALT + BIG: +114R/tahun, turun terdalam 42R.',
  },
};

export default function StrategyInfo({ k, live }: { k: string; live?: { win: number | null; closed: number } }) {
  const s = STRATEGY_INFO[k];
  if (!s) return null;
  const max = s.years ? Math.max(...s.years.map((y) => Math.abs(y[1]))) : 1;
  return (
    <div className="stack si">
      <div className="si-tags">
        <span className={`si-side ${s.coins.includes('BUY & SELL') ? 'b' : s.side === 'BUY' ? 'b' : 's'}`}>{s.coins.includes('BUY & SELL') ? 'BUY & SELL' : s.side}</span>
        <span className="si-coins">{s.coins.replace(' · BUY & SELL', '')}</span>
        <span className="si-tf">{s.rr ?? 'RR 1:2'}</span>
      </div>
      <div className="si-card">
        <p className="si-h">Aturan</p>
        <ol className="si-rules">{s.rules.map((r) => <li key={r}>{r}</li>)}</ol>
      </div>
      <div className="si-card">
        <p className="si-h">Backtest <span>{k === 'v2' || k === 'v1' ? '2004–2026 · Exness' : ['nas', 'ibs', 'n2', 'n1'].includes(k) ? '2018–2026 · Exness' : '2020–2026 · biaya Binance'}</span></p>
        <div className="si-facts">{s.facts.map(([a, b]) => <span key={a}><span className="k">{a}</span><strong>{b}</strong></span>)}</div>
        {s.years ? (
          <div className="si-years" aria-label="Hasil per tahun">
            {s.years.map(([y, v]) => (
              <span key={y} className="si-yr">
                <span className="si-bar"><i className={v < 0 ? 'neg' : ''} style={{ height: `${Math.max(4, (Math.abs(v) / max) * 100)}%` }} /></span>
                <strong>{v > 0 ? '+' : ''}{Math.round(v)}R</strong><small>{y}</small>
              </span>
            ))}
          </div>
        ) : null}
      </div>
      {live && live.closed > 0 ? (
        <div className="si-card si-live">
          <p className="si-h">Hasil nyata</p>
          <p className="small">{live.closed} trade selesai · win {live.win == null ? '—' : `${Math.round(live.win * 100)}%`} (backtest {s.facts[0][1]})</p>
        </div>
      ) : null}
      <p className="mute small">{s.note} Hasil backtest bukan janji.</p>
    </div>
  );
}
