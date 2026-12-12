'use client';
import type { RadarGaugeTone } from '@/lib/core/radar-gauge';

/* Info radar (12 Dec 2026 rewrite, owner: less stacked text, more informative). Per strategy: one-line idea, the illustration,
 * the entry rules as a short numbered list, and what each radar line colour means (one line each). Numbers = bot 2026.12.12.x. */
interface Stage { fill: number; tone: RadarGaugeTone; title: string; desc: string }

const P12S_RULES: Array<[string, string]> = [
  ['Tren turun', 'harga harian koin di bawah EMA50.'],
  ['Jebol kuat', 'candle H4 merah (body ≥ 1,2 ATR) tutup di bawah low 10 candle terakhir.'],
  ['Pantulan', 'tunggu 1 candle H1 hijau, maksimal 6 jam.'],
  ['SELL', 'saat candle H1 tutup di bawah low candle hijau itu, maksimal 8 jam.'],
];
const P12S_STAGES: Stage[] = [
  { fill: 0.25, tone: 'far', title: 'Tembus, H4 belum close', desc: 'Harga sudah menembus low 10 candle H4 (live), candle H4 merah kuatnya belum tutup. Koin yang baru dekat tidak ditampilkan.' },
  { fill: 0.5, tone: 'near', title: 'Sudah jebol', desc: 'Menunggu 1 candle H1 hijau.' },
  { fill: 0.75, tone: 'lime', title: 'H1 hijau terbentuk', desc: 'Menunggu H1 tutup di bawah low hijau.' },
  { fill: 1, tone: 'go', title: 'Tunggu close', desc: 'Harga sudah di bawah low hijau, tinggal H1 tutup lalu SELL.' },
];
const P12B_RULES: Array<[string, string]> = [
  ['Tren BTC naik', 'BTC harian di atas EMA50 dan H1 di atas EMA200.'],
  ['BTC melesat', 'naik ≥ 1,8% dalam 2 jam (jeda 4 jam setelahnya).'],
  ['BUY', '8 altcoin terkuat 24 jam terakhir dibanding BTC.'],
];
const P12B_STAGES: Stage[] = [
  { fill: 0.5, tone: 'near', title: 'Menuju pemicu +1,8%', desc: 'Merah jauh, kuning mendekati.' },
  { fill: 1, tone: 'go', title: 'Siap BUY', desc: 'BTC di atas pemicu, tinggal H1 tutup.' },
];
const OB_RULES: Array<[string, string]> = [
  ['BOS + FVG', 'candle H1 tutup melewati swing terakhir dan dorongannya meninggalkan celah (FVG).'],
  ['Order block', 'body candle lawan terakhir sebelum dorongan itu. BUY bila harga harian koin di atas EMA50, SELL bila di bawah.'],
  ['Limit', 'dipasang di tengah zona sampai candle H1 pertama yang menyentuh zona selesai (maks 72 jam). Tidak ada limit 04:00–08:00 UTC.'],
  ['SL / TP', 'SL 1,5 × ATR H1 ikut dipasang bersama limit, TP 2× SL begitu terisi.'],
];
const OB_STAGES: Stage[] = [
  { fill: 0.25, tone: 'far', title: 'Limit terpasang', desc: 'Order menunggu di tengah zona, harga masih di luar zona. Setup yang limit-nya belum terpasang tidak ditampilkan.' },
  { fill: 0.75, tone: 'lime', title: 'Masuk zona', desc: 'Harga sudah masuk zona order block, belum sampai tengah.' },
  { fill: 1, tone: 'go', title: 'Di limit', desc: 'Harga sampai tengah zona: limit terisi di sini.' },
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

function Rules({ items }: { items: Array<[string, string]> }) {
  return (
    <ol className="rd-g-rules">
      {items.map(([k, v]) => <li key={k}><strong>{k}:</strong> {v}</li>)}
    </ol>
  );
}

function Stages({ rows }: { rows: Stage[] }) {
  return (
    <ul className="rd-g-stages">
      {rows.map((r) => (
        <li key={r.title}>
          <span className={`rd-line ${r.tone}`} aria-hidden="true"><i style={{ width: `${r.fill * 100}%` }} /></span>
          <span className="t">{r.title}</span>
          <span className="d">{r.desc}</span>
        </li>
      ))}
    </ul>
  );
}

function Head({ side, name, lead, chip }: { side: 'S' | 'B'; name: string; lead: string; chip: string }) {
  return (
    <div className="rd-g-head">
      <div className="rd-g-title">
        <span className={`hc-side op-badge ${side === 'S' ? 's' : 'b'}`} aria-hidden="true">{side}</span>
        <div>
          <h3>{name}</h3>
          <p>{lead}</p>
        </div>
      </div>
      <span className="si-chip">{chip}</span>
    </div>
  );
}

export default function RadarGuide() {
  return (
    <div className="stack rd-guide">
      <section className="rd-g-legend" aria-label="Arti warna radar">
        <span><i className="rd-line far" aria-hidden="true"><b style={{ width: '25%' }} /></i>H4 belum close</span>
        <span><i className="rd-line near" aria-hidden="true"><b style={{ width: '50%' }} /></i>Jebol</span>
        <span><i className="rd-line lime" aria-hidden="true"><b style={{ width: '75%' }} /></i>H1 hijau</span>
        <span><i className="rd-line go" aria-hidden="true"><b style={{ width: '100%' }} /></i>Tunggu close</span>
        <span><i className="rd-held-dot" aria-hidden="true" />Ditahan</span>
        <span><i className="rd-g-ok" aria-hidden="true" />Baris hijau: filter lolos</span>
      </section>

      <section className="si-card">
        <Head side="S" name="P12S Sell" lead="Jebol low 10 candle H4, masuk saat pantulan H1 gagal" chip="H4 → H1" />
        <div className="si-viz">
          <svg viewBox="0 0 320 144" className="si-svg" role="img" aria-label="Ilustrasi P12S Sell: candle H4 merah kuat jebol low 10 candle, pantulan H1 hijau, lalu SELL saat tutup di bawah low hijau">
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
          <text x="12" y="78" className="si-lbl m">Low 10 candle</text>
          
          {/* Phase 1 candles: approaching / touching support */}
          <MiniCandle x={32} o={32} cl={44} hi={28} lo={48} bull={false} />
          <MiniCandle x={58} o={44} cl={59} hi={42} lo={64} bull={false} />
          
          {/* Phase 2 candle: strong H4 red breakdown >= 1.2 ATR */}
          <MiniCandle x={120} o={42} cl={82} hi={39} lo={86} bull={false} />
          <text x="134" y="52" className="si-lbl d">≥1,2</text>
          <text x="134" y="63" className="si-lbl d">ATR</text>
          
          {/* Phase 3 candle: green H1 pullback defining greenLow */}
          <MiniCandle x={201} o={82} cl={67} hi={63} lo={86} bull={true} />
          <line x1="184" y1="86" x2="310" y2="86" stroke="var(--ink)" strokeWidth="1.1" strokeDasharray="3 2" opacity="0.65" />
          <text x="184" y="98" className="si-lbl m">Low hijau</text>
          
          {/* Phase 4 candle: red H1 close below greenLow -> SELL */}
          <MiniCandle x={268} o={70} cl={102} hi={68} lo={106} bull={false} />
          <circle cx="268" cy="102" r="4" fill="var(--up)" />
          <text x="278" y="105" className="si-lbl u">SELL</text>
          
          {/* Stage progress pills matching real gauge colors */}
          <rect x="14" y="120" width="56" height="18" rx="9" fill="var(--down-tint)" />
          <text x="42" y="132.5" textAnchor="middle" className="rd-svg-pill far">25%</text>
          
          <rect x="96" y="120" width="56" height="18" rx="9" fill="var(--warn-tint)" />
          <text x="124" y="132.5" textAnchor="middle" className="rd-svg-pill near">50%</text>
          
          <rect x="173" y="120" width="56" height="18" rx="9" fill="color-mix(in srgb, #cdd21f 18%, transparent)" />
          <text x="201" y="132.5" textAnchor="middle" className="rd-svg-pill lime">75%</text>
          
          <rect x="251" y="120" width="56" height="18" rx="9" fill="var(--up-tint)" />
          <text x="279" y="132.5" textAnchor="middle" className="rd-svg-pill go">100%</text>
          </svg>
        </div>
        <p className="rd-g-sec">Syarat entry</p>
        <Rules items={P12S_RULES} />
        <p className="rd-g-sec">Arti garis di radar</p>
        <Stages rows={P12S_STAGES} />
        <p className="rd-g-foot2">SL 1,2 × ATR H4 (maks 5%) · TP 2× SL · dicek tiap jam</p>
      </section>

      <section className="si-card">
        <Head side="B" name="P12B Buy" lead="BTC melesat, langsung beli 8 altcoin terkuat" chip="H1" />
        <div className="si-viz">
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
        <p className="rd-g-sec">Syarat entry</p>
        <Rules items={P12B_RULES} />
        <p className="rd-g-sec">Arti garis di radar</p>
        <Stages rows={P12B_STAGES} />
        <p className="rd-g-foot2">SL 2 × ATR H1 · TP 2× SL · dicek tiap jam</p>
      </section>

      <section className="si-card">
        <Head side="B" name="OB Buy / Sell" lead="Bot memasang limit di tengah order block H1, searah tren harian koin" chip="H1" />
        <div className="si-viz">
          <svg viewBox="0 0 320 126" className="si-svg" role="img" aria-label="Ilustrasi order block BUY: dorongan menembus swing high meninggalkan FVG, limit di tengah zona order block, SL di bawah, TP 2x SL">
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
          <MiniCandle x={28} o={66} cl={58} hi={54} lo={70} bull={true} />
          <MiniCandle x={54} o={76} cl={90} hi={73} lo={94} bull={false} />
          <MiniCandle x={92} o={88} cl={60} hi={57} lo={92} bull={true} />
          <MiniCandle x={124} o={60} cl={34} hi={30} lo={64} bull={true} />
          <MiniCandle x={176} o={36} cl={60} hi={33} lo={63} bull={false} />
          <MiniCandle x={208} o={60} cl={83} hi={57} lo={86} bull={false} />
          <MiniCandle x={250} o={82} cl={54} hi={50} lo={86} bull={true} />
          <MiniCandle x={284} o={54} cl={30} hi={26} lo={57} bull={true} />
          </svg>
        </div>
        <p className="rd-g-sec">Syarat entry</p>
        <Rules items={OB_RULES} />
        <p className="rd-g-sec">Arti garis di radar</p>
        <Stages rows={OB_STAGES} />
        <p className="rd-g-foot2">Semua koin likuid · maks 12 posisi, 4 searah · tanpa tutup paksa · daftar dikirim bot tiap jam</p>
      </section>

      <section className="si-card">
        <div className="rd-g-head">
          <div className="rd-g-title">
            <div>
              <h3>Filter konfirmasi</h3>
              <p>Saklar &quot;Konfirmasi&quot; di Kontrol bot. Risiko tetap, sinyal hanya dilewati.</p>
            </div>
          </div>
        </div>
        <ul className="rd-g-filters">
          <li>
            <span className="rd-g-key">≥ 1,15</span>
            <span><strong>P12S · L/S top trader BTC</strong>SELL hanya saat trader besar masih condong long. SELL yang terbuang di backtest rugi (PF 0,91).</span>
          </li>
          <li>
            <span className="rd-g-key">&lt; rata-rata</span>
            <span><strong>P12B · L/S ritel BTC</strong>BUY dilewati saat ritel lebih ramai long dari rata-rata 30 harinya. Drawdown backtest 39R → 26R.</span>
          </li>
          <li>
            <span className="rd-g-key">−3%</span>
            <span><strong>P12S · BTC 24 jam</strong>SELL ditahan bila BTC turun lebih dari 3% dalam 24 jam (rawan pantulan).</span>
          </li>
        </ul>
      </section>
    </div>
  );
}
