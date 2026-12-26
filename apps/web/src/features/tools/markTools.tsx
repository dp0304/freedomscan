/** Signing and blacking out: boxes on the page itself. */
import { useEffect, useMemo, useState } from "react";
import type { PrivateKind } from "@freedomscan/core";
import type { Box } from "@freedomscan/schema";
import { Banner, Button, Checkbox } from "@freedomscan/ui";
import { useServices } from "../../app/services.tsx";
import { ReadingPanel, useReading } from "../../components/Reading.tsx";
import { useI18n, type MessageKey } from "../../i18n/index.tsx";
import { Bench, PanelActions, PdfPages, StagePager, StageWork } from "./bench.tsx";
import { BoxEditor, moveBox, usePagePicture } from "./boxes.tsx";
import { PdfPicker, renderDeps, ToolLayout, ToolResult, ToolStatus, useToolRunner, type PdfSource, type ToolOutput } from "./common.tsx";
import { type Ink, SignatureMaker } from "./signature.tsx";

const pdfLib = () => import("@freedomscan/pdf");

// ------------------------------------------------------------------------------- signing
/** Where a signature lies on its page: its middle and its width, so that it stays put when more is written. */
interface Place {
  x: number;
  y: number;
  width: number;
}
const FIRST: Place = { x: 0.74, y: 0.84, width: 0.3 };

/** `ratio`: height ÷ width of the box, in parts of the page. */
function boxOf({ x, y, width }: Place, ratio: number): Box {
  const w = Math.min(width, 0.96, 0.96 / ratio);
  const h = w * ratio;
  return moveBox([x - w / 2, y - h / 2, x + w / 2, y + h / 2], 0, 0);
}
const placeOf = (b: Box): Place => ({ x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2, width: b[2] - b[0] });

export function SignTool() {
  const [src, setSrc] = useState<PdfSource | null>(null);
  return <ToolLayout id="sign">{src ? <SignBench src={src} onChange={() => setSrc(null)} /> : <PdfPicker photos onPick={(s) => setSrc(s[0] ?? null)} />}</ToolLayout>;
}

function SignBench({ src, onChange }: { src: PdfSource; onChange: () => void }) {
  const { t } = useI18n();
  const [ink, setInk] = useState<Ink | null>(null);
  const [page, setPage] = useState(1);
  const [places, setPlaces] = useState<Record<number, Place>>({});
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  const { run, busy, error } = useToolRunner();
  const picture = usePagePicture(src.bytes, page);
  const form = ink ? ink.height / ink.width : 1;
  const mine = places[page];
  const count = ink ? Object.keys(places).length : 0;

  // The first signature goes where most of them go; from there it is moved.
  useEffect(() => {
    if (ink) setPlaces((old) => (Object.keys(old).length ? old : { [page]: FIRST }));
    setOut(null);
  }, [ink, page]);
  const put = (next: Record<number, Place>) => {
    setPlaces(next);
    setOut(null);
  };

  const sign = () =>
    run(async () => {
      if (!ink) return;
      const pdf = await pdfLib();
      const sizes = await pdf.getPdfInfo(src.bytes);
      let bytes = src.bytes;
      for (const [n, place] of Object.entries(places)) {
        const { widthPt, heightPt, rotation } = sizes.pages[Number(n) - 1]!;
        const aspect = rotation % 180 ? widthPt / heightPt : heightPt / widthPt;
        bytes = await pdf.stampImage(bytes, { image: { bytes: ink.bytes, mimeType: "image/png", width: ink.width, height: ink.height }, page: Number(n), box: boxOf(place, form / aspect) });
      }
      setOut([{ name: `${src.name} (${t("tools.sign.suffix")}).pdf`, bytes, mime: "application/pdf", pages: src.pages }]);
    });

  return (
    <Bench
      id="sign"
      source={src}
      onChange={onChange}
      busy={busy}
      stage={
        <StageWork aspect={picture.aspect} whole>
          <BoxEditor
            src={picture.url}
            aspect={picture.aspect}
            boxes={ink && mine ? [boxOf(mine, form / picture.aspect)] : []}
            onChange={([b]) => {
              const { [page]: _, ...others } = places;
              put(b ? { ...others, [page]: placeOf(b) } : others);
            }}
            single
            label={t("tools.sign.surface", { page })}
            picture={ink ? { url: ink.url, aspect: form } : { url: "", aspect: form }}
            onPlace={ink ? (x, y) => put({ ...places, [page]: { x, y, width: mine?.width ?? Object.values(places)[0]?.width ?? FIRST.width } }) : undefined}
          />
          <StagePager page={page} pages={src.pages} onPage={setPage} />
        </StageWork>
      }
    >
      <section className="scan-section">
        <SignatureMaker onInk={setInk} />
        <p className="scan-section__note">{ink ? t(mine ? "tools.sign.move" : "tools.sign.tap") : t("tools.sign.first")}</p>
      </section>
      <ToolStatus error={error} />
      {out ? (
        <ToolResult outputs={out} of={src} />
      ) : (
        <PanelActions>
          <Button variant="primary" icon="pen" disabled={!count} loading={busy} onClick={() => void sign()}>
            {count > 1 ? t("tools.sign.runPages", { count }) : t("tools.sign.run")}
          </Button>
        </PanelActions>
      )}
    </Bench>
  );
}

