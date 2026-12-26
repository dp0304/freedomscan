import type { AppDeps } from "../context.ts";
import type { DocumentRow } from "../db/rows.ts";
import { errorFields } from "../util/logger.ts";
import { getRow, getVersion } from "./documents.ts";

/**
 * The first page of each document as a small picture, for the lists: whoever looks through forty documents doesn't
 * have to load forty PDFs. Drawn when somebody first asks (or by the job, whichever comes first), kept beside the
 * files, drawn again when the document has other pages. They don't count as used space.
 */

export const pictureKey = (documentId: string): string => `pic/${documentId}`;

const underway = new Map<string, Promise<Uint8Array | null>>();

/** Null: this server can't draw it (see `firstPicture`). That is remembered, too. */
export async function pictureOf(deps: AppDeps, row: DocumentRow): Promise<Uint8Array | null> {
  const known = deps.db.get<{ pages_version: number | null; drawn: number }>("SELECT pages_version, drawn FROM document_pictures WHERE document_id = ?", row.id);
  if (known && known.pages_version === row.pages_version) {
    const picture = known.drawn ? await deps.blobs.get(pictureKey(row.id)) : null;
    if (picture || !known.drawn) return picture;
  }
  const already = underway.get(row.id);
  if (already) return already;
  const drawing = draw(deps, row.id).finally(() => underway.delete(row.id));
  underway.set(row.id, drawing);
  return drawing;
}

async function draw(deps: AppDeps, id: string): Promise<Uint8Array | null> {
  const row = getRow(deps, id);
  const version = row && getVersion(deps, id, row.current_version);
  if (!row || !version) return null;
  const pdf = await deps.blobs.get(version.blob_key).catch((err: unknown) => {
    deps.log.error("a stored file can't be read", errorFields(err));
    return null;
  });
  const picture = pdf && (await deps.libs.pdf.firstPicture(pdf));
  // Its row is there before the picture is: whatever happens in between, `dropLostPictures` finds it.
  deps.db.run("INSERT INTO document_pictures (document_id) VALUES (?) ON CONFLICT(document_id) DO NOTHING", id);
  if (picture) await deps.blobs.put(pictureKey(id), picture);
  else await deps.blobs.delete(pictureKey(id));
  const { changes } = deps.db.run("UPDATE document_pictures SET pages_version = ?, drawn = ? WHERE document_id = ?", row.pages_version, !!picture, id);
  if (changes && getRow(deps, id)) return picture;
  // Deleted for good while it was being drawn.
  await dropPicture(deps, id);
  return null;
}

export async function dropPicture(deps: AppDeps, documentId: string): Promise<void> {
  await deps.blobs.delete(pictureKey(documentId));
  deps.db.run("DELETE FROM document_pictures WHERE document_id = ?", documentId);
}

/** Of documents that are gone: the server was stopped between deleting a document and deleting its picture. */
export async function dropLostPictures(deps: AppDeps): Promise<number> {
  const lost = deps.db.all<{ id: string }>("SELECT document_id AS id FROM document_pictures p WHERE NOT EXISTS (SELECT 1 FROM documents d WHERE d.id = p.document_id) LIMIT 500");
  for (const { id } of lost) await dropPicture(deps, id);
  return lost.length;
}

/** Those that nobody has asked for yet, the newest documents first, so that they are there when somebody does. */
export async function drawPictures(deps: AppDeps, budgetMs = 15_000): Promise<number> {
  const until = Date.now() + budgetMs;
  let drawn = 0;
  while (Date.now() < until) {
    const next = deps.db.get<DocumentRow>(
      `SELECT d.* FROM documents d LEFT JOIN document_pictures p ON p.document_id = d.id
       WHERE d.trashed_at IS NULL AND p.pages_version IS NOT d.pages_version ORDER BY d.captured_at DESC LIMIT 1`,
    );
    if (!next) break;
    await pictureOf(deps, next);
    drawn++;
  }
  return drawn;
}
