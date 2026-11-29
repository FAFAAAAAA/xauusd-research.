import { api } from '@/lib/server/api';
import { HttpError } from '@/lib/server/db';
import * as repo from '@/lib/server/repo';

export const dynamic = 'force-dynamic';
const TF: Record<string, number> = { '15m': 900_000, '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000 };

/** Forex candles from the EA's live feed (EA v1.08): stored history of the timeframe + the newest M1 candles folded in,
 *  so the forming candle moves every few seconds. ?inst=xau|nas&tf=15m|1h|4h|1d. Read only. */
export async function GET(req: Request) {
  return api(async (db) => {
    const u = new URL(req.url), inst = u.searchParams.get('inst'), tf = u.searchParams.get('tf') ?? '1h';
    if ((inst !== 'xau' && inst !== 'nas') || !TF[tf]) throw new HttpError(422, 'inst/tf tidak valid');
    const hist = await repo.getAppSetting<{ k: number[][]; at: number } | null>(db, `mt5_bars:${inst}:${tf}`, null);
    const live = await repo.getAppSetting<{ q: Record<string, { s: string; b: number; a: number; m: number[][] }>; at: number } | null>(db, 'mt5_quotes', null);
    const k = (hist?.k ?? []).map((r) => [...r]);
    const q = live?.q?.[inst];
    // fold the newest M1 candles into the timeframe's candles. The grid is anchored on the EA's own candles: the broker's H4 / D1
    // start at its server time (e.g. 22:00 UTC), not at UTC multiples
    const ms = TF[tf];
    for (const m of q?.m ?? []) {
      const last = k[k.length - 1], anchor = last ? last[0] : 0;
      const start = anchor + Math.floor((m[0] - anchor) / ms) * ms;
      if (last && last[0] === start) { last[2] = Math.max(last[2], m[2]); last[3] = Math.min(last[3], m[3]); last[4] = m[4]; }
      else if (!last || start > last[0]) k.push([start, m[1], m[2], m[3], m[4], m[5] ?? 0]);
    }
    const lastK = k[k.length - 1];
    if (q && lastK && (live?.at ?? 0) > (hist?.at ?? 0)) { const mid = q.b; lastK[4] = mid; lastK[2] = Math.max(lastK[2], mid); lastK[3] = Math.min(lastK[3], mid); }
    return { candles: k, bid: q?.b ?? null, ask: q?.a ?? null, sym: q?.s ?? null, quoteAt: live?.at ?? null, histAt: hist?.at ?? null };
  });
}
