/** Calendar helpers. Screens show the regional format; stored dates are always YYYY-MM-DD (App. B). */
export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function addDays(d: Date, days: number): Date {
  const out = new Date(d);
  out.setDate(out.getDate() + days);
  return out;
}

export function addMonths(d: Date, months: number): Date {
  const out = new Date(d);
  out.setMonth(out.getMonth() + months);
  return out;
}

export function nowIso(): string {
  return new Date().toISOString();
}

/** "2026-12" month key for grouping (§8.8.1). */
export function monthKey(dateOrIso: string): string {
  return dateOrIso.slice(0, 7);
}
