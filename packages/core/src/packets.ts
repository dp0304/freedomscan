/**
 * Packet checklists (§8.13, App. D). anyOfGroup convention (shared with @freedomscan/regions):
 * the value is "group" or "group/option"; requirements sharing a group are alternatives, requirements
 * with the same "group/option" form one option that must be met as a whole ("i9/a" OR "i9/bc").
 */
import type { PacketItem, PacketRequirement, PacketTemplate } from "@freedomscan/schema";
import type { PacketCandidate } from "./types.ts";
import { diffDays, isIsoDate, localIsoDate } from "./util/dates.ts";
import { foldAccents } from "./util/text.ts";

const EXPIRY_KEYS = ["expiryDate", "validUntil", "warrantyExpiry"];
const GENERIC_TYPES = new Set(["other", "form", "certificate"]);
const STOP = new Set([
  "document", "documents", "letter", "list", "copy", "copies", "front", "back", "recent", "previous", "last", "months", "month", "proof",
  "official", "among", "others", "other", "from", "with", "your", "card", "form", "forms", "must", "and", "the", "for", "unexpired", "one",
]);

function dateOf(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.includes("/") ? v.split("/")[1]! : v;
  return isIsoDate(s) ? s : null;
}

function ageDate(doc: PacketCandidate, req: PacketRequirement): string | null {
  if (req.ageField) {
    const f = dateOf(doc.fields.find((x) => x.key === req.ageField)?.value);
    if (f) return f;
  }
  return dateOf(doc.documentDate ?? null);
}

