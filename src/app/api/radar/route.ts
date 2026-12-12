import { after } from 'next/server';
import { api } from '@/lib/server/api';
import { getDb } from '@/lib/server/db';
import * as repo from '@/lib/server/repo';
import { buildRadar, radarBar, radarView, RADAR_VERSION, type ObRadar, type RadarData } from '@/lib/server/radar';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
const H1 = 3_600_000;

/** Coins close to a bot signal (P12S + P12B, plus the bot's own OB setups, public Binance data, bot rules), plus the live confirmation filters.
 *  Levels rebuilt once per H1 candle; live prices & P12B BTC trigger on every call.
 *  The rebuild runs AFTER the response, so the page never waits on it:
 *  callers get the last levels (or an empty "being prepared" answer) and see the new ones on the next poll. */
export async function GET() {
  return api(async (db) => {
    const now = Date.now(), bar = radarBar(now);
    const data = await repo.getAppSetting<RadarData | null>(db, 'radar_cache', null);
    // a new H1 close (a minute after the close so Binance has it) or a stale / older-version / missing cache: rebuild once
    const stale = !data || data.v !== RADAR_VERSION || (data.bar !== bar && now - bar > 60_000) || now - data.builtAt > H1 + 600_000;
    let building = false;
    if (stale) {
      const lock = await repo.getAppSetting<{ at: number } | null>(db, 'radar_building', null);
      building = true;
      if (!lock || now - lock.at > 90_000) {
        await repo.setAppSetting(db, 'radar_building', { at: now });
        after(async () => {
          const db2 = await getDb();
          try {
            // parts switched off in Kontrol bot are left out (values the website sends; unset = the bot's default: on)
            const ctl = await repo.getAppSetting<{ set?: Record<string, unknown> } | null>(db2, 'bot_control', null);
            const on = (k: string) => ctl?.set?.[k] !== false;
            const cap = (k: string, dflt: number) => Number(ctl?.set?.[k] ?? dflt);
            const fresh = await buildRadar(Date.now(), {
              xs: on('xs_enabled') && cap('max_xs_positions', 6) > 0,
              xb: on('xb_enabled') && cap('max_xb_positions', 6) > 0,
              l8: false,                                  // L8 removed from the bot (2026.12.12.3)
              cf: on('confirm_live'),
            });
            // Binance refused / timed out on many coins (rate limit, slow network): keep the last good levels and try again in
            // ~90 s (the lock stays) instead of saving a half-empty radar until the next H1 close
            const bad = (fresh.failed ?? 0) > Math.max(3, 0.2 * (fresh.tried ?? 0));
            if (bad && data && data.v === RADAR_VERSION && Date.now() - data.builtAt < 2 * H1) {
              await repo.logSystemError(db2, 'radar', `radar: ${fresh.failed}/${fresh.tried} koin gagal dibaca dari Binance, data lama dipakai, dicoba lagi`, {});
              return;
            }
            await repo.setAppSetting(db2, 'radar_cache', fresh);
          } catch (e) {
            await repo.logSystemError(db2, 'radar', (e as Error).message ?? 'radar build failed', {});
            return;                                   // keep the lock: next try after ~90 s, not on every poll
          }
          await repo.setAppSetting(db2, 'radar_building', { at: 0 });
        });
      }
    }
    if (!data || data.v !== RADAR_VERSION) return { bar, builtAt: 0, items: [], btcUp: false, btcDrop: null, confirm: null, l8: null, building: true };
    const ob = await repo.getAppSetting<ObRadar | null>(db, 'ob_radar', null);
    return { ...(await radarView(data, now, ob)), building };
  });
}
