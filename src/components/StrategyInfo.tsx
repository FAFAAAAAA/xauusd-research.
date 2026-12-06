'use client';
import { RISK_STATS } from '@/lib/core/risk-stats';

/* Strategy sheet on the Trade page: the bot rules of one strategy and its research backtest (Binance Futures, RR 1:2, fee + slippage 0.12%).
 * Numbers come from the research of 9–15 Nov 2026 (1h Binance data Jul 2020 – Nov 2026). Not a promise: live results will differ. */
interface Info {
  name: string; side: 'SELL' | 'BUY' | 'BOTH'; tf: string; entry: string; coins: string; rules: string[];
  facts: Array<[string, string]>; years?: Array<[string, number]>; note: string; rr?: string;
}
const pct = (x: number) => `${Math.round(x * 100)}%`;
const r1 = (x: number) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toLocaleString('id-ID', { maximumFractionDigits: 2 })}R`;
export const STRATEGY_INFO: Record<string, Info> = {
  // 6 Dec 2026: IQBA = IFVG + SQZ + BIGB + ALTS (bot 2026.12.06.2, equal risk per trade, default max 3 each, max 10 open),
  // 155 coins M30 Jan 2021 - Oct 2026, fee + slippage + real funding.
  iv: {
    name: 'IFVG', side: 'SELL', tf: 'H6', entry: 'FVG naik 24j jebol ke bawah di bawah EMA50 (body merah ≥ 0,8 ATR)', coins: 'Semua koin USDT likuid',
    rules: ['Volume 30 hari rata-rata ≥ $20 jt · dicek tiap tutup H6 (00/06/12/18 UTC) memakai candle 24 jam bergulir',
      'Ada Bullish Fair Value Gap (low[k] > high[k−2], lebar ≥ 0,25 × ATR14) usia ≤ 8 hari',
      'Candle 24 jam bergulir menutup di bawah batas bawah FVG (inversi FVG) dengan body merah ≥ 0,8 × ATR14',
      'Tren besar turun: close 24 jam di bawah EMA50',
      'SL close + maks(fvg_high − close + 0,25 × ATR14, 1,0 × ATR14) (jarak 1%..12%) · TP 2 × risiko · tutup paksa 10 hari',
      'Default maks 3 posisi (bisa diatur 0–10 di website), body/ATR terbesar duluan'],
    facts: [['Win', '50%'], ['Trade/bulan', '±5,0'], ['Rata-rata', '+0,20R'], ['Per tahun', '±+12R'], ['Turun terdalam', '15R'], ['Profit factor', '1,42']],
    years: [['2021', 8.7], ['2022', 19.7], ['2023', 0.3], ['2024', 20.1], ['2025', 16.4], ['2026', 8.0]],
    note: 'Inversi FVG harian bergulir tiap 6 jam: hijau di 6 dari 6 tahun dan paling tahan biaya (stress test 2×). 2026 s/d Okt.',
  },
  sq: {
    name: 'SQZ', side: 'SELL', tf: 'H4', entry: 'Volatilitas H4 menyempit lalu close jebol low 20 candle (body ≥ 1,2 ATR)', coins: 'Semua koin USDT likuid',
    rules: ['Volume 30 hari rata-rata ≥ $20 jt · dicek tiap tutup H4 (00/04/08/12/16/20 UTC)',
      'Kompresi volatilitas H4: rasio ATR14 / ATR60 < 0,68 pada 1–2 candle H4 sebelumnya',
      'Candle H4 tutup menembus low 20 candle sebelumnya dengan body merah ≥ 1,2 × ATR14',
      'SL close + 1,5 × ATR14(H4) (jarak 1%..12%) · TP 2 × risiko · tutup paksa 4 hari (96 jam)',
      'Default maks 3 posisi (bisa diatur 0–6 di website), body/ATR terbesar duluan'],
    facts: [['Win', '45%'], ['Trade/bulan', '±5,5'], ['Rata-rata', '+0,23R'], ['Per tahun', '±+15R'], ['Turun terdalam', '11R'], ['Profit factor', '1,42']],
    years: [['2021', 12.9], ['2022', 23.6], ['2023', 3.1], ['2024', 23.7], ['2025', 23.3], ['2026', 5.9]],
    note: 'Pecah kompresi ke bawah: hijau di 6 dari 6 tahun dengan drawdown terdangkal di antara 4 strategi. 2026 s/d Okt.',
  },
  bh: {
    name: 'BIGB', side: 'BUY', tf: 'H1', entry: 'BTC naik ≥ 2,2% dalam 2 jam saat tren naik → beli BTC, ETH, SOL', coins: 'BTC ETH SOL (maks 6: +BNB XRP DOGE)',
    rules: ['BTC naik ≥ 2,2% dalam 2 jam (candle H1 pertama yang melewati 2,2%)', 'BTC sedang naik: close D1 di atas EMA50 D1 dan close H1 di atas EMA200 H1',
      'BUY koin besar berurutan: BTC, ETH, SOL, BNB, XRP, DOGE', 'SL close − 1,8 × ATR H1 (jarak 0,5% sampai 10%) · TP 2 × risiko', 'Tutup paksa setelah 12 jam bila TP/SL belum kena', 'Default maks 3 posisi (BTC, ETH, SOL; bisa diatur 0–6 di website)'],
    facts: [['Win', '51%'], ['Trade/bulan', '±7,9'], ['Rata-rata', '+0,20R'], ['Per tahun', '±+19R'], ['Turun terdalam', '18R'], ['Profit factor', '1,52']],
    years: [['2021', 40.5], ['2022', -1.5], ['2023', 29.4], ['2024', 45.6], ['2025', -14.7], ['2026', 13.6]],
    note: 'Sisi BUY penyeimbang: untung besar di tahun bull (2021, 2023, 2024, 2026), sementara IFVG, SQZ & ALTS menutup saat 2022 & 2025. 2026 s/d Okt.',
  },
  a2: {
    name: 'ALTS', side: 'SELL', tf: 'H4', entry: 'Support pivot H4 jebol di tren turun (body ≥ 1,5 ATR, BTC tidak anjlok)', coins: 'Semua altcoin likuid (kecuali BTC)',
    rules: ['Koin sedang turun: close D1 di bawah EMA50 D1, dan EMA100 di bawah EMA400 (H4)', 'Volume 30 hari rata-rata ≥ $20 jt',
      'Candle H4 tutup menembus support pivot 5-bar (10 terakhir, dipakai sekali) dengan body merah ≥ 1,5 × ATR H4',
      'Dilewati bila BTC sudah turun > 4% dalam 24 jam', 'SL close + 1,0 × ATR H4 (jarak 1% sampai 15%) · TP 2 × risiko · tutup paksa 21 hari',
      'Default maks 3 posisi (bisa diatur 0–6 di website), body/ATR terbesar duluan'],
    facts: [['Win', '44%'], ['Trade/bulan', '±9,2'], ['Rata-rata', '+0,25R'], ['Per tahun', '±+28R'], ['Turun terdalam', '26R'], ['Profit factor', '1,42']],
    years: [['2021', -6.7], ['2022', 46.9], ['2023', 23.7], ['2024', 32.0], ['2025', 69.5], ['2026', -2.4]],
    note: 'Penyumbang frekuensi terbesar di sisi SELL: mengangkat total portofolio ke ~28 trade/bln dan 76% bulan hijau bersama IFVG, SQZ & BIGB. 2026 s/d Okt.',
  },
  v2: {
    name: 'v1 XAU', side: 'BOTH', tf: 'M15', entry: 'Close M15 tembus open hari ± 0,5 range kemarin searah tren H4 & D1', coins: 'Emas (XAUUSD) · BUY & SELL',
    rules: ['Level harian: open hari ini ± 0,5 × range kemarin (Senin pakai range Jumat)', 'Close M15 menembus level, badan candle ≥ 0,5 × ATR M15',
      'Tren H4 & D1 searah (H4 close > EMA50 > EMA200 dan D1 close > EMA50; SELL kebalikannya + EMA50 D1 < EMA200)', 'Maks 1 entry per arah per blok 4 jam, sinyal ke-2 searah di hari yang sama dilewati',
      'SL level ∓ 0,35 × ATR D1 · TP 2 × risiko · SL digeser ke entry setelah +1R (BEP)'],
    facts: [['Win', '34%'], ['Impas (BEP)', '23%'], ['Trade/bulan', '±5'], ['Rata-rata', '+0,19R'], ['Per tahun', '±+11R'], ['Turun terdalam', '17R'], ['Tahun rugi', '2 dari 22']],
    note: 'Biaya Exness Raw Spread + swap, 2004–2026. Paling stabil di semua periode dan saat emas turun.',
  },
  v1: {
    name: 'v1 Level', side: 'BUY', tf: 'H1', entry: 'Close H1 tembus swing high yang sudah disentuh 2–3× searah tren', coins: 'Emas (XAUUSD) · BUY saja',
    rules: ['Swing high/low H1 (3 candle kiri-kanan) maksimal 119 candle lalu', 'Level sudah disentuh 2–3× (dalam 0,25 × ATR H1) dan belum pernah ditembus close',
      'Close H1 pertama menembus level, badan candle ≥ 1 × ATR H1', 'Tren H4 & D1 searah (sama dengan v1 XAU)', 'Sinyal ke-2 searah di hari yang sama dilewati',
      'SL level ∓ 1,5 × ATR H1 · TP 2 × risiko · tanpa BEP'],
    facts: [['Win', '47%'], ['Trade/bulan', '±2,5'], ['Rata-rata', '+0,33R'], ['Per tahun', '±+10R'], ['Turun terdalam', '10R'], ['Tahun rugi', '0 (2018–26)']],
    note: 'BUY saja sejak EA v1.06 (SELL dimatikan: rugi). Biaya Exness + swap, 2018–Okt 2026. Bersama v1 XAU + v1 NAS turun terdalam gabungan lebih kecil.',
  },
  nas: {
    name: 'v1 NAS', side: 'BOTH', tf: 'H1', entry: 'Breakout lanjutan 20 candle H1 pada jam bursa New York (10–16 NY)', coins: 'Nasdaq (US100) · BUY & SELL',
    rules: ['Close H1 menembus high / low 20 candle H1 sebelumnya', 'Breakout lanjutan: breakout searah sebelumnya ≤ 2 candle H1', 'Tren H4 & D1 searah (aturan 1)',
      'Entry hanya 10:00–16:00 waktu New York', 'SL close ∓ 0,2 × ATR D1 · TP 2 × risiko · tanpa BEP'],
    facts: [['Win', '43%'], ['Trade/bulan', '±6'], ['Rata-rata', '+0,21R'], ['Per tahun', '±+15R'], ['Turun terdalam', '16R'], ['Tahun rugi', '0 (2018–26)']],
    note: 'Biaya USTEC Exness + swap, 2018–2026. Kuat saat Nasdaq naik maupun turun, lemah saat sideways.',
  },
  // EA v1.08 Nasdaq dip-buys (research 29 Nov 2026 with Gravity): Exness costs + swap, 2018–Oct 2026, each method alone
  ibs: {
    name: 'NAS IBS', side: 'BUY', tf: 'D1', entry: 'Tutup harian NY lemah (IBS ≤ 0,2 & RSI2 < 25) → beli jam 19:00 NY', coins: 'Nasdaq (US100) · BUY saja', rr: 'RR 1:0,5',
    rules: ['Hari New York (tutup 17:00 NY) ditutup dekat low: IBS = (close − low) / (high − low) ≤ 0,2', 'RSI 2 hari < 25', 'Masuk BUY 19:00 NY (1 jam setelah pasar buka lagi)',
      'SL 1,5 × ATR14 D1 · TP 0,5 × risiko', 'Maks 1 posisi Nasdaq untuk semua metode NAS'],
    facts: [['Win', '75%'], ['Trade/bulan', '±1,8'], ['Rata-rata', '+0,10R'], ['Per tahun', '±+2,2R'], ['Turun terdalam', '5R'], ['Tahun rugi', '1 (2022)']],
    years: [['2018', 0.9], ['2019', 1.1], ['2020', 5.2], ['2021', 0.5], ['2022', -2.3], ['2023', 5.8], ['2024', 2.0], ['2025', 3.7], ['2026', 2.4]],
    note: 'Beli Nasdaq setelah hari yang ditutup lemah. Sering menang kecil. Bersama v1 NAS (breakout) saling menutup: gabungan rasio untung/turun naik.',
  },
  n2: {
    name: 'NAS N2', side: 'BUY', tf: 'H4', entry: 'Close H4 jatuh jauh di bawah EMA20 (−2,2 ATR) saat tren D1 masih naik', coins: 'Nasdaq (US100) · BUY saja', rr: 'RR 1:1',
    rules: ['Candle H4 tutup jauh di bawah EMA20 H4: close < EMA20 − 2,2 × ATR14 H4', 'Tren besar naik: close D1 NY kemarin > EMA200 D1', 'Masuk BUY di open candle H4 berikutnya',
      'SL 2,5 × ATR14 H4 · TP 1 × risiko', 'Maks 1 posisi Nasdaq untuk semua metode NAS'],
    facts: [['Win', '58%'], ['Trade/bulan', '±1,9'], ['Rata-rata', '+0,12R'], ['Per tahun', '±+2,8R'], ['Turun terdalam', '7R'], ['Tahun rugi', '2 (2020, 2022)']],
    years: [['2018', 2.6], ['2019', 5.0], ['2020', -1.5], ['2021', 8.9], ['2022', -5.2], ['2023', 5.9], ['2024', 3.8], ['2025', 0.1], ['2026', 5.4]],
    note: 'Beli saat Nasdaq jatuh tajam di dalam tren naik. Lemah saat pasar turun panjang (2022).',
  },
  n1: {
    name: 'NAS N1', side: 'BUY', tf: 'H1', entry: 'Sore hari 13–16 NY turun tajam ≥ 1,8 ATR → beli saat pasar AS tutup', coins: 'Nasdaq (US100) · BUY saja', rr: 'RR 1:1',
    rules: ['Senin–Jumat, 13:00 → 16:00 NY Nasdaq turun ≥ 1,8 × ATR14 H1', 'Masuk BUY 16:00 NY (pasar saham AS tutup)', 'SL 1,2 × ATR14 D1 · TP 1 × risiko',
      'Maks 1 posisi Nasdaq untuk semua metode NAS'],
    facts: [['Win', '60%'], ['Trade/bulan', '±1,8'], ['Rata-rata', '+0,13R'], ['Per tahun', '±+2,9R'], ['Turun terdalam', '8R'], ['Tahun rugi', '2 (2018, 2026)']],
    years: [['2018', -1.4], ['2019', 2.9], ['2020', 16.6], ['2021', 0.3], ['2022', 0.9], ['2023', 3.3], ['2024', 1.8], ['2025', 2.3], ['2026', -0.8]],
    note: 'Beli setelah aksi jual sore hari. Edge paling tipis dari tiga metode baru; sebagian besar untung dari 2020.',
  },
};

export default function StrategyInfo({ k, live }: { k: string; live?: { win: number | null; closed: number } }) {
  const s = STRATEGY_INFO[k];
  if (!s) return null;
  const max = s.years ? Math.max(...s.years.map((y) => Math.abs(y[1]))) : 1;
  return (
    <div className="stack si">
      <div className="si-tags">
        <span className={`si-side ${s.side === 'BOTH' ? 'm' : s.side === 'BUY' ? 'b' : 's'}`}>{s.side === 'BOTH' ? 'BUY & SELL' : s.side}</span>
        <span className="si-coins">{s.coins.replace(' · BUY & SELL', '')}</span>
        <span className="si-tf">{s.tf} · {s.rr ?? 'RR 1:2'}</span>
      </div>
      <div className="si-entry">
        <small>Kapan entry</small>
        <p>{s.entry}</p>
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
