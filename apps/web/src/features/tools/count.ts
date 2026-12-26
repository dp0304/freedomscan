/**
 * Photos that things are counted in (拍照計數), one in view and all with the same kinds. One thing is
 * picked, the scan engine finds the others; from then on everything is a change of a `Tally`, and undo
 * leads back through all of them, also to the photo it happened on.
 */
import { releaseScans, scan, ScanCallError, scanKey } from "../../lib/scan/client.ts";
import { middleOf, type Example, type Finds, type Place } from "../../lib/scan/count.ts";
import { baseName } from "../../lib/download.ts";
import { context, PagePainter } from "./pagePictures.ts";
import { activeOf, alikeTally, areaFrom, named, newTally, startedOver, tapped, withCut, withFinds, withKind, withoutKind, type Tally } from "./tally.ts";

export interface CountPhoto {
  id: number;
  file: File;
  /** What it is called in the list: like its file, until somebody writes something better. */
  name: string;
}

export interface CountState {
  photos: readonly CountPhoto[];
  /** One for each photo. */
  tallies: readonly Tally[];
  /** The photo in view. */
  at: number;
  /** Where it is drawn. The one before stays until this one is ready. */
  canvas: HTMLCanvasElement | null;
  /** Id of the photo on the canvas. */
  drawn: number;
  opening: boolean;
  failed: boolean;
  /** Picked just now; the others are still being looked for. */
  pending: Place | null;
  /** The last look came to nothing: the engine broke off. */
  broke: boolean;
  undoable: boolean;
  redoable: boolean;
}

/** Longest side on the screen and on the finished picture; `countObjects` works with 1500 pixels at most. */
export const COUNT_SIDE = 2600;
const LOOK_SIDE = 1600;
/** Steps that can be taken back. */
const STEPS = 100;
/** Changes of one kind that follow each other within this time are one step: a slider that is drawn along. */
const ONE_STEP_MS = 900;

type Step = Pick<CountState, "tallies" | "at">;

export class CountDesk {
  private state: CountState;
  private readonly heard = new Set<() => void>();
  private readonly key = scanKey("count");
  private readonly painter = new PagePainter();
  private past: Step[] = [];
  private future: Step[] = [];
  private last = { tag: "", time: 0 };
  /** Counts what somebody wanted to see, and to find: only the last of each is waited for. */
  private turn = 0;
  private looking = 0;
  /** Id of the photo the engine has. */
  private held = -1;
  private ids = 0;

  constructor(files: readonly File[]) {
    const photos = files.map((f) => this.photoOf(f));
    this.state = { photos, tallies: photos.map(newTally), at: 0, canvas: null, drawn: -1, opening: true, failed: false, pending: null, broke: false, undoable: false, redoable: false };
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.heard.add(listener);
    return () => this.heard.delete(listener);
  };
  readonly get = (): CountState => this.state;

  private photoOf = (file: File): CountPhoto => ({ id: ++this.ids, file, name: baseName(file.name) });
  private put(part: Partial<CountState>): void {
    this.state = { ...this.state, ...part, undoable: this.past.length > 0, redoable: this.future.length > 0 };
    for (const listener of this.heard) listener();
  }
  private get tally(): Tally {
    return this.state.tallies[this.state.at]!;
  }

  // Photos ----------------------------------------------------------------------------------------

  show(at: number): void {
    const turn = ++this.turn;
    this.stopLooking();
    const photo = this.state.photos[at]!;
    const tallies = this.state.tallies.map((t, i) => (i === at ? withSum(t) : t));
    if (photo.id === this.state.drawn) return this.put({ at, tallies, opening: false, failed: false, pending: null, broke: false });
    this.put({ at, tallies, opening: true, failed: false, pending: null, broke: false });
    this.painter.draw(photo.file, COUNT_SIDE).then(
      ({ canvas }) => turn === this.turn && this.put({ canvas, drawn: photo.id, opening: false }),
      (e: unknown) => {
        if (import.meta.env.DEV) console.warn(e);
        if (turn === this.turn) this.put({ opening: false, failed: true });
      },
    );
  }

  add(files: readonly File[]): void {
    if (!files.length) return;
    const more = files.map((f) => this.photoOf(f));
    const longer = (s: Step): Step => ({ ...s, tallies: [...s.tallies, ...more.map(() => alikeTally(s.tallies[0]!))] });
    [this.past, this.future] = [this.past.map(longer), this.future.map(longer)];
    const first = this.state.photos.length;
    this.put({ photos: [...this.state.photos, ...more], tallies: longer(this.state).tallies });
    this.show(first);
  }

  /** It is gone for good, with what was counted in it. */
  drop(index: number): void {
    const without = <T>(list: readonly T[]) => list.filter((_, i) => i !== index);
    const stay = (at: number, all: number) => Math.min(at > index ? at - 1 : at, all - 2);
    const shorter = (s: Step): Step => ({ tallies: without(s.tallies), at: stay(s.at, s.tallies.length) });
    [this.past, this.future] = [this.past.map(shorter), this.future.map(shorter)];
    const { photos, at } = this.state;
    const next = stay(at, photos.length);
    this.put({ photos: without(photos), ...shorter(this.state), at: next });
    if (index === at) this.show(next);
  }

  rename(index: number, name: string): void {
    this.put({ photos: this.state.photos.map((p, i) => (i === index ? { ...p, name } : p)) });
  }

  // What is counted -------------------------------------------------------------------------------

