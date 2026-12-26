'use client';
import { useState } from 'react';
import { Seg } from './Status';

/* Modern visual strategy dossier (opened when tapping any strategy card on the Trade page).
 * Active crypto pair (bot 2026.12.26.1): P12S Direct SELL (xs) + SQZ-A BUY (xb), both every 15 minutes, at most 3 SELL + 3 BUY, Pure 1:2. Numbers: 665 coins
 * Jan 2021 to Dec 2026, 15-minute candles, real funding, 0.32% round-trip cost (26 Dec 2026). Older crypto dossiers keep the numbers of their own tests:
 * 155 Binance coins Jan 2021 – Oct 2026, fee + slippage + real funding, 4-strategy portfolio (max 3/strat, cap 10, equal risk 1R).
 * Forex numbers: Exness Raw Spread + swap (2004–2026 gold, 2018–2026 Nasdaq). Backtest results are not a promise. */

export interface StrategyStep { title: string; desc: string }
export interface StrategyDossier {
  name: string;
  subtitle: string;
  side: 'SELL' | 'BUY' | 'BOTH';
  pattern: 'ifvg' | 'sqz' | 'bigb' | 'alts' | 'break_buy' | 'dip_buy' | 'ob' | 'p12s' | 'sqza';
  tf: string;
  schedule: string;
  entry: string;
  concept: string;
  coins: string;
  rr: string;
  rrRatio: number;
  slRange: string;
  tpRange: string;
  holdShort: string;
  sl: string;
  tp: string;
  timeStop: string;
  quota: string;
  priority: string;
  steps: StrategyStep[];
  facts: Array<[string, string]>;
  extra?: Array<[string, string]>;
  years?: Array<[string, number]>;
  period: string;
  strengths: string;
  risks: string;
  note: string;
}

