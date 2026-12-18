import { createHash, randomBytes } from 'node:crypto';
import type { Db } from './db';
import * as repo from './repo';
import { sendTelegram, type FetchLike } from './telegram';
import { safeEqual } from '../core/webhook';
import { cleanTrade, type JournalTrade } from '../core/journal';
import { escapeHtml } from '../core/telegram-format';
import { formatInTz } from '../core/time';
import { cleanApplied, cleanBotControl, DEFAULT_BOT_CONTROL, type BotControl } from '../core/bot-control';

/**
 * Reports from the owner's MetaTrader 5 Expert Advisor (v2). The EA places the orders at the broker itself;
 * the website only RECEIVES what happened (entry / exit) and writes it to the journal + Telegram. No order is ever sent from here.
 * Auth: a key generated in Atur → EA (only its SHA-256 is stored).
 */
const KEY = 'ea_key_hash';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export async function newEaKey(db: Db): Promise<string> {
  const k = randomBytes(24).toString('hex');
  await repo.setAppSetting(db, KEY, { hash: sha(k), createdAt: Date.now() });
  return k;
}
export async function eaKeyInfo(db: Db): Promise<{ configured: boolean; createdAt: number | null; lastReport: unknown }> {
  const v = await repo.getAppSetting<{ hash?: string; createdAt?: number } | null>(db, KEY, null);
  return { configured: !!v?.hash, createdAt: v?.createdAt ?? null, lastReport: await repo.getAppSetting(db, 'ea_last_report', null) };
}

export interface EaResponse { status: number; body: Record<string, unknown> }
export interface CashFlow { id: string; at: number; amount: number; asset: string; type: string }
const num = (x: unknown) => (typeof x === 'number' ? x : typeof x === 'string' ? Number(x) : NaN);

/** candles from the EA: [t (UTC seconds), o, h, l, c, v] -> [t ms, o, h, l, c, v], finite only, sorted, at most `max` */
function cleanBars(v: unknown, max: number): number[][] {
  if (!Array.isArray(v)) return [];
  const out: number[][] = [];
  for (const r of v.slice(-max)) {
    if (!Array.isArray(r) || r.length < 5) continue;
    const x = r.slice(0, 6).map(Number); if (!x.slice(0, 5).every(Number.isFinite)) continue;
    out.push([x[0] < 1e12 ? x[0] * 1000 : x[0], x[1], x[2], x[3], x[4], Number.isFinite(x[5]) ? x[5] : 0]);
  }
  return out.sort((a, c) => a[0] - c[0]);
}

/** one live OB setup from the bot (st: l limit resting, h held, w waiting for margin, x not placeable) */
export interface ObSetup { sym: string; side: 1 | -1; top: number; bot: number; entry: number; sl: number; tp: number; st: 'l' | 'h' | 'w' | 'x'; bos: number; why?: string }

