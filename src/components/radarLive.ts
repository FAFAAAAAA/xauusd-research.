'use client';
/* The radar list exactly as the owner sees it (12 Dec 2026): the shared feed (radarStore) + live Binance prices each second,
 * with the display rules applied (P12S only after the live price broke the 10-candle low, OB only with a resting limit).
 * Used by the Trade page radar AND the office wall board, so both always show the same coins. */
import { useMemo } from 'react';
import { radarDist, radarShow } from '@/lib/core/radar-gauge';
import { useLivePrices } from './liveTicks';
import { useRadar, type RadarItemView, type RadarView } from './radarStore';

export function useRadarItems(): { view: RadarView | null; err: boolean; items: RadarItemView[] } {
  const { view, err } = useRadar();
  const live = useLivePrices(view?.items.map((x) => x.sym) ?? []);
  const items = useMemo(() => (view?.items ?? []).map((x) => {
    const p = live[x.sym];
    return p == null ? x : { ...x, price: p, dist: radarDist(x, p) };
  }).filter(radarShow), [view, live]);
  return { view, err, items };
}
