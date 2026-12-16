import type { JournalTrade } from '@/lib/core/journal';

export const money = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '–' : `${n < 0 ? '−' : n > 0 ? '+' : ''}$${Math.abs(n).toFixed(2)}`);
export const tone = (n: number | null | undefined) => (n == null ? '' : n > 0 ? 'pos' : n < 0 ? 'neg' : '');
export const usd2 = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** duration as plain numbers, hours.minutes (e.g. 5.12, 27.05) */
export const hm = (ms: number) => { const m = Math.max(0, Math.round(ms / 60_000)); return `${Math.floor(m / 60)}.${String(m % 60).padStart(2, '0')}`; };
export const dir_ = (t: JournalTrade) => (t.side === 'BUY' ? 1 : -1);
/** coin of a bot trade: the note is "Bot Binance SANDUSDT …" */
export const coinOf = (t: JournalTrade) => (/Bot Binance ([0-9A-Z]+)/.exec(t.note ?? '')?.[1] ?? '').replace(/USDT$/, '');
export const RESULT: Record<string, string> = { tp: 'TP', sl: 'SL', be: 'Impas', manual: 'Manual' };

/** Backtest reference per strategy key: what live results are compared with on Trade & Strategy Archive pages.
 *  xs / xb: 2-Lab audit + Perisai BTC H1 EMA 16 Dec 2026 (bot 2026.12.16.2), P12S-HF (n6 >=$30M BTC H1<EMA50 cap 8) + SQZ-A (CD4 BR>=45% BTC H1>EMA20 cap 6), 154 coins 2023–Nov 2026, M30 + VIP0 + real funding, Pure 1:2. */
export const BT: Record<string, { win: number; perMonth: number; label: string; pf?: number; trades?: number; dd?: number }> = {
  v2: { win: 0.342, perMonth: 5.0, label: 'v1 XAU' },
  nas: { win: 0.431, perMonth: 5.6, label: 'v1 NAS' },
  ibs: { win: 0.75, perMonth: 1.8, label: 'NAS IBS' },
  n2: { win: 0.582, perMonth: 1.9, label: 'NAS N2' },
  n1: { win: 0.597, perMonth: 1.8, label: 'NAS N1' },
  v1: { win: 0.466, perMonth: 2.5, label: 'v1 Level' },
  btc: { win: 0.456, perMonth: 4.3, label: 'BIG' },
  mb: { win: 0.431, perMonth: 3.1, label: 'MACD' },
  lst: { win: 0.476, perMonth: 5.4, label: 'LISTING' },
  alt: { win: 0.386, perMonth: 15.2, label: 'v2 ALT (lama)' },
  snr: { win: 0.41, perMonth: 27, label: 'ALT' },
  xs: { win: 0.479, perMonth: 23.5, label: 'P12S Direct', pf: 1.72, trades: 1106, dd: 27.4 },
  xb: { win: 0.469, perMonth: 8.3, label: 'SQZ-A', pf: 1.67, trades: 390, dd: 9.2 },
  l8: { win: 0.54, perMonth: 6.2, label: 'L8' },
  ob: { win: 0.442, perMonth: 223, label: 'OB' },   // order block H1, 404 coins 5m 2023 – Nov 2026 (no time stop)
  iv: { win: 0.503, perMonth: 5.0, label: 'IFVG' },
  sq: { win: 0.448, perMonth: 5.5, label: 'SQZ' },
  bh: { win: 0.505, perMonth: 7.9, label: 'BIGB' },
  a2: { win: 0.442, perMonth: 9.2, label: 'ALTS' },
  v2s: { win: 0.45, perMonth: 7.4, label: 'V2B SELL' },
  v2b: { win: 0.51, perMonth: 4.2, label: 'V2B BUY' },
  z7: { win: 0.408, perMonth: 7.9, label: 'Z7' },
  bz: { win: 0.393, perMonth: 16.5, label: 'BZ' },
};

export const NAME: Record<string, string> = {
  xs: 'P12S', xb: 'SQZ-A', l8: 'L8', ob: 'OB', iv: 'IFVG', sq: 'SQZ', bh: 'BIGB', a2: 'ALTS',
  v2: 'v1 XAU', nas: 'v1 NAS', ibs: 'NAS IBS', n2: 'NAS N2', n1: 'NAS N1',
  v2s: 'V2B SELL', v2b: 'V2B BUY', btc: 'BIG', alt: 'v2 ALT (lama)', snr: 'ALT',
  mb: 'MACD', lst: 'LISTING', z7: 'Z7', bz: 'BZ', v1: 'v1 Level', v3: 'v3 BOS (lama)',
  lain: 'lain', all: 'Semua',
};

export const CRYPTO_QTY_KEYS = new Set(['btc', 'alt', 'snr', 'mb', 'lst', 'z7', 'bz', 'v2s', 'v2b', 'a2', 'iv', 'sq', 'bh', 'xs', 'xb', 'l8', 'ob']);
