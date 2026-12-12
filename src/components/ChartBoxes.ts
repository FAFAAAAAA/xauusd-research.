import type { ISeriesPrimitive, SeriesAttachedParameter, ISeriesPrimitivePaneView } from 'lightweight-charts';

/* Shaded zone boxes (Radar OB, 12 Dec 2026): from a candle time to the right edge, at least 8 px tall so a thin zone stays visible. */
export interface ChartBox { from: number; hi: number; lo: number; color: string; label?: string }
type BoxState = { boxes: ChartBox[]; xOf: (ms: number) => number | null };

export class BoxesPrimitive implements ISeriesPrimitive {
  private api?: SeriesAttachedParameter;
  private readonly views: ISeriesPrimitivePaneView[];
  constructor(private state: () => BoxState) {
    this.views = [{ zOrder: () => 'bottom', renderer: () => ({ draw: (target) => {
      const api = this.api; if (!api) return;
      const s = this.state(); if (!s.boxes.length) return;
      target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
        ctx.save(); ctx.font = '600 10px -apple-system, BlinkMacSystemFont, system-ui, sans-serif'; ctx.textBaseline = 'bottom';
        for (const b of s.boxes) {
          const y1 = api.series.priceToCoordinate(b.hi), y2 = api.series.priceToCoordinate(b.lo); if (y1 == null || y2 == null) continue;
          const x0 = Math.max(0, s.xOf(b.from) ?? 0), w = mediaSize.width - x0; if (w <= 0) continue;
          let top = Math.min(y1, y2), h = Math.abs(y2 - y1);
          if (h < 8) { top -= (8 - h) / 2; h = 8; }
          ctx.globalAlpha = 0.2; ctx.fillStyle = b.color; ctx.fillRect(x0, top, w, h);
          ctx.globalAlpha = 0.7; ctx.strokeStyle = b.color; ctx.lineWidth = 1; ctx.strokeRect(x0 + 0.5, top + 0.5, w - 1, h - 1);
          if (b.label) { ctx.globalAlpha = 1; ctx.fillText(b.label, x0 + 4, top - 2); }
        }
        ctx.restore();
      });
    } }) }];
  }
  attached(p: SeriesAttachedParameter) { this.api = p; }
  detached() { this.api = undefined; }
  paneViews() { return this.views; }
  updateAllViews() { /* reads state on draw */ }
  update() { this.api?.requestUpdate(); }
}
