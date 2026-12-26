import type { FilingRule, Folder, ProfileCard } from "@freedomscan/schema";
import { ApiRequestError, NotAgreedError } from "../lib/errors.ts";
import { safeFileName } from "../lib/download.ts";
import type { LocalDataSource, OwnThings } from "./local-source.ts";
import type { DataSource } from "./types.ts";

/** What a browser can have kept, in the order it goes: the rest refers to the documents. */
export const THINGS = ["documents", "cards", "searches", "packets", "mistakes"] as const;
export type Thing = (typeof THINGS)[number];

/** A PDF is a longer way than a line of text: how much of the whole one of each is. */
const WEIGHT: Record<Thing, number> = { documents: 20, cards: 1, searches: 1, packets: 1, mistakes: 1 };

export interface Step {
  /** The `n`th of this kind is on its way. */
  thing: Thing;
  n: number;
  /** 0 to 1: how much of all is there. */
  part: number;
}

export const howMany = (own: OwnThings): Record<Thing, number> => Object.fromEntries(THINGS.map((thing) => [thing, own[thing].length])) as Record<Thing, number>;

export interface Moved {
  moved: Record<Thing, number>;
  /** Refused by the server, one by one (too large for it …): they stay here. */
  stayed: { thing: Thing; id: string; name: string; error: ApiRequestError | NotAgreedError }[];
}

const pdf = (bytes: Uint8Array) => new Blob([bytes as BlobPart], { type: "application/pdf" });

/** The folder over there that stands for one here: the same kind of folder, or the same name in the same place. Made when there is none. */
function placeIn(to: DataSource, here: Folder[], there: Folder[]): (id: string) => Promise<Folder> {
  const known = new Map<string, Promise<Folder>>();
  const find = async (id: string): Promise<Folder> => {
    const folder = here.find((f) => f.id === id);
    if (!folder) return there.find((f) => f.systemKey === "inbox")!;
    const twin = folder.systemKey ? there.find((f) => f.systemKey === folder.systemKey && !f.readOnly) : undefined;
    if (twin) return twin;
    const parentId = folder.parentId ? (await place(folder.parentId)).id : null;
    const same = there.find((f) => f.parentId === parentId && f.name.toLowerCase() === folder.name.toLowerCase() && !f.readOnly);
    if (same) return same;
    const made = await to.createFolder({ name: folder.name, parentId, sensitive: folder.sensitive });
    there.push(made);
    return made;
  };
  const place = (id: string): Promise<Folder> => {
    let at = known.get(id);
    if (!at) known.set(id, (at = find(id)));
    return at;
  };
  return place;
}

/** This one the server doesn't want, or its owner doesn't want it there. Anything else (it is away, its space is full) would happen to the next one, too. */
const refused = (thing: Thing, e: unknown): e is ApiRequestError | NotAgreedError =>
  e instanceof NotAgreedError ||
  e instanceof ApiRequestError && ([400, 404, 413, 415, 422].includes(e.status) || (thing !== "documents" && [402, 403].includes(e.status)));

/** A search in a folder that has another name there: "資料夾:收據" for somebody whose server calls it Receipts. */
async function searchThere(query: string, here: Folder[], place: (id: string) => Promise<Folder>): Promise<string> {
  const { parseSearchQuery, searchFold } = await import("@freedomscan/core");
  let out = query;
  for (const path of parseSearchQuery(query).folders) {
    const folder = here.find((f) => searchFold(f.path) === searchFold(path));
    const there = folder && (await place(folder.id)).path;
    if (!there || searchFold(there) === searchFold(path)) continue;
    const typed = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`([:=：＝])["“「『]?/?${typed}/?["”」』]?(?=\\s|$)`, "g"), (_, sign: string) => `${sign}"${there}"`);
  }
  return out;
}

const plain = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
/** A card without a name says who it is about only when it is one's own. */
const samePerson = (a: Omit<ProfileCard, "id" | "updatedAt">, b: ProfileCard) => a.relation === b.relation && plain(a.displayName) === plain(b.displayName) && (a.relation === "self" || plain(a.displayName) !== "");

/** Two cards of one person become one: what is only on one of them, and of two values the one that was confirmed later. */
function together(there: ProfileCard, card: Omit<ProfileCard, "id" | "updatedAt">): Partial<Omit<ProfileCard, "id">> {
  const newer = new Map(card.values.map((v) => [v.key, v]));
  const values = there.values.map((v) => {
    const other = newer.get(v.key);
    newer.delete(v.key);
    return other && other.confirmedAt > v.confirmedAt ? other : v;
  });
  return { values: [...values, ...newer.values()], ...(card.sensitiveConsentAt && !there.sensitiveConsentAt ? { sensitiveConsentAt: card.sensitiveConsentAt } : {}) };
}

/**
 * What was kept in this browser goes to the account `where`, with everything that is known about it. Each thing leaves
 * here once the server has all of it: when it stops half-way, nothing is there twice, and the rest goes next time.
 */
