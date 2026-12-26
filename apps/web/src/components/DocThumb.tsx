import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { DocumentSummary } from "@freedomscan/schema";
import { Icon, type IconName } from "@freedomscan/ui";
import { useServices } from "../app/services.tsx";
import { pictureName } from "../data/pictures.ts";
import type { DataSource } from "../data/types.ts";
import { watchNear } from "../lib/near.ts";

const THUMB_WIDTH = 400;

const cache = new Map<string, Thumb>();
const pending = new Map<string, Promise<Thumb | null>>();

export function docTypeIcon(type: DocumentSummary["type"]): IconName {
  switch (type) {
    case "receipt":
    case "invoice":
    case "bill":
    case "pay_stub":
      return "receipt";
    case "bank_statement":
    case "tax_form":
      return "table";
    case "id_card":
    case "drivers_license":
    case "insurance_card":
    case "business_card":
      return "idCard";
    case "passport":
      return "passport";
    case "id_photo":
      return "portrait";
    case "exam_paper":
    case "mistake":
      return "eraser";
    case "notes":
      return "book";
    case "contract":
    case "lease":
    case "form":
      return "pen";
    case "insurance_policy":
    case "warranty":
    case "certificate":
      return "shield";
    case "medical_record":
      return "help";
    default:
      return "document";
  }
}

type Layout = "receipt" | "card" | "photo" | "form" | "exam" | "notes" | "letter";

function layoutOf(type: DocumentSummary["type"]): Layout {
  switch (type) {
    case "receipt":
      return "receipt";
    case "id_card":
    case "drivers_license":
    case "insurance_card":
    case "business_card":
    case "passport":
      return "card";
    case "id_photo":
      return "photo";
    case "invoice":
    case "bill":
    case "pay_stub":
    case "bank_statement":
    case "tax_form":
    case "insurance_policy":
    case "form":
    case "medical_record":
      return "form";
    case "exam_paper":
    case "mistake":
      return "exam";
    case "notes":
      return "notes";
    default:
      return "letter";
  }
}

/** Page width ÷ height before the real page is known. */
function defaultRatio(type: DocumentSummary["type"]): number {
  switch (layoutOf(type)) {
    case "receipt":
      return 0.4;
    case "card":
      return type === "passport" ? 1.42 : 1.586;
    case "photo":
      return 0.78;
    default:
      return 612 / 792;
  }
}

const WIDEST = 1.7;
/** Shown ratio: true aspect, but of very long receipts the lists show the upper end, of a strip of paper the beginning. */
const clampRatio = (r: number) => Math.min(WIDEST, Math.max(0.38, r));

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * A believable page drawn from the document's kind (never a blank sheet): used while the
 * real first page renders, or when there is no preview. Line lengths vary with the title.
 */
