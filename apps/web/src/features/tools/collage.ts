/**
 * Pictures and pages that go on printed sheets (拼圖): which ones, in what order, and turned how. Where
 * they lie is worked out by the library (`planCollage`), for the screen and for the finished sheet alike.
 */
import type { CollageOptions, LazyPicture } from "@freedomscan/studio/compose";
import type { CollagePlan } from "@freedomscan/studio/compose/collage";
import { baseName } from "../../lib/download.ts";
import { context, PagePainter, type PageSource } from "./pagePictures.ts";

// How it looks ------------------------------------------------------------------------------------

export const LAYOUTS = ["auto", "mosaic", "hero", "masonry", "g1", "g2", "g3", "g4", "g6", "g9"] as const;
export type LayoutId = (typeof LAYOUTS)[number];
export const PAPERS = ["a4", "a5", "letter", "4x6", "square"] as const;
export const WAYS = ["auto", "portrait", "landscape"] as const;
export const BORDERS = ["none", "hairline", "paper"] as const;
/** The colours of the phone, with what they are called. */
export const BACKGROUNDS = { "#FFFFFF": "white", "#F4EFE4": "cream", "#EAF1FF": "blue", "#EAF7F0": "green", "#FFF0EC": "rose", "#101828": "dark" } as const;
export const MOST_MARGIN = 25;
export const MOST_GAP = 20;

export interface CollageLook {
  layout: LayoutId;
  paper: (typeof PAPERS)[number];
  way: (typeof WAYS)[number];
  /** mm */
  margin: number;
  gap: number;
  border: (typeof BORDERS)[number];
  background: keyof typeof BACKGROUNDS;
  numbers: boolean;
  pageNumbers: boolean;
}

/** What was chosen the last time, as far as it still makes sense. */
export function lookFrom(stored: Partial<Record<keyof CollageLook, unknown>> | null, paper: "a4" | "letter"): CollageLook {
  const one = <T>(list: readonly T[], v: unknown, otherwise: T): T => (list.includes(v as T) ? (v as T) : otherwise);
  const mm = (v: unknown, most: number, otherwise: number) => (typeof v === "number" && v >= 0 && v <= most ? v : otherwise);
  const s = stored ?? {};
  return {
    layout: one(LAYOUTS, s.layout, "auto"),
    paper: one(PAPERS, s.paper, paper),
    way: one(WAYS, s.way, "auto"),
    margin: mm(s.margin, MOST_MARGIN, 10),
    gap: mm(s.gap, MOST_GAP, 5),
    border: one(BORDERS, s.border, "none"),
    background: one(Object.keys(BACKGROUNDS) as (keyof typeof BACKGROUNDS)[], s.background, "#FFFFFF"),
    numbers: s.numbers === true,
    pageNumbers: s.pageNumbers === true,
  };
}

export const perSheet = (id: LayoutId): number | null => (id[0] === "g" ? Number(id.slice(1)) : null);

export function optionsOf(look: CollageLook): CollageOptions {
  const per = perSheet(look.layout);
  return {
    ...(per ? { layout: "grid", perSheet: per as 1 | 2 | 3 | 4 | 6 | 9 } : { layout: look.layout as "auto" | "mosaic" | "hero" | "masonry" }),
    paper: look.paper,
    orientation: look.way,
    marginMm: look.margin,
    gapMm: look.gap,
    border: look.border,
    background: look.background,
    numbers: look.numbers,
    pageNumbers: look.pageNumbers,
  };
}

/** The same with what a plan has made of "automatic". */
export function settled(look: CollageLook, plan: CollagePlan): CollageOptions {
  return { ...optionsOf(look), orientation: plan.orientation, layout: plan.layout, perSheet: plan.perSheet as 1 | 2 | 3 | 4 | 6 | 8 | 9 };
}

/** Few large pictures show every dot, many small ones don't: the phone's rule. */
export const dpiOf = (plan: CollagePlan): number => (plan.perSheet <= 2 ? 300 : 240);

// What lies on it ---------------------------------------------------------------------------------

export interface CollageItem {
  id: number;
  source: PageSource;
  name: string;
  /** The picture the way it came, just large enough for the screen. */
  small: HTMLCanvasElement;
  /** Quarter turns to the right. */
  turns: number;
}

export const sizeOf = ({ small, turns }: CollageItem): { width: number; height: number } => (turns % 2 ? { width: small.height, height: small.width } : { width: small.width, height: small.height });

export interface CollageState {
  items: readonly CollageItem[];
  /** So many are still to be opened. */
  waiting: number;
  /** Names of those that can't be. */
  broken: readonly string[];
  undoable: boolean;
  redoable: boolean;
}

const STEPS = 100;
/** What all pictures on the screen may take together, in pixels, and how large and small one gets. */
const [SCREEN_PIXELS, LARGEST, SMALLEST] = [36_000_000, 1000, 240];

