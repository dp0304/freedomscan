/**
 * Changing which pages a document has. pdf-lib's `removePage` and `copyPages` only look at the page
 * list: bookmarks, links, form fields and the structure tree keep pointing at a page that was taken
 * out — and keep its content in the file — and the links of a copied page drag the pages they point
 * to along. Here a page that is not wanted is really gone.
 */
import { PDFArray, PDFDict, PDFHexString, PDFName, PDFNull, PDFNumber, PDFObjectCopier, PDFPage, PDFPageLeaf, PDFRef, PDFString, type PDFDocument, type PDFObject } from "@cantoo/pdf-lib";
import { PdfError } from "../errors.ts";

const N = (s: string) => PDFName.of(s);
/** Attributes a page may take from the nodes above it. */
const INHERITED = ["Resources", "MediaBox", "CropBox", "Rotate"] as const;
/** Guards against damaged files whose trees run in circles. */
const MAX_DEPTH = 64;

function pushDown(page: PDFPage): void {
  for (const key of INHERITED) {
    if (page.node.has(N(key))) continue;
    const v = page.node.getInheritableAttribute(N(key));
    if (v !== undefined) page.node.set(N(key), v);
  }
}

/**
 * Replace the page tree with a flat one in the given order. (pdf-lib's removePage deletes the page
 * object, so remove + insert cannot be used to move pages.) Inherited attributes are pushed down.
 */
export function setPageOrder(doc: PDFDocument, pages: PDFPage[]): void {
  const rootRef = doc.catalog.get(N("Pages"));
  if (!(rootRef instanceof PDFRef)) throw new PdfError("invalid_pdf", "The page tree root is not an indirect object");
  for (const p of pages) pushDown(p);
  const root = doc.catalog.Pages();
  // New pages must not take over what was meant for the old ones.
  for (const key of INHERITED) root.delete(N(key));
  root.set(N("Kids"), doc.context.obj(pages.map((p) => p.ref)));
  root.set(N("Count"), PDFNumber.of(pages.length));
  for (const p of pages) p.node.setParent(rootRef);
  // pdf-lib caches the page list.
  const internals = doc as unknown as { pageCache: { invalidate(): void }; pageCount?: number };
  internals.pageCache.invalidate();
  internals.pageCount = pages.length;
}

/** Bookmarks, links and the open action name a page directly or by a name; this looks both up. */
class Destinations {
  private named: Map<string, PDFObject> | null = null;
  private readonly doc: PDFDocument;

  constructor(doc: PDFDocument) {
    this.doc = doc;
  }

  private names(): Map<string, PDFObject> {
    if (this.named) return this.named;
    const found = (this.named = new Map<string, PDFObject>());
    const ctx = this.doc.context;
    const old = this.doc.catalog.lookup(N("Dests"));
    if (old instanceof PDFDict) for (const [k, v] of old.entries()) found.set(k.decodeText(), v);
    const visit = (node: unknown, depth: number) => {
      if (!(node instanceof PDFDict) || depth > MAX_DEPTH) return;
      const pairs = node.lookup(N("Names"));
      if (pairs instanceof PDFArray) {
        for (let i = 0; i + 1 < pairs.size(); i += 2) {
          const key = pairs.lookup(i);
          if (key instanceof PDFString || key instanceof PDFHexString) found.set(key.decodeText(), pairs.get(i + 1));
        }
      }
      const kids = node.lookup(N("Kids"));
      if (kids instanceof PDFArray) for (let i = 0; i < kids.size(); i++) visit(kids.lookup(i), depth + 1);
    };
    const names = this.doc.catalog.lookup(N("Names"));
    if (names instanceof PDFDict) visit(ctx.lookup(names.get(N("Dests"))), 0);
    return found;
  }

  /** The page a destination leads to; undefined when it leads elsewhere (or nowhere we know). */
  page(dest: PDFObject | undefined, depth = 0): PDFRef | undefined {
    if (!dest || depth > 4) return undefined;
    const d = this.doc.context.lookup(dest);
    if (d instanceof PDFArray) {
      const target = d.get(0);
      return target instanceof PDFRef ? target : undefined;
    }
    if (d instanceof PDFDict) return this.page(d.get(N("D")), depth + 1);
    const name = d instanceof PDFName || d instanceof PDFString || d instanceof PDFHexString ? d.decodeText() : undefined;
    return name === undefined ? undefined : this.page(this.names().get(name), depth + 1);
  }

  /** Target of a bookmark, link or action holder (`Dest`, or `A` with a GoTo). */
  of(holder: PDFDict): PDFRef | undefined {
    if (holder.has(N("Dest"))) return this.page(holder.get(N("Dest")));
    const action = holder.lookup(N("A"));
    return action instanceof PDFDict && action.lookup(N("S")) === N("GoTo") ? this.page(action.get(N("D"))) : undefined;
  }
}

