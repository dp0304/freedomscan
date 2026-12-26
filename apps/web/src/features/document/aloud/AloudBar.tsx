/** Reading a document aloud: a quiet player under the page, with the sentence that is being said. */
import { useEffect, useMemo, useRef, useState } from "react";
import { Button, cx, Icon, Spinner, VisuallyHidden } from "@freedomscan/ui";
import { useServices } from "../../../app/services.tsx";
import type { Reading } from "../../../components/Reading.tsx";
import { useI18n } from "../../../i18n/index.tsx";
import type { Sentence } from "./sentences.ts";
import { Speaker, type SpeakerState } from "./speaker.ts";
import { mainLanguage, voiceFor, voiceKey, voicesFor } from "./voices.ts";
import "./aloud.css";

/** What a file says, sentence by sentence, for `load`; its pictures are read first. */
export const sentencesIn = (bytes: Uint8Array, reading: Reading) => async (): Promise<Sentence[] | null> => {
  const doc = await reading.open(bytes);
  if (!doc) return null;
  try {
    const { sentencesOf } = await import("./sentences.ts");
    return sentencesOf(doc.document);
  } finally {
    await doc.close();
  }
};

/** Browsers without it don't offer to read. */
export const canSpeak = (): boolean => typeof speechSynthesis !== "undefined" && typeof SpeechSynthesisUtterance !== "undefined";

const RATES = [0.75, 1, 1.25, 1.5, 2];
const NONE: SpeechSynthesisVoice[] = [];

/** They come a moment after the page, and again when somebody adds one. null: none so far; there may be none at all. */
function useVoices(): SpeechSynthesisVoice[] | null {
  const [voices, setVoices] = useState(() => speechSynthesis.getVoices());
  const [patient, setPatient] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setPatient(false), 3000);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    const synth = speechSynthesis;
    const look = () => setVoices(synth.getVoices());
    look();
    synth.addEventListener?.("voiceschanged", look);
    return () => synth.removeEventListener?.("voiceschanged", look);
  }, []);
  return voices.length || !patient ? voices : null;
}

interface Props {
  /** What is read: the sentences are asked for again when it is another one. */
  of: unknown;
  /** null: somebody didn't want its pictures to be read. */
  load: () => Promise<Sentence[] | null>;
  /** The page that is looked at; it begins there. null: all of them are in sight. */
  page: number | null;
  /** The one that is read, to be lit where it stands. */
  onSentence: (s: Sentence | null) => void;
  /** Somebody wants to see where it stands. */
  onShow?: (s: Sentence) => void;
  onClose: () => void;
}

