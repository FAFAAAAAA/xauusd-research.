'use client';
import type { RadarGaugeTone } from '@/lib/core/radar-gauge';

/* Info radar (bot 2026.12.26.1): P12S Direct SELL + SQZ-A BUY, both every 15 minutes, Market at the close, no retest, Pure 1:2.
 * The gauge steps mirror radarGauge in src/lib/core/radar-gauge.ts (3 colours: red, yellow, green); the gates mirror PAIR in the same file. */
interface Stage { fill: number; tone: RadarGaugeTone; title: string; desc: string }

const P12S_RULES: Array<[string, string]> = [
  ['Koin', 'altcoin USDT perpetual (bukan BTC), volume 30 hari ≥ $20 juta/hari, umur ≥ 60 hari, candle D1 tutup di bawah EMA50.'],
  ['Pasar', 'BTC di bawah EMA50 (candle 60 menit), BTC 24 jam tidak turun lebih dari 5%, dan pasar sedang bergerak (jarak antar koin 72 jam ≥ 4,5%).'],
  ['Jebol kuat', '2 jam terakhir merah kuat (body ≥ 0,9 × ATR14 H4 dan ≥ 45% panjang candle) dan tutup di bawah low 24 jam sebelumnya. Dicek tiap 15 menit.'],
  ['Trader besar long', 'di koin itu, akun trader besar yang long minimal 2,5 kali yang short (sekitar 7 dari 10). Koin yang jauh di bawahnya tidak tampil di radar.'],
  ['SELL langsung', 'Market SELL saat candle 15 menit tutup, tanpa menunggu pantulan. Bila sinyal banyak, body terbesar didahulukan. Jeda 4 jam per koin, dan 2 jam antara satu SELL dan SELL berikutnya.'],
  ['Keluar', 'SL 1,2 × ATR14 H4 (1,5% sampai 4,3%), TP 2 × SL. Tanpa partial, BE, atau tutup otomatis.'],
];
const P12S_STAGES: Stage[] = [
  { fill: 0.25, tone: 'far', title: 'Ditahan', desc: 'Harga sudah dekat, tapi funding atau filter pasar menahan. Alasannya ada di baris koin.' },
  { fill: 0.55, tone: 'near', title: 'Dekat low 24 jam', desc: 'Kurang dari 0,35 ATR di atas level, atau sudah tembus tapi turun 2 jamnya belum 0,9 ATR.' },
  { fill: 1, tone: 'go', title: 'Low tembus', desc: 'Harga live di bawah level dan turunnya cukup kuat. Bot SELL saat candle 15 menit tutup bila masih begitu.' },
];
const SQZ_RULES: Array<[string, string]> = [
  ['Koin', 'altcoin USDT perpetual (bukan BTC), volume 30 hari ≥ $20 juta/hari, candle D1 tutup di atas EMA20.'],
  ['Pasar', 'BTC di atas EMA20 (candle 60 menit), pasar belum naik terlalu tinggi (median koin 72 jam < 7%) dan tidak terlalu liar (jarak antar koin 72 jam < 8%).'],
  ['Breakout kuat', '60 menit terakhir hijau kuat (body ≥ 45% panjang candle) dan tutup di atas high 6 jam sebelumnya. Dicek tiap 15 menit.'],
  ['Tempat breakout', 'harga paling jauh 2% di bawah puncak 20 hari, atau rasio akun koin ≤ 0,6 (orang ramai short).'],
  ['Tenaga beli', 'volume 60 menit ≥ 2 × rata-rata 7 hari dan pembeli agresif (taker buy) ≥ 53%.'],
  ['BUY langsung', 'Market BUY saat candle 15 menit tutup. Bila sinyal banyak, lonjakan volume terbesar didahulukan. Jeda 4 jam per koin.'],
  ['Keluar', 'SL 2,0 × ATR14 H1 (0,4% sampai 12%), TP 2 × SL. Tanpa partial, BE, atau tutup otomatis.'],
];
const SQZ_STAGES: Stage[] = [
  { fill: 0.25, tone: 'far', title: 'Masih jauh atau ditahan', desc: 'Lebih dari 0,5 ATR di bawah high 6 jam, atau ditahan funding / filter pasar.' },
  { fill: 0.75, tone: 'near', title: 'Dekat high 6 jam', desc: 'Kurang dari 0,5 ATR di bawah level.' },
  { fill: 1, tone: 'go', title: 'High tembus', desc: 'Harga live di atas level. Bot BUY saat candle 15 menit tutup bila volume dan pembeli agresif cukup.' },
];

