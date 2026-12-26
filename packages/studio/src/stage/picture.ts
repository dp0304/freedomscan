/** The page picture in a few sizes: every zoom draws from one that is close, which is fast and looks clean. */
import { dropCanvas, gpuContext, shrink, type Canvas, type Source } from "../paint/canvas.ts";
import type { Ctx } from "../types.ts";
import { closePicture } from "./load.ts";

interface Level {
  w: number;
  src: Source;
}

export class Picture {
  /** Largest first; the first is the decoded picture. */
  private readonly levels: Level[];
  /** One picture pixel per screen pixel when the whole page is shown. */
  private exact: Canvas | null = null;

  constructor(readonly full: Source) {
    this.levels = [{ w: full.width, src: full }];
  }

  /** Make the smaller copies for a page that is `width` device px wide at rest. Cheap when nothing changed. */
  prepare(width: number): void {
    const w = Math.max(1, Math.round(width));
    let last = this.levels[this.levels.length - 1] as Level;
    while (last.w > w * 2.4) {
      const c = shrink(last.src, last.w / 2, (this.full.height * (last.w / 2)) / this.full.width, gpuContext);
      last = { w: c.width, src: c as Source };
      this.levels.push(last);
    }
    if (this.exact?.width !== w) {
      dropCanvas(this.exact);
      const from = this.pick(w, 1);
      this.exact = shrink(from.src, w, (this.full.height * w) / this.full.width, gpuContext);
    }
  }

  private pick(w: number, need: number): Level {
    for (let i = this.levels.length - 1; i > 0; i--) {
      const l = this.levels[i] as Level;
      if (l.w >= w * need) return l;
    }
    return this.levels[0] as Level;
  }

  /** `still`: best quality; else fast enough for every frame of a zoom. */
  draw(g: Ctx, x: number, y: number, w: number, h: number, still: boolean): void {
    if (this.exact && Math.abs(this.exact.width - w) < 0.01 && Number.isInteger(x) && Number.isInteger(y)) {
      g.imageSmoothingEnabled = false;
      g.drawImage(this.exact as CanvasImageSource, x, y);
      g.imageSmoothingEnabled = true;
      return;
    }
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = still ? "high" : "low";
    const near = this.exact && this.exact.width >= w * (still ? 1 : 0.85) && this.exact.width <= w * 1.6;
    g.drawImage(near ? (this.exact as CanvasImageSource) : this.pick(w, still ? 1 : 0.7).src, x, y, w, h);
  }

  drop(): void {
    dropCanvas(this.exact);
    for (const l of this.levels.slice(1)) dropCanvas(l.src as unknown as Canvas);
    closePicture(this.full);
    this.levels.length = 1;
    this.exact = null;
  }
}