/** Take links that lead nowhere any more off a page. */
function pruneLinks(doc: PDFDocument, page: PDFPageLeaf, dead: (link: PDFDict) => boolean): void {
  const annots = page.lookup(N("Annots"));
  if (!(annots instanceof PDFArray)) return;
  for (let i = annots.size() - 1; i >= 0; i--) {
    const ref = annots.get(i);
    const annot = doc.context.lookup(ref);
    if (!(annot instanceof PDFDict) || annot.lookup(N("Subtype")) !== N("Link") || !dead(annot)) continue;
    annots.remove(i);
    if (ref instanceof PDFRef) doc.context.delete(ref);
  }
}

/** A link of a copied page whose target was not copied. */
function leadsToNothing(link: PDFDict): boolean {
  const action = link.lookup(N("A"));
  const dest = link.lookup(N("Dest")) ?? (action instanceof PDFDict ? action.lookup(N("D")) : undefined);
  return dest instanceof PDFArray && dest.get(0) === PDFNull;
}

/** Remove bookmarks that are `dead`; one that still has living bookmarks below it stays, `emptied`. */
function pruneOutline(doc: PDFDocument, dead: (item: PDFDict) => boolean, emptied: (item: PDFDict) => void): void {
  const ctx = doc.context;
  const root = doc.catalog.lookup(N("Outlines"));
  if (!(root instanceof PDFDict)) return;
  const seen = new Set<PDFRef>();
  /** Returns how many entries show below `parent` when it is open. */
  const walk = (parent: PDFDict, parentRef: PDFObject | undefined, depth: number): number => {
    const keep: PDFRef[] = [];
    let shown = 0;
    let ref = parent.get(N("First"));
    while (ref instanceof PDFRef && !seen.has(ref) && depth < MAX_DEPTH) {
      seen.add(ref);
      const item = ctx.lookup(ref);
      if (!(item instanceof PDFDict)) break;
      const next: PDFObject | undefined = item.get(N("Next"));
      const below = item.has(N("First")) ? walk(item, ref, depth + 1) : 0;
      const over = dead(item);
      if (over && below === 0) ctx.delete(ref);
      else {
        if (over) emptied(item);
        const count = item.lookup(N("Count"));
        const open = count instanceof PDFNumber && count.asNumber() > 0;
        if (below > 0) item.set(N("Count"), PDFNumber.of(open ? below : -below));
        else item.delete(N("Count"));
        keep.push(ref);
        shown += 1 + (open ? below : 0);
      }
      ref = next;
    }
    for (const [i, r] of keep.entries()) {
      const item = ctx.lookup(r, PDFDict);
      if (parentRef) item.set(N("Parent"), parentRef);
      const [prev, next] = [keep[i - 1], keep[i + 1]];
      if (prev) item.set(N("Prev"), prev);
      else item.delete(N("Prev"));
      if (next) item.set(N("Next"), next);
      else item.delete(N("Next"));
    }
    if (keep.length > 0) {
      parent.set(N("First"), keep[0]!);
      parent.set(N("Last"), keep[keep.length - 1]!);
    } else for (const k of ["First", "Last"]) parent.delete(N(k));
    return shown;
  };
  const shown = walk(root, doc.catalog.get(N("Outlines")), 0);
  if (shown > 0) root.set(N("Count"), PDFNumber.of(shown));
  else {
    doc.catalog.delete(N("Outlines"));
    if (doc.catalog.lookup(N("PageMode")) === N("UseOutlines")) doc.catalog.delete(N("PageMode"));
  }
}

/** Remove bookmarks whose titles say what must not be read any more. */
export function dropBookmarks(doc: PDFDocument, secret: (title: string) => boolean): void {
  const title = (item: PDFDict) => {
    const t = item.lookup(N("Title"));
    return t instanceof PDFString || t instanceof PDFHexString ? t.decodeText() : "";
  };
  pruneOutline(doc, (item) => secret(title(item)), (item) => item.set(N("Title"), PDFHexString.fromText("…")));
}

