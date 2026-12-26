import { fillFromCard, type FilledBlank } from "@freedomscan/core";
import { areasOf, listed, say, type ProposalPayload } from "@freedomscan/mcp";
import type { FormField } from "@freedomscan/pdf";
import { isPdfError } from "@freedomscan/pdf/errors";
import { Locale, ProfileValueKey, type DocumentMeta, type EditAction, type FillFormInput, type PaperSize, type ProfileCard, type Proposal, type VersionAuthor } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import type { DocumentRow } from "../db/rows.ts";
import { fail } from "../http/errors.ts";
import { t } from "../i18n/messages.ts";
import { newId } from "../util/ids.ts";
import { iso } from "../util/time.ts";
import { dayFor } from "./days.ts";
import { addVersion, createDocumentFromPdf, currentMeta, documentText, readVersionBytes, requireDocument, type TextPage } from "./documents.ts";
import type { Scope } from "./folders.ts";
import { listProfileCards } from "./personal.ts";
import { findTargets, stillThere, withoutTexts, type FindOptions, type Found } from "./redaction.ts";

/**
 * What an AI connection may do to the pages of a document (§8.18.5): black something out, put the pages in
 * another order, add a page of text, fill in a form. The result is a new version or a new document; what was
 * there stays.
 */
type Redact = Extract<EditAction, { kind: "redact" }>;
/** About half a second each, and the person who said yes is waiting. */
const MAX_PAGES = 100;
export const usualPaper = (deps: AppDeps): PaperSize => (deps.config.region === "intl-us" ? "Letter" : "A4");
export type EditResult = { row: DocumentRow; isNew: boolean };

const localeOf = (scope: Scope): Locale => Locale.catch("en").parse(scope.account.locale);

const options = (deps: AppDeps, scope: Scope, meta: DocumentMeta): FindOptions => ({
  region: deps.config.region,
  locale: Locale.catch(localeOf(scope)).parse(meta.language),
  now: deps.clock.now(),
});

async function look(deps: AppDeps, scope: Scope, row: DocumentRow, action: Redact): Promise<{ bytes: Uint8Array; meta: DocumentMeta; found: Found[]; opts: FindOptions }> {
  const { bytes } = await readVersionBytes(deps, row.id, row.current_version);
  const meta = currentMeta(deps, row);
  const opts = options(deps, scope, meta);
  const pages = action.targets?.length ? ((await deps.libs.pdf.extractText(bytes)) ?? []) : [];
  const found = findTargets({ pages, indexed: documentText(deps, row.id), fields: meta.fields, targets: action.targets ?? [] }, opts);
  return { bytes, meta, found, opts };
}

const inOrder = (pages: number[]): number[] => [...new Set(pages)].sort((a, b) => a - b);

/** What stands on every page of a new file. One without a text of its own keeps what the library knew of it, unless something on it was blacked out. */
function textAfter(own: readonly TextPage[], known: readonly TextPage[], touched: ReadonlySet<number> = new Set()): TextPage[] {
  return inOrder([...own, ...known].map((p) => p.page)).map((page) => {
    const mine = own.find((p) => p.page === page)?.text ?? "";
    return { page, text: mine.trim() || touched.has(page) ? mine : (known.find((p) => p.page === page)?.text ?? "") };
  });
}

/** What will be blacked out, for the person who decides. */
export async function describeRedaction(deps: AppDeps, scope: Scope, id: string, action: Redact): Promise<Proposal["diff"]> {
  const { row } = requireDocument(deps, scope, id, "write");
  const { found } = await look(deps, scope, row, action);
  const locale = localeOf(scope);
  const pages = (list: number[]): string => listed(locale, inOrder(list));
  const label = say(locale, "redact");
  const rows: Proposal["diff"] = found.map((f) => {
    const n = new Set(f.regions.map((r) => `${r.page}:${r.box.map((v) => v.toFixed(2)).join()}`)).size;
    const said = say(locale, n === 0 ? "placeNone" : n === 1 ? "placeOnce" : "placeMany", { what: f.target, n, pages: pages(f.regions.map((r) => r.page)) });
    return { label, before: null, after: f.unplaced.length ? say(locale, "placeByHand", { found: said, pages: pages(f.unplaced) }) : said };
  });
  for (const after of areasOf(locale, action.regions ?? [])) rows.push({ label, before: null, after });
  rows.push({ label: say(locale, "saveAs"), before: null, after: say(locale, action.saveAsNewDocument ? "newCopy" : "newVersion") });
  return rows;
}