function words(s: string): string[] {
  return foldAccents(s).toLowerCase().split(/[^a-z0-9\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+/).filter((w) => w.length >= 4 && !STOP.has(w));
}

/** Generic types ("other", "form" …) only count when the title/fields mention the requirement. */
function relevant(doc: PacketCandidate, req: PacketRequirement): boolean {
  const generic = GENERIC_TYPES.has(doc.type) || (doc.type === "contract" && req.docTypes.length > 1);
  if (!generic) return true;
  const hay = foldAccents([doc.title, ...doc.fields.map((f) => (typeof f.value === "string" ? f.value : ""))].join(" ")).toLowerCase();
  const keys = new Set([...words(req.label), ...words(req.id.replace(/_/g, " ")), ...words(req.notes ?? "")]);
  for (const k of keys) if (hay.includes(k)) return true;
  return false;
}

interface Evaluation {
  item: PacketItem;
  met: boolean;
  used: string[];
}

function evaluate(req: PacketRequirement, docs: PacketCandidate[], today: string, used: Set<string>): Evaluation {
  const min = Math.max(1, req.minCount ?? 1);
  const max = req.maxCount ?? Number.POSITIVE_INFINITY;
  const candidates = docs.filter((d) => req.docTypes.includes(d.type) && !used.has(d.id) && relevant(d, req));
  const valid: PacketCandidate[] = [];
  const expired: PacketCandidate[] = [];
  const stale: PacketCandidate[] = [];
  let undated = 0;
  for (const d of candidates) {
    const exp = EXPIRY_KEYS.map((k) => dateOf(d.fields.find((f) => f.key === k)?.value)).find((x) => x);
    if (exp && exp < today) {
      expired.push(d);
      continue;
    }
    if (req.maxAgeDays) {
      const a = ageDate(d, req);
      if (a && diffDays(today, a) > req.maxAgeDays) {
        stale.push(d);
        continue;
      }
      if (!a) undated++;
    }
    valid.push(d);
  }
  valid.sort((a, b) => (ageDate(b, req) ?? "").localeCompare(ageDate(a, req) ?? ""));
  const chosen = valid.slice(0, Math.min(max, Math.max(min, valid.length)));
  const ids = chosen.map((d) => d.id);
  const notes: string[] = [];
  if (expired.length) notes.push(`${expired.length} expired`);
  if (stale.length) notes.push(`${stale.length} older than ${req.maxAgeDays} days`);
  if (undated && req.maxAgeDays) notes.push(`${undated} without a date`);
  let status: PacketItem["status"];
  if (chosen.length >= min) status = "found";
  else if (chosen.length > 0) {
    status = "partial";
    notes.unshift(`${chosen.length} of ${min}`);
  } else if (expired.length || stale.length) status = "expired";
  else status = "missing";
  const item: PacketItem = { requirementId: req.id, label: req.label, status, documentIds: status === "expired" ? [...expired, ...stale].map((d) => d.id) : ids };
  if (notes.length) item.detail = notes.join("; ");
  return { item, met: status === "found", used: status === "found" || status === "partial" ? ids : [] };
}

function parseGroup(v: string): { group: string; option?: string } {
  const i = v.indexOf("/");
  return i < 0 ? { group: v } : { group: v.slice(0, i), option: v.slice(i + 1) };
}

/** Mark each requirement found / missing / expired / partial (supports anyOfGroup alternatives). */
export function matchPacket(template: PacketTemplate, docs: PacketCandidate[], opts: { now?: Date } = {}): PacketItem[] {
  const today = localIsoDate(opts.now ?? new Date());
  const reqs = template.requirements ?? [];
  const results = new Map<string, PacketItem>();
  const used = new Set<string>();
  // Required standalone requirements first, then alternative groups, then optional items, so that
  // optional or alternative items don't take documents a required item needs.
  const standalone = (required: boolean) => {
    for (const r of reqs) {
      if (r.anyOfGroup || r.required !== required) continue;
      const e = evaluate(r, docs, today, used);
      e.used.forEach((id) => used.add(id));
      results.set(r.id, e.item);
    }
  };
  standalone(true);
  const groups = new Map<string, Map<string, PacketRequirement[]>>();
  for (const r of reqs) {
    if (!r.anyOfGroup) continue;
    const { group, option } = parseGroup(r.anyOfGroup);
    const options = groups.get(group) ?? new Map<string, PacketRequirement[]>();
    groups.set(group, options);
    const key = option ?? `#${r.id}`;
    options.set(key, [...(options.get(key) ?? []), r]);
  }
  for (const options of groups.values()) {
    // Try each option with a fresh copy of the used set; keep the first complete one.
    const tries = [...options.entries()].map(([key, list]) => {
      const local = new Set(used);
      const evals = list.map((r) => {
        const e = evaluate(r, docs, today, local);
        e.used.forEach((id) => local.add(id));
        return e;
      });
      const complete = evals.every((e, i) => e.met || !list[i]!.required);
      const score = evals.filter((e) => e.met).length;
      return { key, list, evals, complete, score, local };
    });
    const winner = tries.find((t) => t.complete && t.evals.some((e) => e.met)) ?? null;
    if (winner) {
      winner.local.forEach((id) => used.add(id));
      for (const t of tries) {
        t.list.forEach((r, i) => {
          if (t === winner) results.set(r.id, t.evals[i]!.item);
          else results.set(r.id, { requirementId: r.id, label: r.label, status: "found", documentIds: [], detail: `not needed: alternative "${winner.list.map((x) => x.label).join(" + ")}" provided` });
        });
      }
    } else {
      for (const t of tries) {
        t.list.forEach((r, i) => {
          const item = t.evals[i]!.item;
          const others = tries.filter((o) => o !== t).map((o) => o.list.map((x) => x.label).join(" + "));
          if (others.length) item.detail = [item.detail, `or: ${others.join(" / ")}`].filter(Boolean).join("; ");
          results.set(r.id, item);
        });
      }
    }
  }
  standalone(false);
  return reqs.map((r) => results.get(r.id)!).filter(Boolean);
}

/** True when every required item is found (alternatives already resolved by `matchPacket`). */
export function isPacketComplete(template: PacketTemplate, items: PacketItem[]): boolean {
  const byId = new Map(items.map((i) => [i.requirementId, i]));
  return (template.requirements ?? []).every((r) => !r.required || byId.get(r.id)?.status === "found");
}