export class CollageDesk {
  private state: CollageState = { items: [], waiting: 0, broken: [], undoable: false, redoable: false };
  private readonly heard = new Set<() => void>();
  private readonly painter = new PagePainter();
  private past: (readonly CollageItem[])[] = [];
  private future: (readonly CollageItem[])[] = [];
  private tag = "";
  private ids = 0;
  /** One after the other: photos of twelve megapixels take their room. */
  private tail: Promise<void> = Promise.resolve();
  private visit = 0;
  private all = 0;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.heard.add(listener);
    return () => this.heard.delete(listener);
  };
  readonly get = (): CollageState => this.state;

  private put(part: Partial<CollageState>): void {
    this.state = { ...this.state, ...part, undoable: this.past.length > 0, redoable: this.future.length > 0 };
    for (const listener of this.heard) listener();
  }

  /** They take their places one by one, as they are opened. */
  add(sources: readonly PageSource[]): void {
    const visit = this.visit;
    this.all += sources.length;
    const side = Math.round(Math.min(LARGEST, Math.max(SMALLEST, Math.sqrt(SCREEN_PIXELS / this.all / 0.7))));
    this.put({ waiting: this.state.waiting + sources.length, broken: [] });
    for (const source of sources) {
      const name = source instanceof File ? baseName(source.name) : source.pdf.pages > 1 ? `${source.pdf.name} ${source.page}` : source.pdf.name;
      this.tail = this.tail.then(async () => {
        if (visit !== this.visit) return;
        try {
          const { canvas: small } = await this.painter.draw(source, side);
          if (visit !== this.visit) return;
          const item: CollageItem = { id: ++this.ids, source, name, small, turns: 0 };
          const longer = (items: readonly CollageItem[]) => [...items, item];
          [this.past, this.future] = [this.past.map(longer), this.future.map(longer)];
          this.put({ items: longer(this.state.items), waiting: this.state.waiting - 1 });
        } catch (e) {
          if (import.meta.env.DEV) console.warn(e);
          if (visit === this.visit) this.put({ broken: [...this.state.broken, name], waiting: this.state.waiting - 1 });
        }
      });
    }
  }

  /** `tag`: changes with the same one are one step, like all the places a picture is dragged across. */
  private act(items: readonly CollageItem[], tag = ""): void {
    if (!tag || tag !== this.tag) this.past = [...this.past.slice(1 - STEPS), this.state.items];
    this.tag = tag;
    this.future = [];
    this.put({ items });
  }

  move(id: number, to: number, tag?: string): void {
    const { items } = this.state;
    const from = items.findIndex((i) => i.id === id);
    if (from < 0 || from === to || to < 0 || to >= items.length) return;
    const next = [...items];
    next.splice(to, 0, ...next.splice(from, 1));
    this.act(next, tag);
  }
  turn(id: number): void {
    this.act(this.state.items.map((i) => (i.id === id ? { ...i, turns: (i.turns + 1) % 4 } : i)));
  }
  drop(id: number): void {
    this.act(this.state.items.filter((i) => i.id !== id));
  }

  undo(): void {
    this.travel("past", "future");
  }
  redo(): void {
    this.travel("future", "past");
  }
  private travel(from: "past" | "future", to: "past" | "future"): void {
    const items = this[from].at(-1);
    if (!items) return;
    this[from] = this[from].slice(0, -1);
    this[to] = [...this[to], this.state.items];
    this.tag = "";
    this.put({ items });
  }

  /** The pictures for the finished sheets: each is opened when its turn comes, as large as its place needs it. */
  pictures(plan: CollagePlan, dpi: number): LazyPicture[] {
    const places = new Map(plan.sheets.flat().map((cell) => [cell.index, cell]));
    return this.state.items.map((item, i) => {
      const { width, height } = sizeOf(item);
      const cell = places.get(i);
      const fits = cell ? [cell.box.w / width, cell.box.h / height] : [0];
      const mm = Math.max(width, height) * (cell?.crop ? Math.max(...fits) : Math.min(...fits));
      return {
        width,
        height,
        load: async () => turned((await this.painter.draw(item.source, Math.max(64, Math.ceil((mm / 25.4) * dpi)))).canvas, item.turns),
        // Old Safari keeps the memory of a canvas until it is small again.
        free: (canvas) => void ((canvas as HTMLCanvasElement).width = 0),
      };
    });
  }

  close(): void {
    this.visit++;
    this.all = 0;
    [this.past, this.future] = [[], []];
    this.state = { items: [], waiting: 0, broken: [], undoable: false, redoable: false };
    this.painter.close();
  }
}

function turned(canvas: HTMLCanvasElement, turns: number): HTMLCanvasElement {
  if (!(turns % 4)) return canvas;
  const out = document.createElement("canvas");
  [out.width, out.height] = turns % 2 ? [canvas.height, canvas.width] : [canvas.width, canvas.height];
  const g = context(out);
  g.translate(out.width / 2, out.height / 2);
  g.rotate((turns * Math.PI) / 2);
  g.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return out;
}