export const STRATEGY_INFO: Record<string, StrategyDossier> = {
  xs: {
    name: 'P12S',
    subtitle: 'SELL langsung · Jebol low 24 jam + funding ≥ 0 · Pure 1:2',
    side: 'SELL',
    pattern: 'p12s',
    tf: '2 jam',
    schedule: 'Tiap 15 menit · memakai 2 jam terakhir',
    entry: '2 jam terakhir merah kuat (body ≥ 0,9 ATR) tutup di bawah low 24 jam · Market SELL langsung saat candle 15 menit tutup, tanpa retest',
    concept: 'Altcoin likuid yang sedang tren turun jatuh kuat dalam 2 jam dan menjebol low 24 jam. Bot langsung Market SELL saat candle 15 menit tutup, hanya bila funding masih ≥ 0 (pasar ramai long), trader besar BTC belum condong short, trader besar di koin itu jelas long, dan pasar tidak sedang tidur. Target murni 1:2.',
    coins: 'Altcoin USDT perpetual (bukan BTC), volume 30 hari ≥ $20 juta/hari',
    rr: 'RR 1:2',
    rrRatio: 2,
    slRange: 'median 3,18%',
    tpRange: 'median 6,36%',
    holdShort: 'Med 17 jam',
    sl: 'entry + 1,2 × ATR14 H4 · jarak 1,5% sampai 4,3% (di luar itu dilewati)',
    tp: '2 × jarak SL · SL/TP di server Binance, tanpa partial dan tanpa BE',
    timeStop: 'Tidak ada. 100% SL/TP · median tahan 17 jam',
    quota: 'Maks 3 posisi SELL (atur 0 sampai 3)',
    priority: 'Kaki SELL · risiko 1R per posisi · jeda 4 jam per koin · 2 jam antar SELL',
    steps: [
      { title: 'Koin likuid & tren turun', desc: 'Volume 30 hari ≥ $20 juta/hari dan candle D1 tutup di bawah EMA50 D1.' },
      { title: 'Pasar mendukung', desc: 'BTC di bawah EMA50 (candle 60 menit), BTC 24 jam ≥ −5% (lewat dari itu sudah telat), dan jarak antar koin 72 jam ≥ 4,5% (pasar tidak tidur).' },
      { title: 'Jebol low 24 jam', desc: '2 jam terakhir merah kuat (body ≥ 0,9 × ATR14 H4 dan ≥ 45% panjang candle) dan tutup di bawah low 24 jam sebelumnya. Dicek tiap 15 menit.' },
      { title: 'Orderflow searah', desc: 'L/S posisi top trader BTC ≥ 1,15 (saklar Konfirmasi), dan funding ganda ≥ 0: funding terakhir yang sudah dibayar dan perkiraan funding berjalan. Data tidak terbaca berarti dilewati.' },
      { title: 'Trader besar di koin itu long', desc: 'Akun trader besar yang long minimal 2,5 kali yang short (sekitar 7 dari 10). Di backtest, SELL di koin seperti ini lebih sering kena TP. Koin di bawah itu dilewati.' },
      { title: 'Market SELL langsung', desc: 'Masuk saat candle 15 menit tutup, tanpa menunggu pantulan. Bila sinyal banyak, body terbesar didahulukan. Jeda 4 jam per koin dimulai sejak bentuk candle valid (termasuk saat ditahan funding atau rasio) agar tidak telat kejar harga.' },
      { title: 'Satu SELL per 2 jam', desc: 'Setelah satu SELL masuk, SELL berikutnya paling cepat 2 jam kemudian, di koin mana pun. Jadi 3 SELL tidak masuk bersamaan dari satu gerakan BTC.' },
    ],
    facts: [['Win Rate', '47,0%'], ['Trade / bln', '7'], ['Profit Factor', '1,53'], ['Total 6 thn', '+157R'], ['Max DD', '21R'], ['Median tahan', '17 jam']],
    extra: [['Jumlah trade', '506 (6 thn)'], ['PF biaya 0,16%', '1,66'], ['PF biaya 0,6%', '1,34'], ['SL beruntun', '18']],
    years: [['2021', 5], ['2022', 2], ['2023', -14], ['2024', 82], ['2025', 49], ['2026', 33]],
    period: 'Jan 2021–Des 2026 · 665 koin · candle 15 menit · biaya 0,32% + funding nyata',
    strengths: 'Tetap untung dengan biaya 2× lipat. Di koin kecil yang tidak dipakai saat memilih aturan, hasilnya mirip: 359 trade, WR 47%, PF 1,55. Semua angka aturannya juga digeser acak 600 kali, dan tidak satu pun hasilnya rugi.',
    risks: 'Saat BTC berbalik naik mendadak, semua SELL bisa kena SL bersamaan. Karena itu paling banyak 3 SELL terbuka dan masuknya berjarak 2 jam. Koin yang lolos sedikit, jadi ada minggu tanpa SELL. Tahun 2023 rugi 14R, dan di data 2020 hasilnya hanya impas.',
    note: 'Kaki SELL bot 2026.12.26.1. Angka ini dipilih dari banyak percobaan. Saat aturannya digeser acak 600 kali, hasil tengahnya WR 45%, PF 1,43 dan +116R. Pakai angka itu sebagai harapan.',
  },
  xb: {
    name: 'SQZ-A',
    subtitle: 'BUY breakout · Tembus high 6j + volume 2× + funding ≤ 0 · Pure 1:2',
    side: 'BUY',
    pattern: 'sqza',
    tf: '60 mnt',
    schedule: 'Tiap 15 menit · memakai 60 menit terakhir',
    entry: '60 menit terakhir hijau kuat (body ≥ 45%) tutup di atas high 6 jam dengan volume ≥ 2× dan pembeli agresif ≥ 53% · Market BUY langsung',
    concept: 'Saat pasar ramai short (funding ≤ 0), altcoin yang tren naik lalu menembus high 6 jam di dekat puncak 20 hari, dengan lonjakan volume dan pembeli agresif, sering memaksa short menutup posisi. Bot langsung Market BUY saat candle tutup, target murni 1:2.',
    coins: 'Altcoin USDT perpetual (bukan BTC), volume 30 hari ≥ $20 juta/hari',
    rr: 'RR 1:2',
    rrRatio: 2,
    slRange: 'median 4,72%',
    tpRange: 'median 9,44%',
    holdShort: 'Med 9 jam',
    sl: 'entry − 2,0 × ATR14 H1 · jarak 0,4% sampai 12%',
    tp: '2 × jarak SL · SL/TP di server Binance, tanpa partial dan tanpa BE',
    timeStop: 'Tidak ada. 100% SL/TP · median tahan 9 jam',
    quota: 'Maks 3 posisi BUY (atur 0 sampai 3)',
    priority: 'Kaki BUY · urut lonjakan volume, maks 8 kandidat per cek · jeda 4 jam per koin',
    steps: [
      { title: 'Koin likuid & tren naik', desc: 'Volume 30 hari ≥ $20 juta/hari, candle D1 tutup di atas EMA20 D1.' },
      { title: 'Pasar mendukung', desc: 'BTC di atas EMA20 (candle 60 menit), pasar belum naik terlalu tinggi (median kenaikan koin 72 jam < 7%), dan tidak terlalu liar (jarak antar koin 72 jam < 8%).' },
      { title: 'Tembus high 6 jam (body kuat)', desc: '60 menit terakhir hijau kuat dengan body ≥ 45% panjang candle dan tutup di atas high 6 jam sebelumnya. Dicek tiap 15 menit.' },
      { title: 'Tempat yang tepat', desc: 'Harga paling jauh 2% di bawah puncak 20 hari, atau rasio akun koin ≤ 0,6 (orang ramai short).' },
      { title: 'Tenaga beli nyata', desc: 'Volume 60 menit ≥ 2 × rata-rata 168 jam (7 hari) dan pembeli agresif (taker buy) ≥ 53% dari nilai transaksi.' },
      { title: 'Funding ganda ≤ 0', desc: 'Funding terakhir yang sudah dibayar dan perkiraan funding berjalan sama-sama ≤ 0. Data tidak terbaca berarti dilewati.' },
      { title: 'Market BUY langsung', desc: 'Masuk saat candle 15 menit tutup. Bila sinyal banyak, lonjakan volume terbesar didahulukan. Jeda 4 jam per koin.' },
    ],
    facts: [['Win Rate', '48,3%'], ['Trade / bln', '11'], ['Profit Factor', '1,74'], ['Total 6 thn', '+304R'], ['Max DD', '15R'], ['Median tahan', '9 jam']],
    extra: [['Jumlah trade', '758 (6 thn)'], ['PF biaya 0,16%', '1,85'], ['PF biaya 0,6%', '1,55'], ['SL beruntun', '11']],
    years: [['2021', 12], ['2022', 38], ['2023', 133], ['2024', 27], ['2025', 53], ['2026', 41]],
    period: 'Jan 2021–Des 2026 · 665 koin · candle 15 menit · biaya 0,32% + funding nyata',
    strengths: 'Untung di keenam tahun dan tetap untung dengan biaya 2× lipat.',
    risks: 'Butuh funding ≤ 0, jadi ada minggu tanpa BUY sama sekali. Hampir separuh untungnya datang dari 2023.',
    note: 'Kaki BUY bot 2026.12.26.1, aturannya sama dengan versi sebelumnya. Angka ini dipilih dari banyak percobaan. Saat aturannya digeser acak 600 kali, hasil tengahnya WR 44%, PF 1,48 dan +199R. Pakai angka itu sebagai harapan.',
  },
  l8: {
    name: 'L8',
    subtitle: 'BTC-Led Alt Catch-Up M5 + Smart Money · Pure 1:2',
    side: 'BUY',
    pattern: 'bigb',
    tf: 'M5',
    schedule: 'Tiap 5 menit · setiap tutup M5',
    entry: 'BTC +1%/2j & smart money BTC bullish → Market BUY altcoin tertinggal (SuperTrend+ H4 naik) yang tembus high 4 jam, saat ≥ 3 sinyal dalam 1 jam',
    concept: 'Saat Bitcoin memimpin kenaikan dan trader besar jauh lebih long daripada ritel, altcoin yang masih tertinggal biasanya menyusul. Bot membeli altcoin tertinggal tepat saat mulai menembus high 4 jamnya dengan pembeli agresif.',
    coins: '31 altcoin riset (ETH, SOL, BNB, XRP, DOGE, dll.)',
    rr: 'RR 1:2',
    rrRatio: 2,
    slRange: '1,5% – 2,5%',
    tpRange: '3,0% – 5,0%',
    holdShort: 'Med 11 jam',
    sl: 'entry − 2,0 × ATR14(H1) · jarak 1,5%–6%',
    tp: '2,0 × jarak SL (murni SL/TP di server Binance · NO partial · NO BE)',
    timeStop: 'TANPA auto-close (100% murni SL/TP · median 11 jam)',
    quota: 'Default maks 6 posisi (atur 0–6)',
    priority: 'Dicek tiap M5 · Risiko 1,0×',
    steps: [
      { title: 'BTC memimpin', desc: 'BTC naik ≥ 1,0% dalam 2 jam (24 candle M5).' },
      { title: 'Smart money bullish', desc: 'ln(L/S posisi top trader BTC) − ln(L/S semua akun) ≥ 0,55: trader besar jauh lebih long dari ritel.' },
      { title: 'Altcoin tertinggal mulai bergerak', desc: 'Naik 2 jam ≤ BTC − 0,4% (dan ≥ −0,5%), candle M5 hijau tembus high 4 jam, taker buy ≥ 56%, volume ≥ 1,5× rata-rata.' },
      { title: 'Ramai & tren koin naik', desc: 'Minimal 3 sinyal L8 (koin mana pun) dalam 60 menit terakhir, dan SuperTrend+ H4 koin sedang naik.' },
      { title: 'Market BUY · murni 1:2', desc: 'SL 2,0 × ATR14(H1) (1,5%–6%), TP 2,0× jarak SL langsung di server Binance tanpa auto-close.' },
    ],
    facts: [['Win Rate', '54,0%'], ['Trade / bln', '±6,2'], ['Profit Factor', '2,05'], ['Rata-rata', '+0,53R'], ['Total 2023–26', '+140R'], ['Max DD', '10,3R']],
    extra: [['Harsh 2× Biaya', '1,79'], ['PF 2023–24', '2,13'], ['PF 2025–26', '1,95'], ['Tahun Hijau', '4/4']],
    years: [['2023', 20.2], ['2024', 62.2], ['2025', 38.1], ['2026', 19.3]],
    period: '2023–Okt 2026 · 32 koin · Binance 5m',
    strengths: 'Lolos uji 2 lab (temuan Lab B, dicek ulang Lab A): PF sama di data lama & baru, null acak p < 0,01, filter tren H4/D1 tidak menambah apa-apa.',
    risks: 'Ambang smart money sensitif (0,45 → PF 1,30) dan ditemukan setelah ribuan percobaan: perkirakan live 20–30% lebih lemah.',
    note: 'Tambahan BUY untuk PAIR A (10 Des 2026). Bersama PAIR A di 5m-32: 27,3 trade/bln · PF 1,66 · Calmar 4,82. Angka 2026 sampai Oktober.',
  },
  ob: {
    name: 'OB',
    subtitle: 'Order Block H1 · Limit di Tengah OB · Pure 1:2',
    side: 'BOTH',
    pattern: 'ob',
    tf: 'H1',
    schedule: 'Tiap 1 jam · setiap tutup H1 (limit menunggu, dicek tiap ±15 detik)',
    entry: 'BOS + FVG → order block (body candle lawan terakhir) → limit di tengah OB, searah EMA50 D1 koin',
    concept: 'Saat harga menembus swing terakhir dengan dorongan yang meninggalkan celah (FVG), candle lawan terakhir sebelum dorongan itu menjadi zona order block. Bot memasang limit di tengah zona dan menunggu harga kembali, hanya searah tren D1 koin.',
    coins: 'Semua USDT futures likuid (rata-rata volume 30 hari ≥ $20 jt), ±400 koin',
    rr: 'RR 1:2',
    rrRatio: 2,
    slRange: '0,7% – 2,0%',
    tpRange: '2,0% – 6,0%',
    holdShort: 'Med 8 jam',
    sl: 'limit ± 1,0 × ATR14(H1) · jarak 0,25%–5% (dipasang begitu limit terisi)',
    tp: '2,0 × jarak SL (murni SL/TP di server Binance · NO partial · NO BE)',
    timeStop: 'TANPA auto-close (100% murni SL/TP)',
    quota: 'Default maks 12 posisi, maks 4 searah (atur di Kontrol bot)',
    priority: 'Limit order terpisah · Risiko 1,0×',
    steps: [
      { title: 'BOS + FVG', desc: 'Candle H1 tutup melewati swing terakhir (fractal 3) dan dorongannya meninggalkan fair value gap.' },
      { title: 'Order block', desc: 'Body candle lawan terakhir (maks 6 candle sebelum BOS) menjadi zona. BUY hanya bila close D1 koin di atas EMA50, SELL bila di bawah.' },
      { title: 'Limit di tengah zona', desc: 'Limit baru dipasang setelah FVG lengkap dan hidup sampai akhir candle H1 pertama yang menyentuh zona (maks 72 jam). Tidak ada limit 04:00–08:00 UTC.' },
      { title: 'Murni SL/TP 1:2', desc: 'Limit menunggu di Binance; begitu terisi SL 1,0 × ATR14(H1) dan TP 2× jarak SL langsung dipasang. Maks 12 posisi, maks 4 searah.' },
    ],
    facts: [['Win Rate', '44,2%'], ['Trade / bln', '±223'], ['Profit Factor', '1,35'], ['Rata-rata', '+0,22R'], ['Total 2023–26', '+2.210R'], ['Max DD', '37R']],
    extra: [['Harsh 2× Biaya', '1,19'], ['PF 2023–24', '1,30'], ['PF 2025–26', '1,38'], ['SL 1,5 ATR (lama)', 'PF 1,27']],
    years: [['2023', 453.8], ['2024', 410.4], ['2025', 623.6], ['2026', 722.7]],
    period: 'Jan 2023 – Nov 2026 · 404 koin · Binance 5m',
    strengths: 'Lolos telat 5–15 menit, candle digeser 30 menit, 30% limit tak terisi, dan berlaku di 84 koin yang tidak dipakai saat riset. Korelasi bulanan dengan P12S + P12B ≈ 0.',
    risks: 'Untung per trade tipis (PF 1,35): kualitas pengisian limit paling menentukan. Banyak posisi bisa terbuka bersamaan; konfirmasi tambahan (sweep, Fibonacci, CHoCH) diuji dan tidak membantu.',
    note: 'Ditambah 12 Des 2026 menggantikan L8. Aturan bebas look-ahead (paritas bot vs riset 99,5%). Hasil live biasanya di bawah backtest.',
  },
  iv: {
    name: 'IFVG',
    subtitle: 'Inverse Fair Value Gap · 24j Bergulir',
    side: 'SELL',
    pattern: 'ifvg',
    tf: 'H6',
    schedule: 'Tiap 6 jam · 00, 06, 12, 18 UTC',
    entry: 'FVG naik 24j jebol ke bawah di bawah EMA50 (body merah ≥ 0,8 ATR)',
    concept: 'Menangkap jebakan buyer (bull trap): koin yang sedang tren turun sempat memantul membuat celah naik (FVG), lalu gagal bertahan dan jebol kembali ke bawah zona FVG.',
    coins: 'Semua USDT likuid (vol 30h ≥ $20 jt)',
    rr: 'RR 1:2',
    rrRatio: 2,
    slRange: '6% – 11%',
    tpRange: '12% – 22%',
    holdShort: 'Maks 10 hari',
    sl: 'max(fvg_high − close + 0,25 ATR, 1,0 ATR) · jarak 1%–12%',
    tp: '2 × jarak SL (RR 1:2)',
    timeStop: 'Maks 10 hari (240 jam) · rata-rata tahan ~6 hari',
    quota: 'Default maks 3 posisi (atur 0–10)',
    priority: 'Prioritas #1 · Risiko 1,0×',
    steps: [
      { title: 'Candle 24 jam bergulir', desc: 'Setiap tutup H6 (00/06/12/18 UTC), 4 candle H6 terakhir digabung menjadi candle 24 jam.' },
      { title: 'Ada Bullish FVG aktif', desc: 'Celah naik (low[k] > high[k−2]) lebar ≥ 0,25 × ATR14 dengan usia maksimal 8 hari.' },
      { title: 'Inversi FVG + tren turun', desc: 'Close 24 jam menembus ke bawah batas bawah FVG saat harga berada di bawah EMA50.' },
      { title: 'Konfirmasi body merah', desc: 'Body merah ≥ 0,8 × ATR14. Jika banyak sinyal bersamaan, body/ATR terbesar diambil duluan.' },
    ],
    facts: [['Win Rate', '50,3%'], ['Trade / bln', '±5,0'], ['Profit Factor', '1,42'], ['Rata-rata', '+0,20R'], ['Total 6 Thn', '+69,1R'], ['Max DD', '15,0R']],
    extra: [['Standalone PF', '1,63'], ['Harsh 2× Biaya', '1,56'], ['OOS 2025–26', '1,65'], ['Data 5m Asli', 'PF 1,75']],
    years: [['2021', 8.7], ['2022', 19.7], ['2023', 0.3], ['2024', 20.1], ['2025', 16.4], ['2026', 8.0]],
    period: '2021–Okt 2026 · 155 koin · Binance',
    strengths: 'Hijau di 6/6 tahun, paling kebal biaya (Harsh 2× PF 1,56), hampir tak pernah tersapu di hari terburuk.',
    risks: 'Sinyal lebih jarang (±5/bln) dan posisi ditahan lebih lama (~6 hari) karena memakai candle 24 jam.',
    note: 'Prioritas #1 dari 4 strategi. Angka 2026 sampai Oktober.',
  },
  sq: {
    name: 'SQZ',
    subtitle: 'Volatility Squeeze Breakdown · H4',
    side: 'SELL',
    pattern: 'sqz',
    tf: 'H4',
    schedule: 'Tiap 4 jam · 00, 04, 08, 12, 16, 20 UTC',
    entry: 'Volatilitas H4 menyempit lalu close jebol low 20 candle (body ≥ 1,2 ATR)',
    concept: 'Menangkap ledakan turun setelah fase diam: volatilitas H4 menyempit tajam (kompresi), lalu pecah ke bawah menembus low 20 candle dengan dorongan merah besar.',
    coins: 'Semua USDT likuid (vol 30h ≥ $20 jt)',
    rr: 'RR 1:2',
    rrRatio: 2,
    slRange: '2,5% – 5%',
    tpRange: '5% – 10%',
    holdShort: 'Maks 4 hari',
    sl: 'close + 1,5 × ATR14(H4) · jarak 1%–12%',
    tp: '2 × jarak SL (RR 1:2)',
    timeStop: 'Maks 4 hari (96 jam) · rata-rata tahan ~29 jam',
    quota: 'Default maks 3 posisi (atur 0–6)',
    priority: 'Prioritas #2 · Risiko 1,0×',
    steps: [
      { title: 'Kompresi volatilitas H4', desc: 'Pada 1–2 candle H4 sebelumnya, rasio ATR14 / ATR60 < 0,68 (pergerakan sangat sempit).' },
      { title: 'Jebol low 20 candle', desc: 'Close H4 menembus harga terendah 20 candle H4 sebelumnya.' },
      { title: 'Body merah besar', desc: 'Body merah (open − close) minimal 1,2 × ATR14(H4), tanda tekanan jual kuat.' },
      { title: 'Tanpa filter tren D1', desc: 'Berjalan di semua kondisi pasar; rasio body/ATR terbesar diambil lebih dulu.' },
    ],
    facts: [['Win Rate', '44,8%'], ['Trade / bln', '±5,5'], ['Profit Factor', '1,42'], ['Rata-rata', '+0,23R'], ['Total 6 Thn', '+89,0R'], ['Max DD', '10,6R']],
    extra: [['Standalone PF', '1,52'], ['Harsh 2× Biaya', '1,42'], ['OOS 2025–26', '1,33'], ['Data 5m Asli', 'PF 1,65']],
    years: [['2021', 12.9], ['2022', 23.6], ['2023', 3.1], ['2024', 23.7], ['2025', 23.3], ['2026', 5.9]],
    period: '2021–Okt 2026 · 155 koin · Binance',
    strengths: 'Hijau di 6/6 tahun (termasuk bull 2021 & 2024) dengan drawdown paling dangkal (10,6R).',
    risks: 'Win rate ~45%; karena sama-sama di H4 dengan ALTS, bisa kena SL bersamaan saat short-squeeze cepat.',
    note: 'Prioritas #2 dari 4 strategi. Angka 2026 sampai Oktober.',
  },
  bh: {
    name: 'BIGB',
    subtitle: 'Bitcoin Impulse Basket · H1',
    side: 'BUY',
    pattern: 'bigb',
    tf: 'H1',
    schedule: 'Tiap 1 jam · setiap tutup H1',
    entry: 'BTC naik ≥ 2,2% dalam 2 jam saat tren naik → beli BTC, ETH, SOL',
    concept: 'Menunggangi impuls bullish utama: saat Bitcoin sedang tren naik dan melesat ≥ 2,2% dalam 2 jam, bot membeli koin kapitalisasi terbesar lalu keluar cepat maksimal 12 jam.',
    coins: 'BTC → ETH → SOL (maks 6: +BNB XRP DOGE)',
    rr: 'RR 1:2',
    rrRatio: 2,
    slRange: '1,5% – 3%',
    tpRange: '3% – 6%',
    holdShort: 'Maks 12 jam',
    sl: 'close − 1,8 × ATR14(H1) per koin · jarak 0,5%–10%',
    tp: '2 × jarak SL (RR 1:2)',
    timeStop: 'Maks 12 jam (±48% trade tutup di batas waktu ini)',
    quota: 'Default maks 3 posisi (BTC/ETH/SOL, atur 0–6)',
    priority: 'Prioritas #3 · Risiko 1,0×',
    steps: [
      { title: 'Tren besar BTC naik', desc: 'Close D1 BTC > EMA50(D1) dan close H1 BTC > EMA200(H1).' },
      { title: 'Impuls 2 jam pertama', desc: 'Kenaikan 2 jam BTC menembus ≥ +2,2% (candle 1 jam sebelumnya masih di bawah 2,2%).' },
      { title: 'Beli koin besar berurutan', desc: 'BUY serentak mulai BTC, ETH, SOL (default 3 koin), lanjut BNB, XRP, DOGE bila kuota dinaikkan.' },
      { title: 'Tutup cepat 12 jam', desc: 'Masing-masing koin punya SL/TP sendiri; sisanya ditutup pasar tepat setelah 12 jam.' },
    ],
    facts: [['Win Rate', '50,5%'], ['Trade / bln', '±7,9'], ['Profit Factor', '1,52'], ['Rata-rata', '+0,20R'], ['Total 6 Thn', '+113,5R'], ['Max DD', '17,7R']],
    extra: [['Standalone PF', '1,51'], ['Harsh 2× Biaya', '1,29'], ['Tutup 12 Jam', '±48%'], ['Data 5m Asli', 'PF 1,64']],
    years: [['2021', 40.5], ['2022', -1.5], ['2023', 29.4], ['2024', 45.6], ['2025', -14.7], ['2026', 13.6]],
    period: '2021–Okt 2026 · 6 koin besar · Binance',
    strengths: 'Mesin BUY penyeimbang berkorelasi negatif dengan 3 strategi SELL, panen besar di tahun bull.',
    risks: 'Rugi tipis di tahun bear/choppy (2022, 2025); 3 koin bisa kena SL bersamaan jika BTC fakeout.',
    note: 'Prioritas #3 dari 4 strategi. Angka 2026 sampai Oktober.',
  },
  a2: {
    name: 'ALTS',
    subtitle: 'H4 Support Breakdown · Altcoin',
    side: 'SELL',
    pattern: 'alts',
    tf: 'H4',
    schedule: 'Tiap 4 jam · 00, 04, 08, 12, 16, 20 UTC',
    entry: 'Support pivot H4 jebol di tren turun (body ≥ 1,5 ATR, BTC tidak anjlok)',
    concept: 'Menjual altcoin ber-tren turun saat support pivot pentingnya jebol oleh candle merah besar, ditahan jika BTC baru anjlok > 4% dalam 24 jam agar tidak telat masuk.',
    coins: 'Semua altcoin likuid (vol 30h ≥ $20 jt, non-BTC)',
    rr: 'RR 1:2',
    rrRatio: 2,
    slRange: '2% – 4%',
    tpRange: '4% – 8%',
    holdShort: 'Maks 21 hari',
    sl: 'close + 1,0 × ATR14(H4) · jarak 1%–15%',
    tp: '2 × jarak SL (RR 1:2)',
    timeStop: 'Maks 21 hari (504 jam)',
    quota: 'Default maks 3 posisi (atur 0–6)',
    priority: 'Prioritas #4 · Risiko 1,0×',
    steps: [
      { title: 'Tren turun berlapis', desc: 'Close D1 < EMA50(D1) dan EMA100(H4) < EMA400(H4) (dari 1.500 candle H4).' },
      { title: 'Support pivot 5-bar jebol', desc: 'Low terendah 5 candle kiri-kanan (10 terbaru, dipakai sekali) ditembus close H4 ke bawah.' },
      { title: 'Body merah ≥ 1,5 ATR', desc: 'Candle penembus harus punya body merah minimal 1,5 × ATR14(H4).' },
      { title: 'Filter rem BTC (−4%/24j)', desc: 'Dilewati otomatis jika BTC sudah turun > 4% dalam 24 jam terakhir.' },
    ],
    facts: [['Win Rate', '44,2%'], ['Trade / bln', '±9,2'], ['Profit Factor', '1,42'], ['Rata-rata', '+0,25R'], ['Total 6 Thn', '+163,9R'], ['Max DD', '25,7R']],
    extra: [['Standalone PF', '1,40'], ['Harsh 2× Biaya', '1,27'], ['OOS 2025–26', '1,38'], ['Data 5m Asli', 'PF 1,38']],
    years: [['2021', -6.7], ['2022', 46.9], ['2023', 23.7], ['2024', 32.0], ['2025', 69.5], ['2026', -2.4]],
    period: '2021–Okt 2026 · 155 koin · Binance',
    strengths: 'Penyumbang frekuensi terbesar (±9,2/bln) yang mengangkat portofolio ke ~28/bln & 76% bulan hijau.',
    risks: 'DD sendirian lebih dalam; pada short-squeeze H4 mendadak bisa terkena SL bersamaan dengan SQZ.',
    note: 'Prioritas #4 dari 4 strategi. Bisa dimatikan kapan saja di Kontrol bot.',
  },
  v2: {
    name: 'v1 XAU',
    subtitle: 'Daily Volatility Breakout · Emas',
    side: 'BOTH',
    pattern: 'break_buy',
    tf: 'M15',
    schedule: 'Tiap 15 menit · jam buka XAUUSD',
    entry: 'Close M15 tembus open hari ± 0,5 range kemarin searah tren H4 & D1',
    concept: 'Breakout level volatilitas harian emas searah tren besar, dilengkapi geser SL ke impas (BEP) begitu profit mencapai +1R.',
    coins: 'Emas (XAUUSD) · MetaTrader 5',
    rr: 'RR 1:2 (+BEP)',
    rrRatio: 2,
    slRange: '0,35 ATR D1',
    tpRange: '2× SL',
    holdShort: 'Sampai TP/SL/BEP',
    sl: 'level ∓ 0,35 × ATR14(D1) · geser ke entry saat +1R',
    tp: '2 × jarak SL (RR 1:2)',
    timeStop: 'Tidak ada (tutup di TP, SL, atau BEP)',
    quota: 'Maks 1 entry per arah per blok 4 jam',
    priority: 'EA MT5 · XAUUSD',
    steps: [
      { title: 'Level harian otomatis', desc: 'Open hari ini ± 0,5 × range kemarin (Senin memakai range Jumat).' },
      { title: 'Tren H4 & D1 searah', desc: 'BUY: H4 > EMA50 > EMA200 & D1 > EMA50; SELL kebalikannya + EMA50 D1 < EMA200.' },
      { title: 'Breakout M15 + BEP +1R', desc: 'Body candle ≥ 0,5 × ATR M15; setelah menyentuh +1R, SL digeser ke harga masuk.' },
    ],
    facts: [['Win Rate', '34%'], ['Trade / bln', '±5,0'], ['Impas (BEP)', '23%'], ['Rata-rata', '+0,19R'], ['Per tahun', '±+11R'], ['Max DD', '17R']],
    period: '2004–2026 · Exness Raw Spread + swap',
    strengths: 'Teruji 22 tahun (hanya 2 tahun rugi) dan bekerja di tren naik maupun turun.',
    risks: 'Sekitar 23% trade berakhir impas (BEP) saat pasar bolak-balik.',
    note: 'Biaya Exness Raw Spread + swap, 2004–2026.',
  },
  v1: {
    name: 'v1 Level',
    subtitle: 'Multi-Touch Swing Breakout · Emas',
    side: 'BUY',
    pattern: 'break_buy',
    tf: 'H1',
    schedule: 'Tiap 1 jam · setiap tutup H1',
    entry: 'Close H1 tembus swing high yang sudah disentuh 2–3× searah tren',
    concept: 'Membeli breakout resistensi H1 yang sudah diuji 2–3 kali tanpa tembus sebelumnya.',
    coins: 'Emas (XAUUSD) · BUY saja · MT5',
    rr: 'RR 1:2',
    rrRatio: 2,
    slRange: '1,5 ATR H1',
    tpRange: '2× SL',
    holdShort: 'Sampai TP/SL',
    sl: 'level − 1,5 × ATR14(H1) · tanpa BEP',
    tp: '2 × jarak SL (RR 1:2)',
    timeStop: 'Tidak ada (tutup di TP atau SL)',
    quota: 'Sinyal ke-2 hari sama dilewati',
    priority: 'EA MT5 · XAUUSD',
    steps: [
      { title: 'Swing high H1 valid', desc: 'Pivot 3 candle kiri-kanan maksimal 119 candle lalu, belum pernah ditembus close.' },
      { title: 'Disentuh 2–3 kali', desc: 'Harga menguji level dalam jarak 0,25 × ATR14(H1) sebanyak 2–3 kali.' },
      { title: 'Breakout kuat searah tren', desc: 'Close H1 tembus ke atas dengan body ≥ 1 × ATR14(H1) searah tren H4 & D1.' },
    ],
    facts: [['Win Rate', '47%'], ['Trade / bln', '±2,5'], ['Rata-rata', '+0,33R'], ['Per tahun', '±+10R'], ['Max DD', '10R'], ['Tahun rugi', '0 (2018–26)']],
    period: '2018–Okt 2026 · Exness Raw Spread',
    strengths: '0 tahun rugi sejak 2018 dengan DD sangat kecil (10R) dan rata-rata +0,33R/trade.',
    risks: 'Frekuensi rendah (±2,5 trade/bln) dan khusus BUY saja.',
    note: 'BUY saja sejak EA v1.06.',
  },
  nas: {
    name: 'v1 NAS',
    subtitle: 'NY Continuation Breakout · US100',
    side: 'BOTH',
    pattern: 'break_buy',
    tf: 'H1',
    schedule: 'Tiap 1 jam · 10:00–16:00 NY',
    entry: 'Breakout lanjutan 20 candle H1 pada jam bursa New York (10–16 NY)',
    concept: 'Mengikuti momentum tren Nasdaq saat bursa AS aktif dengan syarat breakout lanjutan.',
    coins: 'Nasdaq (US100) · BUY & SELL · MT5',
    rr: 'RR 1:2',
    rrRatio: 2,
    slRange: '0,2 ATR D1',
    tpRange: '2× SL',
    holdShort: 'Sampai TP/SL',
    sl: 'close ∓ 0,2 × ATR14(D1)',
    tp: '2 × jarak SL (RR 1:2)',
    timeStop: 'Tidak ada (tutup di TP atau SL)',
    quota: 'Maks 1 posisi Nasdaq aktif',
    priority: 'EA MT5 · US100',
    steps: [
      { title: 'Jam bursa New York', desc: 'Hanya aktif pukul 10:00–16:00 waktu New York.' },
      { title: 'Breakout 20 candle H1', desc: 'Close H1 menembus high/low 20 candle sebelumnya searah tren H4 & D1.' },
      { title: 'Breakout lanjutan', desc: 'Ada breakout searah maksimal 2 candle H1 sebelumnya.' },
    ],
    facts: [['Win Rate', '43%'], ['Trade / bln', '±6,0'], ['Rata-rata', '+0,21R'], ['Per tahun', '±+15R'], ['Max DD', '16R'], ['Tahun rugi', '0 (2018–26)']],
    period: '2018–2026 · Exness USTEC + swap',
    strengths: 'Kuat saat Nasdaq tren naik maupun turun, 0 tahun rugi sejak 2018.',
    risks: 'Cenderung lesu saat Nasdaq bergerak sideways sempit.',
    note: 'Biaya USTEC Exness + swap, 2018–2026.',
  },
  ibs: {
    name: 'NAS IBS',
    subtitle: 'Internal Bar Strength Dip-Buy · US100',
    side: 'BUY',
    pattern: 'dip_buy',
    tf: 'D1',
    schedule: 'Harian · 19:00 waktu New York',
    entry: 'Tutup harian NY lemah (IBS ≤ 0,2 & RSI2 < 25) → beli jam 19:00 NY',
    concept: 'Membeli pantulan pendek Nasdaq setelah hari bursa ditutup dekat titik terendah.',
    coins: 'Nasdaq (US100) · BUY saja · EA v1.08',
    rr: 'RR 1:0,5',
    rrRatio: 0.5,
    slRange: '1,5 ATR D1',
    tpRange: '0,5× SL',
    holdShort: 'Sampai TP/SL',
    sl: '1,5 × ATR14(D1)',
    tp: '0,5 × jarak SL (RR 1:0,5)',
    timeStop: 'Tidak ada',
    quota: 'Maks 1 posisi Nasdaq aktif',
    priority: 'EA v1.08 · US100',
    steps: [
      { title: 'Tutup dekat low', desc: 'IBS harian NY = (close − low)/(high − low) ≤ 0,2 dan RSI(2) < 25.' },
      { title: 'Beli jam 19:00 NY', desc: 'Masuk BUY 1 jam setelah pasar dibuka lagi.' },
    ],
    facts: [['Win Rate', '75%'], ['Trade / bln', '±1,8'], ['Rata-rata', '+0,10R'], ['Per tahun', '±+2,2R'], ['Max DD', '5R'], ['Tahun rugi', '1 (2022)']],
    years: [['2018', 0.9], ['2019', 1.1], ['2020', 5.2], ['2021', 0.5], ['2022', -2.3], ['2023', 5.8], ['2024', 2.0], ['2025', 3.7], ['2026', 2.4]],
    period: '2018–Okt 2026 · Exness USTEC',
    strengths: 'Win rate tinggi (75%) dan DD sangat kecil (5R).',
    risks: 'Target kecil (0,5R), sempat rugi di bear market 2022.',
    note: 'Metode tambahan EA v1.08.',
  },
  n2: {
    name: 'NAS N2',
    subtitle: 'H4 Deep Pullback Dip-Buy · US100',
    side: 'BUY',
    pattern: 'dip_buy',
    tf: 'H4',
    schedule: 'Tiap 4 jam · open candle H4',
    entry: 'Close H4 jatuh jauh di bawah EMA20 (−2,2 ATR) saat tren D1 masih naik',
    concept: 'Membeli koreksi tajam H4 selama tren besar harian Nasdaq masih di atas EMA200.',
    coins: 'Nasdaq (US100) · BUY saja · EA v1.08',
    rr: 'RR 1:1',
    rrRatio: 1,
    slRange: '2,5 ATR H4',
    tpRange: '1× SL',
    holdShort: 'Sampai TP/SL',
    sl: '2,5 × ATR14(H4)',
    tp: '1 × jarak SL (RR 1:1)',
    timeStop: 'Tidak ada',
    quota: 'Maks 1 posisi Nasdaq aktif',
    priority: 'EA v1.08 · US100',
    steps: [
      { title: 'Tren D1 masih naik', desc: 'Close D1 kemarin di atas EMA200(D1).' },
      { title: 'Deviasi ekstrem H4', desc: 'Close H4 < EMA20(H4) − 2,2 × ATR14(H4) → BUY di open berikutnya.' },
    ],
    facts: [['Win Rate', '58%'], ['Trade / bln', '±1,9'], ['Rata-rata', '+0,12R'], ['Per tahun', '±+2,8R'], ['Max DD', '7R'], ['Tahun rugi', '2 (2020, 22)']],
    years: [['2018', 2.6], ['2019', 5.0], ['2020', -1.5], ['2021', 8.9], ['2022', -5.2], ['2023', 5.9], ['2024', 3.8], ['2025', 0.1], ['2026', 5.4]],
    period: '2018–Okt 2026 · Exness USTEC',
    strengths: 'Win rate 58% dengan drawdown ringan (7R).',
    risks: 'Lemah saat pasar turun panjang seperti 2022.',
    note: 'Metode tambahan EA v1.08.',
  },
  n1: {
    name: 'NAS N1',
    subtitle: 'Afternoon Sell-off Rebound · US100',
    side: 'BUY',
    pattern: 'dip_buy',
    tf: 'H1',
    schedule: 'Senin–Jumat · 16:00 NY',
    entry: 'Sore hari 13–16 NY turun tajam ≥ 1,8 ATR → beli saat pasar AS tutup',
    concept: 'Membeli pantulan penutupan bursa AS setelah aksi jual sore hari yang ekstrem.',
    coins: 'Nasdaq (US100) · BUY saja · EA v1.08',
    rr: 'RR 1:1',
    rrRatio: 1,
    slRange: '1,2 ATR D1',
    tpRange: '1× SL',
    holdShort: 'Sampai TP/SL',
    sl: '1,2 × ATR14(D1)',
    tp: '1 × jarak SL (RR 1:1)',
    timeStop: 'Tidak ada',
    quota: 'Maks 1 posisi Nasdaq aktif',
    priority: 'EA v1.08 · US100',
    steps: [
      { title: 'Jual sore ekstrem', desc: '13:00–16:00 NY turun ≥ 1,8 × ATR14(H1).' },
      { title: 'Masuk jam 16:00 NY', desc: 'Buka BUY saat penutupan pasar AS.' },
    ],
    facts: [['Win Rate', '60%'], ['Trade / bln', '±1,8'], ['Rata-rata', '+0,13R'], ['Per tahun', '±+2,9R'], ['Max DD', '8R'], ['Tahun rugi', '2 (2018, 26)']],
    years: [['2018', -1.4], ['2019', 2.9], ['2020', 16.6], ['2021', 0.3], ['2022', 0.9], ['2023', 3.3], ['2024', 1.8], ['2025', 2.3], ['2026', -0.8]],
    period: '2018–Okt 2026 · Exness USTEC',
    strengths: 'Win rate 60%, menangkap pantulan akhir sesi AS.',
    risks: 'Edge paling tipis; sebagian besar untung datang dari 2020.',
    note: 'Metode tambahan EA v1.08.',
  },
};