/** The pages without it. Fails unless all of it could be found and all of it is gone afterwards. */
async function blackOut(deps: AppDeps, scope: Scope, id: string, action: Redact) {
  const { row, folder } = requireDocument(deps, scope, id, "write");
  const { bytes, meta, found, opts } = await look(deps, scope, row, action);
  const missing = found.filter((f) => f.exact && !f.regions.length && !f.unplaced.length).map((f) => f.target);
  if (missing.length) throw fail.validation(`Nothing on the pages says ${missing.map((x) => `“${x}”`).join(", ")}, so nothing was blacked out.`, { notFound: missing });
  const unplaced = found.flatMap((f) => f.unplaced);
  if (unplaced.length) {
    throw fail.validation(`Some of it is on page ${inOrder(unplaced).join(", ")}, where the file does not say where the words stand. Black it out in the app instead.`, { pages: [...new Set(unplaced)] });
  }
  const regions = [...(action.regions ?? []), ...found.flatMap((f) => f.regions)];
  if (!regions.length) throw fail.validation("Nothing to black out was found on the pages.");
  const touched = new Set(regions.map((r) => r.page));
  if (touched.size > MAX_PAGES) throw fail.validation(`This would change ${touched.size} pages; the server blacks out at most ${MAX_PAGES} at a time. Use the app for this document.`);

  const texts = [...new Set(found.flatMap((f) => f.texts))];
  const out = await deps.libs.pdf.redact(bytes, regions).catch((err: unknown) => {
    if (isPdfError(err, "unsupported_image")) throw fail.validation("One of these pages has a picture on it that the server can't draw, so nothing was blacked out. Use the app for this document.");
    throw err;
  });
  const own = (await deps.libs.pdf.extractText(out)) ?? [];
  if (stillThere(own, texts, opts).length) throw fail.internal("Not everything could be blacked out, so nothing was saved.");
  return { row, folder, meta, opts, touched, texts, out, own };
}

export async function redactDocument(deps: AppDeps, scope: Scope, id: string, action: Redact, author: VersionAuthor): Promise<EditResult> {
  const { row, folder, meta, opts, touched, texts, out, own } = await blackOut(deps, scope, id, action);
  const text = textAfter(own, documentText(deps, row.id), touched);

  const clean = (await deps.libs.pdf.readDocumentMeta(out)) ?? { ...meta, fields: [] };
  if (!action.saveAsNewDocument) {
    const { title } = meta;
    const next = await addVersion(deps, scope, id, { bytes: out, text, metaOverride: { ...withoutTexts(clean, texts, opts), title }, reason: t(localeOf(scope), "version.ai.redacted") }, author);
    return { row: next, isNew: false };
  }
  const now = deps.clock.now();
  const { reminders: _reminders, source: _source, ...rest } = withoutTexts(clean, texts, opts);
  const locale = localeOf(scope);
  const copy: DocumentMeta = {
    ...rest,
    id: newId(now.getTime()),
    title: t(locale, "doc.redacted", { title: rest.title || deps.libs.i18n.docTypeLabel(rest.type, locale) }).slice(0, 300),
    source: { kind: "ai", ...(author.aiClientId ? { aiClientId: author.aiClientId } : {}) },
    reminders: [],
    version: { number: 1, author, createdAt: iso(now), reason: t(locale, "version.redacted") },
  };
  const made = await createDocumentFromPdf(deps, scope, { bytes: out, metaOverride: copy, text, folderRow: folder.row, applyRules: false, reminders: false, author });
  return { row: made, isNew: true };
}

