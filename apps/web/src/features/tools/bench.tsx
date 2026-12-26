/** What a tool looks like once a file is open: settings and result in a panel, the pages they are about on a stage beside it. */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Button, Icon } from "@freedomscan/ui";
import { tk, type ToolId } from "../../app/paths.ts";
import { useI18n } from "../../i18n/index.tsx";
import { watchNear } from "../../lib/near.ts";
import { pageDrawer, type PageDrawer, type PagePicture } from "../../lib/pdfjs.ts";
import type { PdfSource } from "./common.tsx";

export function Bench({ id, source, onChange, stage, busy = false, children }: { id: ToolId; source: Pick<PdfSource, "name" | "pages"> & { bytes?: Uint8Array; /** Instead of the pages. */ meta?: string }; onChange: () => void; stage: ReactNode; busy?: boolean; children: ReactNode }) {
  const { t, fmt } = useI18n();
  return (
    <div className="tool-bench">
      <aside className="tool-panel" aria-label={t(tk(id, "title"))}>
        <div className="source-head">
          <span className="source-head__icon" aria-hidden="true">
            <Icon name="document" size={20} />
          </span>
          <div className="source-head__text">
            <p className="source-head__name">{source.name}</p>
            <p className="source-head__meta">{[source.meta ?? t("docs.pages", { count: source.pages }), ...(source.bytes ? [fmt.bytes(source.bytes.byteLength)] : [])].join(" · ")}</p>
          </div>
          <Button size="sm" variant="text" onClick={onChange}>
            {t("act.change")}
          </Button>
        </div>
        {children}
      </aside>
      <div className="tool-stage" aria-busy={busy}>
        {stage}
      </div>
    </div>
  );
}

/** The main button of a panel, as wide as the panel. */
export function PanelActions({ children }: { children: ReactNode }) {
  return <div className="tool-actions tool-actions--panel">{children}</div>;
}

// ------------------------------------------------------------------------------------- pages
/** Pages of a PDF, drawn one at a time; the file is closed when the tool lets go of it. */
export function usePageDrawer(bytes: Uint8Array, { blankForms = false }: { blankForms?: boolean } = {}): PageDrawer {
  const drawer = useMemo(() => pageDrawer(bytes, { blankForms }), [bytes, blankForms]);
  useEffect(() => () => drawer.close(), [drawer]);
  return drawer;
}

/** One page as a sheet of paper, `children` on top of it. It is drawn when it comes near the view, and stays until its next version is ready. */
export function PageImage({ drawer, page, width, label = "", rotation = 0, children }: { drawer: PageDrawer; page: number; width: number; label?: string; rotation?: number; children?: ReactNode }) {
  const box = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  const [picture, setPicture] = useState<PagePicture | null>(null);
  const [locked, setLocked] = useState(false);
  useEffect(() => {
    if (near || !box.current) return;
    return watchNear(box.current, 300, (now) => now && setNear(true));
  }, [near]);
  useEffect(() => {
    if (!near) return;
    let gone = false;
    void drawer.draw(page, width * Math.min(2, devicePixelRatio || 1)).then(
      (p) => gone || setPicture(p),
      (e: unknown) => gone || setLocked((e as Error | null)?.name === "PasswordException"),
    );
    return () => {
      gone = true;
    };
  }, [near, drawer, page, width]);
  const aspect = picture?.aspect ?? Math.SQRT2;
  const aside = rotation % 180 !== 0;
  return (
    <span ref={box} className="sheet" style={{ aspectRatio: String(1 / aspect), "--aspect": aspect, "--points": picture?.points ?? 595 } as CSSProperties}>
      {picture ? <img src={picture.url} alt={label} draggable={false} style={rotation ? { transform: `rotate(${rotation}deg) scale(${aside ? Math.min(aspect, 1 / aspect) : 1})` } : undefined} /> : locked ? <Icon name="lock" size={28} /> : null}
      {children}
    </span>
  );
}

export interface PageGroup {
  label: string;
  /** From 1. */
  pages: number[];
}

/** A few pages on the stage are large, forty are a grid of small ones: the styles need to know how many there are. */
export const onStage = (pages: number) => ({ "--pages": pages }) as CSSProperties;
/** Up to here they are drawn as large as they can get. */
const FEW = 4;

