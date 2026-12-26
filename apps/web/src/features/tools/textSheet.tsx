/** What was read, as a text to read: titles, paragraphs and tables as they stand on the paper, and the sentence that is being said. */
import { type CSSProperties, type KeyboardEvent, memo, useEffect, useRef } from "react";
import { cx } from "@freedomscan/ui";
import type { DocBlock, OcrDocument, TableBlock } from "@freedomscan/ocr";
import { useI18n } from "../../i18n/index.tsx";
import type { Sentence } from "../document/aloud/sentences.ts";
import "./textSheet.css";

type Part = Sentence["part"];

/** Blank paper has no sheet. */
export const hasWords = (b: DocBlock): boolean => (b.type === "table" ? b.cells.some((c) => c.text.trim()) : Boolean(b.text.trim()));

const alignOf = (align: string): CSSProperties | undefined => (align === "center" ? { textAlign: "center" } : align === "right" ? { textAlign: "end" } : undefined);

/** Roughly how wide it is, in ems. */
const wide = (text: string): number => Array.from(text).reduce((n, c) => n + (c > "\u2e7f" ? 1 : /[\s.,:;·•()[\]|]/.test(c) ? 0.32 : 0.6), 0);
/** The second line of an item begins below its first word, not below its number. */
function hang(text: string, marker = ""): CSSProperties {
  const by = `${Math.min(4, wide(text.slice(0, marker.length + (text[marker.length] === " " ? 1 : 0)))).toFixed(2)}em`;
  return { paddingInlineStart: by, textIndent: `-${by}` };
}

const Block = memo(function Block({ block, now }: { block: DocBlock; now: Part | null }) {
  if (block.type === "table") return <SheetTable table={block} row={now && "row" in now ? now.row : null} />;
  // Words in a picture or a stamp, and what stands on every page, are there without being in the way.
  const role = block.type === "text" ? block.role : "caption";
  const Tag = role === "title" ? "h2" : role === "heading" ? "h3" : "p";
  const { text } = block;
  return (
    <Tag
      className={role === "list" ? "text-sheet__list" : Tag === "p" && role !== "paragraph" ? "text-sheet__small" : undefined}
      dir="auto"
      style={block.type !== "text" ? undefined : role === "list" ? hang(text, block.marker) : alignOf(block.align)}
    >
      {now && "start" in now ? (
        <>
          {text.slice(0, now.start)}
          <mark className="text-sheet__now">{text.slice(now.start, now.end)}</mark>
          {text.slice(now.end)}
        </>
      ) : (
        text
      )}
    </Tag>
  );
});

/** A number stays in one piece, and words get room for six signs before they wrap; a table that is wider then is moved with the finger. */
function roomFor(text: string): CSSProperties {
  if (/^[\p{N}\p{P}\p{S}\p{Z}]*$/u.test(text)) return { whiteSpace: "nowrap" };
  return { minWidth: `${Math.min(6, Math.ceil(Math.max(...text.split("\n").map(wide))))}em` };
}

/** A table as it stands on the paper. `row`: the one that is being said; `most`: rows that are shown. */
export function SheetTable({ table, row = null, most = Infinity }: { table: TableBlock; row?: number | null; most?: number }) {
  return (
    <div className="sheet-table">
      <table>
        <tbody>
          {Array.from({ length: Math.min(most, table.rows) }, (_, r) => (
            <tr key={r} className={cx(r === row && "text-sheet__now")}>
              {table.cells
                .filter((c) => c.row === r)
                .sort((a, b) => a.column - b.column)
                .map((c) => {
                  const Cell = r < table.headerRows ? "th" : "td";
                  return (
                    <Cell key={c.column} dir="auto" rowSpan={c.rowSpan} colSpan={c.columnSpan} style={{ ...alignOf(c.align), ...(c.columnSpan === 1 ? roomFor(c.text) : null) }}>
                      {c.text}
                    </Cell>
                  );
                })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The player lies over the lowest part of the window. */
const FOOT = 140;
const inSight = (el: Element, whole: boolean): boolean => {
  const { top, bottom } = el.getBoundingClientRect();
  return whole ? top >= 64 && bottom <= innerHeight - FOOT : bottom > 0 && top < innerHeight;
};

/** `now`: the sentence that is being said. */
export function TextSheet({ doc, now, label }: { doc: OcrDocument; now: Sentence | null; label: string }) {
  const { t } = useI18n();
  const root = useRef<HTMLElement>(null);
  const said = useRef<Element | null>(null);
  const part = now?.part ?? null;
  // The text goes along with the voice, but fetches nobody back who has scrolled to another place.
  useEffect(() => {
    const at = root.current?.querySelector(".text-sheet__now");
    const before = said.current;
    said.current = at?.closest("p, h2, h3, tr") ?? null;
    if (at && (!before || inSight(before, false)) && !inSight(at, true)) at.scrollIntoView?.({ block: "center", behavior: "smooth" });
  }, [part]);
  /** Everything means the text, not the whole window. */
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key.toLowerCase() !== "a" || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
    e.preventDefault();
    getSelection()?.selectAllChildren(e.currentTarget);
  };
  const pages = doc.pages.map((p) => ({ page: p.page, blocks: p.blocks.filter(hasWords) })).filter((p) => p.blocks.length);
  return (
    <article ref={root} className="text-sheet" aria-label={label} tabIndex={0} onKeyDown={onKeyDown}>
      {pages.map(({ page, blocks }) => (
        <section key={page} className="text-sheet__page">
          {doc.pages.length > 1 ? <p className="text-sheet__number">{t("search.page", { page })}</p> : null}
          {blocks.map((b) => (
            <Block key={b.id} block={b} now={part?.block === b.id ? part : null} />
          ))}
        </section>
      ))}
    </article>
  );
}