/** `order[i]`: the page (1-based) that comes to place i + 1. What is known about pages moves along. */
export async function reorderDocument(deps: AppDeps, scope: Scope, id: string, order: number[], author: VersionAuthor): Promise<EditResult> {
  const { row } = requireDocument(deps, scope, id, "write");
  const { bytes } = await readVersionBytes(deps, row.id, row.current_version);
  const meta = currentMeta(deps, row);
  const out = await deps.libs.pdf.reorderPages(bytes, order);
  const place = new Map(order.map((page, i) => [page, i + 1]));
  const text = documentText(deps, row.id).map((p) => ({ page: place.get(p.page) ?? p.page, text: p.text })).sort((a, b) => a.page - b.page);
  const next: DocumentMeta = {
    ...meta,
    fields: meta.fields.map((f) => (f.page ? { ...f, page: place.get(f.page) ?? f.page } : f)),
    ...(meta.pageInfo ? { pageInfo: meta.pageInfo.map((p) => ({ ...p, index: place.get(p.index) ?? p.index })).sort((a, b) => a.index - b.index) } : {}),
  };
  const made = await addVersion(deps, scope, id, { bytes: out, text, metaOverride: next, reason: t(localeOf(scope), "version.ai.order") }, author);
  deps.db.tx(() => {
    const cut = deps.db.all<{ id: string; page: number }>("SELECT id, page FROM mistakes WHERE document_id = ?", id);
    for (const m of cut) deps.db.run("UPDATE mistakes SET page = ? WHERE id = ?", place.get(m.page) ?? m.page, m.id);
  });
  return { row: made, isNew: false };
}

async function withTextPage(deps: AppDeps, scope: Scope, id: string, text: string) {
  const { row } = requireDocument(deps, scope, id, "write");
  const { bytes } = await readVersionBytes(deps, row.id, row.current_version);
  const meta = currentMeta(deps, row);
  const more = await deps.libs.pdf.textToPdf({ title: "", markdown: text, paper: await deps.libs.pdf.paperOf(bytes, usualPaper(deps)), pageNumbers: false, ...(meta.language ? { language: meta.language } : {}) });
  return { row, meta, more, before: (await deps.libs.pdf.pageCount(bytes)) ?? row.pages, out: await deps.libs.pdf.appendPages(bytes, more) };
}

/** Text or Markdown on a page of its own behind the last one, on paper of the same size. */
export async function appendTextPage(deps: AppDeps, scope: Scope, id: string, text: string, author: VersionAuthor): Promise<EditResult> {
  const { row, meta, more, before, out } = await withTextPage(deps, scope, id, text);
  const added = ((await deps.libs.pdf.extractText(more)) ?? []).map((p) => ({ page: before + p.page, text: p.text }));
  const made = await addVersion(deps, scope, id, { bytes: out, text: [...documentText(deps, row.id), ...added], metaOverride: meta, reason: t(localeOf(scope), "version.ai.page") }, author);
  return { row: made, isNew: false };
}

// Forms (§8.14, §8.18.4) -------------------------------------------------------------------------

const plain = (s: string): string => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const called = (f: FormField): string => f.label?.trim() || f.name;

interface Filling {
  row: DocumentRow;
  meta: DocumentMeta;
  out: Uint8Array;
  /** Names of the blanks, as the form calls them. */
  filled: string[];
  /** Filled, but worth a look: the form left open whose value it wants, or how to write it. */
  unsure: string[];
  /** Nothing on the card fits. */
  empty: string[];
}

/**
 * The form filled in from a card, by the same rules as in the apps. What the AI adds goes to the blank it names
 * (as the form calls it, or by its name in the file), or takes the place of a value of the card.
 */