function MiniCandle({ x, o, cl, hi, lo, bull }: { x: number; o: number; cl: number; hi: number; lo: number; bull: boolean }) {
  const color = bull ? 'var(--up)' : 'var(--down)';
  return (
    <g>
      <line x1={x} y1={hi} x2={x} y2={lo} stroke={color} strokeWidth="1.5" strokeLinecap="round" />
      <rect x={x - 5} y={Math.min(o, cl)} width="10" height={Math.max(4, Math.abs(cl - o))} rx="2" fill={color} />
    </g>
  );
}

/** the gates a signal must pass, drawn as plain labelled boxes under the chart */
function GateRow({ y, items }: { y: number; items: string[] }) {
  const w = 96, gap = (320 - 16 - w * items.length) / Math.max(1, items.length - 1);
  return (
    <g>
      {items.map((t, i) => {
        const x = 8 + i * (w + gap);
        return (
          <g key={t}>
            <rect x={x} y={y} width={w} height="18" rx="5" fill="var(--sunk)" stroke="var(--line-2)" strokeWidth="1" />
            <text x={x + w / 2} y={y + 12.5} textAnchor="middle" className="si-lbl m">{t}</text>
          </g>
        );
      })}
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
        <span><i className="rd-line far" aria-hidden="true"><b style={{ width: '25%' }} /></i>Merah: jauh atau ditahan</span>
        <span><i className="rd-line near" aria-hidden="true"><b style={{ width: '65%' }} /></i>Kuning: dekat level</span>
        <span><i className="rd-line go" aria-hidden="true"><b style={{ width: '100%' }} /></i>Hijau: level tembus, tunggu candle tutup</span>
        <span><i className="rd-held-dot" aria-hidden="true" />Titik amber: ditahan filter</span>
        <span><i className="rd-g-ok" aria-hidden="true" />Baris hijau: filter lolos</span>
      </section>

      <section className="si-card">
        <Head side="S" name="P12S · SELL langsung" lead="Jebol low 24 jam, SELL saat candle 15 menit tutup" chip="2 jam" />
        <div className="si-viz">
          <svg viewBox="0 0 320 166" className="si-svg" role="img" aria-label="Ilustrasi P12S: 2 jam terakhir merah kuat dan tutup di bawah low 24 jam, Market SELL langsung saat candle 15 menit tutup, SL 1,2 ATR di atas, TP 2R di bawah. Syarat: funding minimal 0, L/S top trader BTC minimal 1,15, BTC di bawah EMA50">
            {/* the low of the 24 hours before */}
            <line x1="10" y1="56" x2="196" y2="56" stroke="var(--ink)" strokeWidth="1.1" strokeDasharray="3 2" opacity="0.6" />
            <text x="12" y="71" className="si-lbl m">Low 24 jam</text>
            <MiniCandle x={28} o={30} cl={40} hi={26} lo={44} bull={false} />
            <MiniCandle x={52} o={40} cl={34} hi={31} lo={47} bull />
            <MiniCandle x={76} o={34} cl={46} hi={32} lo={56} bull={false} />
            <MiniCandle x={100} o={46} cl={40} hi={38} lo={52} bull />
            <MiniCandle x={124} o={40} cl={48} hi={37} lo={53} bull={false} />
            {/* a strong red 2-hour candle closes below the low: SELL at once on that 15-minute close */}
            <MiniCandle x={156} o={44} cl={84} hi={41} lo={88} bull={false} />
            <text x="156" y="34" textAnchor="middle" className="si-lbl m">2 jam merah kuat</text>
            <line x1="150" y1="48" x2="306" y2="48" stroke="var(--down)" strokeWidth="1.2" strokeDasharray="4 3" />
            <text x="304" y="43" textAnchor="end" className="si-lbl d">SL 1,2 ATR</text>
            <line x1="150" y1="134" x2="306" y2="134" stroke="var(--up)" strokeWidth="1.2" strokeDasharray="4 3" />
            <text x="304" y="129" textAnchor="end" className="si-lbl u">TP 2R</text>
            <path d="M166 88 Q 216 108, 260 128" fill="none" stroke="var(--mute)" strokeWidth="1.4" strokeDasharray="3 3" />
            <circle cx="156" cy="84" r="4" fill="var(--ink)" />
            <text x="168" y="80" className="si-lbl k">SELL</text>
            <text x="204" y="80" className="si-lbl m">saat 15 mnt tutup</text>
            <GateRow y={144} items={['Funding ≥ 0', 'L/S top ≥ 1,15', 'BTC < EMA50']} />
          </svg>
        </div>
        <p className="rd-g-sec">Syarat entry</p>
        <Rules items={P12S_RULES} />
        <p className="rd-g-sec">Arti garis di radar</p>
        <Stages rows={P12S_STAGES} />
        <p className="rd-g-foot2">Backtest: median SL 3,18% · median tahan 17 jam · dicek tiap 15 menit</p>
      </section>

      <section className="si-card">
        <Head side="B" name="SQZ-A · BUY squeeze" lead="Tembus high 6 jam dengan volume dan pembeli agresif" chip="60 mnt" />
        <div className="si-viz">
          <svg viewBox="0 0 320 172" className="si-svg" role="img" aria-label="Ilustrasi SQZ-A: candle 60 menit hijau tutup di atas high 6 jam dengan volume minimal 2 kali rata-rata, Market BUY langsung saat candle 15 menit tutup, SL 2 ATR di bawah, TP 2R di atas. Syarat: funding maksimal 0, pembeli agresif minimal 53%, BTC di atas EMA20">
            {/* the high of the 6 hours before */}
            <line x1="10" y1="78" x2="196" y2="78" stroke="var(--ink)" strokeWidth="1.1" strokeDasharray="3 2" opacity="0.6" />
            <text x="12" y="72" className="si-lbl m">High 6 jam</text>
            <MiniCandle x={28} o={96} cl={88} hi={84} lo={100} bull />
            <MiniCandle x={50} o={88} cl={94} hi={82} lo={98} bull={false} />
            <MiniCandle x={72} o={94} cl={86} hi={81} lo={97} bull />
            <MiniCandle x={94} o={86} cl={92} hi={83} lo={96} bull={false} />
            <MiniCandle x={116} o={92} cl={86} hi={82} lo={95} bull />
            <MiniCandle x={138} o={86} cl={90} hi={81} lo={94} bull={false} />
            {/* a green 60-minute candle closes above the high: BUY at once on that close */}
            <MiniCandle x={164} o={96} cl={62} hi={58} lo={100} bull />
            <line x1="150" y1="20" x2="306" y2="20" stroke="var(--up)" strokeWidth="1.2" strokeDasharray="4 3" />
            <text x="304" y="15" textAnchor="end" className="si-lbl u">TP 2R</text>
            <line x1="150" y1="104" x2="306" y2="104" stroke="var(--down)" strokeWidth="1.2" strokeDasharray="4 3" />
            <text x="304" y="117" textAnchor="end" className="si-lbl d">SL 2 ATR</text>
            <path d="M174 58 Q 222 40, 272 23" fill="none" stroke="var(--mute)" strokeWidth="1.4" strokeDasharray="3 3" />
            <circle cx="164" cy="62" r="4" fill="var(--ink)" />
            <text x="176" y="66" className="si-lbl k">BUY</text>
            <text x="204" y="66" className="si-lbl m">saat candle tutup</text>
            {/* H1 volume: the breakout bar towers over the 7-day average */}
            <line x1="10" y1="142" x2="196" y2="142" stroke="var(--line-2)" strokeWidth="1" />
            {[28, 50, 72, 94, 116, 138].map((x, i) => <rect key={x} x={x - 4.5} y={142 - [7, 5, 8, 6, 7, 5][i]} width="9" height={[7, 5, 8, 6, 7, 5][i]} rx="1.5" fill="var(--mute)" />)}
            <rect x={159.5} y={116} width="9" height="26" rx="1.5" fill="var(--ink)" />
            <text x="176" y="132" className="si-lbl m">Volume ≥ 2×</text>
            <GateRow y={150} items={['Funding ≤ 0', 'Pembeli ≥ 53%', 'BTC > EMA20']} />
          </svg>
        </div>
        <p className="rd-g-sec">Syarat entry</p>
        <Rules items={SQZ_RULES} />
        <p className="rd-g-sec">Arti garis di radar</p>
        <Stages rows={SQZ_STAGES} />
        <p className="rd-g-foot2">Backtest: median SL 4,72% · median tahan 9 jam · dicek tiap 15 menit</p>
      </section>

      <section className="si-card">
        <div className="rd-g-head">
          <div className="rd-g-title">
            <div>
              <h3>Enam filter</h3>
              <p>Bila filter menahan, sinyal dilewati. Risiko per trade tidak berubah.</p>
            </div>
          </div>
        </div>
        <ul className="rd-g-filters">
          <li>
            <span className="rd-g-key">≥ 1,15</span>
            <span><strong>L/S top trader BTC · P12S</strong>Perbandingan posisi long dan short trader besar di BTC. P12S hanya SELL saat mereka masih condong long. Ikut saklar &quot;Konfirmasi top trader&quot; di Kontrol bot.</span>
          </li>
          <li>
            <span className="rd-g-key">Dua funding</span>
            <span><strong>Funding ganda · P12S &amp; SQZ-A</strong>Funding terakhir yang sudah dibayar dan perkiraan funding berjalan harus sama arah. P12S butuh keduanya ≥ 0 (pasar ramai long), SQZ-A butuh keduanya ≤ 0 (pasar ramai short). Data tidak terbaca berarti sinyal dilewati. Selalu aktif.</span>
          </li>
          <li>
            <span className="rd-g-key">2× · 53% · 45%</span>
            <span><strong>Volume, pembeli &amp; body · SQZ-A</strong>60 menit breakout harus hijau kuat (body ≥ 45% panjang candle), bervolume minimal 2 × rata-rata 7 hari, dan minimal 53% transaksinya beli agresif (taker buy).</span>
          </li>
          <li>
            <span className="rd-g-key">EMA50/20</span>
            <span><strong>Arah BTC · keduanya</strong>P12S hanya SELL saat BTC di bawah EMA50 dan tidak turun lebih dari 5% dalam 24 jam. SQZ-A hanya BUY saat BTC di atas EMA20. Keduanya memakai candle 60 menit.</span>
          </li>
          <li>
            <span className="rd-g-key">4,5% · 7% · 8%</span>
            <span><strong>Suhu pasar 72 jam · keduanya</strong>P12S berhenti saat pasar terlalu tenang (semua koin bergerak hampir sama). SQZ-A berhenti saat pasar sudah naik terlalu tinggi (setengah koin naik 7% atau lebih dalam 3 hari) atau terlalu liar (jarak antar koin 8% atau lebih).</span>
          </li>
          <li>
            <span className="rd-g-key">2,5 · 0,6</span>
            <span><strong>Akun long dibanding short di koin itu · keduanya</strong>P12S hanya SELL bila rasio akun trader besar ≥ 2,5: makin banyak dari mereka yang long, makin sering SELL di koin itu kena TP. SQZ-A: rasio semua akun ≤ 0,6 (ramai short) boleh BUY walau jauh dari puncak 20 hari.</span>
          </li>
        </ul>
      </section>
    </div>
  );
}