/** The pages on the stage: a single one large, several as a grid, or in the groups they are split into. */
export function PdfPages({ bytes, pages, groups }: { bytes: Uint8Array; pages: number; groups?: PageGroup[] }) {
  const { t } = useI18n();
  const drawer = usePageDrawer(bytes);
  const name = (n: number) => t("tools.pages.pageLabel", { n });
  const card = (n: number) => (
    <li key={n} className="stage-page">
      <PageImage drawer={drawer} page={n} width={pages > FEW ? 220 : 340} label={name(n)} />
      <span className="stage-page__n">{n}</span>
    </li>
  );
  if (groups) {
    return (
      <ol className={`stage-groups${pages > FEW ? "" : " stage-groups--few"}`}>
        {groups.map((g, i) => (
          <li key={i} className="stage-group">
            <span className="stage-group__label">{g.label}</span>
            <ol className="stage-group__pages">{g.pages.map(card)}</ol>
          </li>
        ))}
      </ol>
    );
  }
  if (pages === 1) {
    return (
      <div className="stage-single">
        <PageImage drawer={drawer} page={1} width={620} label={name(1)} />
      </div>
    );
  }
  return (
    <ol className="stage-pages" style={onStage(pages)}>
      {Array.from({ length: pages }, (_, i) => card(i + 1))}
    </ol>
  );
}

/** The page that is worked on, with its pager below. `whole`: never larger than the window, for work that looks at the page as one. */
export function StageWork({ aspect, whole = false, children }: { aspect: number; whole?: boolean; children: ReactNode }) {
  return (
    <div className={`stage-work${whole ? " stage-work--whole" : ""}`} style={{ "--aspect": aspect } as CSSProperties}>
      {children}
    </div>
  );
}

/** "‹ 2 / 5 ›" under a page that is worked on. */
export function StagePager({ page, pages, onPage }: { page: number; pages: number; onPage: (page: number) => void }) {
  const { t } = useI18n();
  if (pages < 2) return null;
  return (
    <div className="stage-pager">
      <Button variant="ghost" size="sm" icon="chevronLeft" iconOnly disabled={page <= 1} onClick={() => onPage(page - 1)}>
        {t("doc.prevPage")}
      </Button>
      <span className="stage-pager__n" aria-live="polite">
        {t("doc.page", { page, total: pages })}
      </span>
      <Button variant="ghost" size="sm" icon="chevronRight" iconOnly disabled={page >= pages} onClick={() => onPage(page + 1)}>
        {t("doc.nextPage")}
      </Button>
    </div>
  );
}

/**
 * The file as the settings would leave it, a moment after the last change of `key`; the file itself
 * until then, and when it can't be done.
 */
export function usePreview(bytes: Uint8Array | null, work: ((bytes: Uint8Array) => Promise<Uint8Array>) | null, key: string): Uint8Array | null {
  const [made, setMade] = useState<{ from: Uint8Array; bytes: Uint8Array } | null>(null);
  const latest = useRef(work);
  latest.current = work;
  const on = work !== null;
  useEffect(() => {
    if (!bytes || !on) return setMade(null);
    let gone = false;
    const timer = setTimeout(() => {
      void latest.current?.(bytes).then(
        (b) => gone || setMade({ from: bytes, bytes: b }),
        () => gone || setMade(null),
      );
    }, 220);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [bytes, on, key]);
  return made && made.from === bytes ? made.bytes : bytes;
}

/** Only the first page, for previews: a watermark on a hundred pages takes its time. */
export function useFirstPage(source: PdfSource | null): Uint8Array | null {
  const [first, setFirst] = useState<{ of: Uint8Array; bytes: Uint8Array } | null>(null);
  useEffect(() => {
    if (!source) return;
    if (source.pages === 1) return setFirst({ of: source.bytes, bytes: source.bytes });
    let gone = false;
    void import("@freedomscan/pdf")
      .then((pdf) => pdf.splitPdf(source.bytes, { ranges: [[1, 1]] }))
      .then(
        ([page]) => gone || !page || setFirst({ of: source.bytes, bytes: page }),
        () => undefined,
      );
    return () => {
      gone = true;
    };
  }, [source]);
  return first && first.of === source?.bytes ? first.bytes : null;
}
