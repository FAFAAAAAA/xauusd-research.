export type RadarGaugeTone = 'far' | 'near' | 'go';

export interface RadarGaugeInput {
  strat: 'xs' | 'xb';
  stage?: 'near' | 'wait_green' | 'rtx';
  dist: number | null;
}

export interface RadarGaugeState {
  fill: number;
  tone: RadarGaugeTone;
  label: string;
}

/**
 * Progress bar for Radar items:
 * - P12S (xs) only turns green ('go') during active H1 RTx when live price breaks below the green H1 low.
 *   Early stages (near H4 support, or waiting for the first green H1 candle) stay red/yellow so the bar never
 *   signals "ready to enter" hours before entry is actually possible.
 * - P12B (xb) enters immediately on the next H1 close above the BTC +1.8% trigger, so dist <= 0 is green ('go').
 */
export function radarGauge(it: RadarGaugeInput): RadarGaugeState {
  const d = it.dist;
  if (it.strat === 'xs') {
    if (it.stage === 'rtx') {
      if (d != null && d <= 0) return { fill: 1, tone: 'go', label: 'RTx tembus low hijau, tunggu H1 tutup' };
      return { fill: 0.75, tone: 'near', label: 'H1 retest aktif, tunggu tembus low hijau' };
    }
    if (it.stage === 'wait_green') {
      return { fill: 0.65, tone: 'near', label: 'Support H4 jebol, tunggu 1 candle H1 hijau' };
    }
    if (d != null && d <= 0.33) {
      return { fill: 0.5, tone: 'near', label: 'Di sekitar support H4, butuh close H4 ≥ 1,2 ATR lalu H1 RTx' };
    }
    return { fill: 0.25, tone: 'far', label: 'Menuju support H4 (tahap awal)' };
  }
  if (d != null && d <= 0) return { fill: 1, tone: 'go', label: 'sudah lolos level, tunggu candle tutup' };
  const fill = d == null ? 0.25 : d <= 0.33 ? 0.75 : d <= 0.66 ? 0.5 : 0.25;
  const pct = d == null ? 0 : Math.round(Math.min(1, Math.max(0, 1 - d)) * 100);
  return { fill, tone: fill >= 0.5 ? 'near' : 'far', label: `${pct}% menuju level` };
}