export async function handleEaReport(db: Db, raw: string, opts: { fetchImpl?: FetchLike; now?: number } = {}): Promise<EaResponse> {
  const now = opts.now ?? Date.now();
  // EA v1.08 sends candle history packets (400 candles, ~30 KB); everything else stays small
  if (raw.length > 65_536 || (raw.length > 8192 && !raw.includes('"event":"bars"') && !(raw.length <= 32_768 && raw.includes('"event":"ob_setups"')))) return { status: 413, body: { ok: false, error: 'Payload too large' } };
  let b: Record<string, unknown>;
  try { b = JSON.parse(raw); } catch { return { status: 400, body: { ok: false, error: 'Invalid JSON' } }; }
  const stored = await repo.getAppSetting<{ hash?: string } | null>(db, KEY, null);
  if (!stored?.hash) return { status: 503, body: { ok: false, error: 'Kunci EA belum dibuat (Atur → EA)' } };
  if (typeof b.key !== 'string' || !safeEqual(sha(b.key), stored.hash)) return { status: 401, body: { ok: false, error: 'Unauthorized' } };

  // EA v1.08 live price feed (read-only market data for the website's Forex charts / floating): bid, ask, last M1 candles
  if (b.event === 'quotes') {
    const q: Record<string, { s: string; b: number; a: number; m: number[][] }> = {};
    if (b.q && typeof b.q === 'object') for (const [k, v] of Object.entries(b.q as Record<string, any>)) {
      if (k !== 'xau' && k !== 'nas') continue;
      const bid = num(v?.b), ask = num(v?.a);
      if (!Number.isFinite(bid) || !Number.isFinite(ask)) continue;
      q[k] = { s: String(v?.s ?? '').replace(/[^0-9A-Za-z._]/g, '').slice(0, 20), b: bid, a: ask, m: cleanBars(v?.m, 10) };
    }
    await repo.setAppSetting(db, 'mt5_quotes', { q, at: now });
    const wallet = num(b.wallet), upnl = num(b.upnl);
    if (Number.isFinite(wallet)) {   // floating in real time too (same numbers as the balance report, every few seconds)
      // per method floating (xau / nas) every few seconds too, so each open position's P&L moves live
      const pos: Record<string, number> = {};
      if (b.pos && typeof b.pos === 'object') for (const k of ['xau', 'nas']) { const x = num((b.pos as Record<string, unknown>)[k]); if (Number.isFinite(x)) pos[k] = x; }
      const cur = Object.keys(pos).length ? null : await repo.getAppSetting<{ pos?: Record<string, number> } | null>(db, 'mt5_balance', null);
      await repo.setAppSetting(db, 'mt5_balance', { wallet, upnl: Number.isFinite(upnl) ? upnl : 0, pos: Object.keys(pos).length ? pos : cur?.pos ?? {}, at: now });
    }
    return { status: 200, body: { ok: true } };
  }
  if (b.event === 'bars') {
    const inst = b.inst === 'nas' ? 'nas' : b.inst === 'xau' ? 'xau' : null, tf = String(b.tf ?? '');
    if (!inst || !['15m', '1h', '4h', '1d'].includes(tf)) return { status: 422, body: { ok: false, error: 'inst/tf tidak valid' } };
    await repo.setAppSetting(db, `mt5_bars:${inst}:${tf}`, { k: cleanBars(b.k, 500), at: now });
    return { status: 200, body: { ok: true } };
  }
  // Binance bot OB (2026.12.12.4+): the live order block setups for the radar (read only; rows cleaned, max 150)
  if (b.event === 'ob_setups') {
    const items: ObSetup[] = [];
    for (const r of (Array.isArray(b.items) ? b.items : []).slice(0, 150) as unknown[]) {
      if (!Array.isArray(r) || r.length < 9) continue;
      const sym = String(r[0]).toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 24);
      const side = Number(r[1]) > 0 ? 1 : -1, [top, bot, entry, sl, tp] = [r[2], r[3], r[4], r[5], r[6]].map(num);
      const st = ['l', 'h', 'w', 'x'].includes(String(r[7])) ? (String(r[7]) as ObSetup['st']) : 'h';
      const bos = num(r[8]);
      if (!sym.endsWith('USDT') || ![top, bot, entry, sl, tp].every((x) => Number.isFinite(x) && x > 0) || !(top > bot)) continue;
      const why = typeof r[9] === 'string' ? r[9].replace(/[<>]/g, '').slice(0, 90) : '';
      items.push({ sym, side, top, bot, entry, sl, tp, st, bos: Number.isFinite(bos) ? (bos < 1e12 ? bos * 1000 : bos) : 0, ...(why ? { why } : {}) });
    }
    const err = typeof b.err === 'string' ? b.err.replace(/[<>]/g, '').slice(0, 200) : '';
    await repo.setAppSetting(db, 'ob_radar', { at: now, hold: b.hold === true, err, items });
    return { status: 200, body: { ok: true, n: items.length } };
  }
  // Binance bot: real Futures balance (wallet + unrealized P&L), shown on the Trade page
  if (b.event === 'balance') {
    const wallet = num(b.wallet), upnl = num(b.upnl);
    if (!Number.isFinite(wallet)) return { status: 422, body: { ok: false, error: 'wallet wajib' } };
    // source "mt5" = the MetaTrader EA (Forex); otherwise the Binance bot (Crypto)
    // per position floating P&L: Binance {SYMBOL: upnl}, MT5 {xau, nas}
    const pos: Record<string, number> = {};
    if (b.pos && typeof b.pos === 'object') for (const [k, v] of Object.entries(b.pos as Record<string, unknown>).slice(0, 40)) {
      const key = String(k).replace(/[^0-9A-Za-z_]/g, '').slice(0, 30), x = num(v);
      if (key && Number.isFinite(x)) pos[key] = x;
    }
    await repo.setAppSetting(db, b.source === 'mt5' ? 'mt5_balance' : 'binance_balance', { wallet, upnl: Number.isFinite(upnl) ? upnl : 0, pos, at: now });
    return { status: 200, body: { ok: true } };
  }
  // deposits / withdrawals / transfers (Binance: Spot <-> Futures transfers from /fapi/v1/income; MT5: balance deals).
  // Stored per market, deduplicated by id; each new one is announced once on Telegram.
  if (b.event === 'cashflow') {
    const mt5 = b.source === 'mt5', k = mt5 ? 'cashflow_mt5' : 'cashflow_binance';
    const items = Array.isArray(b.items) ? (b.items as Record<string, unknown>[]).slice(0, 60) : [];
    const have = await repo.getAppSetting<CashFlow[]>(db, k, []), gone = await repo.getAppSetting<string[]>(db, `${k}_deleted`, []);
    const ids = new Set([...have.map((c) => c.id), ...(Array.isArray(gone) ? gone : [])]);   // deleted on the website = never added again
    const fresh: CashFlow[] = [];
    for (const it of items) {
      const id = String(it.id ?? '').replace(/[^0-9A-Za-z:_-]/g, '').slice(0, 64), at = num(it.at), amount = num(it.amount);
      const asset = String(it.asset ?? 'USD').replace(/[^0-9A-Za-z]/g, '').slice(0, 12) || 'USD';
      if (!id || ids.has(id) || !Number.isFinite(at) || !Number.isFinite(amount) || amount === 0) continue;
      ids.add(id);
      fresh.push({ id, at: at < 1e12 ? at * 1000 : at, amount, asset, type: String(it.type ?? '').replace(/[^0-9A-Za-z_]/g, '').slice(0, 40) });
    }
    if (!fresh.length) return { status: 200, body: { ok: true, added: 0 } };
    await repo.setAppSetting(db, k, [...have, ...fresh].sort((a, c) => a.at - c.at).slice(-500));
    const tg = await repo.getTelegramSettings(db);
    if (tg.live_enabled) {
      const tz = await repo.getAppSetting<string>(db, 'display_timezone', 'UTC');
      for (const c of fresh) {
        const inn = c.amount > 0, amt = `${inn ? '+' : '−'}${Math.abs(c.amount).toFixed(2)} ${c.asset}`;
        const where = mt5 ? 'akun MT5' : 'Binance Futures';
        const text = `💸 <b>${inn ? 'Dana masuk' : 'Dana keluar'}</b> · ${escapeHtml(where)}\n\n${escapeHtml(amt)}\n${escapeHtml(formatInTz(c.at, tz))}\n\nTercatat di website; tidak dihitung sebagai profit/rugi.`;
        await sendTelegram(db, { deliveryKey: `ea:cf:${k}:${c.id}`, mode: 'LIVE', text }, { fetchImpl: opts.fetchImpl });
      }
    }
    return { status: 200, body: { ok: true, added: fresh.length } };
  }
  // bot status messages (daily summary, warnings): Telegram only, no journal row
  // Binance bot asks for the remote settings (Atur → Kontrol bot) and tells what it is using now. Read-only for orders.
  if (b.event === 'control') {
    await repo.setAppSetting(db, 'bot_control_seen', { at: now, applied: cleanApplied(b.applied) });
    const c = await repo.getAppSetting<BotControl | null>(db, 'bot_control', null);
    return { status: 200, body: { ok: true, control: cleanBotControl(c ?? DEFAULT_BOT_CONTROL) } };
  }
  if (b.event === 'info') {
    const txt = String(b.text ?? '').slice(0, 800);
    if (!txt.trim()) return { status: 422, body: { ok: false, error: 'text wajib' } };
    const sym = typeof b.symbol === 'string' ? b.symbol.replace(/[^0-9A-Za-z]/g, '').slice(0, 24) : '';
    await repo.setAppSetting(db, 'ea_last_report', { at: now, event: 'info', ticket: sym || 'bot' });
    const tg = await repo.getTelegramSettings(db);
    if (!tg.live_enabled) return { status: 200, body: { ok: true, telegram: 'disabled' } };
    const head = b.strategy === 'snr' || b.strategy === 'btc' || b.strategy === 'mb' || b.strategy === 'lst' || b.strategy === 'z7' || b.strategy === 'bz' || b.strategy === 'v2s' || b.strategy === 'v2b' || b.strategy === 'a2' || b.strategy === 'iv' || b.strategy === 'sq' || b.strategy === 'bh' || b.strategy === 'xs' || b.strategy === 'xb' || b.strategy === 'l8' || b.strategy === 'ob' ? 'Bot Binance' : 'EA';
    const level = b.level === 'error' ? '⚠️' : 'ℹ️';
    const key = createHash('sha256').update(`${now}:${txt}`).digest('hex').slice(0, 16);
    // bot 2026.12.05.2+: the first line is a title that starts with an emoji -> bold title, divider, body, small source + time footer.
    // Older bots / the MT5 EA send one plain sentence -> the old layout.
    const lines = txt.split('\n');
    const fancy = lines.length > 1 && /^\p{Extended_Pictographic}/u.test(lines[0]);
    const tz = fancy ? await repo.getAppSetting<string>(db, 'display_timezone', 'UTC') : 'UTC';
    const text = fancy
      ? `<b>${escapeHtml(lines[0])}</b>\n${LINE}\n${escapeHtml(lines.slice(1).join('\n'))}\n\n<i>${escapeHtml(head)} · ${escapeHtml(formatInTz(now, tz))}</i>`
      : `${level} <b>${escapeHtml(head)}</b>\n\n${escapeHtml(txt)}`;
    const r = await sendTelegram(db, { deliveryKey: `ea:info:${key}`, mode: 'LIVE', text }, { fetchImpl: opts.fetchImpl });
    return { status: 200, body: { ok: true, telegram: r.status } };
  }
  const ticket = String(b.ticket ?? '').replace(/[^0-9A-Za-z_-]/g, '').slice(0, 40);
  if (!ticket) return { status: 422, body: { ok: false, error: 'ticket wajib' } };
  const id = `ea-${ticket}`;
  const event = b.event === 'close' ? 'close' : b.event === 'open' ? 'open' : null;
  if (!event) return { status: 422, body: { ok: false, error: 'event harus open atau close' } };
  const timeMs = num(b.time) > 0 ? num(b.time) * (num(b.time) < 1e12 ? 1000 : 1) : now;

  // which EA / bot: v1 XAU (journal key v2, default), v1 NAS ("strategy":"nas") or the Binance v1 SNR bot ("strategy":"snr", sends "symbol")
  // the Binance bot also sends "strategy":"btc" for its BUY part (v1 BTC rules on the largest coins)
  // "strategy":"bz" for BZ (Bollinger squeeze SELL on every liquid coin, 15 Nov 2026, retired) "strategy":"mb" for MACD BUY (21 Nov 2026) and "strategy":"lst" for LISTING SELL (22 Nov 2026)
  const strat = b.strategy === 'nas' ? 'nas' : b.strategy === 'ibs' ? 'ibs' : b.strategy === 'n2' ? 'n2' : b.strategy === 'n1' ? 'n1' : b.strategy === 'lvl' ? 'v1' : b.strategy === 'snr' ? 'snr' : b.strategy === 'btc' ? 'btc' : b.strategy === 'mb' ? 'mb' : b.strategy === 'lst' ? 'lst' : b.strategy === 'z7' ? 'z7' : b.strategy === 'bz' ? 'bz' : b.strategy === 'v2s' ? 'v2s' : b.strategy === 'v2b' ? 'v2b' : b.strategy === 'a2' ? 'a2' : b.strategy === 'iv' ? 'iv' : b.strategy === 'sq' ? 'sq' : b.strategy === 'bh' ? 'bh' : b.strategy === 'xs' ? 'xs' : b.strategy === 'xb' ? 'xb' : b.strategy === 'l8' ? 'l8' : b.strategy === 'ob' ? 'ob' : 'v2';
  const bot = strat === 'snr' || strat === 'btc' || strat === 'mb' || strat === 'lst' || strat === 'z7' || strat === 'bz' || strat === 'v2s' || strat === 'v2b' || strat === 'a2' || strat === 'iv' || strat === 'sq' || strat === 'bh' || strat === 'xs' || strat === 'xb' || strat === 'l8' || strat === 'ob';
  const lbl = strat === 'nas' ? 'v1 NAS' : strat === 'ibs' ? 'NAS IBS' : strat === 'n2' ? 'NAS N2' : strat === 'n1' ? 'NAS N1' : strat === 'v1' ? 'v1 Level' : strat === 'snr' ? 'ALT' : strat === 'btc' ? 'BIG' : strat === 'mb' ? 'MACD' : strat === 'lst' ? 'LISTING' : strat === 'z7' ? 'Z7' : strat === 'bz' ? 'BZ' : strat === 'v2s' ? 'V2B SELL' : strat === 'v2b' ? 'V2B BUY' : strat === 'a2' ? 'ALTS' : strat === 'iv' ? 'IFVG' : strat === 'sq' ? 'SQZ' : strat === 'bh' ? 'BIGB' : strat === 'xs' ? 'P12S' : strat === 'xb' ? 'SQZ-A' : strat === 'l8' ? 'L8' : strat === 'ob' ? 'OB' : 'v1 XAU';
  const symbol = typeof b.symbol === 'string' ? b.symbol.replace(/[^0-9A-Za-z]/g, '').slice(0, 24).toUpperCase() : '';
  // BIG trailing (28 Nov 2026): no TP order; the bot sends a 10R reference TP and trail=true
  // bot 2026.12.10.1+: confirmation data at the signal (2026.12.10.2+ also the applied risk weight, e.g. "· risiko x0.75") ("Konf: TopLS BTC 1.21✓ ΔBTC 2j −9.1%✓ OI 24j −3.2%✗ skor 1/2"); display only
  const conf = bot && typeof b.confirm === 'string' && b.confirm.startsWith('Konf:') ? ` · ${b.confirm.replace(/[<>&\n\r]/g, '').slice(0, 160)}` : '';
  const src = bot ? `Bot Binance${symbol ? ` ${symbol}` : ''}${b.trail === true ? ' · SL ikut naik' : ''}${conf}` : 'EA';
  const who = bot ? `Bot ${lbl}${symbol ? ` ${symbol}` : ''}` : `EA ${lbl}`;
  // prices of small coins need more than 2 decimals
  const fp = (x: number) => (Math.abs(x) >= 100 ? x.toFixed(2) : Math.abs(x) >= 1 ? x.toFixed(4) : x.toPrecision(5));

  type LockedRes = { kind: 'dup' } | { kind: 'err'; error: string } | { kind: 'ok'; trade: JournalTrade };
  const { result: locked } = await repo.updateAppSettingLocked<JournalTrade[], LockedRes>(db, 'live_journal', [], (all) => {
    const list = Array.isArray(all) ? [...all] : [];
    const i = list.findIndex((x) => x.id === id);
    let tr: JournalTrade | string;
    if (event === 'open') {
      if (i >= 0) return { next: list, result: { kind: 'dup' }, save: false };
      tr = cleanTrade({ strategy: strat, side: b.side, entry: num(b.price), sl: num(b.sl), tp: num(b.tp), lot: num(b.lot), openedAt: timeMs, result: 'open', note: src }, id);
    } else {
      const prev = i >= 0 ? list[i] : null;
      if (prev && prev.result !== 'open') return { next: list, result: { kind: 'dup' }, save: false };
      let reason: 'tp' | 'sl' | 'manual' = b.reason === 'tp' ? 'tp' : b.reason === 'sl' ? 'sl' : 'manual';
      const base = prev ? { ...prev } : { strategy: strat, side: b.side, entry: num(b.entry), sl: num(b.sl), tp: num(b.tp), lot: num(b.lot), openedAt: timeMs, note: src };
      // the Binance bot sends its real average entry price with the close (the open report could carry the signal close price)
      if (prev && bot && num(b.entry) > 0) base.entry = num(b.entry);
      // a stop that filled PAST its level (slippage in a fast spike, 23 Nov 2026 WLD: SL 0.2469, filled 0.2509) is still a stop:
      // the bot / EA only calls it SL within 0.25R of the level, so a close at or beyond SL (TP) − 0.25R is booked as SL (TP)
      if (reason === 'manual') {
        const d = base.side === 'BUY' ? 1 : -1, x = num(b.price), sl = Number(base.sl), tp = Number(base.tp), r1 = Math.abs(Number(base.entry) - sl);
        if (x > 0 && r1 > 0 && Number.isFinite(sl) && (x - sl) * d <= 0.25 * r1) reason = 'sl';
        else if (x > 0 && r1 > 0 && Number.isFinite(tp) && (x - tp) * d >= -0.25 * r1) reason = 'tp';
      }
      // keep the broker's real exit price and net result (incl. commission & swap)
      // v2 breakeven: a stop that closes at (about) the entry price is the moved SL → record as BE, not SL
      const isBe = strat === 'v2' && reason === 'sl' && Math.abs(num(b.price) - Number(base.entry)) < 0.25 * Math.abs(Number(base.entry) - Number(base.sl));
      tr = cleanTrade({ ...base, result: reason === 'tp' ? 'manual' : isBe ? 'be' : reason, exit: num(b.price), pnl: num(b.profit), closedAt: timeMs }, id);
      if (typeof tr !== 'string' && reason === 'tp') tr = { ...tr, result: 'tp' };
    }
    if (typeof tr === 'string') return { next: list, result: { kind: 'err', error: tr }, save: false };
    if (i >= 0) list[i] = tr; else list.push(tr);
    return { next: list.slice(-3000), result: { kind: 'ok', trade: tr }, save: true };
  });
  if (locked.kind === 'dup') return { status: 200, body: { ok: true, duplicate: true } };
  if (locked.kind === 'err') return { status: 422, body: { ok: false, error: locked.error } };
  const trade = locked.trade;
  await repo.setAppSetting(db, 'ea_last_report', { at: now, event, ticket });

  // Telegram (same switch as live signals)
  const tg = await repo.getTelegramSettings(db);
  let telegram = 'disabled';
  if (tg.live_enabled) {
    const tz = await repo.getAppSetting<string>(db, 'display_timezone', 'UTC');
    const t = trade;
    const snrText = snrMessage(t, symbol, event, tz, now, lbl, b.reason === 'time');
    const text = bot ? snrText : event === 'open'
      ? [`🤖 <b>${escapeHtml(who)} — ${t.side} terbuka</b>`, '', `<b>Entry:</b> <code>${fp(t.entry)}</code>`, `<b>SL:</b> <code>${fp(t.sl)}</code>`, `<b>TP:</b> <code>${fp(t.tp)}</code>`, `<b>Lot:</b> <code>${t.lot.toFixed(2)}</code>`,
        `<b>Waktu:</b> ${escapeHtml(formatInTz(t.openedAt, tz))}`].join('\n')
      : [`${(t.pnl ?? 0) >= 0 ? '✅' : '❌'} <b>${escapeHtml(who)} — ${t.side} ditutup (${t.result === 'tp' ? 'TP' : t.result === 'sl' ? 'SL' : t.result === 'be' ? 'BE — SL di entry' : 'manual'})</b>`, '',
        `<b>Entry → keluar:</b> ${fp(t.entry)} → ${fp(t.exit ?? 0)}`, `<b>Hasil:</b> ${(t.pnl ?? 0) >= 0 ? '+' : '−'}$${Math.abs(t.pnl ?? 0).toFixed(2)}`,
        `<b>Waktu:</b> ${escapeHtml(formatInTz(t.closedAt ?? now, tz))}`].join('\n');
    const copy = event === 'open' && !bot ? [{ text: 'Salin entry', value: fp(t.entry) }, { text: 'Salin SL', value: fp(t.sl) }, { text: 'Salin TP', value: fp(t.tp) }] : undefined;
    const r = await sendTelegram(db, { deliveryKey: `ea:${event}:${ticket}`, mode: 'LIVE', text, copy }, { fetchImpl: opts.fetchImpl });
    telegram = r.status;
  }
  return { status: 200, body: { ok: true, id, telegram } };
}

