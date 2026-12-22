import type { DocumentType, Field, Packet, PacketItem, PacketOutputRecord, PacketTemplate, ShareLink } from "@freedomscan/schema";
import type { AppDeps } from "../context.ts";
import { parseJson, type DocumentRow } from "../db/rows.ts";
import { fail } from "../http/errors.ts";
import { newId } from "../util/ids.ts";
import { iso } from "../util/time.ts";
import { currentMeta, getVersion } from "./documents.ts";
import { deleteTempBlob, putTempBlob, signedTempUrl } from "./files.ts";
import type { Scope } from "./folders.ts";
import { normalizeForSearch } from "./search.ts";
import { createShareLink } from "./sharing.ts";

/** Packets (§8.13): a checklist from a region template matched against the library. */
interface PacketRow {
  id: string;
  account_id: string;
  title: string;
  template_id: string | null;
  purpose: string | null;
  items: string;
  destination_preset_id: string | null;
  outputs: string;
  created_at: string;
  updated_at: string;
}

function toPacket(r: PacketRow): Packet {
  return {
    id: r.id,
    title: r.title,
    templateId: r.template_id,
    ...(r.purpose ? { purpose: r.purpose } : {}),
    items: parseJson<PacketItem[]>(r.items, []),
    ...(r.destination_preset_id ? { destinationPresetId: r.destination_preset_id } : {}),
    outputs: parseJson<PacketOutputRecord[]>(r.outputs, []),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function candidates(deps: AppDeps, scope: Scope): { id: string; type: DocumentType; title: string; documentDate: string | null; fields: Field[] }[] {
  const ids = [...scope.folders.keys()];
  if (!ids.length) return [];
  return deps.db
    .all<DocumentRow>(`SELECT * FROM documents WHERE trashed_at IS NULL AND folder_id IN (${ids.map(() => "?").join(", ")}) LIMIT 20000`, ...ids)
    .map((d) => {
      const meta = currentMeta(deps, d);
      return { id: d.id, type: d.type as DocumentType, title: d.title, documentDate: d.document_date, fields: meta.fields };
    });
}

/** Best template for a free-text purpose ("I want to apply for a UK visa") by word overlap. */
function templateForPurpose(templates: PacketTemplate[], purpose: string): PacketTemplate | undefined {
  const words = new Set(normalizeForSearch(purpose).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1));
  let best: { t: PacketTemplate; score: number } | undefined;
  for (const t of templates) {
    const tw = normalizeForSearch(`${t.title} ${t.description ?? ""} ${t.country}`).split(/[^\p{L}\p{N}]+/u);
    const score = tw.filter((w) => words.has(w)).length;
    if (score > 0 && (!best || score > best.score)) best = { t, score };
  }
  return best?.t;
}

export function listPackets(deps: AppDeps, accountId: string): Packet[] {
  return deps.db.all<PacketRow>("SELECT * FROM packets WHERE account_id = ? ORDER BY updated_at DESC LIMIT 500", accountId).map(toPacket);
}

export function getPacket(deps: AppDeps, accountId: string, id: string): Packet {
  const r = deps.db.get<PacketRow>("SELECT * FROM packets WHERE id = ? AND account_id = ?", id, accountId);
  if (!r) throw fail.notFound("Packet");
  return toPacket(r);
}

/** DELETE /v1/packets/:id — the packet and its export files; documents and share links stay. */
export async function deletePacket(deps: AppDeps, accountId: string, id: string): Promise<void> {
  const r = deps.db.run("DELETE FROM packets WHERE id = ? AND account_id = ?", id, accountId);
  if (!r.changes) throw fail.notFound("Packet");
  const prefix = `tmp/packet/${id}/`.replace(/[\\%_]/g, (ch) => `\\${ch}`);
  for (const t of deps.db.all<{ key: string }>("SELECT key FROM temp_blobs WHERE key LIKE ? ESCAPE '\\'", `${prefix}%`)) await deleteTempBlob(deps, t.key);
}

export function createPacket(deps: AppDeps, scope: Scope, body: { templateId: string } | { purpose: string; title?: string }): Packet {
  let template: PacketTemplate | undefined;
  let purpose: string | null = null;
  let title: string;
  if ("templateId" in body) {
    template = deps.libs.regions.packetTemplate(body.templateId);
    if (!template || template.edition !== deps.policy.edition) throw fail.notFound("Packet template");
    title = template.title;
  } else {
    purpose = body.purpose.trim().slice(0, 500);
    let templates: PacketTemplate[] = [];
    try {
      templates = deps.libs.regions.packetTemplates(deps.policy.edition);
    } catch {
      templates = []; // templates not available yet → an empty checklist the user fills in
    }
    template = templateForPurpose(templates, purpose);
    title = body.title?.trim().slice(0, 200) || template?.title || purpose.slice(0, 80);
  }
  const items = template ? deps.libs.core.matchPacket(template, candidates(deps, scope), deps.clock.now()) : [];
  const now = iso(deps.clock.now());
  const id = newId();
  deps.db.run(
    "INSERT INTO packets (id, account_id, title, template_id, purpose, items, destination_preset_id, outputs, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, '[]', ?, ?)",
    id,
    scope.account.id,
    title,
    template?.id ?? null,
    purpose,
    JSON.stringify(items),
    template?.destinationPresetId ?? null,
    now,
    now,
  );
  return getPacket(deps, scope.account.id, id);
}

export function refreshPacket(deps: AppDeps, scope: Scope, id: string): Packet {
  const p = getPacket(deps, scope.account.id, id);
  if (!p.templateId) return p;
  const template = deps.libs.regions.packetTemplate(p.templateId);
  if (!template) throw fail.gone("This packet's template is no longer available.");
  const items = deps.libs.core.matchPacket(template, candidates(deps, scope), deps.clock.now());
  deps.db.run("UPDATE packets SET items = ?, updated_at = ? WHERE id = ?", JSON.stringify(items), iso(deps.clock.now()), id);
  return getPacket(deps, scope.account.id, id);
}

/** POST /v1/packets/:id/export — share link, ZIP "folder" export, or a destination-preset export. */
export async function exportPacket(
  deps: AppDeps,
  scope: Scope,
  id: string,
  body: { method: "preset_export" | "share_link" | "folder"; recipient?: string; presetId?: string; shareExpiresInDays?: number },
): Promise<{ packet: Packet; downloadUrl?: string; shareLink?: ShareLink; notes: string[] }> {
  const p = getPacket(deps, scope.account.id, id);
  const docIds = [...new Set(p.items.filter((i) => i.status === "found" || i.status === "partial").flatMap((i) => i.documentIds))].filter((d) => {
    const row = deps.db.get<DocumentRow>("SELECT * FROM documents WHERE id = ? AND trashed_at IS NULL", d);
    return !!row && scope.folders.has(row.folder_id);
  });
  if (!docIds.length) throw fail.validation("Nothing in this packet is ready to export yet.");
  const notes: string[] = [];
  const missing = p.items.filter((i) => i.status === "missing" || i.status === "expired");
  if (missing.length) notes.push(`Not included (missing or expired): ${missing.map((i) => i.label).join(", ")}`);
  const versions = docIds.map((d) => ({ documentId: d, versionNumber: deps.db.get<{ current_version: number }>("SELECT current_version FROM documents WHERE id = ?", d)!.current_version }));
  const record: PacketOutputRecord = { at: iso(deps.clock.now()), method: body.method, ...(body.recipient ? { recipient: body.recipient.slice(0, 200) } : {}), documentVersions: versions };
  let downloadUrl: string | undefined;
  let shareLink: ShareLink | undefined;

  if (body.method === "share_link") {
    shareLink = await createShareLink(deps, scope, { documentIds: docIds, expiresInDays: body.shareExpiresInDays ?? deps.policy.share.defaultExpiryDays, allowDownload: true });
    record.shareLinkId = shareLink.id;
  } else {
    const files: { path: string; bytes: Uint8Array }[] = [];
    const taken = new Set<string>();
    for (const v of versions) {
      const row = deps.db.get<DocumentRow>("SELECT * FROM documents WHERE id = ?", v.documentId)!;
      const bytes = await deps.blobs.get(getVersion(deps, v.documentId, v.versionNumber)!.blob_key);
      if (!bytes) continue;
      const label = p.items.find((i) => i.documentIds.includes(v.documentId))?.label ?? row.title;
      const name = deps.libs.core.uniqueFileName(`${deps.libs.core.sanitizeFileName(`${label} - ${row.title}`, 120)}.pdf`, taken);
      taken.add(name);
      files.push({ path: name, bytes });
    }
    let out: { bytes: Uint8Array; name: string; mime: string };
    const preset = body.method === "preset_export" ? deps.libs.regions.destinationPreset(body.presetId ?? p.destinationPresetId ?? "") : undefined;
    if (body.method === "preset_export" && !preset) throw fail.validation("Choose a destination preset for this export.");
    if (preset?.combine === "single_file") {
      out = { bytes: await deps.libs.pdf.mergePdfs(files.map((f) => f.bytes)), name: `${deps.libs.core.sanitizeFileName(p.title, 100)}.pdf`, mime: "application/pdf" };
    } else {
      out = { bytes: await deps.libs.sync.createZip(files), name: `${deps.libs.core.sanitizeFileName(p.title, 100)}.zip`, mime: "application/zip" };
    }
    if (preset?.maxFileBytes && files.some((f) => f.bytes.byteLength > preset.maxFileBytes!)) notes.push(`Some files are larger than ${preset.name} accepts (${preset.maxFileBytes} bytes); compress them before uploading.`);
    if (preset?.maxTotalBytes && out.bytes.byteLength > preset.maxTotalBytes) notes.push(`The export is larger than ${preset.name} accepts in total.`);
    if (preset?.notes) notes.push(preset.notes);
    const key = await putTempBlob(deps, { accountId: scope.account.id, prefix: "packet", key: `tmp/packet/${id}/${newId()}`, bytes: out.bytes, ttlMs: 24 * 3600_000 });
    downloadUrl = signedTempUrl(deps, key, out.name, out.mime).url;
  }
  const outputs = [...p.outputs, record];
  deps.db.run("UPDATE packets SET outputs = ?, updated_at = ? WHERE id = ?", JSON.stringify(outputs), iso(deps.clock.now()), id);
  return { packet: getPacket(deps, scope.account.id, id), ...(downloadUrl ? { downloadUrl } : {}), ...(shareLink ? { shareLink } : {}), notes };
}
