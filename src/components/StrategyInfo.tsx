'use client';

/* Strategy detail dossier (opened when tapping any strategy card on the Trade page).
 * Crypto numbers: 155 Binance coins Jan 2021 – Oct 2026, fee + slippage + real funding, IQBA 4-strategy portfolio (max 3/strat, cap 10, equal risk 1R).
 * Forex numbers: Exness Raw Spread + swap (2004–2026 gold, 2018–2026 Nasdaq). Backtest results are not a promise. */

export interface StrategyStep { title: string; desc: string }
export interface StrategyDossier {
  name: string;
  subtitle: string;
  side: 'SELL' | 'BUY' | 'BOTH';
  tf: string;
  schedule: string;
  entry: string;
  concept: string;
  coins: string;
  rr: string;
  sl: string;
  tp: string;
  timeStop: string;
  quota: string;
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
  iv: {
    name: 'IFVG',
    subtitle: 'Inverse Fair Value Gap · 24j Bergulir',
    side: 'SELL',
    tf: 'H6',
    schedule: 'Tiap 6 jam · 00, 06, 12, 18 UTC',
    entry: 'FVG naik 24j jebol ke bawah di bawah EMA50 (body merah ≥ 0,8 ATR)',
    concept: 'Menangkap jebakan buyer (bull trap): koin yang sedang tren turun sempat memantul membuat celah naik (Bullish FVG), lalu gagal bertahan dan jebol kembali ke bawah zona FVG tersebut.',
    coins: 'Semua koin USDT perpetual likuid (vol 30h ≥ $20 jt)',
    rr: 'RR 1:2',
    sl: 'max(fvg_high − close + 0,25 ATR, 1,0 ATR) · jarak 1%–12%',
    tp: '2 × jarak SL (RR 1:2)',
    timeStop: 'Maks 10 hari (240 jam) · rata-rata tahan ~6 hari',
    quota: 'Default maks 3 posisi (atur 0–10) · Prioritas #1 · Risiko 1,0×',
    steps: [
      { title: 'Candle 24 jam bergulir', desc: 'Setiap tutup H6 (00/06/12/18 UTC), bot menggabungkan 4 candle H6 terakhir menjadi candle 24 jam yang baru tutup.' },
      { title: 'Ada Bullish FVG aktif', desc: 'Terbentuk celah naik (low[k] > high[k−2]) dengan lebar minimal 0,25 × ATR14 dan usia maksimal 8 hari.' },
      { title: 'Inversi FVG + tren turun', desc: 'Close 24 jam menembus ke bawah batas bawah FVG (close < fvg_low) saat close berada di bawah EMA50.' },
      { title: 'Konfirmasi dorongan merah', desc: 'Body candle merah kuat (open − close ≥ 0,8 × ATR14). Jika ada beberapa koin sekaligus, body/ATR terbesar diambil lebih dulu.' },
    ],
    facts: [['Win Rate', '50,3%'], ['Trade / bln', '±5,0'], ['Profit Factor', '1,42'], ['Rata-rata', '+0,20R'], ['Total 6 Thn', '+69,1R'], ['Max DD', '15,0R']],
    extra: [['Standalone PF', '1,63'], ['Harsh 2× Biaya', '1,56'], ['OOS 2025–26', '1,65'], ['Data 5m Asli', 'PF 1,75']],
    years: [['2021', 8.7], ['2022', 19.7], ['2023', 0.3], ['2024', 20.1], ['2025', 16.4], ['2026', 8.0]],
    period: '2021–Okt 2026 · 155 koin · biaya & funding Binance',
    strengths: 'Hijau di 6 dari 6 tahun, paling tahan biaya transaksi (Harsh 2× PF 1,56), dan hampir tidak pernah tersapu di 10 hari terburuk portofolio.',
    risks: 'Frekuensi lebih jarang (±5 trade/bln) dan durasi tahan posisi lebih lama dibanding SQZ & BIGB.',
    note: 'Prioritas #1 di portofolio 4 strategi. Angka 2026 sampai Oktober.',
  },
  sq: {
    name: 'SQZ',
    subtitle: 'Volatility Squeeze Breakdown · H4',
    side: 'SELL',
    tf: 'H4',
    schedule: 'Tiap 4 jam · 00, 04, 08, 12, 16, 20 UTC',
    entry: 'Volatilitas H4 menyempit lalu close jebol low 20 candle (body ≥ 1,2 ATR)',
    concept: 'Menangkap ledakan turun setelah fase tenang: ketika pergerakan harga menyempit tajam (kompresi volatilitas), lalu pecah ke bawah menembus titik terendah 20 candle dengan dorongan merah besar.',
    coins: 'Semua koin USDT perpetual likuid (vol 30h ≥ $20 jt)',
    rr: 'RR 1:2',
    sl: 'close + 1,5 × ATR14(H4) · jarak 1%–12%',
    tp: '2 × jarak SL (RR 1:2)',
    timeStop: 'Maks 4 hari (96 jam) · rata-rata tahan ~29 jam',
    quota: 'Default maks 3 posisi (atur 0–6) · Prioritas #2 · Risiko 1,0×',
    steps: [
      { title: 'Kompresi volatilitas H4', desc: 'Pada 1 atau 2 candle H4 sebelumnya, volatilitas menyempit dengan rasio ATR14 / ATR60 < 0,68.' },
      { title: 'Jebol low 20 candle', desc: 'Candle H4 terbaru menutup di bawah harga terendah 20 candle H4 sebelumnya (tidak termasuk candle saat ini).' },
      { title: 'Konfirmasi body merah besar', desc: 'Body candle merah (open − close) minimal 1,2 × ATR14(H4), menandakan tekanan jual nyata bukan sekadar wick.' },
      { title: 'Ranking sinyal', desc: 'Tidak perlu filter tren D1; jika banyak koin lolos bersamaan, rasio body/ATR terbesar diambil lebih dulu.' },
    ],
    facts: [['Win Rate', '44,8%'], ['Trade / bln', '±5,5'], ['Profit Factor', '1,42'], ['Rata-rata', '+0,23R'], ['Total 6 Thn', '+89,0R'], ['Max DD', '10,6R']],
    extra: [['Standalone PF', '1,52'], ['Harsh 2× Biaya', '1,42'], ['OOS 2025–26', '1,33'], ['Data 5m Asli', 'PF 1,65']],
    years: [['2021', 12.9], ['2022', 23.6], ['2023', 3.1], ['2024', 23.7], ['2025', 23.3], ['2026', 5.9]],
    period: '2021–Okt 2026 · 155 koin · biaya & funding Binance',
    strengths: 'Hijau di 6 dari 6 tahun (termasuk saat bull market 2021 & 2024) dengan drawdown terdangkal di antara keempat strategi (10,6R).',
    risks: 'Win rate sekitar 45%, dan karena sama-sama berjalan di H4 dengan ALTS, bisa terkena SL bersamaan jika terjadi short-squeeze mendadak.',
    note: 'Prioritas #2 di portofolio 4 strategi. Angka 2026 sampai Oktober.',
  },
  bh: {
    name: 'BIGB',
    subtitle: 'Bitcoin Impulse Basket · H1',
    side: 'BUY',
    tf: 'H1',
    schedule: 'Tiap 1 jam · setiap tutup candle H1',
    entry: 'BTC naik ≥ 2,2% dalam 2 jam saat tren naik → beli BTC, ETH, SOL',
    concept: 'Menunggangi impuls bullish pasar utama: saat Bitcoin sedang dalam tren naik besar dan tiba-tiba melesat ≥ 2,2% dalam 2 jam, bot langsung membeli koin kapitalisasi terbesar dan keluar cepat dalam 12 jam.',
    coins: 'Prioritas: BTC → ETH → SOL (maks 6: +BNB, XRP, DOGE)',
    rr: 'RR 1:2',
    sl: 'close − 1,8 × ATR14(H1) per koin · jarak 0,5%–10%',
    tp: '2 × jarak SL (RR 1:2)',
    timeStop: 'Maks 12 jam (±48% trade ditutup di batas waktu ini)',
    quota: 'Default maks 3 posisi (BTC/ETH/SOL, atur 0–6) · Prioritas #3 · Risiko 1,0×',
    steps: [
      { title: 'Tren besar Bitcoin naik', desc: 'Close D1 BTC di atas EMA50(D1) dan close H1 BTC di atas EMA200(H1).' },
      { title: 'Impuls 2 jam pertama (first cross)', desc: 'Return 2 jam BTC (close[k] / close[k−2] − 1) menembus ≥ +2,2%, sementara candle 1 jam sebelumnya masih di bawah 2,2%.' },
      { title: 'Beli koin besar berurutan', desc: 'Bot membuka BUY serentak sesuai urutan kapitalisasi: BTC, ETH, SOL (default maks 3), lalu BNB, XRP, DOGE jika kuota dinaikkan.' },
      { title: 'Keluar cepat maksimal 12 jam', desc: 'Setiap koin punya SL & TP sendiri (RR 1:2). Jika 12 jam lewat belum menyentuh TP/SL, posisi ditutup di harga pasar.' },
    ],
    facts: [['Win Rate', '50,5%'], ['Trade / bln', '±7,9'], ['Profit Factor', '1,52'], ['Rata-rata', '+0,20R'], ['Total 6 Thn', '+113,5R'], ['Max DD', '17,7R']],
    extra: [['Standalone PF', '1,51'], ['Harsh 2× Biaya', '1,29'], ['Tutup 12 Jam', '±48%'], ['Data 5m Asli', 'PF 1,64']],
    years: [['2021', 40.5], ['2022', -1.5], ['2023', 29.4], ['2024', 45.6], ['2025', -14.7], ['2026', 13.6]],
    period: '2021–Okt 2026 · 6 koin besar · biaya & funding Binance',
    strengths: 'Mesin BUY penyeimbang berkorelasi negatif (−0,12 s/d −0,25 bulanan) dengan strategi SELL — mencetak profit besar saat pasar bull.',
    risks: 'Rugi tipis di tahun bear/choppy (2022, 2025), dan 3 posisi bisa kena SL bersamaan jika lonjakan BTC langsung berbalik (fakeout).',
    note: 'Prioritas #3 di portofolio 4 strategi. Angka 2026 sampai Oktober.',
  },
  a2: {
    name: 'ALTS',
    subtitle: 'H4 Support Breakdown · Altcoin',
    side: 'SELL',
    tf: 'H4',
    schedule: 'Tiap 4 jam · 00, 04, 08, 12, 16, 20 UTC',
    entry: 'Support pivot H4 jebol di tren turun (body ≥ 1,5 ATR, BTC tidak anjlok)',
    concept: 'Menjual altcoin yang sudah lemah secara tren saat lantai support pentingnya jebol dengan candle merah besar — dilewati jika Bitcoin baru saja anjlok > 4% dalam 24 jam agar tidak mengejar kejatuhan yang sudah telat.',
    coins: 'Semua altcoin USDT likuid (vol 30h ≥ $20 jt, kecuali BTC)',
    rr: 'RR 1:2',
    sl: 'close + 1,0 × ATR14(H4) · jarak 1%–15%',
    tp: '2 × jarak SL (RR 1:2)',
    timeStop: 'Maks 21 hari (504 jam)',
    quota: 'Default maks 3 posisi (atur 0–6) · Prioritas #4 · Risiko 1,0×',
    steps: [
      { title: 'Tren turun berlapis', desc: 'Close D1 di bawah EMA50(D1) dan EMA100(H4) di bawah EMA400(H4) (dihitung dari 1.500 candle H4).' },
      { title: 'Support pivot 5-bar jebol', desc: 'Support = low terendah dari 5 candle kiri & 5 candle kanan (10 terbaru dipantau, masing-masing hanya dipakai sekali). Close H4 tutup di bawahnya.' },
      { title: 'Body merah besar ≥ 1,5 ATR', desc: 'Candle penembus harus punya body merah (open − close) minimal 1,5 × ATR14(H4).' },
      { title: 'Filter rem Bitcoin (−4%/24j)', desc: 'Jika BTC sudah turun lebih dari 4% dalam 24 jam terakhir, sinyal ALTS ditahan untuk menghindari pantulan balik (rebound).' },
    ],
    facts: [['Win Rate', '44,2%'], ['Trade / bln', '±9,2'], ['Profit Factor', '1,42'], ['Rata-rata', '+0,25R'], ['Total 6 Thn', '+163,9R'], ['Max DD', '25,7R']],
    extra: [['Standalone PF', '1,40'], ['Harsh 2× Biaya', '1,27'], ['OOS 2025–26', '1,38'], ['Data 5m Asli', 'PF 1,38']],
    years: [['2021', -6.7], ['2022', 46.9], ['2023', 23.7], ['2024', 32.0], ['2025', 69.5], ['2026', -2.4]],
    period: '2021–Okt 2026 · 155 koin · biaya & funding Binance',
    strengths: 'Penyumbang frekuensi terbesar (±9,2 trade/bln) yang mengangkat total portofolio ke 27,7 trade/bln, Calmar 3,06, dan 76% bulan hijau.',
    risks: 'Drawdown sendirian lebih dalam dibanding IFVG/SQZ, dan di hari short-squeeze H4 bisa terkena SL bersamaan dengan SQZ.',
    note: 'Prioritas #4 di portofolio 4 strategi. Bisa dimatikan kapan saja lewat Kontrol bot.',
  },
  v2: {
    name: 'v1 XAU',
    subtitle: 'Daily Volatility Breakout · Emas',
    side: 'BOTH',
    tf: 'M15',
    schedule: 'Tiap 15 menit · sepanjang jam buka XAUUSD',
    entry: 'Close M15 tembus open hari ± 0,5 range kemarin searah tren H4 & D1',
    concept: 'Menangkap pergerakan lanjutan harian emas ketika harga menembus batas volatilitas setengah range kemarin searah tren besar, lalu mengamankan posisi ke impas (BEP) setelah menyentuh +1R.',
    coins: 'Emas (XAUUSD) · MetaTrader 5',
    rr: 'RR 1:2 (+BEP)',
    sl: 'level ∓ 0,35 × ATR14(D1) · geser ke entry saat +1R',
    tp: '2 × jarak SL (RR 1:2)',
    timeStop: 'Tidak ada (tutup di TP, SL, atau BEP)',
    quota: 'Maks 1 entry per arah per blok 4 jam · sinyal ke-2 hari sama dilewati',
    steps: [
      { title: 'Level harian otomatis', desc: 'Open hari ini ± 0,5 × range kemarin (hari Senin memakai range hari Jumat).' },
      { title: 'Tren H4 & D1 searah', desc: 'BUY: H4 close > EMA50 > EMA200 & D1 > EMA50. SELL: kebalikannya + EMA50 D1 < EMA200.' },
      { title: 'Breakout candle M15', desc: 'Close M15 menembus level dengan badan candle minimal 0,5 × ATR14(M15).' },
      { title: 'Proteksi BEP di +1R', desc: 'Setelah profit mencapai +1R, SL otomatis digeser ke harga entry (impas).' },
    ],
    facts: [['Win Rate', '34%'], ['Impas (BEP)', '23%'], ['Trade / bln', '±5'], ['Rata-rata', '+0,19R'], ['Per tahun', '±+11R'], ['Max DD', '17R']],
    period: '2004–2026 · Exness Raw Spread + swap',
    strengths: 'Teruji 22 tahun (hanya 2 tahun rugi dari 22) dan stabil saat emas naik maupun turun.',
    risks: 'Sering menyentuh impas (BEP ~23%) saat pasar bergerak bolak-balik.',
    note: 'Biaya Exness Raw Spread + swap, 2004–2026.',
  },
  v1: {
    name: 'v1 Level',
    subtitle: 'Multi-Touch Swing Breakout · Emas',
    side: 'BUY',
    tf: 'H1',
    schedule: 'Tiap 1 jam · setiap tutup candle H1',
    entry: 'Close H1 tembus swing high yang sudah disentuh 2–3× searah tren',
    concept: 'Membeli breakout level resistensi H1 yang sudah diuji 2–3 kali tanpa tembus sebelumnya, menandakan akumulasi kuat sebelum pecah naik.',
    coins: 'Emas (XAUUSD) · BUY saja · MetaTrader 5',
    rr: 'RR 1:2',
    sl: 'level − 1,5 × ATR14(H1) · tanpa BEP',
    tp: '2 × jarak SL (RR 1:2)',
    timeStop: 'Tidak ada (tutup di TP atau SL)',
    quota: 'Sinyal ke-2 searah di hari yang sama dilewati',
    steps: [
      { title: 'Cari swing high H1 valid', desc: 'Swing high (3 candle kiri-kanan) maksimal 119 candle lalu yang belum pernah ditembus close.' },
      { title: 'Sudah disentuh 2–3 kali', desc: 'Harga mendekati level dalam jarak 0,25 × ATR14(H1) sebanyak 2–3 kali.' },
      { title: 'Breakout candle kuat', desc: 'Close H1 pertama menembus ke atas level dengan badan candle ≥ 1 × ATR14(H1) searah tren H4 & D1.' },
    ],
    facts: [['Win Rate', '47%'], ['Trade / bln', '±2,5'], ['Rata-rata', '+0,33R'], ['Per tahun', '±+10R'], ['Max DD', '10R'], ['Tahun rugi', '0 (2018–26)']],
    period: '2018–Okt 2026 · Exness Raw Spread + swap',
    strengths: '0 tahun rugi sejak 2018 dengan rata-rata +0,33R per trade dan DD sangat kecil (10R).',
    risks: 'Frekuensi rendah (±2,5 trade/bln) dan khusus BUY saja.',
    note: 'BUY saja sejak EA v1.06 (SELL dimatikan karena rugi).',
  },
  nas: {
    name: 'v1 NAS',
    subtitle: 'NY Session Continuation Breakout · US100',
    side: 'BOTH',
    tf: 'H1',
    schedule: 'Tiap 1 jam · khusus 10:00–16:00 waktu New York',
    entry: 'Breakout lanjutan 20 candle H1 pada jam bursa New York (10–16 NY)',
    concept: 'Mengikuti momentum tren Nasdaq saat bursa saham AS aktif dengan syarat sudah ada breakout searah maksimal 2 jam sebelumnya.',
    coins: 'Nasdaq (US100) · BUY & SELL · MetaTrader 5',
    rr: 'RR 1:2',
    sl: 'close ∓ 0,2 × ATR14(D1) · tanpa BEP',
    tp: '2 × jarak SL (RR 1:2)',
    timeStop: 'Tidak ada (tutup di TP atau SL)',
    quota: 'Maks 1 posisi Nasdaq aktif untuk semua metode NAS',
    steps: [
      { title: 'Jam bursa New York', desc: 'Hanya memindai sinyal antara pukul 10:00–16:00 waktu New York.' },
      { title: 'Breakout 20 candle H1', desc: 'Close H1 menembus high / low 20 candle H1 sebelumnya searah tren H4 & D1.' },
      { title: 'Konfirmasi lanjutan', desc: 'Harus ada breakout searah sebelumnya paling lama 2 candle H1 lalu.' },
    ],
    facts: [['Win Rate', '43%'], ['Trade / bln', '±6'], ['Rata-rata', '+0,21R'], ['Per tahun', '±+15R'], ['Max DD', '16R'], ['Tahun rugi', '0 (2018–26)']],
    period: '2018–2026 · Exness USTEC + swap',
    strengths: 'Kuat saat Nasdaq sedang tren naik maupun turun, 0 tahun rugi sejak 2018.',
    risks: 'Cenderung lesu saat Nasdaq bergerak sideways sempit.',
    note: 'Biaya USTEC Exness + swap, 2018–2026.',
  },
  ibs: {
    name: 'NAS IBS',
    subtitle: 'Internal Bar Strength Dip-Buy · US100',
    side: 'BUY',
    tf: 'D1',
    schedule: 'Harian · 19:00 waktu New York',
    entry: 'Tutup harian NY lemah (IBS ≤ 0,2 & RSI2 < 25) → beli jam 19:00 NY',
    concept: 'Membeli pantulan jangka pendek Nasdaq setelah hari bursa ditutup sangat lemah dekat titik terendah harian.',
    coins: 'Nasdaq (US100) · BUY saja · EA v1.08',
    rr: 'RR 1:0,5',
    sl: '1,5 × ATR14(D1)',
    tp: '0,5 × jarak SL (RR 1:0,5)',
    timeStop: 'Tidak ada (tutup di TP atau SL)',
    quota: 'Maks 1 posisi Nasdaq untuk semua metode NAS',
    steps: [
      { title: 'Hari ditutup dekat low', desc: 'Hari New York (tutup 17:00 NY) memiliki IBS = (close − low)/(high − low) ≤ 0,2.' },
      { title: 'Oversold pendek', desc: 'RSI 2 hari berada di bawah 25.' },
      { title: 'Eksekusi 19:00 NY', desc: 'Masuk BUY 1 jam setelah pasar dibuka kembali.' },
    ],
    facts: [['Win Rate', '75%'], ['Trade / bln', '±1,8'], ['Rata-rata', '+0,10R'], ['Per tahun', '±+2,2R'], ['Max DD', '5R'], ['Tahun rugi', '1 (2022)']],
    years: [['2018', 0.9], ['2019', 1.1], ['2020', 5.2], ['2021', 0.5], ['2022', -2.3], ['2023', 5.8], ['2024', 2.0], ['2025', 3.7], ['2026', 2.4]],
    period: '2018–Okt 2026 · Exness USTEC + swap',
    strengths: 'Win rate sangat tinggi (75%) dan DD sangat kecil (5R), saling menutup dengan v1 NAS.',
    risks: 'Target kecil (0,5R), sempat rugi di bear market 2022.',
    note: 'Metode tambahan EA v1.08 untuk Nasdaq.',
  },
  n2: {
    name: 'NAS N2',
    subtitle: 'H4 Deep Pullback Dip-Buy · US100',
    side: 'BUY',
    tf: 'H4',
    schedule: 'Tiap 4 jam · saat open candle H4 baru',
    entry: 'Close H4 jatuh jauh di bawah EMA20 (−2,2 ATR) saat tren D1 masih naik',
    concept: 'Membeli kejatuhan tajam sementara di H4 selama tren besar harian Nasdaq masih berada di atas EMA200.',
    coins: 'Nasdaq (US100) · BUY saja · EA v1.08',
    rr: 'RR 1:1',
    sl: '2,5 × ATR14(H4)',
    tp: '1 × jarak SL (RR 1:1)',
    timeStop: 'Tidak ada (tutup di TP atau SL)',
    quota: 'Maks 1 posisi Nasdaq untuk semua metode NAS',
    steps: [
      { title: 'Tren besar naik', desc: 'Close D1 New York kemarin berada di atas EMA200(D1).' },
      { title: 'Deviasi ekstrem H4', desc: 'Candle H4 tutup di bawah EMA20(H4) − 2,2 × ATR14(H4).' },
      { title: 'Masuk di open H4 berikutnya', desc: 'Buka BUY dengan SL 2,5 ATR dan TP 1:1.' },
    ],
    facts: [['Win Rate', '58%'], ['Trade / bln', '±1,9'], ['Rata-rata', '+0,12R'], ['Per tahun', '±+2,8R'], ['Max DD', '7R'], ['Tahun rugi', '2 (2020, 22)']],
    years: [['2018', 2.6], ['2019', 5.0], ['2020', -1.5], ['2021', 8.9], ['2022', -5.2], ['2023', 5.9], ['2024', 3.8], ['2025', 0.1], ['2026', 5.4]],
    period: '2018–Okt 2026 · Exness USTEC + swap',
    strengths: 'Win rate 58% dengan DD ringan (7R).',
    risks: 'Lemah saat terjadi kejatuhan berkepanjangan seperti 2022.',
    note: 'Metode tambahan EA v1.08 untuk Nasdaq.',
  },
  n1: {
    name: 'NAS N1',
    subtitle: 'Afternoon Sell-off Rebound · US100',
    side: 'BUY',
    tf: 'H1',
    schedule: 'Senin–Jumat · 16:00 waktu New York',
    entry: 'Sore hari 13–16 NY turun tajam ≥ 1,8 ATR → beli saat pasar AS tutup',
    concept: 'Membeli pantulan penutupan bursa AS setelah aksi jual sore hari yang terlalu ekstrem.',
    coins: 'Nasdaq (US100) · BUY saja · EA v1.08',
    rr: 'RR 1:1',
    sl: '1,2 × ATR14(D1)',
    tp: '1 × jarak SL (RR 1:1)',
    timeStop: 'Tidak ada (tutup di TP atau SL)',
    quota: 'Maks 1 posisi Nasdaq untuk semua metode NAS',
    steps: [
      { title: 'Aksi jual sore hari', desc: 'Antara pukul 13:00 hingga 16:00 NY, Nasdaq turun minimal 1,8 × ATR14(H1).' },
      { title: 'Masuk jam 16:00 NY', desc: 'Buka BUY tepat saat pasar saham AS tutup.' },
    ],
    facts: [['Win Rate', '60%'], ['Trade / bln', '±1,8'], ['Rata-rata', '+0,13R'], ['Per tahun', '±+2,9R'], ['Max DD', '8R'], ['Tahun rugi', '2 (2018, 26)']],
    years: [['2018', -1.4], ['2019', 2.9], ['2020', 16.6], ['2021', 0.3], ['2022', 0.9], ['2023', 3.3], ['2024', 1.8], ['2025', 2.3], ['2026', -0.8]],
    period: '2018–Okt 2026 · Exness USTEC + swap',
    strengths: 'Win rate 60% dan menangkap volatilitas sore bursa AS.',
    risks: 'Edge paling tipis dibanding IBS & N2; sebagian besar profit datang dari 2020.',
    note: 'Metode tambahan EA v1.08 untuk Nasdaq.',
  },
};