export function PaperSketch({ doc }: { doc: Pick<DocumentSummary, "type" | "title"> }) {
  const layout = layoutOf(doc.type);
  let seed = hash(doc.title || doc.type);
  const rnd = (min: number, max: number) => {
    seed = Math.imul(seed ^ (seed >>> 15), 2246822507) >>> 0;
    return min + ((seed % 1000) / 1000) * (max - min);
  };
  const lines = (x: number, y: number, w: number, n: number, gap: number, h = 2.2): ReactNode[] =>
    Array.from({ length: n }, (_, i) => <rect key={`${y}-${i}`} className="sk-ink" x={x} y={y + i * gap} width={i === n - 1 ? w * rnd(0.35, 0.6) : w * rnd(0.78, 1)} height={h} rx={h / 2} />);

  if (layout === "receipt") {
    return (
      <svg viewBox="0 0 50 100" preserveAspectRatio="xMidYMin slice" className="paper-sketch">
        <rect className="sk-strong" x={14} y={8} width={22} height={4} rx={1.5} />
        <rect className="sk-ink" x={17} y={15} width={16} height={1.8} rx={0.9} />
        <line className="sk-dash" x1={5} x2={45} y1={21} y2={21} />
        {Array.from({ length: 7 }, (_, i) => (
          <g key={i}>
            <rect className="sk-ink" x={5} y={25 + i * 6} width={rnd(14, 24)} height={1.8} rx={0.9} />
            <rect className="sk-ink" x={37} y={25 + i * 6} width={8} height={1.8} rx={0.9} />
          </g>
        ))}
        <line className="sk-dash" x1={5} x2={45} y1={68} y2={68} />
        <rect className="sk-strong" x={5} y={72} width={13} height={2.6} rx={1.2} />
        <rect className="sk-strong" x={34} y={72} width={11} height={2.6} rx={1.2} />
        {Array.from({ length: 16 }, (_, i) => (
          <rect key={`b${i}`} className="sk-strong" x={9 + i * 2.1} y={82} width={i % 3 === 0 ? 1.2 : 0.6} height={8} />
        ))}
      </svg>
    );
  }
  if (layout === "card") {
    return (
      <svg viewBox="0 0 142 100" preserveAspectRatio="xMidYMid slice" className="paper-sketch">
        <rect className="sk-band" x={0} y={0} width={142} height={16} />
        <rect className="sk-photo" x={9} y={25} width={34} height={44} rx={2} />
        <circle className="sk-photo-ink" cx={26} cy={41} r={8} />
        <path className="sk-photo-ink" d="M13 69c2-10 8-14 13-14s11 4 13 14z" />
        {lines(52, 27, 70, 5, 8.5, 2.6)}
        <rect className="sk-mono" x={9} y={78} width={124} height={3} rx={1} />
        <rect className="sk-mono" x={9} y={86} width={118} height={3} rx={1} />
      </svg>
    );
  }
  if (layout === "photo") {
    return (
      <svg viewBox="0 0 78 100" preserveAspectRatio="xMidYMid slice" className="paper-sketch">
        <rect className="sk-photo" x={0} y={0} width={78} height={100} />
        <circle className="sk-photo-ink" cx={39} cy={40} r={15} />
        <path className="sk-photo-ink" d="M12 100c3-22 15-32 27-32s24 10 27 32z" />
      </svg>
    );
  }
  const header = (
    <>
      <rect className="sk-strong" x={10} y={10} width={rnd(30, 44)} height={4.4} rx={1.6} />
      <rect className="sk-ink" x={10} y={18} width={rnd(18, 26)} height={2.2} rx={1.1} />
    </>
  );
  if (layout === "form") {
    return (
      <svg viewBox="0 0 77 100" preserveAspectRatio="xMidYMin slice" className="paper-sketch">
        <rect className="sk-band" x={0} y={0} width={77} height={6} />
        {header}
        <rect className="sk-box" x={48} y={9} width={19} height={11} rx={1.5} />
        {lines(10, 28, 40, 3, 4.6)}
        <rect className="sk-rule" x={10} y={44} width={57} height={5} rx={0.8} />
        {Array.from({ length: 6 }, (_, i) => (
          <g key={i}>
            <rect className="sk-ink" x={12} y={53 + i * 6} width={rnd(18, 30)} height={2} rx={1} />
            <rect className="sk-ink" x={56} y={53 + i * 6} width={9} height={2} rx={1} />
            <line className="sk-hair" x1={10} x2={67} y1={56.5 + i * 6} y2={56.5 + i * 6} />
          </g>
        ))}
        <rect className="sk-strong" x={46} y={91} width={21} height={3} rx={1.2} />
      </svg>
    );
  }
  if (layout === "exam") {
    return (
      <svg viewBox="0 0 77 100" preserveAspectRatio="xMidYMin slice" className="paper-sketch">
        {header}
        <circle className="sk-mark" cx={62} cy={15} r={7} />
        {Array.from({ length: 4 }, (_, i) => (
          <g key={i}>
            <rect className="sk-strong" x={10} y={30 + i * 17} width={3} height={2.4} rx={1} />
            {lines(16, 30 + i * 17, 46, 2, 4.4)}
            <line className="sk-hair" x1={16} x2={67} y1={42 + i * 17} y2={42 + i * 17} />
          </g>
        ))}
      </svg>
    );
  }
  if (layout === "notes") {
    return (
      <svg viewBox="0 0 77 100" preserveAspectRatio="xMidYMin slice" className="paper-sketch">
        {Array.from({ length: 13 }, (_, i) => (
          <line key={i} className="sk-ruled" x1={0} x2={77} y1={18 + i * 6.5} y2={18 + i * 6.5} />
        ))}
        <line className="sk-margin" x1={13} x2={13} y1={0} y2={100} />
        <rect className="sk-strong" x={17} y={9} width={rnd(26, 36)} height={4} rx={1.5} />
        {Array.from({ length: 7 }, (_, i) => (
          <rect key={`n${i}`} className="sk-pen" x={17} y={22 + i * 6.5} width={rnd(22, 50)} height={1.8} rx={0.9} />
        ))}
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 77 100" preserveAspectRatio="xMidYMin slice" className="paper-sketch">
      {header}
      {lines(10, 30, 57, 5, 4.6)}
      {lines(10, 58, 57, 4, 4.6)}
      <line className="sk-hair" x1={10} x2={32} y1={90} y2={90} />
      <line className="sk-hair" x1={45} x2={67} y1={90} y2={90} />
    </svg>
  );
}

interface Thumb {
  url: string;
  ratio: number;
}

/** So many at once and no more: a browser has few connections to a server, and whoever opens a document needs one. */
const AT_ONCE = 3;
let running = 0;
const waiting: (() => void)[] = [];

async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (running < AT_ONCE) running++;
  else await new Promise<void>((go) => waiting.push(go)); // (in the place of one that is done)
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

/** pdf.js on a file that nobody can draw without its password, or at all. */
const hopeless = (e: unknown): boolean => ["PasswordException", "InvalidPDFException"].includes((e as Error | null)?.name ?? "");

async function pictureOf(doc: DocumentSummary, data: DataSource): Promise<Uint8Array | null> {
  const there = await data.thumbnail(doc);
  if (there !== undefined) return there;
  const pdf = await data.getDocumentFile(doc.id);
  const { renderThumbnail } = await import("../lib/pdfjs.ts");
  const drawn = await renderThumbnail(pdf, THUMB_WIDTH, WIDEST).then(
    async (blob) => blob && new Uint8Array(await blob.arrayBuffer()),
    (e: unknown) => {
      if (hopeless(e)) return null;
      throw e;
    },
  );
  await data.saveThumbnail(doc, drawn).catch(() => undefined);
  return drawn;
}

function loadThumb(doc: DocumentSummary, data: DataSource): Promise<Thumb | null> {
  const key = pictureName(doc);
  let loading = pending.get(key);
  if (!loading) {
    loading = (async () => {
      const picture = await pictureOf(doc, data).catch(() => null);
      if (!picture) return null;
      // A server sends WebP ("RIFF"), a browser draws JPEG.
      const url = URL.createObjectURL(new Blob([picture as BlobPart], { type: picture[0] === 0x52 ? "image/webp" : "image/jpeg" }));
      const ratio = await new Promise<number>((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : defaultRatio(doc.type));
        img.onerror = () => resolve(defaultRatio(doc.type));
        img.src = url;
      });
      const thumb = { url, ratio };
      cache.set(key, thumb);
      return thumb;
    })().finally(() => pending.delete(key));
    pending.set(key, loading);
  }
  return loading;
}

