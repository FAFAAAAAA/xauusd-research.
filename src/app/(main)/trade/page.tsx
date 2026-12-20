'use client';
import { useCallback, useEffect, useState, type KeyboardEvent } from 'react';
import { call, fmt, px, usePeek } from '@/components/client';
import { ErrorBox, Flash, Loading, PageHead, SecHead, Seg, Sheet, Spinner, toast, usePaneDir } from '@/components/Status';
import Link from 'next/link';
import { MarketSwitch, useMarket } from '@/components/MarketSwitch';
import { CRYPTO_ACTIVE, JOURNAL_KEYS, RETIRED, flowInEra, inCryptoEra, isMt5Key, isNasKey, marketOfJournal } from '@/lib/core/markets';
import { driftReport, liveSignalFrom, lotFor, type JournalTrade, type JournalStats } from '@/lib/core/journal';
import TradeDashboard, { type CashFlow } from '@/components/TradeDashboard';
import { BT, CRYPTO_QTY_KEYS, NAME, RESULT, coinOf, dir_, hm, money, tone, usd2 } from '@/components/TradeMeta';
import LiveTradeChart from '@/components/LiveTradeChart';
import BtcChart from '@/components/BtcChart';
import Radar from '@/components/Radar';
import Mt5Chart, { instOf, useMt5, NAME_INST, type Inst } from '@/components/Mt5Chart';
import { useBtcDay, pctText } from '@/components/btcDay';
import { binanceStream } from '@/components/liveTicks';
import StrategyInfo, { STRATEGY_INFO } from '@/components/StrategyInfo';

/* eslint-disable @typescript-eslint/no-explicit-any */
const num = (s: string) => (s.trim() === '' ? NaN : Number(s.replace(',', '.')));
interface Draft { strategy: string; side: 'BUY' | 'SELL'; entry: string; sl: string; tp: string; lot: string; note: string }
const EMPTY: Draft = { strategy: 'v2', side: 'BUY', entry: '', sl: '', tp: '', lot: '', note: '' };
const MARKET_ORDER = ['crypto', 'forex'] as const;