/** Form fields whose boxes were all on removed pages go too: they hold what was filled in. */
function pruneFields(doc: PDFDocument): void {
  const ctx = doc.context;
  const form = doc.catalog.lookup(N("AcroForm"));
  if (!(form instanceof PDFDict)) return;
  // The whole form once more, with everything that was typed on any page.
  form.delete(N("XFA"));
  doc.catalog.delete(N("NeedsRendering"));
  const prune = (list: PDFArray, depth: number) => {
    for (let i = list.size() - 1; i >= 0; i--) {
      const ref = list.get(i);
      const field = ctx.lookup(ref);
      if (field instanceof PDFDict) {
        const kids = field.lookup(N("Kids"));
        if (!(kids instanceof PDFArray) || depth > MAX_DEPTH) continue;
        prune(kids, depth + 1);
        if (kids.size() > 0) continue;
        if (ref instanceof PDFRef) ctx.delete(ref);
      }
      list.remove(i);
    }
  };
  const fields = form.lookup(N("Fields"));
  if (!(fields instanceof PDFArray)) return;
  prune(fields, 0);
  if (fields.size() === 0) doc.catalog.delete(N("AcroForm"));
}

/** Structure elements (tags for screen readers) of removed pages: they can carry alternative text. */
function pruneStructure(doc: PDFDocument, gone: ReadonlySet<PDFRef>): void {
  const ctx = doc.context;
  const root = doc.catalog.lookup(N("StructTreeRoot"));
  if (!(root instanceof PDFDict)) return;
  const seen = new Set<PDFObject>();
  const lives = (kid: PDFObject | undefined, page: PDFObject | undefined, depth: number): boolean => {
    const onPage = (p: PDFObject | undefined) => !(p instanceof PDFRef && gone.has(p));
    if (kid instanceof PDFNumber) return onPage(page);
    const node = ctx.lookup(kid);
    if (node instanceof PDFNumber) return onPage(page);
    if (!(node instanceof PDFDict)) return false;
    if (seen.has(node) || depth > MAX_DEPTH) return true;
    seen.add(node);
    const own = node.get(N("Pg")) ?? page;
    const type = node.lookup(N("Type"));
    if (type === N("MCR") || type === N("OBJR")) return onPage(own);
    const kids = node.get(N("K"));
    const alive = kids === undefined ? onPage(own) : filter(node, own, depth);
    if (!alive && kid instanceof PDFRef) ctx.delete(kid);
    return alive;
  };
  /** Drops the dead children of `node`; false when none are left. */
  const filter = (node: PDFDict, page: PDFObject | undefined, depth: number): boolean => {
    const list = node.lookup(N("K"));
    if (!(list instanceof PDFArray)) return lives(node.get(N("K")), page, depth + 1);
    for (let i = list.size() - 1; i >= 0; i--) if (!lives(list.get(i), page, depth + 1)) list.remove(i);
    return list.size() > 0;
  };
  if (root.has(N("K")) && !filter(root, undefined, 0)) {
    doc.catalog.delete(N("StructTreeRoot"));
    doc.catalog.delete(N("MarkInfo"));
  }
}

/** Take pages (0-based) out of the document, with everything that belongs to them. */
export function dropPages(doc: PDFDocument, drop: ReadonlySet<number>): void {
  if (drop.size === 0) return;
  const ctx = doc.context;
  const pages = doc.getPages();
  const gone = new Set<PDFRef>();
  let widgets = false;
  for (const i of drop) {
    const page = pages[i];
    if (!page) continue;
    gone.add(page.ref);
    const annots = page.node.lookup(N("Annots"));
    if (!(annots instanceof PDFArray)) continue;
    for (let k = 0; k < annots.size(); k++) {
      const ref = annots.get(k);
      const annot = ctx.lookup(ref);
      if (annot instanceof PDFDict && annot.lookup(N("Subtype")) === N("Widget")) widgets = true;
      if (ref instanceof PDFRef) ctx.delete(ref);
    }
  }
  const dests = new Destinations(doc);
  const toGone = (holder: PDFDict) => {
    const target = dests.of(holder);
    return target !== undefined && gone.has(target);
  };
  pruneOutline(doc, toGone, (item) => ["Dest", "A"].forEach((k) => item.delete(N(k))));
  if (widgets) pruneFields(doc);
  pruneStructure(doc, gone);
  const open = doc.catalog.get(N("OpenAction"));
  if (open) {
    const action = ctx.lookup(open);
    const target = action instanceof PDFDict ? dests.page(action.get(N("D"))) : dests.page(open);
    if (target && gone.has(target)) doc.catalog.delete(N("OpenAction"));
  }
  const kept = pages.filter((p) => !gone.has(p.ref));
  for (const p of kept) pruneLinks(doc, p.node, toGone);
  setPageOrder(doc, kept);
  for (const ref of gone) ctx.delete(ref);
}

/** What a file carries beside its pages, and what only its own programs read of a page. */
const EXTRAS = ["AF", "Collection", "PieceInfo", "Threads", "Legal", "Perms", "DSS", "AA", "SpiderInfo", "Requirements", "NeedsRendering", "Metadata"] as const;
const PAGE_EXTRAS = ["AF", "PieceInfo", "LastModified", "Metadata", "AA", "Thumb", "ID"] as const;