/**
 * The document's first page as white paper: true aspect ratio, paper shadow, a second sheet
 * peeking behind multi-page documents and a page-count pill. Loaded when it comes near the
 * window: a server sends a small picture, otherwise pdf.js draws it from the file. Until then — or
 * when there is no preview — a sketched page of the right kind stands in. Decorative: titles are next to it.
 */
export function DocThumb({ doc, size = "card", showCount = size === "card" }: { doc: DocumentSummary; size?: "card" | "row" | "mini"; showCount?: boolean }) {
  const { data } = useServices();
  const ref = useRef<HTMLSpanElement>(null);
  const key = pictureName(doc);
  const [thumb, setThumb] = useState(() => cache.get(key) ?? null);

  useEffect(() => {
    const hit = cache.get(key);
    if (hit) {
      setThumb(hit);
      return;
    }
    setThumb(null);
    if (!ref.current) return;
    let cancelled = false;
    const stop = watchNear(ref.current, 400, (near) => {
      if (!near) return;
      stop();
      // (whoever scrolls on doesn't wait for what has gone by)
      void inTurn(async () => (cancelled ? null : loadThumb(doc, data))).then((t) => {
        if (!cancelled && t) setThumb(t);
      });
    });
    return () => {
      cancelled = true;
      stop();
    };
  }, [key, doc, data]);

  const ratio = clampRatio(thumb?.ratio ?? defaultRatio(doc.type));
  const multi = doc.pages > 1 && size !== "row";
  return (
    <span ref={ref} className={`doc-thumb doc-thumb--${size}`} style={{ "--ar": ratio } as CSSProperties} aria-hidden="true">
      <span className={`doc-thumb__stack${multi ? " doc-thumb__stack--multi" : ""}`}>
        {multi ? <span className="doc-thumb__sheet" /> : null}
        <span className={`doc-thumb__paper${thumb ? " doc-thumb__paper--ready" : ""}`}>
          {thumb ? <img src={thumb.url} alt="" draggable={false} /> : <PaperSketch doc={doc} />}
        </span>
        {multi && showCount ? (
          <span className="doc-thumb__count">
            <Icon name="pages" size={12} strokeWidth={2} />
            {doc.pages}
          </span>
        ) : null}
      </span>
    </span>
  );
}