export default function TradePage() {
  const [d, setD] = usePeek<any>('/api/live');
  const [j, setJRaw] = usePeek<{ trades: JournalTrade[]; stats: Record<string, JournalStats>; binance?: { wallet: number; upnl: number; at: number; pos?: Record<string, number> } | null; mt5?: { wallet: number; upnl: number; at: number; pos?: Record<string, number> } | null; cashflow?: { crypto: CashFlow[]; forex: CashFlow[] } }>('/api/journal');
  // edits return the journal without the Binance balance: keep the last one
  const setJ = (v: any) => setJRaw((old) => (v && v.binance === undefined && old ? { ...v, binance: old.binance, mt5: old.mt5, cashflow: old.cashflow } : v));
  const [err, setErr] = useState<string | null>(null);
  const [market, setMarket] = useMarket();
  const paneDir = usePaneDir(market, MARKET_ORDER);   // Crypto | Forex: the new market slides in from its side
  // history list: same look as the backtest trade list (hidden until opened, 10 at a time, tap a row for the detail sheet)
  const [showHist, setShowHist] = useState(false);
  const [histLimit, setHistLimit] = useState(10);
  const [detail, setDetail] = useState<JournalTrade | null>(null);
  const btc = useBtcDay();                         // Bitcoin today (realtime, every 3 s)
  const [btcOpen, setBtcOpen] = useState(false);   // tap the Bitcoin row: chart only
  const [fxOpen, setFxOpen] = useState<Inst | null>(null);   // tap a Forex price row: live chart
  const [info, setInfo] = useState<string | null>(null);   // tap a strategy card: rules + backtest
  const load = useCallback(() => {
    setErr(null);
    call<any>('/api/live').then(setD).catch((e) => setErr(e.message));
    call<any>('/api/journal').then(setJ).catch((e) => setErr(e.message));
  }, []);
  // refresh every 5 s while the page is visible (balance / trades stay current; prices move live over the WebSocket)
  useEffect(() => {
    load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 5_000);
    // back to the app / tab (e.g. reopened from the iPhone home screen): refresh right away
    const onShow = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onShow); window.addEventListener('pageshow', onShow);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onShow); window.removeEventListener('pageshow', onShow); };
  }, [load]);

  const riskUsd = d?.risk ? (d.risk.capital * d.risk.riskPct) / 100 : NaN;

  // journal form
  const [draft, setDraft] = useState<Draft | null>(null);
  const [jErr, setJErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const openDraft = (x: Partial<Draft>) => { setJErr(null); setDraft({ ...EMPTY, ...x }); setTimeout(() => document.getElementById('jurnal')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50); };
  const submit = async () => {
    if (!draft) return;
    setJErr(null); setSaving(true);
    try {
      const r = await call<any>('/api/journal', { method: 'POST', json: { ...draft, entry: num(draft.entry), sl: num(draft.sl), tp: num(draft.tp), lot: num(draft.lot), openedAt: Date.now(), result: 'open' } });
      setJ(r); setDraft(null); toast('Trade tersimpan');
    } catch (e) { setJErr((e as Error).message); } finally { setSaving(false); }
  };
  const close = async (t: JournalTrade, result: 'tp' | 'sl' | 'be' | 'manual') => {
    let exit: number | undefined;
    if (result === 'manual') {
      const v = window.prompt('Harga keluar?', String(t.entry));
      if (v == null) return;
      exit = num(v);
    }
    setBusyId(t.id);
    try { setJ(await call<any>('/api/journal', { method: 'PUT', json: { id: t.id, result, exit, closedAt: Date.now() } })); toast('Posisi ditutup'); }
    catch (e) { setJErr((e as Error).message); } finally { setBusyId(null); }
  };
  // correct a closed trade by hand (e.g. the broker shows TP but the bot reported it wrongly)
  const fix = async (t: JournalTrade) => {
    const r = window.prompt('Hasil sebenarnya? Ketik: tp, sl, be, atau manual', t.result === 'open' ? 'tp' : t.result);
    if (r == null) return;
    const result = r.trim().toLowerCase();
    if (!['tp', 'sl', 'be', 'manual'].includes(result)) { setJErr('Hasil harus tp, sl, be, atau manual'); return; }
    const en = window.prompt('Harga masuk (lihat di Binance / MT5)?', String(t.entry));
    if (en == null) return;
    const ex = window.prompt('Harga keluar (lihat di Binance / MT5)?', String(t.exit ?? t.entry));
    if (ex == null) return;
    const pl = window.prompt('Untung/rugi bersih dalam $ (pakai minus untuk rugi)?', t.pnl == null ? '' : String(t.pnl));
    if (pl == null) return;
    try { setJ(await call<any>('/api/journal', { method: 'PUT', json: { id: t.id, result, entry: num(en), exit: num(ex), pnl: num(pl), closedAt: t.closedAt ?? Date.now() } })); toast('Trade dikoreksi'); }
    catch (e) { setJErr((e as Error).message); }
  };
  const removeFlow = async (c: CashFlow) => {
    if (!window.confirm(`Hapus catatan ${c.amount > 0 ? 'deposit' : 'withdraw'} $${Math.abs(c.amount).toFixed(2)}? Tidak akan muncul lagi.`)) return;
    try {
      await call<any>(`/api/journal?cf=${encodeURIComponent(c.id)}&m=${market}`, { method: 'DELETE' });
      setJRaw(await call<any>('/api/journal')); toast('Catatan dihapus');
    } catch (e) { setJErr((e as Error).message); }
  };
  const remove = async (t: JournalTrade) => {
    if (!window.confirm('Hapus trade ini dari jurnal?')) return;
    try { setJ(await call<any>(`/api/journal?id=${t.id}`, { method: 'DELETE' })); toast('Trade dihapus'); } catch (e) { setJErr((e as Error).message); }
  };

  // realtime floating P&L for open crypto positions: Binance mark price (what Binance itself uses for unrealized P&L)
  // pushed over the public WebSocket every second (<sym>@markPrice@1s, Binance's fastest mark-price stream);
  // one REST read first so the number is there before the first push. Funding is not included, so it can differ by a few cents.
  const openSyms = (market === 'crypto' && j ? j.trades.filter((t) => t.result === 'open' && marketOfJournal(t.strategy) !== 'forex' && coinOf(t)).map((t) => `${coinOf(t)}USDT`) : [])
    .filter((x, i, a) => a.indexOf(x) === i).sort().join(',');
  const [mark, setMark] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!openSyms) return;
    let off = false;
    const syms = openSyms.split(',');
    Promise.all(syms.map(async (sym) => {
      const p = await fetch(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${sym}`).then((r) => (r.ok ? r.json() : null)).then((x) => Number(x?.markPrice))
        .catch(() => fetch(`https://data-api.binance.vision/api/v3/ticker/price?symbol=${sym}`).then((r) => (r.ok ? r.json() : null)).then((x) => Number(x?.price)).catch(() => NaN));
      return [sym, p] as const;
    })).then((rows) => {
      const got: Record<string, number> = {};
      for (const [sym, p] of rows) if (Number.isFinite(p) && p > 0) got[sym] = p;
      if (!off && Object.keys(got).length) setMark((m) => ({ ...got, ...m }));   // a WebSocket push that already arrived wins
    });
    const stop = binanceStream(syms.map((x) => `${x.toLowerCase()}@markPrice@1s`), (_st, d) => {
      const p = Number(d?.p), sym = String(d?.s ?? '');
      if (!off && sym && Number.isFinite(p) && p > 0) setMark((m) => (m[sym] === p ? m : { ...m, [sym]: p }));
    });
    return () => { off = true; stop(); };
  }, [openSyms]);

  if (err && !d) return <><PageHead title="Trade" /><ErrorBox error={err} retry={load} /></>;
  if (!d || !j) return <><PageHead title="Trade" /><Loading /></>;
  const tz = d.timezone;
  const signals = (d.events as any[]).map((e) => ({ e, s: liveSignalFrom(e.extra, e.price) })).filter((x) => x.s);
  // only the chosen market's journal; for Crypto, dashboard & history isolate the active strategy era (PAIR A),
  // while previous strategies live cleanly under Atur -> Arsip strategi (Alt Sell).
  const inMarket = (t: JournalTrade) => { const m = marketOfJournal(t.strategy); return m === 'both' || m === market; };
  const activeTrades = market === 'crypto' ? j.trades.filter((t) => inCryptoEra(t, CRYPTO_ACTIVE)) : j.trades.filter(inMarket);
  const openT = j.trades.filter((t) => t.result === 'open' && inMarket(t));
  const closedT = activeTrades.filter((t) => t.result !== 'open');
  const drift = market === 'crypto' ? driftReport(activeTrades) : [];
  const stratOf = (label: string) => (/^x1s\b/i.test(label) ? 'xs' : /^x1b\b/i.test(label) ? 'xb' : /^ifvg\b/i.test(label) ? 'iv' : /^sqz\b|^q09\b/i.test(label) ? 'sq' : /^alts\b|^alt ?v2\b/i.test(label) ? 'a2' : /^bigb\b|^b_?h1\b/i.test(label) ? 'bh' : /^v2b ?sell/i.test(label) ? 'v2s' : /^v2b ?buy/i.test(label) ? 'v2b' : /^v1 ?snr|snr-sell/i.test(label) ? 'snr' : /^macd\b|macd-db/i.test(label) ? 'mb' : /^listing\b/i.test(label) ? 'lst' : /^z7\b|compression/i.test(label) ? 'z7' : /^bz\b|bollinger/i.test(label) ? 'bz' : /^v[12] ?alt|alt-breakdown/i.test(label) ? 'alt' : /^v1 ?btc|crypto-donchian/i.test(label) ? 'btc' : /^v1 ?nas|nas-donchian/i.test(label) ? 'nas' : /^v1 ?xau|^v2\b|volbreak/i.test(label) ? 'v2' : 'lain');

  // history card in the style of Binance "Riwayat Posisi", simplified: coin, side, result, P&L, entry → exit, opened / closed, duration
  const holdTxt = (ms: number) => { const m = Math.round(ms / 60_000); return m < 60 ? `${m} mnt` : m < 2880 ? `${Math.floor(m / 60)} jam ${m % 60} mnt` : `${(m / 1440).toFixed(1)} hari`; };
  const tradeRow = (t: JournalTrade) => (
    <button key={t.id} className="hcard opencard histrow" onClick={() => setDetail(t)}>
      <span className={`hc-side op-badge ${t.side === 'BUY' ? 'b' : 's'}`}>{t.side === 'BUY' ? 'B' : 'S'}</span>
      <span className="op-left">
        <strong className="hc-name">{coinOf(t) || (NAME[t.strategy] ?? t.strategy)}</strong>
        <span className="op-strat">{NAME[t.strategy] ?? t.strategy} · {t.closedAt ? hm(t.closedAt - t.openedAt) : 'terbuka'}</span>
      </span>
      <span className={`op-pnl ${tone(t.pnl)}`}>{money(t.pnl)}</span>
    </button>
  );
  // deposit / withdraw row (one compact line); for Crypto, sliced to the active strategy era
  const flowsAll: CashFlow[] = market === 'crypto'
    ? ((j.cashflow?.crypto ?? []).filter((c) => flowInEra(c.at, CRYPTO_ACTIVE)))
    : (j.cashflow?.forex ?? []);
  // balance after each deposit / withdraw, counted back from the live balance: minus every later closed trade and later deposit / withdraw
  const liveW = market === 'crypto' ? j.binance?.wallet : j.mt5?.wallet;
  const balAfter = (c: CashFlow) => (liveW == null || !Number.isFinite(liveW) ? null
    : liveW - closedT.reduce((a, t) => a + ((t.closedAt ?? t.openedAt) > c.at ? Number(t.pnl ?? 0) : 0), 0)
      - flowsAll.reduce((a, f) => a + (f.at > c.at || (f.at === c.at && f.id > c.id) ? f.amount : 0), 0));
  const activeFirstAt = activeTrades.reduce((m, t) => Math.min(m, t.openedAt), Infinity);
  const activeClosedPnl = closedT.reduce((a, t) => a + Number(t.pnl ?? 0), 0);
  const activeNetFlow = flowsAll.filter((c) => c.at > activeFirstAt).reduce((a, c) => a + c.amount, 0);
  const cryptoFallbackStart = j.binance && Number.isFinite(j.binance.wallet)
    ? Math.max(1, Math.round((j.binance.wallet - activeClosedPnl - activeNetFlow) * 100) / 100)
    : CRYPTO_ACTIVE.fallbackStart;
  const flowRow = (c: CashFlow) => {
    const inn = c.amount > 0, after = balAfter(c);
    return (
      <button key={`cf-${c.id}`} className="hcard opencard histrow cfrow" aria-label={`${inn ? 'Deposit' : 'Withdraw'} ${Math.abs(c.amount).toFixed(2)} dolar, ketuk untuk hapus`} onClick={() => removeFlow(c)}>
        <span className={`hc-side op-badge ${inn ? 'b' : 's'}`} aria-hidden><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">{inn ? <path d="M12 5v14M6 13l6 6 6-6" /> : <path d="M12 19V5M6 11l6-6 6 6" />}</svg></span>
        <span className="op-left">
          <strong className="hc-name">{inn ? 'Deposit' : 'Withdraw'}</strong>
          <span className="op-strat">{fmt(c.at, tz)}</span>
        </span>
        <span className="op-right">
          <span className={`op-pnl ${inn ? 'pos' : 'neg'}`}>{inn ? '+' : '−'}${Math.abs(c.amount).toFixed(2)}</span>
          {after == null ? null : <span className="op-strat">${usd2(after - c.amount)} → ${usd2(after)}</span>}
        </span>
      </button>
    );
  };
  const histItems = [
    ...closedT.map((t) => ({ at: t.closedAt ?? t.openedAt, el: tradeRow(t) })),
    ...flowsAll.map((c) => ({ at: c.at, el: flowRow(c) })),
  ].sort((a, b) => b.at - a.at);
  // floating P&L of an open trade, sent by the bot (per coin) / EA (per method)
  const floatOf = (t: JournalTrade): number | null => {
    // crypto: computed live from the mark price (quantity × distance from the entry), updated every 3 s
    const mp = market === 'crypto' ? mark[`${coinOf(t)}USDT`] : undefined;
    if (mp && Number(t.lot) > 0 && Number(t.entry) > 0) return (t.side === 'BUY' ? 1 : -1) * (mp - Number(t.entry)) * Number(t.lot);
    const live = market === 'crypto' ? j.binance : j.mt5, pos = live?.pos;
    const key = market === 'crypto' ? `${coinOf(t)}USDT` : isNasKey(t.strategy) ? 'nas' : 'xau';
    if (pos && key in pos) return pos[key];
    // older bot / EA without per-position values: with a single open position the account total is that position
    return openT.length === 1 && live && Number.isFinite(live.upnl) ? live.upnl : null;
  };
  // total of the open positions (same realtime numbers as the list); null when one of them is unknown
  const openVals = openT.map(floatOf);
  const openTotal = openT.length && openVals.every((v) => v != null) ? openVals.reduce((a: number, v) => a + (v as number), 0) : null;
  const openSection = openT.length ? (
        <section className="group">
          <SecHead title="Posisi terbuka" />
          <div className="hcards">
            {openT.map((t) => {
              // floating P&L sent by the bot (per coin) / EA (per method); null until the new bot / EA reports it
              const fl = floatOf(t);
              return (
                <button key={t.id} className="hcard opencard" onClick={() => setDetail(t)}>
                  <span className={`hc-side op-badge ${t.side === 'BUY' ? 'b' : 's'}`}>{t.side === 'BUY' ? 'B' : 'S'}</span>
                  <span className="op-left">
                    <strong className="hc-name">{coinOf(t) || (NAME[t.strategy] ?? t.strategy)}</strong>
                    <span className="op-strat">{NAME[t.strategy] ?? t.strategy}</span>
                  </span>
                  <span className={`op-pnl ${fl == null ? 'mute' : tone(fl)}`}><Flash value={fl}>{fl == null ? '—' : money(fl)}</Flash></span>
                </button>
              );
            })}
          </div>
        </section>
      ) : null;
  return (
    <div className="stack">
      <PageHead title="Trade"
 />
      <MarketSwitch value={market} onChange={(m) => { setMarket(m); setDraft(null); }} />

      {/* keyed on the market: switching remounts the figures with their real values (no count from the other market) */}
      <div key={market} className="market-pane stack" data-dir={paneDir}>
      <TradeDashboard trades={activeTrades} market={market} startKey={market === 'crypto' ? CRYPTO_ACTIVE.startKey : 'forex'} label={market === 'crypto' ? CRYPTO_ACTIVE.name : 'Forex'} tz={tz} live={market === 'crypto' ? j.binance ?? null : j.mt5 ?? null}
        cashflow={flowsAll}
        openSlot={<>
          {/* Bitcoin today, above the open positions: % from today's daily open (00:00 UTC), tap for the chart */}
          {market === 'crypto' ? <section className="group">
            <div className="hcards">
              <button className="hcard opencard btcday" aria-label={`Bitcoin hari ini ${btc ? pctText(btc.pct) : ''}`} onClick={() => setBtcOpen(true)}>
                <span className="hc-side op-badge btc-badge" aria-hidden><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M8 5h5.5a3.5 3.5 0 0 1 0 7H8zM8 12h6.5a3.5 3.5 0 0 1 0 7H8zM8 5v14M10.5 3v2M14 3v2M10.5 19v2M14 19v2" /></svg></span>
                <span className={`op-pnl ${!btc ? 'mute' : btc.pct > 0 ? 'pos' : btc.pct < 0 ? 'neg' : ''}`}>{btc ? pctText(btc.pct) : '—'}</span>
              </button>
            </div>
          </section> : null}
          {/* Forex: gold / Nasdaq live from the EA's price feed (EA v1.08), above the open positions; tap for the chart */}
          {market === 'forex' ? <Mt5Tiles onOpen={setFxOpen} /> : null}
          {openSection}
          {/* coins close to a bot signal (Radar), under the open positions */}
          {market === 'crypto' ? <Radar tz={tz} /> : null}
        </>}
        openPnl={openTotal}
        fallbackStart={market === 'crypto' ? cryptoFallbackStart : 209.99}
        renderTrades={(list) => <div className="hcards">{list.map(tradeRow)}</div>} />


      {/* journal form (opens from a signal, the calculator, or the button above) */}
      {draft ? (
        <section className="group stack appear" id="jurnal" style={{ scrollMarginTop: 16 }}>
          <SecHead title="Catat trade" />
          <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))' }}>
            <div className="picker"><span className="label">Metode</span>
              <Seg full label="Metode" options={[...JOURNAL_KEYS[market].filter((k) => !RETIRED.has(k)), 'lain'].map((s) => [s, NAME[s]] as const)} value={draft.strategy} onChange={(s) => setDraft({ ...draft, strategy: s })} /></div>
            <div className="picker"><span className="label">Arah</span>
              <Seg full label="Arah" options={[['BUY', 'BUY'], ['SELL', 'SELL']] as const} value={draft.side} onChange={(s) => setDraft({ ...draft, side: s })} /></div>
          </div>
          <div className="grid two">
            {(['entry', 'sl', 'tp', 'lot'] as const).map((k) => (
              <label key={k} className="field">{k === 'sl' ? 'Stop loss' : k === 'tp' ? 'Take profit' : k === 'lot' ? 'Lot' : 'Entry (harga isi)'}
                <input inputMode="decimal" value={draft[k]} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} /></label>
            ))}
          </div>
          <label className="field">Catatan<input value={draft.note} onChange={(e) => setDraft({ ...draft, note: e.target.value })} placeholder="opsional" /></label>
          {jErr ? <div className="error">{jErr}</div> : null}
          <div className="row"><button className="btn primary" onClick={submit} disabled={saving}>{saving ? <><Spinner />Menyimpan…</> : 'Simpan trade'}</button><button className="btn ghost" onClick={() => setDraft(null)} disabled={saving}>Batal</button></div>
        </section>
      ) : null}

      {market === 'forex' ? <section className="group">
        <SecHead title="Sinyal live" meta={signals.length ? `${Math.min(10, signals.length)} terbaru` : undefined} />
        {signals.length ? (
          <div className="list">
            {signals.slice(0, 10).map(({ e, s }) => {
              const l = lotFor(riskUsd, s!.entry, s!.sl);
              return (
                <div key={e.id} className="trow">
                  <div className="top">
                    <span><span className={`tag ${s!.side === 'BUY' ? 'buy' : 'sell'}`}>{s!.side}</span><span className="t">{e.strategy_version_label}</span></span>
                    <span className="mute small">{fmt(e.event_time, tz)}</span>
                  </div>
                  <div className="levels">
                    <span><span className="k">Entry ≈</span><strong>{px(s!.entry)}</strong></span>
                    <span><span className="k">SL</span><strong>{px(s!.sl)}</strong></span>
                    <span><span className="k">TP</span><strong>{px(s!.tp)}</strong></span>
                    <span><span className="k">Lot</span><strong>{l && l.lot > 0 ? l.lot.toFixed(2) : '—'}</strong></span>
                    {s!.be ? <span><span className="k">BE (SL → entry)</span><strong>{px(s!.be)}</strong></span> : null}
                  </div>
                  <div><button className="btn sm" onClick={() => openDraft({ strategy: stratOf(e.strategy_version_label), side: s!.side, entry: String(s!.entry), sl: String(s!.sl), tp: String(s!.tp), lot: l && l.lot > 0 ? l.lot.toFixed(2) : '' })}>Catat ke jurnal</button></div>
                </div>
              );
            })}
          </div>
        ) : null}
      </section> : null}


      <section className="group">
        <SecHead title="Performa per metode" />
        <div className="perf-cards">
          {JOURNAL_KEYS[market].filter((k) => !RETIRED.has(k) || (j.stats[k]?.open ?? 0) > 0).map((k) => {   /* retired parts only while they still hold a position */
            const s = j.stats[k] ?? { closed: 0, open: 0, wins: 0, losses: 0, winRate: null, pnl: 0, avgR: null };
            const win = s.winRate == null ? null : s.winRate * 100, bt = BT[k] ? BT[k].win * 100 : null;
            const si = STRATEGY_INFO[k];
            const tap = si ? { role: 'button', tabIndex: 0, onClick: () => setInfo(k), onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setInfo(k); } } } : {};
            return (
              <div key={k} className={`perf-card${si ? ' tap' : ''}`} {...tap}>
                <div className="perf-head">
                  <span className="perf-title">
                    <span className="perf-name">{NAME[k] ?? k}</span>
                    {si ? <span className={`perf-side ${si.side === 'BOTH' ? 'm' : si.side === 'BUY' ? 'b' : 's'}`}>{si.side === 'BOTH' ? 'BUY · SELL' : si.side === 'BUY' ? '↗ BUY' : '↘ SELL'}</span> : null}
                    {si ? <span className="perf-tf">{si.tf}</span> : null}
                  </span>
                  <span className="perf-right">
                    <span className={`perf-pnl ${tone(s.pnl)}`}>{money(s.pnl)}</span>
                    {si ? <svg className="perf-chev" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M9 6l6 6-6 6" /></svg> : null}
                  </span>
                </div>
                <div className="perf-bar" aria-label={`Win ${win == null ? '—' : win.toFixed(0) + '%'}, backtest ${bt == null ? '—' : bt.toFixed(0) + '%'}`}>
                  <span className="fill" style={{ width: `${Math.min(100, win ?? 0)}%` }} />
                  {bt != null ? <span className="mark" style={{ left: `${bt}%` }} /> : null}
                </div>
                <div className="perf-facts">
                  <span><span className="k">Win</span><strong>{win == null ? '—' : `${win.toFixed(0)}%`}</strong></span>
                  <span><span className="k">Backtest</span><strong>{bt == null ? '—' : `${bt.toFixed(0)}%`}</strong></span>
                  <span><span className="k">Trade</span><strong>{s.closed}</strong></span>
                  <span><span className="k">Rata-rata</span><strong className={tone(s.closed ? s.pnl / s.closed : null)}>{s.closed ? money(s.pnl / s.closed) : '—'}</strong></span>
                </div>
                {(() => {
                  const d = drift.find((x) => x.strategy === k);
                  if (!d || d.sumR == null) return null;
                  const f = (x: number) => { const v = Math.round(x * 10) / 10; return `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(1)}R`; };
                  return <p className={`perf-drift ${d.status === 'alarm' ? 'neg' : d.status === 'ok' ? 'pos' : ''}`}>
                    {d.status === 'kurang' ? `${d.n} trade: ${f(d.sumR)} · cek vs backtest mulai 20 trade` : `20 trade terakhir ${f(d.sumR)} · backtest biasa ${f(d.median)}, batas ${f(d.limit)}${d.status === 'alarm' ? ' · di bawah batas' : ''}`}
                  </p>;
                })()}
              </div>
            );
          })}
        </div>
      </section>

      {closedT.length || flowsAll.length ? (
        <section className="group">
          <button className={`hist-toggle${showHist ? ' is-open' : ''}`} onClick={() => setShowHist((v) => !v)} aria-expanded={showHist}>
            <span><strong>Riwayat</strong></span>
            <span className="chev" aria-hidden>⌄</span>
          </button>
          {showHist ? <div className="appear" style={{ marginTop: 10 }}>
            <div className="hcards">{histItems.map((x) => x.el)}</div>
          </div> : null}
        </section>
      ) : null}
      </div>
      {btcOpen ? <Sheet title="Bitcoin" onClose={() => setBtcOpen(false)}><BtcChart tz={tz} /></Sheet> : null}
      {fxOpen ? <Sheet title={NAME_INST[fxOpen]} onClose={() => setFxOpen(null)}><div className="dt-sheet"><Mt5Chart inst={fxOpen} tz={tz} /></div></Sheet> : null}
      {info ? <Sheet title={`Strategi ${NAME[info] ?? info}`} onClose={() => setInfo(null)}><StrategyInfo k={info} live={j.stats[info] ? { win: j.stats[info].winRate, closed: j.stats[info].closed, pnl: j.stats[info].pnl, open: j.stats[info].open } : undefined} /></Sheet> : null}
      {detail ? (
        <Sheet title={coinOf(detail) || (NAME[detail.strategy] ?? detail.strategy)} onClose={() => setDetail(null)}>
          <div className="stack dt-sheet">
            <div className="dt-head">
              <span className={`hc-side op-badge ${detail.side === 'BUY' ? 'b' : 's'}`}>{detail.side === 'BUY' ? 'B' : 'S'}</span>
              <span className="op-left">
                <strong className="hc-name">{detail.side === 'BUY' ? 'Buy' : 'Sell'} {coinOf(detail) || ''}</strong>
                <span className="op-strat">{NAME[detail.strategy] ?? detail.strategy}</span>
              </span>
              <span className="dt-pnl">
                {detail.result === 'open'
                  ? <><strong className={tone(floatOf(detail))}>{floatOf(detail) == null ? '—' : money(floatOf(detail))}</strong><span className="hc-res">Terbuka</span></>
                  : <><strong className={tone(detail.pnl)}>{money(detail.pnl)}</strong><span className={`hc-res ${detail.result}`}>{RESULT[detail.result] ?? 'Manual'}</span></>}
              </span>
            </div>
            {coinOf(detail) ? <LiveTradeChart symbol={`${coinOf(detail)}USDT`} t={detail} tz={tz} />
              : marketOfJournal(detail.strategy) === 'forex' ? <Mt5Chart inst={instOf(detail.strategy)} t={detail} tz={tz} /> : null}
            <div className="dt-grid">
              <span><span className="k">Entry</span><strong>{px(detail.entry)}</strong></span>
              <span><span className="k">Keluar</span><strong>{detail.exit != null ? px(detail.exit) : '—'}</strong></span>
              <span><span className="k">Stop loss</span><strong className="neg">{px(detail.sl)}</strong></span>
              <span><span className="k">Take profit</span><strong className="pos">{/SL ikut naik/.test(detail.note) ? 'tanpa TP' : px(detail.tp)}</strong></span>
              {(() => {
                // what this trade makes or loses at its stop and at its target (fees not included), for open AND closed trades.
                // $ per price unit: a closed trade's own result; otherwise the latest closed MT5 trade of the same market
                // (so cent accounts are right), else the contract size (gold 100 oz, Nasdaq 1, crypto = coins).
                const dir = detail.side === 'BUY' ? 1 : -1, mt5 = isMt5Key(detail.strategy);
                const perUnit = (t: JournalTrade) => { const m = (Number(t.exit) - t.entry) * dir_(t); return t.result !== 'open' && t.pnl != null && t.lot > 0 && Math.abs(m) > 1e-9 ? Number(t.pnl) / m / t.lot : null; };
                const own = perUnit(detail);
                const fam = (t: JournalTrade) => (isNasKey(t.strategy) ? 'nas' : 'xau');
                const ref = !mt5 || own != null ? null : j.trades.filter((t: JournalTrade) => isMt5Key(t.strategy) && fam(t) === fam(detail) && perUnit(t) != null)
                  .sort((a: JournalTrade, b: JournalTrade) => (b.closedAt ?? 0) - (a.closedAt ?? 0))[0];
                const k = own ?? (ref ? perUnit(ref) : null) ?? (detail.strategy === 'v2' || detail.strategy === 'v1' ? 100 : 1);
                const at = (p: number) => (p - detail.entry) * dir * detail.lot * k;
                const ok = Number.isFinite(detail.sl) && Number.isFinite(detail.tp) && detail.lot > 0;
                const open = detail.result === 'open';
                return <>
                  <span><span className="k">{open ? 'Kalau kena SL' : 'Nilai SL'}</span><strong className="neg">{ok ? money(at(detail.sl)) : '—'}</strong></span>
                  <span><span className="k">{open ? 'Kalau kena TP' : 'Nilai TP'}</span><strong className="pos">{ok && !/SL ikut naik/.test(detail.note) ? money(at(detail.tp)) : '—'}</strong></span>
                </>;
              })()}
              <span><span className="k">Dibuka</span><strong>{fmt(detail.openedAt, tz)}</strong></span>
              <span><span className="k">Ditutup</span><strong>{detail.closedAt ? fmt(detail.closedAt, tz) : '—'}</strong></span>
              <span><span className="k">Durasi</span><strong>{detail.closedAt ? hm(detail.closedAt - detail.openedAt) : hm(Date.now() - detail.openedAt)}</strong></span>
              <span><span className="k">{CRYPTO_QTY_KEYS.has(detail.strategy) ? 'Jumlah' : 'Lot'}</span><strong>{CRYPTO_QTY_KEYS.has(detail.strategy) ? detail.lot : detail.lot.toFixed(2)}</strong></span>
            </div>
            <div className="dt-actions">
              <button className="btn" onClick={async () => { const t = detail; setDetail(null); await fix(t); }}>Koreksi</button>
              <button className="btn" onClick={async () => { const t = detail; setDetail(null); await remove(t); }}>Hapus</button>
            </div>
          </div>
        </Sheet>
      ) : null}
      {jErr && !draft ? <div className="error" style={{ marginTop: 10 }}>{jErr}</div> : null}

    </div>
  );
}

