'use client';
import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { Seg, Spinner } from './Status';
import type { Candle } from '@/lib/core/types';
import type { JournalTrade } from '@/lib/core/journal';
import { isNasKey } from '@/lib/core/markets';

const CandleChart = dynamic(() => import('./CandleChart'), { ssr: false });

/* Forex charts in real time (29 Nov 2026) from the EA's own price feed (EA v1.08 sends bid/ask + candles to the website).
 * Broker prices, the same the EA trades on. Read only. */
export type Inst = 'xau' | 'nas';
export const instOf = (strategy: string): Inst => (isNasKey(strategy) ? 'nas' : 'xau');
const TFS = [['15m', 'M15'], ['1h', 'H1'], ['4h', 'H4'], ['1d', 'D1']] as const;
type Tf = (typeof TFS)[number][0];
export interface Mt5Feed { candles: Candle[]; bid: number | null; ask: number | null; sym: string | null; quoteAt: number | null }

async function load(inst: Inst, tf: Tf): Promise<Mt5Feed | null> {
  try {
    const r = await fetch(`/api/mt5/candles?inst=${inst}&tf=${tf}`, { signal: AbortSignal.timeout(10_000) }); const j = await r.json();
    if (!j?.ok) return null;
    return { ...j.data, candles: (j.data.candles as number[][]).map((k) => ({ time: k[0], open: k[1], high: k[2], low: k[3], close: k[4], volume: k[5] ?? null })) };
  } catch { return null; }
}
/** live feed of one instrument / timeframe, refreshed every 5 s while the page is visible */
export function useMt5(inst: Inst, tf: Tf) {
  const [d, setD] = useState<(Mt5Feed & { tf: Tf }) | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let off = false, timer = 0;
    const tick = async () => {
      if (document.visibilityState === 'visible') { const x = await load(inst, tf); if (off) return; if (x) { setD({ ...x, tf }); setErr(false); } else setErr(true); }
      if (!off) timer = window.setTimeout(tick, 5000);
    };
    tick();
    return () => { off = true; window.clearTimeout(timer); };
  }, [inst, tf]);
  return { d, err };
}
export const NAME_INST: Record<Inst, string> = { xau: 'Emas', nas: 'Nasdaq' };

export default function Mt5Chart({ inst, tz, t }: { inst: Inst; tz: string; t?: JournalTrade }) {
  const [tf, setTf] = useState<Tf>('1h');
  const { d, err } = useMt5(inst, tf);
  const position = useMemo(() => (t ? { side: t.side === 'BUY' ? 'long' : 'short', entry: t.openedAt, exit: t.closedAt, entryPrice: t.entry, stopLoss: t.sl, takeProfit: t.tp } as const : undefined), [t]);
  const empty = d && !d.candles.length;
  const stale = d?.quoteAt != null && Date.now() - d.quoteAt > 120_000;
  return <div className="stack" style={{ gap: 10 }}>
    <Seg scroll label="Timeframe" options={TFS} value={tf} onChange={(v) => setTf(v)} />
    <div className="chartbox trade-review-chart">
      {d && d.candles.length ? <CandleChart candles={d.candles} timezone={tz} fitKey={`mt5-${inst}-${t?.id ?? 'x'}-${d.tf}`} drawKey={`MT5-${inst}`} initialBars={t ? undefined : 90} tf={{ options: TFS, value: tf, onChange: setTf }}
        position={position as any} />
        : empty || err ? <div className="empty">Belum ada data harga dari EA. Pasang EA v1.08 di MT5 (harga dikirim tiap 5 detik).</div> : <div className="empty"><Spinner /></div>}
      {d && d.tf !== tf ? <div className="cv-loading"><Spinner /></div> : null}
    </div>
    {stale ? <p className="small mute" style={{ margin: 0 }}>Harga terakhir dari EA {Math.round((Date.now() - (d!.quoteAt as number)) / 60_000)} menit lalu (pasar tutup, atau MT5/VPS mati).</p> : null}
  </div>;
}
