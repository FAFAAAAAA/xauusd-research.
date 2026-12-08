'use client';
import { useCallback, useEffect, useState, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { call, fmt, px, usePeek } from '@/components/client';
import { EmptyState, ErrorBox, Loading, PageHead, SecHead, Sheet, toast } from '@/components/Status';
import { CRYPTO_ARCHIVES, flowInEra, inCryptoEra } from '@/lib/core/markets';
import type { JournalStats, JournalTrade } from '@/lib/core/journal';
import TradeDashboard, { type CashFlow } from '@/components/TradeDashboard';
import { BT, CRYPTO_QTY_KEYS, NAME, RESULT, coinOf, dir_, hm, money, tone, usd2 } from '@/components/TradeMeta';
import LiveTradeChart from '@/components/LiveTradeChart';
import StrategyInfo, { STRATEGY_INFO } from '@/components/StrategyInfo';

/* eslint-disable @typescript-eslint/no-explicit-any */
const num = (s: string) => (s.trim() === '' ? NaN : Number(s.replace(',', '.')));

/** Full Trade-style view for an archived crypto strategy era (Atur → Arsip strategi → e.g. Alt Sell).
 *  Shows the exact same dashboard (Saldo, StatsBento, EquityChart, PnlCalendar), Performa per metode,
 *  and full Riwayat with interactive trade detail charts, completely isolated from the active Trade page. */
export default function StrategyArchivePage() {
  const params = useParams<{ id: string }>();
  const archive = CRYPTO_ARCHIVES.find((a) => a.id === params?.id);
  const [d, setD] = usePeek<any>('/api/live');
  const [j, setJRaw] = usePeek<{ trades: JournalTrade[]; stats: Record<string, JournalStats>; cashflow?: { crypto: CashFlow[]; forex: CashFlow[] } }>('/api/journal');
  const setJ = (v: any) => setJRaw((old) => (v && v.cashflow === undefined && old ? { ...v, cashflow: old.cashflow } : v));
  const [err, setErr] = useState<string | null>(null);
  const [jErr, setJErr] = useState<string | null>(null);
  const [showHist, setShowHist] = useState(true);
  const [detail, setDetail] = useState<JournalTrade | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const load = useCallback(() => {
    setErr(null);
    call<any>('/api/live').then(setD).catch((e) => setErr(e.message));
    call<any>('/api/journal').then(setJ).catch((e) => setErr(e.message));
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!archive) {
    return (
      <div className="stack">
        <PageHead title="Arsip strategi" actions={<Link href="/settings" className="btn sm">← Atur</Link>} />
        <EmptyState title="Arsip tidak ditemukan" action={<Link href="/settings" className="btn primary">Kembali ke Atur</Link>}>
          Strategi arsip yang diminta tidak tersedia.
        </EmptyState>
      </div>
    );
  }
  if (err && !j) return <><PageHead title={archive.name} eyebrow="Arsip strategi" actions={<Link href="/settings" className="btn sm">← Atur</Link>} /><ErrorBox error={err} retry={load} /></>;
  if (!j) return <><PageHead title={archive.name} eyebrow="Arsip strategi" actions={<Link href="/settings" className="btn sm">← Atur</Link>} /><Loading what={`arsip ${archive.name}`} /></>;

  const tz = d?.timezone ?? 'Asia/Seoul';
  const eraTrades = j.trades.filter((t) => inCryptoEra(t, archive));
  const closedT = eraTrades.filter((t) => t.result !== 'open');
  const flowsAll: CashFlow[] = (j.cashflow?.crypto ?? []).filter((c) => flowInEra(c.at, archive));

  const fix = async (t: JournalTrade) => {
    const r = window.prompt('Hasil sebenarnya? Ketik: tp, sl, be, atau manual', t.result === 'open' ? 'tp' : t.result);
    if (r == null) return;
    const result = r.trim().toLowerCase();
    if (!['tp', 'sl', 'be', 'manual'].includes(result)) { setJErr('Hasil harus tp, sl, be, atau manual'); return; }
    const en = window.prompt('Harga masuk (lihat di Binance)?', String(t.entry));
    if (en == null) return;
    const ex = window.prompt('Harga keluar (lihat di Binance)?', String(t.exit ?? t.entry));
    if (ex == null) return;
    const pl = window.prompt('Untung/rugi bersih dalam $ (pakai minus untuk rugi)?', t.pnl == null ? '' : String(t.pnl));
    if (pl == null) return;
    try { setJ(await call<any>('/api/journal', { method: 'PUT', json: { id: t.id, result, entry: num(en), exit: num(ex), pnl: num(pl), closedAt: t.closedAt ?? Date.now() } })); toast('Trade dikoreksi'); }
    catch (e) { setJErr((e as Error).message); }
  };
  const remove = async (t: JournalTrade) => {
    if (!window.confirm('Hapus trade ini dari arsip jurnal?')) return;
    try { setJ(await call<any>(`/api/journal?id=${t.id}`, { method: 'DELETE' })); toast('Trade dihapus'); } catch (e) { setJErr((e as Error).message); }
  };
  const removeFlow = async (c: CashFlow) => {
    if (!window.confirm(`Hapus catatan ${c.amount > 0 ? 'deposit' : 'withdraw'} $${Math.abs(c.amount).toFixed(2)}? Tidak akan muncul lagi.`)) return;
    try {
      await call<any>(`/api/journal?cf=${encodeURIComponent(c.id)}&m=crypto`, { method: 'DELETE' });
      setJRaw(await call<any>('/api/journal')); toast('Catatan dihapus');
    } catch (e) { setJErr((e as Error).message); }
  };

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

  // ending balance of this archive era (starting balance + archived closed P&L + archived net transfers)
  const storedStart = (() => {
    try { const v = Number(localStorage.getItem(`start_balance_${archive.startKey}`)); return v > 0 ? v : archive.fallbackStart; }
    catch { return archive.fallbackStart; }
  })();
  const firstAt = eraTrades.reduce((m, t) => Math.min(m, t.openedAt), Infinity);
  const eraTotalPnl = closedT.reduce((a, t) => a + Number(t.pnl ?? 0), 0);
  const eraNetIn = flowsAll.filter((c) => c.at > firstAt).reduce((a, c) => a + c.amount, 0);
  const endBal = storedStart + eraTotalPnl + eraNetIn;
  const balAfter = (c: CashFlow) => endBal
    - closedT.reduce((a, t) => a + ((t.closedAt ?? t.openedAt) > c.at ? Number(t.pnl ?? 0) : 0), 0)
    - flowsAll.reduce((a, f) => a + (f.at > c.at || (f.at === c.at && f.id > c.id) ? f.amount : 0), 0);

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
          <span className="op-strat">${usd2(after - c.amount)} → ${usd2(after)}</span>
        </span>
      </button>
    );
  };

  const histItems = [
    ...closedT.map((t) => ({ at: t.closedAt ?? t.openedAt, el: tradeRow(t) })),
    ...flowsAll.map((c) => ({ at: c.at, el: flowRow(c) })),
  ].sort((a, b) => b.at - a.at);

  const usedKeys = archive.keys.filter((k) => (j.stats[k]?.closed ?? 0) > 0 || (j.stats[k]?.open ?? 0) > 0);

  return (
    <div className="stack">
      <PageHead title={archive.name} eyebrow="Arsip strategi" sub={archive.subtitle} actions={<Link href="/settings" className="btn sm">← Atur</Link>} />

      <TradeDashboard
        trades={eraTrades}
        market="crypto"
        startKey={archive.startKey}
        label={archive.name}
        tz={tz}
        live={null}
        cashflow={flowsAll}
        fallbackStart={archive.fallbackStart}
        groupOf={(t) => coinOf(t) || NAME[t.strategy] || t.strategy}
        renderTrades={(list) => <div className="hcards">{list.map(tradeRow)}</div>}
      />

      {usedKeys.length ? (
        <section className="group">
          <SecHead title="Performa per metode" />
          <div className="perf-cards">
            {usedKeys.map((k) => {
              const s = j.stats[k] ?? { closed: 0, open: 0, wins: 0, losses: 0, winRate: null, pnl: 0, avgR: null };
              const win = s.winRate == null ? null : s.winRate * 100, bt = BT[k] ? BT[k].win * 100 : null;
              const si = STRATEGY_INFO[k];
              const tap = si ? { role: 'button', tabIndex: 0, onClick: () => setInfo(k), onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter') setInfo(k); } } : {};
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
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      <section className="group">
        {histItems.length ? <>
          <button className={`hist-toggle${showHist ? ' is-open' : ''}`} onClick={() => setShowHist((v) => !v)} aria-expanded={showHist}>
            <span><strong>Riwayat</strong> <span className="mute small">({closedT.length} trade)</span></span>
            <span className="chev" aria-hidden>⌄</span>
          </button>
          {showHist ? <div className="appear" style={{ marginTop: 10 }}>
            <div className="hcards">{histItems.map((x) => x.el)}</div>
          </div> : null}
        </> : <p className="empty-inline">Belum ada trade di arsip ini.</p>}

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
                  <strong className={tone(detail.pnl)}>{money(detail.pnl)}</strong>
                  <span className={`hc-res ${detail.result}`}>{RESULT[detail.result] ?? 'Manual'}</span>
                </span>
              </div>
              {coinOf(detail) ? <LiveTradeChart symbol={`${coinOf(detail)}USDT`} t={detail} tz={tz} /> : null}
              <div className="dt-grid">
                <span><span className="k">Entry</span><strong>{px(detail.entry)}</strong></span>
                <span><span className="k">Keluar</span><strong>{detail.exit != null ? px(detail.exit) : '—'}</strong></span>
                <span><span className="k">Stop loss</span><strong className="neg">{px(detail.sl)}</strong></span>
                <span><span className="k">Take profit</span><strong className="pos">{/SL ikut naik/.test(detail.note) ? 'tanpa TP' : px(detail.tp)}</strong></span>
                {(() => {
                  const dir = dir_(detail);
                  const at = (p: number) => (p - detail.entry) * dir * detail.lot;
                  const ok = Number.isFinite(detail.sl) && Number.isFinite(detail.tp) && detail.lot > 0;
                  return <>
                    <span><span className="k">Nilai SL</span><strong className="neg">{ok ? money(at(detail.sl)) : '—'}</strong></span>
                    <span><span className="k">Nilai TP</span><strong className="pos">{ok && !/SL ikut naik/.test(detail.note) ? money(at(detail.tp)) : '—'}</strong></span>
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
        {jErr ? <div className="error" style={{ marginTop: 10 }}>{jErr}</div> : null}
      </section>
    </div>
  );
}