const LINE = '━━━━━━━━━━━━';
/** time-stop of the bot parts (bot 2026.12.06.1+): IFVG 10 days, SQZ 4 days, BIGB 12 hours, legacy ALTS 21 days */
const TIME_STOP: Record<string, string> = { iv: '10 hari', sq: '4 hari', bh: '12 jam', a2: '21 hari' };

/** Telegram layout of the Binance bot (5 Dec 2026): side + coin + part, SL/TP with distance, risk and target in USDT, time-stop;
 *  close: result in USDT and R first, then reason, price path and duration. */
export function snrMessage(t: JournalTrade, symbol: string, event: 'open' | 'close', tz: string, now: number, label = 'ALT', timeExit = false): string {
  const fp = (x: number) => (Math.abs(x) >= 100 ? x.toFixed(2) : Math.abs(x) >= 1 ? x.toFixed(4) : x.toPrecision(5));
  const pctOf = (x: number) => `${x >= t.entry ? '+' : '−'}${(Math.abs(x / t.entry - 1) * 100).toFixed(2)}%`;
  const money = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(2)} USDT`;
  const riskUsd = Math.abs(t.entry - t.sl) * t.lot, trail = /SL ikut naik/.test(t.note);
  const dur = (ms: number) => { const m = Math.max(0, Math.round(ms / 60000)); return m >= 1440 ? `${Math.floor(m / 1440)}h ${Math.floor((m % 1440) / 60)}j` : `${Math.floor(m / 60)}j ${m % 60}m`; };
  const c = escapeHtml(symbol.replace(/USDT$/, '') || 'koin'), lb = escapeHtml(label);
  const konf = /Konf: (.*)$/.exec(t.note)?.[1];
  const konfLine = konf ? ['', `🧭 <i>Konfirmasi: ${escapeHtml(konf)}</i>`] : [];
  if (event === 'open') {
    const reward = Math.abs(t.tp - t.entry) * t.lot;
    return [`${t.side === 'SELL' ? '🔴' : '🟢'} <b>${t.side} ${c}</b>  ·  ${lb}`, LINE,
      `Entry   <code>${fp(t.entry)}</code>`,
      `SL      <code>${fp(t.sl)}</code>  (${pctOf(t.sl)})`,
      trail ? 'TP      tanpa TP · SL ikut naik' : `TP      <code>${fp(t.tp)}</code>  (${pctOf(t.tp)})`,
      `Risiko  <b>${riskUsd.toFixed(2)} USDT</b>${trail ? '' : `  →  target <b>${money(reward)}</b>`}`,
      ...(TIME_STOP[t.strategy] ? [`⏱ Tutup otomatis maks ${TIME_STOP[t.strategy]}`] : []),
      ...konfLine,
      '', `🕐 ${escapeHtml(formatInTz(t.openedAt, tz))}`].join('\n');
  }
  const pnl = t.pnl ?? 0, r = riskUsd > 0 ? `  (${pnl >= 0 ? '+' : '−'}${(Math.abs(pnl) / riskUsd).toFixed(1)}R)` : '';
  const head = t.result === 'tp' ? (trail ? '✅ <b>Untung · SL ikut naik' : '✅ <b>TP') : t.result === 'sl' ? '❌ <b>SL' : timeExit ? '⏱ <b>Batas waktu' : '⚪ <b>Ditutup manual';
  return [`${head}  ${money(pnl)}</b>${r}`, `${c}  ·  ${lb} ${t.side}`, LINE,
    `Harga   ${fp(t.entry)} → ${fp(t.exit ?? 0)}`, `Durasi  ${dur((t.closedAt ?? now) - t.openedAt)}`,
    ...konfLine,
    '', `🕐 ${escapeHtml(formatInTz(t.closedAt ?? now, tz))}`].join('\n');
}

/** Sends sample bot messages (open, close at TP, info) to Telegram and adds one TEST trade (closed at TP) to the journal. */
export async function sendBotTest(db: Db, opts: { fetchImpl?: FetchLike; now?: number } = {}): Promise<{ sent: string[] }> {
  const now = opts.now ?? Date.now();
  const tz = await repo.getAppSetting<string>(db, 'display_timezone', 'UTC');
  const t: JournalTrade = { id: 'test', strategy: 'xs', side: 'SELL', openedAt: now - 7 * 3_600_000 - 20 * 60_000, entry: 0.2345, sl: 0.2412, tp: 0.2211, lot: 597,
    closedAt: now, exit: 0.2211, result: 'tp', pnl: 7.95, note: 'Bot Binance SANDUSDT' };
  const msgs = [snrMessage({ ...t, result: 'open', exit: null, closedAt: null, pnl: null }, 'SANDUSDT', 'open', tz, now, 'P12S'), snrMessage(t, 'SANDUSDT', 'close', tz, now, 'P12S'),
    `<b>📊 Ringkasan 08:00 (waktu Korea)</b>\n${LINE}\nSaldo     $207,95\nHasil     +$7,95 · 1 trade (TP 1 · SL 0)\nTerbuka   tidak ada\nKalah beruntun  0 / 25\n\n<i>Bot Binance · ${escapeHtml(formatInTz(now, tz))}</i>`];
  // a TEST row in the journal (closed at TP, strategy 'lain' so it never skews live P12S drift/stats); deletable like any trade
  await repo.updateAppSettingLocked<JournalTrade[], void>(db, 'live_journal', [], (all) => {
    const list = Array.isArray(all) ? [...all] : [];
    list.push({ ...t, id: `ea-TEST-${now}`, strategy: 'lain', note: 'Bot Binance SANDUSDT (TES — boleh dihapus)' });
    return { next: list.slice(-3000), result: undefined, save: true };
  });
  const sent: string[] = [];
  for (const [i, text] of msgs.entries()) {
    const r = await sendTelegram(db, { deliveryKey: `ea:test:${now}:${i}`, mode: 'LIVE', text: `🧪 <i>CONTOH (tes)</i>\n${text}` }, { fetchImpl: opts.fetchImpl });
    sent.push(r.status);
  }
  return { sent };
}
