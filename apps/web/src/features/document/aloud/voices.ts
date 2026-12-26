/** Which of the voices of this device reads which language. */
import type { Sentence } from "./sentences.ts";

export type Voice = Pick<SpeechSynthesisVoice, "voiceURI" | "name" | "lang" | "localService" | "default">;

/** "zh_TW" on some phones, "cmn-Hant-TW" on others. */
const tagOf = (lang: string): string => lang.replaceAll("_", "-").toLowerCase();
const CANTONESE = /^yue|^zh(-hant)?-(hk|mo)$/;
const baseOf = (lang: string): string => tagOf(lang).split("-")[0]!.replace(/^(cmn|yue)$/, "zh");

/** Jokes of macOS: they sing, whisper or ring. */
const JOKES = /^(albert|bad news|bahh|bells|boing|bubbles|cellos|fred|good news|jester|junior|kathy|organ|ralph|superstar|trinoids|whisper|wobble|zarvox)\b/i;
/** These sound like a machine from the eighties; there is always a better one beside them. */
const TINNY = /^(eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i;

/** Where a language is spoken in more than one way, this one is taken when nobody says otherwise. */
const HOME: Record<string, string> = { "zh-hant": "zh-tw", "zh-hans": "zh-cn", en: "en-us", pt: "pt-br", es: "es-es", fr: "fr-fr", de: "de-de" };

/**
 * Voices that can read `lang`, the best one first. Those that need the internet come last, because what they read
 * leaves the device. `here`: the languages of this browser, for the accent people are used to.
 */
export function voicesFor<V extends Voice>(lang: string, all: readonly V[], here: readonly string[] = []): V[] {
  const base = baseOf(lang);
  const mine = here.map(tagOf).find((l) => baseOf(l) === base && l.includes("-"));
  const home = HOME[tagOf(lang)] ?? "";
  const rank = (v: V): number => {
    const tag = tagOf(v.lang).replace("cmn-hans-cn", "zh-cn").replace("cmn-hant-tw", "zh-tw");
    let n = 0;
    if (!v.localService) n += 1000;
    if (JOKES.test(v.name)) n += 400;
    if (TINNY.test(v.name)) n += 200;
    // Written Chinese is read in Mandarin, unless the browser itself speaks Cantonese.
    if (CANTONESE.test(tag) && !CANTONESE.test(mine ?? "")) n += 100;
    if (tag !== mine) n += 20;
    if (tag !== home) n += 10;
    if (!/premium|enhanced|natural|siri/i.test(v.name)) n += 4;
    if (!v.default) n += 1;
    return n;
  };
  return all.filter((v) => baseOf(v.lang) === base).map((v, i) => ({ v, i, n: rank(v) })).sort((a, b) => a.n - b.n || a.i - b.i).map(({ v }) => v);
}

/** The one that reads: the one somebody chose for the language, or the best that works without the internet. */
export function voiceFor<V extends Voice>(lang: string, all: readonly V[], chosen: Readonly<Record<string, string>>, here?: readonly string[]): V | null {
  const fit = voicesFor(lang, all, here);
  return fit.find((v) => v.voiceURI === chosen[baseOf(lang)]) ?? fit.find((v) => v.localService) ?? null;
}

/** Under which name a chosen voice is kept: one for all ways of writing Chinese. */
export const voiceKey = baseOf;

/** The language most of a paper is written in. */
export function mainLanguage(sentences: readonly Sentence[]): string {
  const letters = new Map<string, number>();
  for (const s of sentences) letters.set(s.lang, (letters.get(s.lang) ?? 0) + s.text.length);
  return [...letters].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
}
