/**
 * Reads sentences one after another with the voices of the browser. Every sentence is an utterance of its own: some
 * browsers fall silent in the middle of a long one, and a sentence is what somebody goes back to.
 */
import type { Sentence } from "./sentences.ts";

export interface SpeakerState {
  /** The sentence that is read, or would be next. */
  at: number;
  playing: boolean;
  /** The voice didn't say a word. */
  failed: boolean;
}

type Synth = Pick<SpeechSynthesis, "speak" | "cancel">;

export class Speaker {
  private state: SpeakerState = { at: 0, playing: false, failed: false };
  /** Kept, because some browsers forget to say that it ended when nobody holds it. */
  private now: SpeechSynthesisUtterance | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly synth: Synth;
  private readonly sentences: readonly Sentence[];
  private readonly voiceOf: (lang: string) => SpeechSynthesisVoice | null;
  private readonly onChange: (s: SpeakerState) => void;
  rate = 1;

  constructor(synth: Synth, sentences: readonly Sentence[], voiceOf: (lang: string) => SpeechSynthesisVoice | null, onChange: (s: SpeakerState) => void) {
    this.synth = synth;
    this.sentences = sentences;
    this.voiceOf = voiceOf;
    this.onChange = onChange;
  }

  private set(patch: Partial<SpeakerState>): void {
    this.state = { ...this.state, ...patch };
    this.onChange(this.state);
  }

  /** What was being said is not said any more; nothing of it comes back. */
  private quiet(): void {
    clearTimeout(this.timer);
    if (this.now) {
      this.now.onend = this.now.onerror = null;
      this.now = null;
    }
    this.synth.cancel();
  }

  play(at = this.state.at): void {
    this.quiet();
    const i = this.readable(Math.min(Math.max(0, at), this.sentences.length - 1), 1);
    if (i < 0) return this.set({ playing: false });
    this.set({ at: i, playing: true, failed: false });
    // Chrome swallows what is said in the same moment as something is called off.
    this.timer = setTimeout(() => this.say(i), 40);
  }

  /** The next sentence somebody here can read: a page with two languages goes on in the one there is a voice for. */
  private readable(from: number, step: 1 | -1): number {
    for (let i = from; i >= 0 && i < this.sentences.length; i += step) if (this.voiceOf(this.sentences[i]!.lang)) return i;
    return -1;
  }

  private say(i: number): void {
    const s = this.sentences[i]!;
    const voice = this.voiceOf(s.lang);
    const u = (this.now = new SpeechSynthesisUtterance(s.text));
    if (voice) {
      u.voice = voice;
      u.lang = voice.lang;
    }
    u.rate = this.rate;
    u.onend = () => {
      const next = this.readable(i + 1, 1);
      this.now = null;
      if (next < 0) return this.set({ at: 0, playing: false });
      this.set({ at: next });
      this.say(next);
    };
    u.onerror = (e) => {
      this.now = null;
      this.set({ playing: false, failed: e.error !== "interrupted" && e.error !== "canceled" });
    };
    this.synth.speak(u);
  }

  /** Going on begins with the sentence that was cut off: half of one is hard to understand, and not every phone can pause. */
  pause(): void {
    this.quiet();
    this.set({ playing: false });
  }

  step(by: 1 | -1): void {
    const i = this.readable(this.state.at + by, by);
    if (i < 0) return;
    if (this.state.playing) this.play(i);
    else this.set({ at: i });
  }

  /** From now on, also the sentence that is being said. */
  again(): void {
    if (this.state.playing) this.play();
  }

  close(): void {
    this.quiet();
  }
}
