'use client';
import type { RadarGaugeTone } from '@/lib/core/radar-gauge';

interface StageRow {
  fill: number;
  tone: RadarGaugeTone;
  pct: string;
  title: string;
  desc: string;
}

const P12S_ROWS: StageRow[] = [
  {
    fill: 0.25,
    tone: 'far',
    pct: '25%',
    title: 'Menuju low 10 candle H4',
    desc: 'Harga masih di atas low terendah 10 candle H4 terakhir. Baru pantauan awal.',
  },
  {
    fill: 0.5,
    tone: 'near',
    pct: '50%',
    title: 'Dekat atau lewat low 10 candle',
    desc: 'Belum valid entry: masih butuh candle H4 merah ≥ 1,2 ATR yang tutup di bawahnya, lalu H1 Retest. Tidak pernah hijau di tahap ini.',
  },
  {
    fill: 0.65,
    tone: 'near',
    pct: '65%',
    title: 'H4 breakdown valid',
    desc: 'Candle H4 merah kuat (body ≥ 1,2 ATR) tutup di bawah low 10 candle. Bot menunggu 1 candle H1 hijau (maks 6 jam).',
  },
  {
    fill: 0.75,
    tone: 'near',
    pct: '75%',
    title: 'H1 Retest aktif (RTx)',
    desc: 'Candle H1 hijau sudah terbentuk, harga masih di atas low candle hijau tersebut.',
  },
  {
    fill: 1,
    tone: 'go',
    pct: '100%',
    title: 'Siap entry SELL',
    desc: 'Harga live sudah menembus di bawah low candle H1 hijau. Tinggal tunggu H1 tutup untuk Market SELL.',
  },
];

const P12B_ROWS: StageRow[] = [
  {
    fill: 0.5,
    tone: 'near',
    pct: '25–75%',
    title: 'Menuju pemicu BTC +1,8%',
    desc: 'Mengukur jarak harga live BTC menuju kenaikan 2 jam +1,8% (merah jauh, kuning mendekati).',
  },
  {
    fill: 1,
    tone: 'go',
    pct: '100%',
    title: 'Siap entry BUY',
    desc: 'BTC sudah melewati pemicu +1,8%. Begitu H1 tutup di atasnya, bot langsung Market BUY Top-8 RS24.',
  },
];

const L8_ROWS: StageRow[] = [
  {
    fill: 0.25,
    tone: 'far',
    pct: '25%',
    title: 'Kandidat, pemicu belum lengkap',
    desc: 'BTC sudah naik ≥ +0,5% dalam 2 jam dan koin ini tertinggal dari BTC, tapi syarat L8 di kotak "Pemicu L8" belum semua terpenuhi.',
  },
  {
    fill: 0.6,
    tone: 'near',
    pct: '50–75%',
    title: 'Pemicu siap, menuju high 4 jam',
    desc: 'BTC +1% dalam 2 jam dan smart money ≥ 0,55. Koin (SuperTrend+ H4 naik) tinggal menembus high 4 jam; bot juga menunggu ≥ 3 sinyal dalam 1 jam.',
  },
  {
    fill: 1,
    tone: 'go',
    pct: '100%',
    title: 'Siap entry BUY',
    desc: 'Harga live di atas high 4 jam. Bot BUY bila candle M5 tutup hijau di atasnya dengan taker buy ≥ 56% dan volume ≥ 1,5× rata-rata.',
  },
];

function MiniCandle({ x, o, cl, hi, lo, bull }: { x: number; o: number; cl: number; hi: number; lo: number; bull: boolean }) {
  const color = bull ? 'var(--up)' : 'var(--down)';
  return (
    <g>
      <line x1={x} y1={hi} x2={x} y2={lo} stroke={color} strokeWidth="1.5" strokeLinecap="round" opacity="0.88" />
      <rect x={x - 5} y={Math.min(o, cl)} width="10" height={Math.max(4, Math.abs(cl - o))} rx="2.5" fill={color} />
    </g>
  );
}