/** Crisp minimalist vector schematic of each strategy's exact entry / SL / TP geometry. */
function PatternDiagram({ s }: { s: StrategyDossier }) {
  const c = (x: number, o: number, cl: number, hi: number, lo: number, bull: boolean) => (
    <g key={x}>
      <line x1={x} y1={hi} x2={x} y2={lo} stroke={bull ? 'var(--up)' : 'var(--down)'} strokeWidth="1.4" strokeLinecap="round" opacity="0.85" />
      <rect x={x - 4.5} y={Math.min(o, cl)} width="9" height={Math.max(3, Math.abs(cl - o))} rx="2" fill={bull ? 'var(--up)' : 'var(--down)'} />
    </g>
  );

  // the gates a signal must pass, as plain labelled boxes under the chart (P12S / SQZ-A)
  const gates = (y: number, items: string[]) => items.map((t, i) => {
    const w = 96, x = 8 + i * (w + (320 - 16 - w * items.length) / Math.max(1, items.length - 1));
    return <g key={t}><rect x={x} y={y} width={w} height="18" rx="5" fill="var(--sunk)" stroke="var(--line-2)" strokeWidth="1" /><text x={x + w / 2} y={y + 12.5} textAnchor="middle" className="si-lbl m">{t}</text></g>;
  });
  const direct = s.pattern === 'p12s' || s.pattern === 'sqza';
  const label = s.pattern === 'p12s'
    ? 'Ilustrasi P12S: 2 jam terakhir merah kuat dan tutup di bawah low 24 jam, Market SELL langsung saat candle 15 menit tutup tanpa retest, SL 1,2 ATR di atas, TP 2R di bawah. Syarat: funding minimal 0, L/S top trader BTC minimal 1,15, BTC di bawah EMA50 dan BTC 24 jam tidak turun lebih dari 5%'
    : s.pattern === 'sqza'
      ? 'Ilustrasi SQZ-A: candle 60 menit hijau kuat (body minimal 45%) tutup di atas high 6 jam dengan volume minimal 2 kali rata-rata, Market BUY langsung saat candle 15 menit tutup, SL 2 ATR di bawah, TP 2R di atas. Syarat: funding maksimal 0, pembeli agresif minimal 53%, BTC di atas EMA20'
      : `Ilustrasi pola ${s.name}`;

  return (
    <div className="si-viz">
      <div className="si-viz-head">
        <span>Ilustrasi pola entry</span>
        <span className="si-viz-tf">{s.tf} · {s.rr}</span>
      </div>
      <svg viewBox={`0 0 320 ${direct ? 152 : 126}`} className="si-svg" role="img" aria-label={label}>
        {s.pattern === 'p12s' ? <>
          {/* low of the 24 hours before, then one strong red 2-hour candle closing below it: SELL at once on that 15-minute close (no retest) */}
          <line x1="10" y1="52" x2="196" y2="52" stroke="var(--ink)" strokeWidth="1.1" strokeDasharray="3 2" opacity="0.6" />
          <text x="12" y="67" className="si-lbl m">Low 24 jam</text>
          {c(30, 28, 38, 24, 42, false)}
          {c(54, 38, 32, 29, 45, true)}
          {c(78, 32, 44, 30, 52, false)}
          {c(102, 44, 38, 36, 49, true)}
          {c(126, 38, 46, 35, 50, false)}
          {c(158, 40, 80, 37, 84, false)}
          <text x="158" y="30" textAnchor="middle" className="si-lbl m">2 jam merah kuat</text>
          <line x1="150" y1="44" x2="306" y2="44" stroke="var(--down)" strokeWidth="1.2" strokeDasharray="4 3" />
          <text x="304" y="39" textAnchor="end" className="si-lbl d">SL 1,2 ATR</text>
          <line x1="150" y1="120" x2="306" y2="120" stroke="var(--up)" strokeWidth="1.2" strokeDasharray="4 3" />
          <text x="304" y="115" textAnchor="end" className="si-lbl u">TP 2R</text>
          <path d="M168 84 Q 218 100, 260 113" fill="none" stroke="var(--mute)" strokeWidth="1.4" strokeDasharray="3 3" />
          <circle cx="158" cy="80" r="4" fill="var(--ink)" />
          <text x="170" y="77" className="si-lbl k">SELL</text>
          <text x="206" y="77" className="si-lbl m">saat 15 mnt tutup</text>
          {gates(130, ['Funding ≥ 0', 'L/S top ≥ 1,15', 'BTC < EMA50'])}
        </> : s.pattern === 'sqza' ? <>
          {/* high of the 6 hours before, quiet candles under it, then a green 60-minute candle closing above with a volume surge: BUY at once on that close */}
          <line x1="10" y1="64" x2="150" y2="64" stroke="var(--ink)" strokeWidth="1.1" strokeDasharray="3 2" opacity="0.6" />
          <text x="12" y="58" className="si-lbl m">High 6 jam</text>
          {c(30, 86, 78, 74, 90, true)}
          {c(52, 78, 84, 70, 88, false)}
          {c(74, 84, 76, 69, 88, true)}
          {c(96, 76, 82, 70, 86, false)}
          {c(118, 82, 75, 68, 86, true)}
          {c(140, 75, 80, 68, 84, false)}
          {c(166, 90, 50, 46, 94, true)}
          <line x1="150" y1="12" x2="306" y2="12" stroke="var(--up)" strokeWidth="1.2" strokeDasharray="4 3" />
          <text x="304" y="26" textAnchor="end" className="si-lbl u">TP 2R</text>
          <line x1="150" y1="84" x2="306" y2="84" stroke="var(--down)" strokeWidth="1.2" strokeDasharray="4 3" />
          <text x="304" y="97" textAnchor="end" className="si-lbl d">SL 2 ATR</text>
          <path d="M176 46 Q 220 30, 260 18" fill="none" stroke="var(--mute)" strokeWidth="1.4" strokeDasharray="3 3" />
          <circle cx="166" cy="50" r="4" fill="var(--ink)" />
          <text x="178" y="54" className="si-lbl k">BUY</text>
          <text x="206" y="54" className="si-lbl m">saat candle tutup</text>
          <line x1="10" y1="124" x2="196" y2="124" stroke="var(--line-2)" strokeWidth="1" />
          {[30, 52, 74, 96, 118, 140].map((x, i) => <rect key={x} x={x - 4.5} y={124 - [6, 5, 7, 5, 6, 5][i]} width="9" height={[6, 5, 7, 5, 6, 5][i]} rx="1.5" fill="var(--mute)" />)}
          <rect x={161.5} y={100} width="9" height="24" rx="1.5" fill="var(--ink)" />
          <text x="180" y="116" className="si-lbl m">Volume ≥ 2×</text>
          {gates(130, ['Funding ≤ 0', 'Pembeli ≥ 53%', 'BTC > EMA20'])}
        </> : s.pattern === 'ifvg' ? <>
          {/* Declining EMA50 above */}
          <path d="M12 18 Q 140 24, 308 38" fill="none" stroke="var(--mute)" strokeWidth="1.2" strokeDasharray="3 3" opacity="0.7" />
          <text x="16" y="13" className="si-lbl m">EMA50 (tren turun)</text>
          {/* Shaded Bullish FVG zone */}
          <rect x="44" y="42" width="166" height="22" rx="3" fill="var(--up)" opacity="0.12" />
          <line x1="44" y1="64" x2="210" y2="64" stroke="var(--ink)" strokeWidth="1" strokeDasharray="2 2" opacity="0.55" />
          <text x="50" y="56" className="si-lbl u">Zona Bullish FVG</text>
          {/* SL above FVG high */}
          <line x1="176" y1="30" x2="306" y2="30" stroke="var(--down)" strokeWidth="1.2" strokeDasharray="4 3" />
          <text x="304" y="25" textAnchor="end" className="si-lbl d">SL</text>
          {/* TP 2x below */}
          <line x1="176" y1="112" x2="306" y2="112" stroke="var(--up)" strokeWidth="1.2" strokeDasharray="4 3" />
          <text x="304" y="107" textAnchor="end" className="si-lbl u">TP 2×</text>
          {/* Candles forming FVG then inverting cleanly below */}
          {c(38, 76, 66, 64, 80, true)}
          {c(62, 66, 44, 41, 69, true)}
          {c(86, 44, 36, 33, 42, true)}
          {c(114, 38, 48, 35, 52, false)}
          {c(142, 48, 56, 45, 60, false)}
          {c(176, 52, 76, 49, 80, false)}
          {/* Follow-through toward TP */}
          <path d="M184 76 Q 235 88, 278 109" fill="none" stroke="var(--down)" strokeWidth="1.6" strokeDasharray="3 3" opacity="0.75" />
          <circle cx="176" cy="76" r="4" fill="var(--ink)" />
          <text x="190" y="79" className="si-lbl k">SELL</text>
        </> : s.pattern === 'sqz' ? <>
          {/* Narrowing squeeze funnel */}
          <path d="M24 28 L 154 46 M24 78 L 154 62" fill="none" stroke="var(--mute)" strokeWidth="1.2" strokeDasharray="3 3" opacity="0.7" />
          <text x="26" y="22" className="si-lbl m">Kompresi ATR14/ATR60 &lt; 0,68</text>
          {/* Low 20 floor */}
          <line x1="20" y1="68" x2="210" y2="68" stroke="var(--ink)" strokeWidth="1" strokeDasharray="2 2" opacity="0.55" />
          <text x="24" y="81" className="si-lbl m">Low 20 candle</text>
          {/* SL & TP */}
          <line x1="176" y1="36" x2="306" y2="36" stroke="var(--down)" strokeWidth="1.2" strokeDasharray="4 3" />
          <text x="304" y="31" textAnchor="end" className="si-lbl d">SL 1,5 ATR</text>
          <line x1="176" y1="114" x2="306" y2="114" stroke="var(--up)" strokeWidth="1.2" strokeDasharray="4 3" />
          <text x="304" y="109" textAnchor="end" className="si-lbl u">TP 2×</text>
          {/* Compressing candles then sharp red break */}
          {c(42, 42, 62, 34, 67, false)}
          {c(68, 58, 44, 40, 64, true)}
          {c(94, 48, 58, 45, 62, false)}
          {c(120, 56, 49, 47, 60, true)}
          {c(146, 51, 56, 49, 59, false)}
          {c(176, 54, 80, 52, 83, false)}
          <path d="M184 80 Q 232 94, 276 111" fill="none" stroke="var(--down)" strokeWidth="1.6" strokeDasharray="3 3" opacity="0.75" />
          <circle cx="176" cy="80" r="4" fill="var(--ink)" />
          <text x="190" y="83" className="si-lbl k">SELL</text>
        </> : s.pattern === 'bigb' ? <>
          {/* Rising EMA trend */}
          <path d="M12 106 Q 150 96, 308 82" fill="none" stroke="var(--mute)" strokeWidth="1.2" strokeDasharray="3 3" opacity="0.7" />
          <text x="16" y="118" className="si-lbl m">Tren naik (D1 &gt; EMA50, H1 &gt; EMA200)</text>
          {/* Trigger line */}
          <line x1="20" y1="64" x2="215" y2="64" stroke="var(--ink)" strokeWidth="1" strokeDasharray="2 2" opacity="0.55" />
          <text x="24" y="59" className="si-lbl m">BTC +2,2% / 2 jam</text>
          {/* TP & SL */}
          <line x1="168" y1="16" x2="306" y2="16" stroke="var(--up)" strokeWidth="1.2" strokeDasharray="4 3" />
          <text x="304" y="12" textAnchor="end" className="si-lbl u">TP 2×</text>
          <line x1="168" y1="90" x2="306" y2="90" stroke="var(--down)" strokeWidth="1.2" strokeDasharray="4 3" />
          <text x="304" y="86" textAnchor="end" className="si-lbl d">SL 1,8 ATR</text>
          {/* 12h time stop */}
          <line x1="278" y1="22" x2="278" y2="86" stroke="var(--mute)" strokeWidth="1" strokeDasharray="2 3" opacity="0.7" />
          <text x="278" y="102" textAnchor="middle" className="si-lbl m">12j</text>
          {/* Candles */}
          {c(44, 86, 82, 79, 90, true)}
          {c(74, 82, 85, 79, 89, false)}
          {c(104, 84, 78, 75, 87, true)}
          {c(136, 78, 69, 67, 81, true)}
          {c(168, 69, 50, 47, 71, true)}
          <path d="M176 50 Q 225 32, 268 20" fill="none" stroke="var(--up)" strokeWidth="1.6" strokeDasharray="3 3" opacity="0.8" />
          <circle cx="168" cy="50" r="4" fill="var(--ink)" />
          <text x="182" y="53" className="si-lbl k">BUY</text>
        </> : s.pattern === 'alts' ? <>
          {/* Support line with pivot dots */}
          <line x1="20" y1="62" x2="215" y2="62" stroke="var(--ink)" strokeWidth="1.1" strokeDasharray="3 2" opacity="0.6" />
          <text x="24" y="75" className="si-lbl m">Low 10 candle H4</text>
          <circle cx="56" cy="62" r="2.8" fill="var(--mute)" />
          <circle cx="118" cy="62" r="2.8" fill="var(--mute)" />
          {/* SL & TP */}
          <line x1="176" y1="36" x2="306" y2="36" stroke="var(--down)" strokeWidth="1.2" strokeDasharray="4 3" />
          <text x="304" y="31" textAnchor="end" className="si-lbl d">SL 1,0 ATR</text>
          <line x1="176" y1="112" x2="306" y2="112" stroke="var(--up)" strokeWidth="1.2" strokeDasharray="4 3" />
          <text x="304" y="107" textAnchor="end" className="si-lbl u">TP 2×</text>
          {c(36, 40, 54, 37, 58, false)}
          {c(56, 54, 48, 46, 62, true)}
          {c(84, 48, 42, 39, 52, true)}
          {c(118, 46, 56, 44, 62, false)}
          {c(146, 55, 49, 46, 58, true)}
          {c(176, 51, 78, 49, 81, false)}
          <path d="M184 78 Q 230 92, 276 110" fill="none" stroke="var(--down)" strokeWidth="1.6" strokeDasharray="3 3" opacity="0.75" />
          <circle cx="176" cy="78" r="4" fill="var(--ink)" />
          <text x="190" y="81" className="si-lbl k">SELL</text>
        </> : s.pattern === 'ob' ? <>
          <rect x="46" y="76" width="262" height="14" rx="2" fill="var(--up-tint)" />
          <line x1="14" y1="46" x2="150" y2="46" stroke="var(--ink)" strokeWidth="1.1" strokeDasharray="3 2" opacity="0.55" />
          <text x="16" y="40" className="si-lbl m">Swing high</text>
          <text x="134" y="28" className="si-lbl u">BOS</text>
          <rect x="84" y="64" width="48" height="9" rx="2" fill="var(--warn-tint)" />
          <text x="136" y="72" className="si-lbl m">FVG</text>
          <text x="48" y="104" className="si-lbl m">Order block</text>
          <line x1="168" y1="83" x2="306" y2="83" stroke="var(--ink)" strokeWidth="1.2" />
          <circle cx="208" cy="83" r="4" fill="var(--ink)" />
          <text x="220" y="104" className="si-lbl k">LIMIT</text>
          <line x1="168" y1="18" x2="306" y2="18" stroke="var(--up)" strokeWidth="1.2" strokeDasharray="4 3" />
          <text x="304" y="14" textAnchor="end" className="si-lbl u">TP 2×</text>
          <line x1="168" y1="114" x2="306" y2="114" stroke="var(--down)" strokeWidth="1.2" strokeDasharray="4 3" />
          <text x="304" y="110" textAnchor="end" className="si-lbl d">SL</text>
          {c(28, 66, 58, 54, 70, true)}
          {c(54, 76, 90, 73, 94, false)}
          {c(92, 88, 60, 57, 92, true)}
          {c(124, 60, 34, 30, 64, true)}
          {c(176, 36, 60, 33, 63, false)}
          {c(208, 60, 83, 57, 86, false)}
          {c(250, 82, 54, 50, 86, true)}
          {c(284, 54, 30, 26, 57, true)}
        </> : s.pattern === 'dip_buy' ? <>
          <path d="M14 48 Q 160 40, 306 30" fill="none" stroke="var(--mute)" strokeWidth="1.2" strokeDasharray="3 3" opacity="0.7" />
          <text x="18" y="42" className="si-lbl m">Tren utama naik</text>
          <line x1="168" y1="24" x2="306" y2="24" stroke="var(--up)" strokeWidth="1.2" strokeDasharray="4 3" />
          <text x="304" y="19" textAnchor="end" className="si-lbl u">TP</text>
          <line x1="168" y1="108" x2="306" y2="108" stroke="var(--down)" strokeWidth="1.2" strokeDasharray="4 3" />
          <text x="304" y="103" textAnchor="end" className="si-lbl d">SL</text>
          {c(52, 54, 64, 50, 68, false)}
          {c(90, 64, 78, 62, 82, false)}
          {c(128, 78, 92, 75, 96, false)}
          {c(168, 92, 84, 80, 95, true)}
          <path d="M176 84 Q 228 54, 278 28" fill="none" stroke="var(--up)" strokeWidth="1.6" strokeDasharray="3 3" opacity="0.8" />
          <circle cx="168" cy="84" r="4" fill="var(--ink)" />
          <text x="182" y="87" className="si-lbl k">BUY</text>
        </> : <>
          <line x1="20" y1="62" x2="215" y2="62" stroke="var(--ink)" strokeWidth="1.1" strokeDasharray="3 2" opacity="0.6" />
          <text x="24" y="57" className="si-lbl m">Level breakout</text>
          <line x1="168" y1="18" x2="306" y2="18" stroke="var(--up)" strokeWidth="1.2" strokeDasharray="4 3" />
          <text x="304" y="14" textAnchor="end" className="si-lbl u">TP 2×</text>
          <line x1="168" y1="92" x2="306" y2="92" stroke="var(--down)" strokeWidth="1.2" strokeDasharray="4 3" />
          <text x="304" y="88" textAnchor="end" className="si-lbl d">SL</text>
          {c(48, 78, 68, 63, 82, true)}
          {c(84, 68, 74, 64, 77, false)}
          {c(122, 73, 66, 62, 76, true)}
          {c(168, 66, 46, 43, 68, true)}
          <path d="M176 46 Q 228 32, 276 21" fill="none" stroke="var(--up)" strokeWidth="1.6" strokeDasharray="3 3" opacity="0.8" />
          <circle cx="168" cy="46" r="4" fill="var(--ink)" />
          <text x="182" y="49" className="si-lbl k">ENTRY</text>
        </>}
      </svg>
    </div>
  );
}