/**
 * Leave nothing but the pages, bookmarks and fields: attached files, scripts, what is known about
 * the file and its author, the data behind a form. All of them can say once more what was blackened
 * or left out on the pages. What still points to the pages stays as it is.
 */
export function dropExtras(doc: PDFDocument): void {
  const { catalog, context: ctx } = doc;
  for (const key of EXTRAS) catalog.delete(N(key));
  const names = catalog.lookup(N("Names"));
  if (names instanceof PDFDict) for (const key of names.keys()) if (key !== N("Dests")) names.delete(key);
  const form = catalog.lookup(N("AcroForm"));
  if (form instanceof PDFDict) form.delete(N("XFA"));
  const open = catalog.lookup(N("OpenAction"));
  if (open instanceof PDFDict && open.lookup(N("S")) !== N("GoTo")) catalog.delete(N("OpenAction"));
  const info = ctx.lookup(ctx.trailerInfo.Info);
  if (info instanceof PDFDict) for (const key of info.keys()) info.delete(key);
  for (const { node } of doc.getPages()) {
    for (const key of PAGE_EXTRAS) node.delete(N(key));
    const annots = node.lookup(N("Annots"));
    if (!(annots instanceof PDFArray)) continue;
    for (let i = annots.size() - 1; i >= 0; i--) {
      const annot = annots.lookup(i);
      if (annot instanceof PDFDict && annot.lookup(N("Subtype")) === N("FileAttachment")) annots.remove(i);
    }
  }
}

/**
 * Bring pages of another document in; `setPageOrder` or `addPage` puts them into the page list.
 * Links and form fields that lead to pages which are not copied stay behind.
 */
export function importPages(doc: PDFDocument, src: PDFDocument, indices: readonly number[]): PDFPage[] {
  const all = src.getPages();
  const used = new Set(indices);
  const copier = PDFObjectCopier.for(src.context, doc.context);
  // What the copier has met before is not copied again: name the other pages (and what lies on them)
  // as met, so nothing can bring them along.
  const met = (copier as unknown as { traversedObjects: Map<PDFObject, PDFObject> }).traversedObjects;
  for (const [i, page] of all.entries()) {
    if (used.has(i)) continue;
    met.set(page.ref, PDFNull);
    const annots = page.node.lookup(N("Annots"));
    if (annots instanceof PDFArray) for (const a of annots.asArray()) if (a instanceof PDFRef) met.set(a, PDFNull);
  }
  const copied = new Map<number, PDFPage>();
  return indices.map((i) => {
    const before = copied.get(i);
    if (before) return duplicatePage(doc, before);
    const page = all[i];
    if (!page) throw new PdfError("page_out_of_range", `Page ${i + 1} does not exist (this PDF has ${all.length} pages)`, { page: i + 1, pageCount: all.length });
    // Copying by reference keeps links between the copied pages intact.
    const ref = copier.copy(page.ref);
    const node = doc.context.lookup(ref);
    if (!(ref instanceof PDFRef) || !(node instanceof PDFPageLeaf)) throw new PdfError("invalid_pdf", "A page could not be copied");
    pruneLinks(doc, node, leadsToNothing);
    const mine = PDFPage.of(node, ref, doc);
    copied.set(i, mine);
    return mine;
  });
}

/** The same page once more: pictures and fonts are shared, notes and boxes are copied. */
export function duplicatePage(doc: PDFDocument, page: PDFPage): PDFPage {
  const ctx = doc.context;
  pushDown(page);
  const node = page.node.clone(ctx);
  const ref = ctx.register(node);
  for (const key of ["Parent", "StructParents", "B", "Tabs"]) node.delete(N(key));
  const contents = node.lookup(N("Contents"));
  if (contents instanceof PDFArray) node.set(N("Contents"), contents.clone(ctx));
  const annots = node.lookup(N("Annots"));
  if (annots instanceof PDFArray) {
    const copies: PDFObject[] = [];
    for (let i = 0; i < annots.size(); i++) {
      const annot = annots.lookup(i);
      if (!(annot instanceof PDFDict) || annot.lookup(N("Subtype")) === N("Popup")) continue;
      const copy = annot.clone(ctx);
      for (const key of ["Parent", "Popup", "IRT", "StructParent"]) copy.delete(N(key));
      copy.set(N("P"), ref);
      copies.push(ctx.register(copy));
    }
    node.set(N("Annots"), ctx.obj(copies));
  }
  return PDFPage.of(node, ref, doc);
}
