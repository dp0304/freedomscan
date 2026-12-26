/**
 * Two versions of a paper beside each other, and what is different in them (/tools/compare). Two files, or two
 * versions of one document of the library: `?doc=<id>` puts a document in the first place, `?doc=<id>&from=1&to=3`
 * opens two of its versions. All of it happens in this browser.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Comparison } from "@freedomscan/core/compare";
import { Button, cx, Icon, Spinner, VisuallyHidden } from "@freedomscan/ui";
import { ReadingPanel, useReading } from "../../components/Reading.tsx";
import { useErrorText } from "../../components/states.tsx";
import { useServices } from "../../app/services.tsx";
import { useData } from "../../data/hooks.ts";
import { useI18n } from "../../i18n/index.tsx";
import { useTouchDevice } from "../../lib/useMediaQuery.ts";
import { LibraryPick, PDFS_AND_PHOTOS, type PdfSource, ToolLayout, ToolStatus, useHandedOver, usePick } from "../tools/common.tsx";
import { ResultView } from "./ResultView.tsx";
import { type DataChange, dataChanges, type Known, knownOf } from "./data.ts";
import { type Size, useSheets } from "./sheets.ts";
import type { Which } from "./Papers.tsx";
import { compare, type Paper, paperOf } from "./work.ts";
import "./compare.css";

type Places = Record<Which, PdfSource | null>;

export interface Compared {
  a: PdfSource;
  b: PdfSource;
  papers: { a: Paper; b: Paper };
  comparison: Comparison;
  /** Of two versions of one document: what else the app knows about it has changed. */
  data: DataChange[];
}

type State =
  | { kind: "idle" }
  /** `at`: the paper that is opened or read; null while both are compared. */
  | { kind: "busy"; at: Which | null }
  | { kind: "stopped" }
  | { kind: "trouble"; text: string };

/** The version a document is compared with when nobody said which: the one before. */
const otherVersion = (s: PdfSource): number | null => (s.documentId && s.version && s.version > 1 ? s.version - 1 : null);