function StageList({ rows }: { rows: StageRow[] }) {
  return (
    <ul className="rd-g-list">
      {rows.map((r) => (
        <li key={r.title} className="rd-g-row">
          <span className="rd-g-meter">
            <span className={`rd-line ${r.tone}`} aria-hidden="true"><i style={{ width: `${r.fill * 100}%` }} /></span>
            <span className={`rd-g-pct ${r.tone}`}>{r.pct}</span>
          </span>
          <span className="rd-g-copy">
            <strong>{r.title}</strong>
            <span>{r.desc}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export default function RadarGuide() {
  return (
    <div className="stack rd-guide">
      <section className="si-card">
        <div className="rd-g-head">
          <div className="rd-g-title">
            <span className="hc-side op-badge s" aria-hidden="true">S</span>
            <div>
              <h3>P12S Sell</h3>
              <p>2 tahap: breakdown H4 lalu H1 Retest (RTx)</p>
            </div>
          </div>
          <span className="si-chip">H4 → H1</span>
        </div>

        <div className="si-viz">
          <div className="si-viz-head">
            <span>Alur menuju entry</span>
            <span className="si-viz-tf">Hijau di tahap 4</span>
          </div>
          <svg viewBox="0 0 320 144" className="si-svg" role="img" aria-label="Ilustrasi 4 tahap sinyal P12S Sell dari 25% hingga 100% hijau">
            {/* Subtle phase dividers */}
            <line x1="84" y1="10" x2="84" y2="112" stroke="var(--line)" strokeWidth="1" strokeDasharray="2 3" />
            <line x1="164" y1="10" x2="164" y2="112" stroke="var(--line)" strokeWidth="1" strokeDasharray="2 3" />
            <line x1="238" y1="10" x2="238" y2="112" stroke="var(--line)" strokeWidth="1" strokeDasharray="2 3" />

            {/* Phase labels at top */}
            <text x="42" y="15" textAnchor="middle" className="si-lbl m">1. Dekat</text>
            <text x="124" y="15" textAnchor="middle" className="si-lbl m">2. Jebol H4</text>
            <text x="201" y="15" textAnchor="middle" className="si-lbl m">3. H1 hijau</text>
            <text x="279" y="15" textAnchor="middle" className="si-lbl u">4. Entry</text>

            {/* Support H4 reference line */}
            <line x1="10" y1="62" x2="158" y2="62" stroke="var(--ink)" strokeWidth="1.1" strokeDasharray="3 2" opacity="0.55" />
            <text x="12" y="75" className="si-lbl m">Low 10 candle H4</text>

            {/* Phase 1 candles: approaching / touching support */}
            <MiniCandle x={32} o={32} cl={44} hi={28} lo={48} bull={false} />
            <MiniCandle x={58} o={44} cl={59} hi={42} lo={64} bull={false} />

            {/* Phase 2 candle: strong H4 red breakdown >= 1.2 ATR */}
            <MiniCandle x={120} o={42} cl={82} hi={39} lo={86} bull={false} />
            <text x="132" y="54" className="si-lbl d">≥1,2</text>
            <text x="132" y="65" className="si-lbl d">ATR</text>

            {/* Phase 3 candle: green H1 pullback defining greenLow */}
            <MiniCandle x={201} o={82} cl={67} hi={63} lo={86} bull={true} />
            <line x1="184" y1="86" x2="310" y2="86" stroke="var(--ink)" strokeWidth="1.1" strokeDasharray="3 2" opacity="0.65" />
            <text x="184" y="98" className="si-lbl m">Low hijau</text>

            {/* Phase 4 candle: red H1 close below greenLow -> SELL */}
            <MiniCandle x={268} o={70} cl={102} hi={68} lo={106} bull={false} />
            <circle cx="268" cy="102" r="4" fill="var(--up)" />
            <text x="278" y="105" className="si-lbl u">SELL</text>

            {/* Stage progress pills matching real gauge colors */}
            <rect x="14" y="120" width="56" height="18" rx="9" fill="var(--warn-tint)" />
            <text x="42" y="132.5" textAnchor="middle" className="rd-svg-pill near">25–50%</text>

            <rect x="96" y="120" width="56" height="18" rx="9" fill="var(--warn-tint)" />
            <text x="124" y="132.5" textAnchor="middle" className="rd-svg-pill near">65%</text>

            <rect x="173" y="120" width="56" height="18" rx="9" fill="var(--warn-tint)" />
            <text x="201" y="132.5" textAnchor="middle" className="rd-svg-pill near">75%</text>

            <rect x="251" y="120" width="56" height="18" rx="9" fill="var(--up-tint)" />
            <text x="279" y="132.5" textAnchor="middle" className="rd-svg-pill go">100%</text>
          </svg>
        </div>

        <StageList rows={P12S_ROWS} />
      </section>

      <section className="si-card">
        <div className="rd-g-head">
          <div className="rd-g-title">
            <span className="hc-side op-badge b" aria-hidden="true">B</span>
            <div>
              <h3>P12B Buy</h3>
              <p>Langsung Market BUY di close H1 saat BTC +1,8%</p>
            </div>
          </div>
          <span className="si-chip">H1</span>
        </div>

        <div className="si-viz">
          <div className="si-viz-head">
            <span>Pemicu BTC 2 jam</span>
            <span className="si-viz-tf">Top-8 RS24</span>
          </div>
          <svg viewBox="0 0 320 104" className="si-svg" role="img" aria-label="Ilustrasi pemicu P12B Buy saat BTC menembus kenaikan 1,8% dalam 2 jam">
            <line x1="12" y1="38" x2="308" y2="38" stroke="var(--ink)" strokeWidth="1.1" strokeDasharray="3 2" opacity="0.6" />
            <text x="14" y="32" className="si-lbl m">Pemicu BTC +1,8% / 2 jam</text>

            <MiniCandle x={54} o={66} cl={58} hi={55} lo={70} bull={true} />
            <MiniCandle x={96} o={58} cl={50} hi={47} lo={62} bull={true} />
            <MiniCandle x={142} o={50} cl={42} hi={39} lo={54} bull={true} />
            <MiniCandle x={214} o={44} cl={18} hi={14} lo={47} bull={true} />

            <circle cx="214" cy="18" r="4" fill="var(--up)" />
            <text x="224" y="21" className="si-lbl u">BUY Top-8</text>

            <rect x="44" y="80" width="110" height="18" rx="9" fill="var(--warn-tint)" />
            <text x="99" y="92.5" textAnchor="middle" className="rd-svg-pill near">25–75% menuju</text>

            <rect x="184" y="80" width="106" height="18" rx="9" fill="var(--up-tint)" />
            <text x="237" y="92.5" textAnchor="middle" className="rd-svg-pill go">100% lolos</text>
          </svg>
        </div>

        <StageList rows={P12B_ROWS} />
      </section>

      <section className="si-card">
        <div className="rd-g-head">
          <div className="rd-g-title">
            <span className="hc-side op-badge b" aria-hidden="true">B</span>
            <div>
              <h3>L8 Buy</h3>
              <p>Altcoin yang tertinggal saat BTC memimpin naik, dicek tiap 5 menit</p>
            </div>
          </div>
          <span className="si-chip">M5</span>
        </div>
        <p className="rd-g-text">
          L8 bekerja dua lapis. Pertama pemicu pasar di kotak <strong>Pemicu L8</strong> (Status live di atas): BTC naik minimal 1% dalam 2 jam
          dan smart money BTC (rasio L/S posisi top trader dibanding L/S semua akun) minimal 0,55. Kedua, dari 31 koin, yang naiknya tertinggal dari BTC
          dan SuperTrend+ H4-nya sedang naik dibeli saat menembus high 4 jam, tapi hanya bila dalam 60 menit terakhir sudah ada minimal 3 sinyal L8
          (pasar bergerak ramai-ramai). SL 2 × ATR H1 (1,5–6%), TP 1:2. Muncul beberapa kali sebulan, bisa banyak koin sekaligus (maks 10 posisi).
        </p>
        <StageList rows={L8_ROWS} />
      </section>

      <section className="si-card">
        <div className="rd-g-head">
          <div className="rd-g-title">
            <div>
              <h3>Filter konfirmasi</h3>
              <p>Saklar &quot;Konfirmasi&quot; di Kontrol bot. Risiko per trade tidak diubah, sinyal hanya dilewati.</p>
            </div>
          </div>
        </div>
        <ul className="rd-g-list">
          <li className="rd-g-row rd-g-row-wide">
            <span className="rd-g-copy">
              <strong>P12S Sell: L/S top trader BTC minimal 1,15</strong>
              <span>SELL hanya diambil bila trader besar Binance masih condong long (rasio L/S posisi top trader BTC ≥ 1,15), jadi ada &quot;bahan bakar&quot; untuk turun. Di bawah 1,15 sinyal dilewati. Backtest 2023–26: SELL yang terbuang ber-PF 0,91 (rugi); PF P12S naik 1,56 → 1,71.</span>
            </span>
          </li>
          <li className="rd-g-row rd-g-row-wide">
            <span className="rd-g-copy">
              <strong>P12B Buy: ritel BTC tidak sedang ramai long</strong>
              <span>Pemicu BTC +1,8% dilewati bila rasio L/S semua akun BTC (mayoritas ritel) di atas rata-rata 30 harinya. Pump saat ritel sudah ramai long lebih sering gagal. Backtest 155 koin: PF 1,32 → 1,46, drawdown 39R → 26R.</span>
            </span>
          </li>
        </ul>
      </section>

      <div className="rd-g-foot">
        <i className="rd-held-dot" aria-hidden="true" />
        <span>Titik merah di samping nama koin: sinyal sedang ditahan. Penyebabnya BTC turun lebih dari 3% dalam 24 jam (P12S), L/S top trader BTC di bawah 1,15 (P12S), atau ritel BTC ramai long (P12B). Ketuk koinnya untuk melihat alasan persisnya.</span>
      </div>
    </div>
  );
}