const fmtUsd = (n: number) => `${n < 0 ? '−' : n > 0 ? '+' : ''}$${Math.abs(n).toFixed(2)}`;

export default function StrategyInfo({ k, live }: { k: string; live?: { win: number | null; closed: number; pnl?: number; open?: number } }) {
  const s = STRATEGY_INFO[k];
  if (!s) return null;
  const max = s.years ? Math.max(...s.years.map((y) => Math.abs(y[1])), 1) : 1;
  const greenYrs = s.years ? s.years.filter(([, v]) => v > 0).length : 0;
  const sideCls = s.side === 'BOTH' ? 'm' : s.side === 'BUY' ? 'b' : 's';
  const sideLabel = s.side === 'BOTH' ? 'BUY & SELL' : s.side === 'BUY' ? '↗ BUY' : '↘ SELL';

  return (
    <div className="stack si">
      {/* 1. Hero dossier header */}
      <div className={`si-hero ${sideCls}`}>
        <div className="si-hero-top">
          <span className={`si-side ${sideCls}`}>{sideLabel}</span>
          <span className="si-chip">{s.tf}</span>
          <span className="si-chip">{s.rr}</span>
        </div>
        <div className="si-hero-head">
          <h3>{s.subtitle}</h3>
          <p className="si-concept">{s.concept}</p>
        </div>
        <div className="si-meta">
          <div>
            <small>
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="12" cy="12" r="9" /><path d="M12 7v10M9.5 9.5c0-1 1-1.7 2.5-1.7s2.5.7 2.5 1.7-1 1.6-2.5 2-2.5 1-2.5 2 1 1.7 2.5 1.7 2.5-.7 2.5-1.7" /></svg>
              Aset / Koin
            </small>
            <strong>{s.coins}</strong>
          </div>
          <div>
            <small>
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
              Jadwal Cek
            </small>
            <strong>{s.schedule}</strong>
          </div>
        </div>
      </div>

      {/* 2. Kapan entry: highlighted trigger + connected timeline */}
      <div className="si-card">
        <div className="si-h">
          <span>Kapan Entry</span>
          <span className="si-h-sub">{s.steps.length} syarat berurutan</span>
        </div>
        <div className={`si-entry-box ${sideCls}`}>
          <small>Pemicu utama · {s.side === 'BOTH' ? 'BUY / SELL' : s.side}</small>
          <span>{s.entry}</span>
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

      {/* 3. Manajemen Risiko & Keluar Posisi */}
      <div className="si-card">
        <p className="si-h">Manajemen Risiko & Keluar</p>
        <div className="si-exits">
          <div className="si-exit sl">
            <small>Stop Loss</small>
            <strong>{s.sl}</strong>
          </div>
          <div className="si-exit tp">
            <small>Take Profit</small>
            <strong>{s.tp}</strong>
          </div>
          <div className="si-exit tm">
            <small>Tutup Paksa</small>
            <strong>{s.timeStop}</strong>
          </div>
        </div>
        <div className="si-quota">{s.quota}</div>
      </div>

      {/* 4. Backtest KPI + Yearly chart */}
      <div className="si-card">
        <p className="si-h">Performa Backtest <span>{s.period}</span></p>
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
        {s.years ? (
          <div className="si-yr-wrap">
            <div className="si-yr-head">
              <small>Hasil per tahun (dalam R)</small>
              <small className="si-yr-pill">{greenYrs}/{s.years.length} tahun hijau</small>
            </div>
            <div className="si-years" style={{ gridTemplateColumns: `repeat(${s.years.length}, minmax(0, 1fr))` }} aria-label="Hasil per tahun">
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
      </div>

      {/* 5. Kelebihan & Risiko Nyata */}
      <div className="si-split">
        <div className="si-note good">
          <small>
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M5 13l4 4L19 7" /></svg>
            Keunggulan
          </small>
          <p>{s.strengths}</p>
        </div>
        <div className="si-note warn">
          <small>
            <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 9v4M12 17h.01M10.3 3.9L1.8 18.4A2 2 0 0 0 3.5 21h17a2 2 0 0 0 1.7-2.6L13.7 3.9a2 2 0 0 0-3.4 0z" /></svg>
            Risiko Nyata
          </small>
          <p>{s.risks}</p>
        </div>
      </div>

      {/* 6. Live results comparison */}
      {live && (live.closed > 0 || (live.open ?? 0) > 0) ? (
        <div className="si-card si-live">
          <p className="si-h">Hasil Nyata (Live) <span>{live.open ? `${live.open} terbuka` : 'jurnal akun'}</span></p>
          <div className="si-facts">
            <span className="si-kpi"><span className="k">Trade selesai</span><strong>{live.closed}</strong></span>
            <span className="si-kpi"><span className="k">Win nyata</span><strong>{live.win == null ? '—' : `${Math.round(live.win * 100)}%`}</strong></span>
            <span className="si-kpi"><span className="k">Total P&L</span><strong className={(live.pnl ?? 0) > 0 ? 'pos' : (live.pnl ?? 0) < 0 ? 'neg' : ''}>{live.pnl == null ? '—' : fmtUsd(live.pnl)}</strong></span>
          </div>
        </div>
      ) : null}

      <p className="mute small">{s.note} Hasil backtest bukan jaminan hasil live.</p>
    </div>
  );
}
