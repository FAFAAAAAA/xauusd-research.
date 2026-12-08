/**
 * The owner keeps two separate markets (7 Nov 2026): Forex = MetaTrader 5 / Exness (gold, Nasdaq) and Crypto = Binance Futures.
 * Every page shows one market at a time; this file says which strategy / journal key / symbol belongs where.
 */
import { instrumentSpec } from './instruments';

export type Market = 'forex' | 'crypto';
export const MARKETS: ReadonlyArray<readonly [Market, string]> = [['crypto', 'Crypto'], ['forex', 'Forex']];

/** adapter key → market */
const ADAPTER: Record<string, Market> = { metode_crypto_donchian: 'crypto', metode_alt_volbreak: 'crypto', metode_alt_breakdown: 'crypto', metode_snr_sell: 'crypto', metode_bz: 'crypto', metode_ifvg: 'crypto', metode_sqz: 'crypto', metode_alts: 'crypto', metode_bigb: 'crypto' };
/** strategy label of a backtest session ("metode <version>") → market */
const VERSION: Record<string, Market> = { 'metode crypto-donchian-v1': 'crypto', 'metode alt-volbreak-v1': 'crypto', 'metode alt-breakdown-v1': 'crypto', 'metode snr-sell-v1': 'crypto', 'metode bz-v1': 'crypto', 'metode ifvg-v1': 'crypto', 'metode sqz-v1': 'crypto', 'metode alts-v1': 'crypto', 'metode bigb-v1': 'crypto' };
/** journal / risk-calculator keys per market (in display order) */
export const JOURNAL_KEYS: Record<Market, string[]> = { forex: ['v2', 'v1', 'nas', 'ibs', 'n2', 'n1'], crypto: ['xs', 'xb', 'iv', 'sq', 'bh', 'a2', 'v2s', 'v2b', 'snr', 'btc', 'mb', 'lst', 'z7', 'bz'] };
/** strategies the bot no longer runs (owner, 29 Nov 2026: the Trade page shows only what is in use; old trades stay in the journal) */
// + EA v1.08 Nasdaq methods: the owner stays on EA v1.07 for now (29 Nov 2026), so their cards show only once they have trades
// 8 Dec 2026: the Binance bot runs PAIR A FINAL (P12S + P12B, Pure 1:2 TP/SL, NO partial, NO BE, zero auto-close); older crypto parts are retired
export const RETIRED = new Set(['iv', 'sq', 'bh', 'a2', 'v2s', 'v2b', 'snr', 'btc', 'mb', 'lst', 'z7', 'bz', 'ibs', 'n2', 'n1']);
/** Nasdaq journal keys: v1 NAS + the EA v1.08 dip-buys (IBS, N2, N1; at most one NAS position for all of them) */
export const NAS_KEYS = new Set(['nas', 'ibs', 'n2', 'n1']);
export const isNasKey = (k: string) => NAS_KEYS.has(k);
/** journal keys of the MetaTrader 5 EA (gold + Nasdaq) */
export const isMt5Key = (k: string) => k === 'v2' || k === 'v1' || NAS_KEYS.has(k);
export const RISK_KEYS: Record<Market, Array<'v2' | 'v1' | 'nas' | 'btc' | 'alt' | 'snr' | 'bz' | 'p2'>> = { forex: ['v2', 'v1', 'nas'], crypto: ['p2'] };

export const marketOfAdapter = (k: string): Market => ADAPTER[k] ?? 'forex';
export const marketOfStrategy = (s: string): Market => VERSION[s] ?? 'forex';
export const marketOfSymbol = (s: string): Market => (instrumentSpec(String(s))?.group === 'Kripto' ? 'crypto' : 'forex');
/** journal key → market; 'lain' (other) shows in both */
export const marketOfJournal = (k: string): Market | 'both' => (k === 'xs' || k === 'xb' || k === 'iv' || k === 'sq' || k === 'a2' || k === 'bh' || k === 'btc' || k === 'alt' || k === 'snr' || k === 'mb' || k === 'lst' || k === 'z7' || k === 'bz' || k === 'v2s' || k === 'v2b' ? 'crypto' : k === 'lain' ? 'both' : 'forex');

export interface CryptoEra {
  id: string;
  name: string;
  subtitle: string;
  keys: readonly string[];
  startKey: string;
  fallbackStart: number;
  since: number;
  until: number | null;
}

/** Active crypto strategy era shown on the Trade page.
 *  When switching to a new strategy in the future, move the current era into CRYPTO_ARCHIVES and update CRYPTO_ACTIVE. */
export const CRYPTO_ACTIVE: CryptoEra = {
  id: 'pair-a',
  name: 'PAIR A',
  subtitle: 'P12S + P12B · Pure 1:2',
  keys: ['xs', 'xb'],
  startKey: 'crypto_pair_a',
  fallbackStart: 400.27,
  since: Date.UTC(2026, 11, 8, 0, 0),
  until: null,
};

/** Archived crypto strategy eras accessible under Atur → Arsip strategi (each opens a full Trade-style view with history). */
export const CRYPTO_ARCHIVES: readonly CryptoEra[] = [
  {
    id: 'alt-sell',
    name: 'Alt Sell',
    subtitle: 'Arsip strategi lama · ALT, BIG, ALTS, BIGB, IFVG, SQZ, V2B, Z7, BZ, MACD, LISTING',
    keys: ['iv', 'sq', 'bh', 'a2', 'v2s', 'v2b', 'snr', 'btc', 'alt', 'mb', 'lst', 'z7', 'bz'],
    startKey: 'crypto',
    fallbackStart: 199.02,
    since: 0,
    until: Date.UTC(2026, 11, 8, 0, 0),
  },
];

export function inCryptoEra(t: { strategy: string; openedAt: number }, era: CryptoEra): boolean {
  if (era.keys.includes(t.strategy)) return true;
  if (t.strategy === 'lain') return t.openedAt >= era.since && (era.until == null || t.openedAt < era.until);
  return false;
}

export function flowInEra(at: number, era: CryptoEra): boolean {
  return at >= era.since && (era.until == null || at < era.until);
}