export async function moveIn(from: LocalDataSource, to: DataSource, where: string, onProgress: (step: Step) => void = () => {}): Promise<Moved> {
  const own = await from.own(where);
  const here = await from.listFolders();
  const place = placeIn(to, here, await to.listFolders());
  /** A document of this browser → its id there. */
  const gone = await from.gone(where);
  const result: Moved = { moved: { documents: 0, cards: 0, searches: 0, packets: 0, mistakes: 0 }, stayed: [] };
  const all = THINGS.reduce((sum, thing) => sum + WEIGHT[thing] * own[thing].length, 0);
  let done = 0;
  const each = async <T extends { id: string }>(thing: Thing, list: readonly T[], nameOf: (x: T) => string, move: (x: T) => Promise<unknown>) => {
    for (const [i, x] of list.entries()) {
      onProgress({ thing, n: i + 1, part: done / all });
      done += WEIGHT[thing];
      try {
        if ((await move(x)) !== null) result.moved[thing]++;
      } catch (error) {
        if (!refused(thing, error)) throw error;
        result.stayed.push({ thing, id: x.id, name: nameOf(x), error });
      }
    }
  };

  for (const folder of own.folders) await place(folder.id);

  await each("documents", own.documents, (d) => d.title, async ({ id }) => {
    const [doc, text] = await Promise.all([from.getDocument(id), from.getDocumentText(id)]);
    const [first, ...later] = doc.versions;
    const made = await to.createDocument({
      file: pdf(await from.getDocumentFile(id, first!.number)),
      fileName: safeFileName(doc.title),
      title: doc.title,
      type: doc.type,
      folderId: (await place(doc.folderId)).id,
      filed: true,
      pages: doc.pages,
      fields: doc.fields,
      tags: doc.tags,
      documentDate: doc.documentDate,
      capturedAt: doc.capturedAt,
      source: doc.source ?? { kind: "upload" },
      sensitivity: doc.sensitivity,
      needsReview: doc.needsReview,
      ...(doc.typeConfidence !== undefined ? { typeConfidence: doc.typeConfidence } : {}),
      ...(doc.language ? { language: doc.language } : {}),
      ...(first!.label ? { versionLabel: first!.label } : {}),
      versionCreatedAt: first!.createdAt,
      text,
      reminders: doc.reminders,
    });
    try {
      for (const v of later) {
        await to.addVersion(made.id, {
          file: pdf(await from.getDocumentFile(id, v.number)),
          reason: v.reason ?? "",
          createdAt: v.createdAt,
          ...(v.label ? { label: v.label } : {}),
          ...(v.number === doc.versionNumber ? { text } : {}),
        });
      }
    } catch (e) {
      await to.trashDocument(made.id).catch(() => {}); // Half of it is no use there.
      throw e;
    }
    await from.leave(id, { where, id: made.id });
    gone.set(id, made.id);
  });

  const cardsThere = own.cards.length ? await to.listProfileCards() : [];
  await each("cards", own.cards, (c) => c.displayName, async ({ id, updatedAt: _, ...card }) => {
    const values = card.values.map(({ sourceDocumentId, ...v }) => {
      const paper = sourceDocumentId && gone.get(sourceDocumentId);
      return paper ? { ...v, sourceDocumentId: paper } : v;
    });
    const same = cardsThere.find((c) => samePerson(card, c));
    if (same) await to.updateProfileCard(same.id, together(same, { ...card, values }));
    else await to.createProfileCard({ ...card, values });
    await from.deleteProfileCard(id);
  });

  const searchesThere = own.searches.length ? await to.listSmartFolders() : [];
  await each("searches", own.searches, (s) => s.name, async (s) => {
    const query = await searchThere(s.query, here, place);
    if (!searchesThere.some((x) => x.name === s.name && x.query === query)) await to.createSmartFolder({ name: s.name, query });
    await from.deleteSmartFolder(s.id);
  });

  // The server looks for their papers among the documents that it has now.
  await each("packets", [...own.packets].reverse(), (p) => p.title, async (p) => {
    await to.createPacket(p.templateId ? { templateId: p.templateId } : { purpose: p.purpose ?? p.title, title: p.title });
    await from.deletePacket(p.id);
  });

  const mistakesThere = own.mistakes.length ? await to.listMistakes() : [];
  await each("mistakes", own.mistakes, (m) => m.subject, async ({ id, documentId, ...m }) => {
    const paper = gone.get(documentId);
    if (!paper) return null; // It stays with its paper, which the server didn't take.
    const isThere = mistakesThere.some((x) => x.documentId === paper && x.page === m.page && String(x.box) === String(m.box));
    if (!isThere) await to.createMistake({ ...m, documentId: paper });
    await from.deleteMistake(id);
  });
  await rulesIn(from, to, place);
  return result;
}

/** The filing rules go along without a word, behind those of the server. Where it doesn't want them they stay here: they are no papers that somebody would miss. */
async function rulesIn(from: LocalDataSource, to: DataSource, place: (id: string) => Promise<Folder>): Promise<void> {
  const own = await from.listRules();
  if (!own.length) return;
  const said = (r: FilingRule) => JSON.stringify([r.match, r.conditions, r.action]);
  try {
    const rules = await to.listRules();
    const before = rules.length;
    for (const rule of own) {
      const { moveToFolderId, ...action } = rule.action;
      const there = { ...rule, action: { ...action, ...(moveToFolderId ? { moveToFolderId: (await place(moveToFolderId)).id } : {}) } };
      if (!rules.some((r) => said(r) === said(there))) rules.push(there);
    }
    if (rules.length > before) await to.saveRules(rules);
    await from.saveRules([]);
  } catch (e) {
    if (!(e instanceof ApiRequestError)) throw e;
  }
}