export function CompareTool() {
  const i18n = useI18n();
  const { t } = i18n;
  const { data } = useServices();
  const errorText = useErrorText();
  const reading = useReading();
  const [places, setPlaces] = useState<Places>({ a: null, b: null });
  const [state, setState] = useState<State>({ kind: "idle" });
  const [done, setDone] = useState<Compared | null>(null);
  /** What was read of a file: after changing sides, or one of the two, it is not read again. */
  const known = useRef(new WeakMap<Uint8Array, Paper>());
  const job = useRef<AbortController | null>(null);
  /** Two files at once fill both places; one goes where it was dropped, or in the place that is free. */
  const target = useRef<Which | null>(null);
  const put = useCallback((sources: PdfSource[]) => {
    const [first, second] = sources;
    const to = target.current;
    target.current = null;
    if (!first) return;
    setPlaces((old) => {
      if (second) return { a: first, b: second };
      const free: Which = to ?? (old.a && !old.b ? "b" : "a");
      return { ...old, [free]: first };
    });
  }, []);
  const pick = usePick({ photos: true, onPick: put });
  const handed = usePick({ onPick: put });

  useHandedOver((id, search) => {
    const [from, to] = [Number(search.get("from")), Number(search.get("to"))];
    void (async () => {
      target.current = "a";
      await handed.fromLibrary(id, from > 0 ? from : undefined);
      if (from > 0 && to > 0) {
        target.current = "b";
        await handed.fromLibrary(id, to);
      }
    })();
  });

  /** Both versions of one document with what is known about them; null when they are two files. */
  const versionsKnown = async (a: PdfSource, b: PdfSource): Promise<[Known, Known] | null> => {
    if (!a.documentId || a.documentId !== b.documentId) return null;
    const now = await data.getDocument(a.documentId).catch(() => null);
    const [x, y] = await Promise.all([a, b].map((s) => (now && s.version === now.versionNumber ? now : knownOf(s.bytes))));
    return x && y ? [x, y] : null;
  };
  const start = useCallback(
    async (a: PdfSource, b: PdfSource) => {
      job.current?.abort();
      const mine = (job.current = new AbortController());
      const read = async (which: Which, source: PdfSource): Promise<Paper | null> => {
        const old = known.current.get(source.bytes);
        if (old) return old;
        setState({ kind: "busy", at: which });
        const doc = await reading.open(source.bytes);
        if (!doc) return null;
        try {
          const paper = await paperOf(doc);
          // What was not read because somebody said no can still be read the next time.
          if (paper.unread.length === 0) known.current.set(source.bytes, paper);
          return paper;
        } finally {
          await doc.close();
        }
      };
      let at: PdfSource = a;
      try {
        const left = await read("a", a);
        if (mine.signal.aborted) return;
        if (!left) return setState({ kind: "stopped" });
        at = b;
        const right = await read("b", b);
        if (mine.signal.aborted) return;
        if (!right) return setState({ kind: "stopped" });
        const silent = [left, right].findIndex((p) => p.pages.every((page) => page.lines.length === 0));
        if (silent >= 0) return setState({ kind: "trouble", text: t("compare.noText", { name: (silent ? b : a).name }) });
        setState({ kind: "busy", at: null });
        const [comparison, facts] = await Promise.all([compare(left, right, mine.signal), versionsKnown(a, b)]);
        if (mine.signal.aborted) return;
        setDone({ a, b, papers: { a: left, b: right }, comparison, data: facts ? dataChanges(facts[0], facts[1], i18n) : [] });
        setState({ kind: "idle" });
      } catch (e) {
        if (mine.signal.aborted) return;
        setState({ kind: "trouble", text: `${t("compare.failed", { name: at.name })} ${errorText(e)}` });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reading, i18n, errorText],
  );
  const { a, b } = places;
  const same = Boolean(a && b && (a.bytes === b.bytes || (a.documentId && a.documentId === b.documentId && a.version === b.version)));
  // It begins by itself as soon as both are there.
  useEffect(() => {
    if (a && b && !same) void start(a, b);
    return () => job.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a, b, same]);

  const swap = () => setPlaces({ a: b, b: a });
  const remove = (which: Which) => {
    job.current?.abort();
    reading.stop();
    setState({ kind: "idle" });
    setDone(null);
    setPlaces({ ...places, [which]: null });
  };
  if (done) return <ResultView done={done} busy={state.kind === "busy"} onSwap={swap} onBack={() => setDone(null)} />;

  const busy = pick.busy || handed.busy;
  const unlock = pick.unlock ?? handed.unlock;
  const card = (which: Which) => (
    <Place
      key={which}
      which={which}
      source={places[which]}
      working={state.kind === "busy" && state.at === which}
      onFiles={(files) => {
        target.current = files.length > 1 && !places.a && !places.b ? null : which;
        void pick.fromFiles(files);
      }}
      onVersion={(n) => {
        target.current = which;
        void pick.fromLibrary(places[which]!.documentId!, n);
      }}
      onRemove={() => remove(which)}
    />
  );
  const before = a && !b ? otherVersion(a) : null;
  return (
    <ToolLayout id="compare">
      {unlock ?? (
        <div className="cmp-start">
          <div className="cmp-places">
            {card("a")}
            {a || b ? (
              <Button className="cmp-swap" variant="secondary" iconOnly icon="sort" onClick={swap}>
                {t("compare.swap")}
              </Button>
            ) : null}
            {card("b")}
          </div>
          <div className="cmp-status" aria-live="polite">
            {busy ? (
              <p className="cmp-status__line">
                <Spinner size={18} /> {t("tools.common.opening")}
              </p>
            ) : same ? (
              <p className="cmp-status__line">
                <Icon name="info" size={18} /> {t("compare.sameFile")}
              </p>
            ) : state.kind === "busy" && !reading.step ? (
              <p className="cmp-status__line">
                <Spinner size={18} /> {t(state.at ? "compare.opening" : "compare.working")}
              </p>
            ) : state.kind === "stopped" ? (
              <div className="cmp-status__stop">
                <p>
                  <b>{t("compare.stopped.title")}</b> {t("compare.stopped.body")}
                </p>
                <Button variant="primary" onClick={() => a && b && void start(a, b)}>
                  {t("compare.again")}
                </Button>
              </div>
            ) : before ? (
              <p className="cmp-status__line">
                {t("compare.oneMore")}
                <Button
                  size="sm"
                  variant="tonal"
                  icon="history"
                  onClick={() => {
                    // The older one is the paper before.
                    const now = a!;
                    void (async () => {
                      target.current = "a";
                      await pick.fromLibrary(now.documentId!, before);
                      setPlaces((old) => ({ ...old, b: now }));
                    })();
                  }}
                >
                  {t("compare.withVersion", { n: before })}
                </Button>
              </p>
            ) : Boolean(a) !== Boolean(b) ? (
              <p className="cmp-status__line">{t("compare.oneMore")}</p>
            ) : null}
          </div>
          {state.kind === "busy" && state.at ? <ReadingPanel reading={reading} /> : null}
          <ToolStatus error={pick.error ?? handed.error ?? (state.kind === "trouble" ? state.text : null)} />
        </div>
      )}
      {unlock || (a && b) ? null : (
        <LibraryPick
          title={t("compare.fromLibrary")}
          onOpen={(id) => {
            target.current = null;
            void pick.fromLibrary(id);
          }}
        />
      )}
    </ToolLayout>
  );
}

/** One of the two: a place to drop a file on, or the paper that lies there. */
function Place({
  which,
  source,
  working,
  onFiles,
  onVersion,
  onRemove,
}: {
  which: Which;
  source: PdfSource | null;
  working: boolean;
  onFiles: (files: File[]) => void;
  onVersion: (n: number) => void;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const touch = useTouchDevice();
  const side = t(which === "a" ? "compare.before" : "compare.after");
  const label = t(which === "a" ? (touch ? "compare.pick.before" : "compare.drop.before") : touch ? "compare.pick.after" : "compare.drop.after");
  return (
    <section
      className={cx("cmp-place", `cmp-place--${which}`, source && "cmp-place--full", over && "cmp-place--over")}
      aria-label={side}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        // The page's own overlay leaves this one alone.
        (e.nativeEvent as DragEvent & { fsHandled?: boolean }).fsHandled = true;
        setOver(false);
        const files = Array.from(e.dataTransfer.files);
        if (files.length) onFiles(files);
      }}
    >
      <span className={`cmp-side cmp-side--${which}`}>{side}</span>
      {source ? (
        <>
          <FirstPage source={source} working={working} />
          <div className="cmp-place__text">
            <p className="cmp-place__name" title={source.name}>
              {source.name}
            </p>
            <p className="cmp-place__facts">{t("docs.pages", { count: source.pages })}</p>
            <VersionOf source={source} onPick={onVersion} />
          </div>
          <Button className="cmp-place__remove" size="sm" variant="ghost" iconOnly icon="close" onClick={onRemove}>
            {t("compare.remove", { name: source.name })}
          </Button>
        </>
      ) : (
        <>
          <span className="cmp-ghost" aria-hidden="true">
            <i />
            <i />
            <i />
            <b>{which === "a" ? "28,000" : "82,000"}</b>
            <i />
            <i />
          </span>
          <p className="cmp-place__title">{label}</p>
          <p className="cmp-place__hint">{t("compare.dropHint")}</p>
          <Button variant="secondary" icon="upload" onClick={() => input.current?.click()}>
            {t("upload.choose")}
          </Button>
        </>
      )}
      <input
        ref={input}
        type="file"
        accept={PDFS_AND_PHOTOS}
        multiple
        hidden
        aria-label={label}
        data-testid={`compare-file-${which}`}
        onChange={(e) => {
          const files = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </section>
  );
}

function FirstPage({ source, working }: { source: PdfSource; working: boolean }) {
  const sheets = useSheets(source.bytes);
  const host = useRef<HTMLSpanElement>(null);
  const [drawn, setDrawn] = useState<Size | null>(null);
  useEffect(() => {
    setDrawn(null);
    return sheets?.want(1, 300, (canvas) => {
      host.current?.replaceChildren(canvas);
      setDrawn({ width: canvas.width, height: canvas.height });
    });
  }, [sheets]);
  return (
    <span className={cx("cmp-first", drawn && drawn.width > drawn.height && "cmp-first--wide", working && "cmp-first--working")} aria-hidden="true">
      <span ref={host} className="cmp-first__page" />
      {drawn ? null : <span className="cmp-lines" />}
    </span>
  );
}

/** Another version of the same document, where there is one. */
function VersionOf({ source, onPick }: { source: PdfSource; onPick: (n: number) => void }) {
  const { t } = useI18n();
  const id = source.documentId;
  const doc = useData(async (ds) => (id ? ds.getDocument(id) : undefined), [id]);
  const all = doc.data?.versions ?? [];
  if (all.length < 2) return null;
  const latest = Math.max(...all.map((v) => v.number));
  return (
    <label className="cmp-version">
      <VisuallyHidden>{t("compare.version")}</VisuallyHidden>
      <select value={source.version ?? latest} onChange={(e) => onPick(Number(e.currentTarget.value))}>
        {[...all]
          .sort((x, y) => y.number - x.number)
          .map((v) => (
            <option key={v.number} value={v.number}>
              {t(v.number === latest ? "compare.versionLatest" : "doc.versionN", { n: v.number })}
            </option>
          ))}
      </select>
      <Icon name="chevronDown" size={14} />
    </label>
  );
}