export function AloudBar({ of, load, page, onSentence, onShow, onClose }: Props) {
  const { t, fmt, locale } = useI18n();
  const { prefs, updatePrefs } = useServices();
  const { rate, voices: chosen } = prefs.aloud;
  const known = useVoices();
  const voices = known ?? NONE;
  const [sentences, setSentences] = useState<Sentence[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [state, setState] = useState<SpeakerState>({ at: 0, playing: false, failed: false });
  const speaker = useRef<Speaker | null>(null);
  const here = useMemo(() => navigator.languages ?? [navigator.language], []);
  /** The speaker asks when a sentence begins: by then somebody may have chosen another voice. */
  const pick = useRef<(lang: string) => SpeechSynthesisVoice | null>(() => null);
  pick.current = (lang) => voiceFor(lang, voices, chosen, here);
  const startPage = useRef(page);

  useEffect(() => {
    let off = false;
    load().then(
      (list) => {
        if (off) return;
        if (list) setSentences(list);
        else onClose();
      },
      () => {
        if (!off) setFailed(true);
      },
    );
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [of]);

  // A paper in a language nobody here reads is not begun: the few words of another one in it are no help.
  const main = useMemo(() => mainLanguage(sentences ?? []), [sentences]);
  const stuck = !voiceFor(main, voices, chosen, here);
  // It begins by itself, with the page that is open, as soon as the words and the voices are there.
  const waiting = !sentences || !known;
  useEffect(() => {
    if (!sentences?.length || stuck) return;
    const mine = (speaker.current = new Speaker(speechSynthesis, sentences, (lang) => pick.current(lang), setState));
    mine.rate = rate;
    mine.play(Math.max(0, sentences.findIndex((s) => s.page >= (startPage.current ?? 0))));
    return () => {
      mine.close();
      speaker.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sentences, stuck]);

  const now = (!stuck && sentences?.[state.at]) || null;
  useEffect(() => {
    onSentence(now);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now]);
  useEffect(
    () => () => onSentence(null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const lang = now?.lang ?? main;
  const fit = useMemo(() => voicesFor(lang, voices, here), [lang, voices, here]);
  const voice = voiceFor(lang, voices, chosen, here);
  const language = useMemo(() => {
    try {
      return new Intl.DisplayNames(locale, { type: "language" }).of(voiceKey(lang)) ?? lang;
    } catch {
      return lang;
    }
  }, [lang, locale]);
  const own = fit.filter((v) => v.localService);
  const web = fit.filter((v) => !v.localService);
  const choose = (uri: string) => {
    const next = { ...chosen, [voiceKey(lang)]: uri };
    updatePrefs({ aloud: { rate, voices: next } });
    // This very sentence, in the new voice.
    pick.current = (l) => voiceFor(l, voices, next, here);
    speaker.current?.play();
  };
  const faster = (r: number) => {
    updatePrefs({ aloud: { rate: r, voices: chosen } });
    if (!speaker.current) return;
    speaker.current.rate = r;
    speaker.current.again();
  };
  const said = (v: SpeechSynthesisVoice) => v.name.replace(/^(Microsoft|Google) /, "").replace(/ \(.*\)$/, "");
  const trouble = failed || sentences?.length === 0 ? t("aloud.noText") : !waiting && stuck ? t("aloud.noVoice", { language }) : state.failed ? t("aloud.failed") : null;

  const voicePick =
    fit.length > 1 || (fit.length && !voice) ? (
      <label className="aloud__pick">
        <VisuallyHidden>{t("aloud.voice")}</VisuallyHidden>
        <Icon name="user" size={16} />
        <select value={voice?.voiceURI ?? ""} onChange={(e) => choose(e.currentTarget.value)}>
          {voice ? null : <option value="">{t("aloud.voice")}</option>}
          {own.length ? (
            <optgroup label={t("aloud.voices.own")}>
              {own.map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {said(v)}
                </option>
              ))}
            </optgroup>
          ) : null}
          {web.length ? (
            <optgroup label={t("aloud.voices.web")}>
              {web.map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {said(v)}
                </option>
              ))}
            </optgroup>
          ) : null}
        </select>
      </label>
    ) : null;
  return (
    <section className={cx("aloud", trouble && "aloud--trouble")} aria-label={t("aloud.title")}>
      {trouble ? (
        <p className="aloud__text" role="status">
          <Icon name="info" size={18} />
          <span>
            {trouble}
            {!waiting && stuck && web.length ? ` ${t("aloud.noVoice.web")}` : null}
          </span>
        </p>
      ) : waiting ? (
        <p className="aloud__text" role="status">
          <Spinner size={18} />
          <span>{t("aloud.opening")}</span>
        </p>
      ) : (
        <>
          <div className="aloud__keys">
            <Button variant="ghost" iconOnly icon="stepBack" disabled={state.at === 0} onClick={() => speaker.current?.step(-1)}>
              {t("aloud.before")}
            </Button>
            <Button className="aloud__play" variant="primary" iconOnly icon={state.playing ? "pause" : "play"} onClick={() => (state.playing ? speaker.current?.pause() : speaker.current?.play())}>
              {t(state.playing ? "aloud.pause" : "aloud.play")}
            </Button>
            <Button variant="ghost" iconOnly icon="stepForward" disabled={state.at >= (sentences?.length ?? 0) - 1} onClick={() => speaker.current?.step(1)}>
              {t("aloud.after")}
            </Button>
          </div>
          <p className="aloud__text">
            <span className="aloud__said" lang={lang || undefined}>
              {now?.text}
            </span>
            <span className="aloud__at">
              {t("aloud.at", { n: state.at + 1, total: sentences.length })}
              {now && onShow && page !== null && now.page !== page ? (
                <button type="button" className="text-link" onClick={() => onShow(now)}>
                  {t("aloud.onPage", { page: now.page })}
                </button>
              ) : null}
            </span>
          </p>
        </>
      )}
      <div className="aloud__more">
        {trouble || waiting ? null : (
          <label className="aloud__pick aloud__pick--rate">
            <VisuallyHidden>{t("aloud.speed")}</VisuallyHidden>
            <select value={rate} onChange={(e) => faster(Number(e.currentTarget.value))}>
              {RATES.map((r) => (
                <option key={r} value={r}>
                  {fmt.number(r)}×
                </option>
              ))}
            </select>
          </label>
        )}
        {voicePick}
        <Button variant="ghost" size="sm" iconOnly icon="close" onClick={onClose}>
          {t("aloud.close")}
        </Button>
      </div>
    </section>
  );
}