const fmtUsd = (n: number) => `${n < 0 ? '−' : n > 0 ? '+' : ''}$${Math.abs(n).toFixed(2)}`;
type Tab = 'ringkas' | 'aturan' | 'backtest';
const TAB_ORDER: Record<Tab, number> = { ringkas: 0, aturan: 1, backtest: 2 };

export default function StrategyInfo({ k, live }: { k: string; live?: { win: number | null; closed: number; pnl?: number; open?: number } }) {
  const s = STRATEGY_INFO[k];
  const [tabState, setTabState] = useState<{ tab: Tab; dir: 'left' | 'right' | undefined }>({ tab: 'ringkas', dir: undefined });
  const tab = tabState.tab;
  const setTab = (next: Tab) => setTabState((cur) => ({
    tab: next,
    dir: TAB_ORDER[next] === TAB_ORDER[cur.tab] ? cur.dir : TAB_ORDER[next] > TAB_ORDER[cur.tab] ? 'left' : 'right',
  }));
  if (!s) return null;

  const max = s.years ? Math.max(...s.years.map((y) => Math.abs(y[1])), 1) : 1;
  const greenYrs = s.years ? s.years.filter(([, v]) => v > 0).length : 0;
  const sideCls = s.side === 'BOTH' ? 'm' : s.side === 'BUY' ? 'b' : 's';
  const sideLabel = s.side === 'BOTH' ? 'BUY & SELL' : s.side === 'BUY' ? '↗ BUY' : '↘ SELL';
  const slShare = Math.round((1 / (1 + s.rrRatio)) * 100);
  const tpShare = 100 - slShare;

  return (
    <div className="stack si">
      {/* Compact modern top bar */}
      <div className="si-top">
        <div className="si-hero-top">
          <span className={`si-side ${sideCls}`}>{sideLabel}</span>
          <span className="si-chip">{s.tf}</span>
          <span className="si-chip">{s.rr}</span>
          <span className="si-chip">{s.holdShort}</span>
        </div>
        <p className="si-sub">{s.subtitle}</p>
      </div>

      {/* Sliding segmented control */}
      <Seg
        full
        label="Bagian strategi"
        options={[['ringkas', 'Ringkasan'], ['aturan', 'Aturan'], ['backtest', 'Backtest']] as const}
        value={tab}
        onChange={setTab}
      />

      {tab === 'ringkas' ? (
        <div className="stack si-pane" key="ringkas" data-dir={tabState.dir}>
          <PatternDiagram s={s} />

          {/* Big 3 editorial KPIs */}
          <div className="si-big3">
            <div><small>{s.facts[0][0]}</small><strong>{s.facts[0][1]}</strong></div>
            <div><small>{s.facts[2][0]}</small><strong>{s.facts[2][1]}</strong></div>
            <div><small>{s.facts[1][0]}</small><strong>{s.facts[1][1]}</strong></div>
          </div>

          {/* Highlighted Kapan Entry */}
          <div className={`si-entry-box ${sideCls}`}>
            <small>Kapan entry · {s.schedule}</small>
            <span>{s.entry}</span>
          </div>

          {/* Visual Risk-Reward proportion bar */}
          <div className="si-rr-card">
            <div className="si-rr-head">
              <span className="neg">SL {s.slRange}</span>
              <span className="mute">{s.rr}</span>
              <span className="pos">TP {s.tpRange}</span>
            </div>
            <div className="si-rr-bar" aria-hidden>
              <span className="sl" style={{ width: `${slShare}%` }}>−1R</span>
              <span className="tp" style={{ width: `${tpShare}%` }}>+{String(s.rrRatio).replace('.', ',')}R</span>
            </div>
          </div>

          {/* Concise Strengths vs Real Risk */}
          <div className="si-split">
            <div className="si-note good">
              <small>Keunggulan</small>
              <p>{s.strengths}</p>
            </div>
            <div className="si-note warn">
              <small>Risiko Nyata</small>
              <p>{s.risks}</p>
            </div>
          </div>
        </div>
      ) : null}

      {tab === 'aturan' ? (
        <div className="stack si-pane" key="aturan" data-dir={tabState.dir}>
          <div className="si-card">
            <p className="si-concept">{s.concept}</p>
            <div className="si-meta">
              <div><small>Aset / Koin</small><strong>{s.coins}</strong></div>
              <div><small>Jadwal Cek</small><strong>{s.schedule}</strong></div>
              <div><small>Kuota Posisi</small><strong>{s.quota}</strong></div>
              <div><small>Prioritas & Bobot</small><strong>{s.priority}</strong></div>
            </div>
          </div>

          <div className="si-card">
            <div className="si-h">
              <span>Alur Syarat Entry</span>
              <span className="si-h-sub">{s.steps.length} langkah</span>
            </div>
            <ol className="si-steps">
              {s.steps.map((st, idx) => (
                <li key={st.title}>
                  <span className="si-num">{idx + 1}</span>
                  <div className="si-step-body">
                    <strong>{st.title}</strong>
                    <p>{st.desc}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>

          <div className="si-card">
            <p className="si-h">Keluar Posisi</p>
            <div className="si-exits">
              <div className="si-exit sl"><small>Stop Loss</small><strong>{s.sl}</strong></div>
              <div className="si-exit tp"><small>Take Profit</small><strong>{s.tp}</strong></div>
              <div className="si-exit tm"><small>Tutup Paksa</small><strong>{s.timeStop}</strong></div>
            </div>
          </div>
        </div>
      ) : null}

      {tab === 'backtest' ? (
        <div className="stack si-pane" key="backtest" data-dir={tabState.dir}>
          {s.years ? (
            <div className="si-card">
              <div className="si-yr-head">
                <strong>Hasil per Tahun (R)</strong>
                <small className="si-yr-pill">{greenYrs}/{s.years.length} tahun hijau</small>
              </div>
              <div className="si-years tall" style={{ gridTemplateColumns: `repeat(${s.years.length}, minmax(0, 1fr))` }} aria-label="Hasil per tahun">
                {s.years.map(([y, v]) => (
                  <span key={y} className="si-yr">
                    <strong className={v < 0 ? 'neg' : 'pos'}>{v > 0 ? '+' : ''}{Math.round(v)}R</strong>
                    <span className="si-bar"><i className={v < 0 ? 'neg' : ''} style={{ height: `${Math.max(10, (Math.abs(v) / max) * 100)}%` }} /></span>
                    <small>{y}</small>
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          <div className="si-card">
            <p className="si-h">Statistik Backtest <span>{s.period}</span></p>
            <div className="si-facts">
              {s.facts.map(([a, b]) => (
                <span key={a} className="si-kpi"><span className="k">{a}</span><strong>{b}</strong></span>
              ))}
            </div>
            {s.extra ? (
              <div className="si-extra">
                {s.extra.map(([a, b]) => (
                  <span key={a}><small>{a}</small><b>{b}</b></span>
                ))}
              </div>
            ) : null}
          </div>

          {live && (live.closed > 0 || (live.open ?? 0) > 0) ? (
            <div className="si-card si-live">
              <p className="si-h">Hasil Nyata (Live) <span>{live.open ? `${live.open} terbuka` : 'jurnal akun'}</span></p>
              <div className="si-facts">
                <span className="si-kpi"><span className="k">Trade selesai</span><strong>{live.closed}</strong></span>
                <span className="si-kpi"><span className="k">Win nyata</span><strong>{live.win == null ? '–' : `${Math.round(live.win * 100)}%`}</strong></span>
                <span className="si-kpi"><span className="k">Total P&L</span><strong className={(live.pnl ?? 0) > 0 ? 'pos' : (live.pnl ?? 0) < 0 ? 'neg' : ''}>{live.pnl == null ? '–' : fmtUsd(live.pnl)}</strong></span>
              </div>
            </div>
          ) : null}

          <p className="mute small">{s.note} Hasil backtest bukan jaminan hasil live.</p>
        </div>
      ) : null}
    </div>
  );
}