// ------------------------------------------------------------------------------- blacking out
type Areas = Record<number, Box[]>;

/** A little more than the letters, so that nothing of them looks out. */
const roomy = ([x0, y0, x1, y1]: Box): Box => [Math.max(0, x0 - 0.004), Math.max(0, y0 - 0.002), Math.min(1, x1 + 0.004), Math.min(1, y1 + 0.002)];
const covers = (a: Box, b: Box) => a[0] <= b[0] && a[1] <= b[1] && a[2] >= b[2] && a[3] >= b[3];
const same = (a: Box, b: Box) => a.every((v, i) => v === b[i]);
/** Enough of `b` lies under `a` that nobody can read it. */
const mostly = (a: Box, b: Box) => {
  const [w, h] = [Math.min(a[2], b[2]) - Math.max(a[0], b[0]), Math.min(a[3], b[3]) - Math.max(a[1], b[1])];
  return w > 0 && h > 0 && w * h > 0.3 * (b[2] - b[0]) * (b[3] - b[1]);
};

/** What was found of one kind: each text once, and all its places. */
interface Finding {
  kind: PrivateKind;
  texts: string[];
  places: { page: number; box: Box }[];
}
/** Names are often what a paper is about: only when they are asked for. */
const ASK_FIRST: readonly PrivateKind[] = ["name"];

const withPlaces = (areas: Areas, findings: readonly Finding[]): Areas => {
  const next: Areas = Object.fromEntries(Object.entries(areas).map(([n, l]) => [n, [...l]]));
  for (const { page, box } of findings.flatMap((f) => f.places)) {
    const here = (next[page] ??= []);
    if (!here.some((b) => covers(b, box))) here.push(box);
  }
  return next;
};
const withoutPlaces = (areas: Areas, { places }: Finding): Areas => Object.fromEntries(Object.entries(areas).map(([n, l]) => [n, l.filter((b) => !places.some((p) => p.page === Number(n) && same(p.box, b)))]));

export function RedactTool() {
  const [src, setSrc] = useState<PdfSource | null>(null);
  return <ToolLayout id="redact">{src ? <RedactBench src={src} onChange={() => setSrc(null)} /> : <PdfPicker photos onPick={(s) => setSrc(s[0] ?? null)} />}</ToolLayout>;
}