/** gold / Nasdaq rows (Forex): live bid and % from today's daily open, from the EA's price feed. Nasdaq only when the EA sends it. */
function Mt5Tile({ inst, onOpen }: { inst: Inst; onOpen: (i: Inst) => void }) {
  const { d } = useMt5(inst, '1d');
  if (inst === 'nas' && (!d || !d.candles.length)) return null;
  const last = d?.candles[d.candles.length - 1], pct = last && d?.bid ? ((d.bid - last.open) / last.open) * 100 : null;
  return <button className="hcard opencard btcday" aria-label={NAME_INST[inst]} onClick={() => onOpen(inst)}>
    <span className="hc-side op-badge btc-badge" aria-hidden>{inst === 'xau' ? 'Au' : 'N'}</span>
    <span className="op-left"><strong className="hc-name">{NAME_INST[inst]}</strong><span className="op-strat">{d?.bid ? d.bid.toLocaleString('en-US', { maximumFractionDigits: 2 }) : 'menunggu EA v1.08'}</span></span>
    <span className={`op-pnl ${pct == null ? 'mute' : pct > 0 ? 'pos' : pct < 0 ? 'neg' : ''}`}>{pct == null ? '—' : pctText(pct)}</span>
  </button>;
}
function Mt5Tiles({ onOpen }: { onOpen: (i: Inst) => void }) {
  return <section className="group"><div className="hcards"><Mt5Tile inst="xau" onOpen={onOpen} /><Mt5Tile inst="nas" onOpen={onOpen} /></div></section>;
}
