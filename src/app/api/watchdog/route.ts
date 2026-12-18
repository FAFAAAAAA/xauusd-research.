import { NextResponse } from 'next/server';
import { getDb } from '@/lib/server/db';
import { runWatchdog } from '@/lib/server/watchdog';
import { runCompanyTick } from '@/lib/server/company';
import { runNewsReminder } from '@/lib/server/news-cal';
import { safeEqual } from '@/lib/core/webhook';

export const dynamic = 'force-dynamic';

/** Scheduled check (GitHub Action every ~10 min): warns on Telegram when the bot / EA stops reporting. Reveals nothing; safe to call repeatedly. */
export async function GET(req: Request) {
  try {
    const want = process.env.WATCHDOG_KEY?.trim();
    if (want) {
      const auth = req.headers.get('authorization') ?? '';
      const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
      const qk = new URL(req.url).searchParams.get('key') ?? '';
      if (!safeEqual(bearer || qk, want)) return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
    }
    const db = await getDb();
    await runWatchdog(db);
    try { await runCompanyTick(db); } catch { /* company messages are best effort */ }
    try { await runNewsReminder(db); } catch { /* news reminder is best effort */ }
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