function RedactBench({ src, onChange }: { src: PdfSource; onChange: () => void }) {
  const { t, fmt } = useI18n();
  const { config } = useServices();
  const [page, setPage] = useState(1);
  const [areas, setAreas] = useState<Areas>({});
  const [past, setPast] = useState<Areas[]>([]);
  const [found, setFound] = useState<{ findings: Finding[]; unread: number; mayHide: boolean } | null>(null);
  const [out, setOut] = useState<ToolOutput[] | null>(null);
  const { run, busy, error } = useToolRunner();
  const reading = useReading();
  const picture = usePagePicture(src.bytes, page);
  const total = Object.values(areas).reduce((n, l) => n + l.length, 0);
  const at = useMemo(() => Object.keys(areas).map(Number).filter((n) => areas[n]!.length), [areas]);

  const mark = (next: Areas) => {
    setPast((p) => [...p, areas]);
    setAreas(next);
    setOut(null);
  };
  const undo = () => {
    setAreas(past.at(-1) ?? {});
    setPast(past.slice(0, -1));
    setOut(null);
  };

  /** Names, numbers and addresses of people, wherever they stand. */
  const find = () =>
    run(async () => {
      const doc = await reading.open(src.bytes);
      if (!doc) return;
      const unread = doc.unread.length;
      const [{ toOcrPages }, { detectPrivate, privateMayHide, PRIVATE_KINDS }] = await Promise.all([import("@freedomscan/ocr/documents"), import("@freedomscan/core")]);
      const pages = toOcrPages(doc.document);
      const hits = detectPrivate(pages, { region: config.region, now: new Date() });
      await doc.close();
      const findings = PRIVATE_KINDS.flatMap((kind): Finding[] => {
        const own = hits.filter((h) => h.kind === kind && h.box);
        return own.length ? [{ kind, texts: [...new Set(own.map((h) => h.text))], places: own.map((h) => ({ page: h.page, box: roomy(h.box!) })) }] : [];
      });
      setFound({ findings, unread, mayHide: privateMayHide(pages) });
      const marked = findings.filter((f) => !ASK_FIRST.includes(f.kind));
      if (!marked.length) return;
      const next = withPlaces(areas, marked);
      mark(next);
      if (!next[page]?.length) setPage(Math.min(...marked.flatMap((f) => f.places.map((p) => p.page))));
    });
  const isMarked = (f: Finding) => f.places.some((p) => areas[p.page]?.some((b) => covers(b, p.box)));

  const redact = () =>
    run(async () => {
      const regions = Object.entries(areas).flatMap(([p, boxes]) => boxes.map((box) => ({ page: Number(p), box })));
      const bytes = await (await pdfLib()).redact(src.bytes, regions, await renderDeps());
      setOut([{ name: `${src.name} (${t("tools.redact.suffix")}).pdf`, bytes, mime: "application/pdf", pages: src.pages }]);
    });

  return (
    <Bench
      id="redact"
      source={src}
      onChange={onChange}
      busy={busy}
      stage={
        out ? (
          <PdfPages bytes={out[0]!.bytes} pages={src.pages} />
        ) : (
          <StageWork aspect={picture.aspect}>
            <BoxEditor src={picture.url} aspect={picture.aspect} boxes={areas[page] ?? []} onChange={(boxes) => mark({ ...areas, [page]: boxes })} tone="danger" label={t("tools.redact.surface", { page })} />
            <StagePager page={page} pages={src.pages} onPage={setPage} />
          </StageWork>
        )
      }
    >
      <section className="scan-section">
        <p className="scan-section__note">{t("tools.redact.draw")}</p>
        <Button variant="secondary" icon="search" loading={busy && !reading.step && !total} disabled={busy} onClick={() => void find()}>
          {t("tools.redact.find")}
        </Button>
        <ReadingPanel reading={reading} declineLabel={t("read.ask.no")} />
        {found?.findings.length ? (
          <fieldset className="found-list">
            <legend className="fs-visually-hidden">{t("tools.redact.find")}</legend>
            {found.findings.map((f) => (
              <Checkbox
                key={f.kind}
                label={t(`tools.redact.kind.${f.kind}` as MessageKey, { count: f.places.length })}
                description={fmt.list(f.texts.slice(0, 3)) + (f.texts.length > 3 ? "…" : "")}
                checked={isMarked(f)}
                disabled={busy}
                onChange={(on) => mark(on ? withPlaces(areas, [f]) : withoutPlaces(areas, f))}
              />
            ))}
          </fieldset>
        ) : null}
        {found ? (
          <p className="scan-section__note" role="status">
            {t(found.findings.length ? "tools.redact.check" : "tools.redact.nothing")}
            {found.unread ? ` ${t("read.unread", { count: found.unread })}` : ""}
          </p>
        ) : null}
        {found?.mayHide ? <Banner tone="warning">{t("tools.redact.mayHide")}</Banner> : null}
        <div className="mark-count">
          <span aria-live="polite">
            {t("tools.redact.areas", { count: total })}
            {src.pages > 1 && at.length ? ` · ${t("tools.redact.onPages", { list: fmt.list(at.map(String)) })}` : ""}
          </span>
          <Button size="sm" variant="text" icon="undo" disabled={!past.length} onClick={undo}>
            {t("act.undo")}
          </Button>
        </div>
      </section>
      <ToolStatus error={error} />
      {out ? (
        <>
          <ToolResult outputs={out} of={src} blackedOut={(n, box) => (areas[n] ?? []).some((a) => mostly(a, box))} />
          <Button variant="text" onClick={() => setOut(null)}>
            {t("tools.common.adjust")}
          </Button>
        </>
      ) : (
        <PanelActions>
          <Button variant="primary" icon="redact" disabled={!total || busy} loading={busy && !reading.step} onClick={() => void redact()}>
            {t("tools.redact.runCount", { count: total })}
          </Button>
        </PanelActions>
      )}
    </Bench>
  );
}