  private step(tag = ""): void {
    const now = Date.now();
    const same = tag !== "" && this.last.tag === tag && now - this.last.time < ONE_STEP_MS;
    this.last = { tag, time: now };
    this.future = [];
    if (!same) this.past = [...this.past.slice(1 - STEPS), { tallies: this.state.tallies, at: this.state.at }];
  }
  private act(next: Tally, tag?: string): void {
    if (next === this.tally) return;
    this.step(tag);
    this.put({ tallies: this.state.tallies.map((t, i) => (i === this.state.at ? next : t)) });
  }
  /** Kinds are the same in all photos. */
  private everywhere(how: (t: Tally) => Tally): void {
    this.stopLooking();
    this.step();
    this.put({ tallies: this.state.tallies.map(how), pending: null });
  }

  /** Finds everything like this one. `again`: the same one, taken to be of another size. */
  async look(example: Example, again = false): Promise<void> {
    const { canvas, drawn, photos, at } = this.state;
    if (!canvas || photos[at]?.id !== drawn) return;
    const turn = ++this.looking;
    const { id } = activeOf(this.tally);
    this.put({ pending: middleOf(example), broke: false });
    try {
      const finds = await this.find(canvas, drawn, example);
      if (turn !== this.looking) return;
      this.act(withFinds(this.tally, id, finds, again), again ? `size-${id}` : "");
      this.put({ pending: null });
    } catch (e) {
      if (import.meta.env.DEV) console.warn(e);
      if (turn === this.looking) this.put({ pending: null, broke: true });
    }
  }
  private stopLooking(): void {
    this.looking++;
  }

  private async find(canvas: HTMLCanvasElement, id: number, example: Example): Promise<Finds> {
    const ask = async () => {
      if (this.held !== id) {
        const image = smaller(canvas, LOOK_SIDE);
        await scan("countOpen", { key: this.key, image }, { transfer: [image.data.buffer as ArrayBuffer] });
        this.held = id;
      }
      return scan("count", { key: this.key, example });
    };
    try {
      return await ask();
    } catch (e) {
      // The engine was started again and has forgotten the photo: it gets it once more.
      if (!(e instanceof ScanCallError)) throw e;
      this.held = -1;
      return ask();
    }
  }

  /** Adds one there, or takes the one there away. */
  tap(at: Place, reach: number): void {
    if (!this.state.pending) this.act(tapped(this.tally, at, reach));
  }
  cut(score: number): void {
    const { id } = activeOf(this.tally);
    this.act(withCut(this.tally, id, score), `cut-${id}`);
  }
  /** Only what lies inside of this line counts; null: the whole photo. */
  within(line: readonly Place[] | null): boolean {
    const area = line && areaFrom(line);
    if (line && !area) return false;
    if (area || this.tally.area) this.act({ ...this.tally, area });
    return true;
  }

  pick(id: number): void {
    if (id === this.tally.active) return;
    this.stopLooking();
    this.put({ tallies: this.state.tallies.map((t) => ({ ...t, active: id })), pending: null });
  }
  addKind(): void {
    this.everywhere(withKind);
  }
  dropKind(id: number): void {
    this.everywhere((t) => withoutKind(t, id));
  }
  /** Another one can be picked, in this photo. */
  over(): void {
    this.stopLooking();
    this.put({ pending: null });
    this.act(startedOver(this.tally, this.tally.active));
  }
  /** Names are no steps of their own: undo leaves them as they are. */
  name(id: number, name: string): void {
    const call = (s: Step): Step => ({ ...s, tallies: s.tallies.map((t) => named(t, id, name)) });
    [this.past, this.future] = [this.past.map(call), this.future.map(call)];
    this.put({ tallies: call(this.state).tallies });
  }

  undo(): void {
    this.travel("past", "future");
  }
  redo(): void {
    this.travel("future", "past");
  }
  private travel(from: "past" | "future", to: "past" | "future"): void {
    const step = this[from].at(-1);
    if (!step) return;
    this[from] = this[from].slice(0, -1);
    this[to] = [...this[to], { tallies: this.state.tallies, at: step.at }];
    this.last = { tag: "", time: 0 };
    this.stopLooking();
    this.put({ tallies: step.tallies, pending: null });
    // It is shown where it happened.
    if (step.at !== this.state.at) this.show(step.at);
  }

  /** The photo on a canvas of its own. */
  async picture(index: number): Promise<HTMLCanvasElement> {
    return (await this.painter.draw(this.state.photos[index]!.file, COUNT_SIDE)).canvas;
  }

  close(): void {
    this.turn++;
    this.stopLooking();
    this.held = -1;
    releaseScans([this.key]);
    this.painter.close();
  }
}

/** Where people come back to a photo they see a sum, and in a new one they begin with the first kind. */
function withSum(t: Tally): Tally {
  const active = activeOf(t).example ? t.active : (t.kinds.find((k) => k.example) ?? t.kinds[0]!).id;
  return active === t.active ? t : { ...t, active };
}

function smaller(canvas: HTMLCanvasElement, side: number) {
  const k = Math.min(1, side / Math.max(canvas.width, canvas.height));
  if (k === 1) return pixels(canvas);
  const small = document.createElement("canvas");
  [small.width, small.height] = [Math.round(canvas.width * k), Math.round(canvas.height * k)];
  const g = context(small);
  g.imageSmoothingQuality = "high";
  g.drawImage(canvas, 0, 0, small.width, small.height);
  return pixels(small);
}
function pixels(canvas: HTMLCanvasElement) {
  const { width, height } = canvas;
  return { width, height, data: context(canvas).getImageData(0, 0, width, height).data };
}