async function fillIn(deps: AppDeps, scope: Scope, input: FillFormInput): Promise<Filling> {
  const { row } = requireDocument(deps, scope, input.documentId, "write");
  const { bytes } = await readVersionBytes(deps, row.id, row.current_version);
  const fields = (await deps.libs.pdf.listFormFields(bytes)).filter((f) => !f.readOnly && f.kind !== "button" && f.kind !== "signature");
  if (!fields.length) throw fail.validation("This document has no fields to fill in: it is a scan or a flat PDF. The Freedomscan app finds the blanks on such a page itself; ask the user to open it there and choose “Fill in form”.");
  const found = listProfileCards(deps, scope.account.id).find((c) => c.id === input.profileCardId);
  if (!found) throw fail.notFound("Profile card");

  const card: ProfileCard = { ...found, values: [...found.values] };
  const values: Record<string, string | boolean> = {};
  const unknown: string[] = [];
  for (const [name, value] of Object.entries(input.overrides ?? {})) {
    const same = fields.filter((f) => f.name === name);
    const like = same.length ? same : fields.filter((f) => plain(called(f)) === plain(name) || plain(f.name) === plain(name));
    const key = ProfileValueKey.safeParse(name);
    if (like.length === 1) values[like[0]!.name] = value;
    else if (key.success) card.values = [...card.values.filter((v) => v.key !== key.data), { key: key.data, value, sensitive: false, confirmedAt: iso(deps.clock.now()) }];
    else unknown.push(name);
  }
  if (unknown.length) {
    throw fail.validation(`This form has no blank called ${unknown.map((x) => `“${x}”`).join(", ")}. Its blanks: ${fields.slice(0, 60).map((f) => `“${called(f)}”`).join(", ")}.`, { unknown });
  }

  const read: FilledBlank[] = fillFromCard(fields, card, { region: deps.config.region, locale: localeOf(scope), today: dayFor(deps, scope.account.id) });
  const [filled, unsure, empty]: string[][] = [[], [], []];
  fields.forEach((f, i) => {
    const r = read[i]!;
    const own = values[f.name] !== undefined;
    if (!own && r.value !== null) values[f.name] = r.value;
    if (own || r.value !== null) filled!.push(called(f));
    else if ((f.value === undefined || f.value === "") && f.kind !== "checkbox" && f.kind !== "radio") empty!.push(called(f));
    if (!own && r.value !== null && !r.sure) unsure!.push(called(f));
  });
  if (!filled!.length) throw fail.validation("Nothing on this profile card fits a blank of this form, so nothing was filled in.", { empty });
  const out = await deps.libs.pdf.fillForm(bytes, values);
  return { row, meta: currentMeta(deps, row), out, filled: filled!, unsure: unsure!, empty: empty! };
}

const NAMED = 40;

/** What will be filled in, by name: the values stay on the card, the page itself shows them (`previewProposal`). */
export async function describeFilling(deps: AppDeps, scope: Scope, input: FillFormInput): Promise<{ diff: Proposal["diff"]; empty: string[] }> {
  const { filled, unsure, empty } = await fillIn(deps, scope, input);
  const locale = localeOf(scope);
  const row = (key: "filled" | "check" | "empty", list: string[]) => {
    const names = listed(locale, list.slice(0, NAMED));
    return { label: say(locale, key), before: null, after: list.length > NAMED ? say(locale, "more", { names, n: list.length - NAMED }) : names };
  };
  const diff: Proposal["diff"] = [row("filled", filled)];
  if (unsure.length) diff.push(row("check", unsure));
  if (empty.length) diff.push(row("empty", empty));
  return { diff, empty };
}

export async function fillFormDocument(deps: AppDeps, scope: Scope, input: FillFormInput, author: VersionAuthor): Promise<EditResult> {
  const { row, meta, out } = await fillIn(deps, scope, input);
  // The answers are found by the search, too.
  const text = textAfter((await deps.libs.pdf.extractText(out)) ?? [], documentText(deps, row.id));
  // What is on the card is on the page now: an AI that may read this folder must not read it there.
  const made = await addVersion(deps, scope, row.id, { bytes: out, text, metaOverride: { ...meta, sensitivity: "sensitive" }, reason: t(localeOf(scope), "version.ai.form") }, author);
  return { row: made, isNew: false };
}

// Before the user decides ------------------------------------------------------------------------

/** The pages as they would be after a yes, for the person who decides. null: this request changes no pages. */
export async function previewProposal(deps: AppDeps, scope: Scope, payload: ProposalPayload): Promise<Uint8Array | null> {
  if (payload.tool === "fill_form") return (await fillIn(deps, scope, payload.input)).out;
  if (payload.tool !== "edit") return null;
  const { documentId, action } = payload;
  if (action.kind === "redact") return (await blackOut(deps, scope, documentId, action)).out;
  if (action.kind === "append_text_page") return (await withTextPage(deps, scope, documentId, action.text)).out;
  if (action.kind !== "reorder_pages") return null;
  const { row } = requireDocument(deps, scope, documentId, "read");
  return deps.libs.pdf.reorderPages((await readVersionBytes(deps, row.id, row.current_version)).bytes, action.order);
}
