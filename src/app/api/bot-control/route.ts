import { api, readJson } from '@/lib/server/api';
import { HttpError } from '@/lib/server/db';
import * as repo from '@/lib/server/repo';
import { botChanges, cleanBotControl, DEFAULT_BOT_CONTROL, type BotControl, type BotLogEntry, type BotSeen } from '@/lib/core/bot-control';

export const dynamic = 'force-dynamic';
type Db = Parameters<Parameters<typeof api>[0]>[0];

async function state(db: Db) {
  const [rawControl, seen, bal, log] = await Promise.all([
    repo.getAppSetting<BotControl | null>(db, 'bot_control', null),
    repo.getAppSetting<BotSeen | null>(db, 'bot_control_seen', null),
    repo.getAppSetting<{ wallet?: number } | null>(db, 'binance_balance', null),
    repo.getAppSetting<BotLogEntry[]>(db, 'bot_control_log', []),
  ]);
  return {
    control: cleanBotControl(rawControl ?? DEFAULT_BOT_CONTROL),
    seen,
    balance: bal?.wallet ?? null,
    log,
  };
}

/** Remote settings for the Binance bot (the bot fetches them itself; nothing is sent to Binance from here). */
export async function GET() {
  return api((db) => state(db));
}
export async function PUT(req: Request) {
  return api(async (db) => {
    const b = await readJson(req);
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new HttpError(400, 'Body harus berupa objek JSON');
    const now = Date.now();
    const prev = cleanBotControl(await repo.getAppSetting<BotControl | null>(db, 'bot_control', null) ?? DEFAULT_BOT_CONTROL);
    // Preserve previous paused / set unless explicitly supplied so partial/stale updates never accidentally wipe or unpause.
    const merged = {
      ...prev,
      ...(typeof b.paused === 'boolean' ? { paused: b.paused } : {}),
      ...(b.set && typeof b.set === 'object' && !Array.isArray(b.set) ? { set: b.set } : {}),
    };
    const c = cleanBotControl(merged, now);
    c.updatedAt = now;
    c.resetAt = prev.resetAt; c.closeAllAt = prev.closeAllAt;                       // one-shot commands only change through their own flag
    if (b.reset === true) c.resetAt = now;                                          // reset the loss-streak brake once
    // emergency: the bot closes all ITS positions at market and pauses (two confirmations in the app; the bot itself sends the orders)
    if (b.closeAll === true && b.confirm === 'TUTUP SEMUA') { c.closeAllAt = now; c.paused = true; }
    await repo.setAppSetting(db, 'bot_control', c);
    const radarKeys = ['xs_enabled', 'max_xs_positions', 'xb_enabled', 'max_xb_positions', 'iv_enabled', 'max_iv_positions', 'sq_enabled', 'max_sq_positions', 'bh_enabled', 'max_bh_positions', 'a2_enabled', 'max_a2_positions'] as const;
    if (radarKeys.some((k) => prev.set[k] !== c.set[k])) {
      const rc = await repo.getAppSetting<Record<string, unknown> | null>(db, 'radar_cache', null);
      if (rc) await repo.setAppSetting(db, 'radar_cache', { ...rc, bar: 0, builtAt: 0 });
    }
    const items = botChanges(prev, c);
    if (items.length) {
      const log = await repo.getAppSetting<BotLogEntry[]>(db, 'bot_control_log', []);
      await repo.setAppSetting(db, 'bot_control_log', [{ at: c.updatedAt, items }, ...(Array.isArray(log) ? log : [])].slice(0, 40));
    }
    return state(db);
  });
}
