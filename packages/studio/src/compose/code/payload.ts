/** What a QR code has to say so that phones do the right thing with it. */
import { moment, two, type When } from "../kit/date.ts";
import type { QrData } from "../types.ts";

/** `\ ; , : "` have a meaning in WIFI:. */
const wifi = (s: string): string => s.replace(/[\\;,:"]/g, "\\$&");
/** vCard and iCalendar text. */
const card = (s: string): string => s.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/[;,]/g, "\\$&");
const phoneNumber = (s: string): string => s.replace(/[^\d+*#,;]/g, "");

function stamp(when: When, allDay: boolean): string {
  if (allDay) {
    const m = moment(when);
    return m ? `${m.year}${two(m.month)}${two(m.day)}` : "";
  }
  const m = moment(when);
  if (!m) return "";
  const local = typeof when === "string" && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(when.trim());
  // Text without a zone means "the clock on the wall": leave it floating.
  if (local) return `${m.year}${two(m.month)}${two(m.day)}T${two(m.hour)}${two(m.minute)}00`;
  const d = when instanceof Date ? when : new Date(when);
  return d.toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
}

export function qrText(data: QrData): string {
  switch (data.type) {
    case "text":
      return data.text;
    case "url": {
      const u = data.url.trim();
      return /^[a-z][a-z0-9+.-]*:/i.test(u) ? u : `https://${u}`;
    }
    case "wifi": {
      const type = data.security ?? (data.password ? "WPA" : "nopass");
      return `WIFI:T:${type};S:${wifi(data.ssid)};${type !== "nopass" && data.password ? `P:${wifi(data.password)};` : ""}${data.hidden ? "H:true;" : ""};`;
    }
    case "contact": {
      const lines = ["BEGIN:VCARD", "VERSION:3.0", `N:${card(data.familyName ?? (data.givenName ? "" : data.name))};${card(data.givenName ?? "")};;;`, `FN:${card(data.name)}`];
      if (data.company) lines.push(`ORG:${card(data.company)}`);
      if (data.title) lines.push(`TITLE:${card(data.title)}`);
      if (data.phone) lines.push(`TEL;TYPE=CELL:${phoneNumber(data.phone)}`);
      if (data.email) lines.push(`EMAIL:${data.email.trim()}`);
      if (data.address) lines.push(`ADR;TYPE=WORK:;;${card(data.address)};;;;`);
      if (data.url) lines.push(`URL:${data.url.trim()}`);
      if (data.note) lines.push(`NOTE:${card(data.note)}`);
      return [...lines, "END:VCARD"].join("\n");
    }
    case "email": {
      const q = [data.subject ? `subject=${encodeURIComponent(data.subject)}` : "", data.body ? `body=${encodeURIComponent(data.body)}` : ""].filter(Boolean).join("&");
      return `mailto:${data.to.trim()}${q ? `?${q}` : ""}`;
    }
    case "phone":
      return `tel:${phoneNumber(data.phone)}`;
    case "sms":
      return `SMSTO:${phoneNumber(data.phone)}:${data.text ?? ""}`;
    case "event": {
      const day = data.allDay ? ";VALUE=DATE" : "";
      const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", `SUMMARY:${card(data.title)}`, `DTSTART${day}:${stamp(data.start, data.allDay === true)}`];
      if (data.end) lines.push(`DTEND${day}:${stamp(data.end, data.allDay === true)}`);
      if (data.place) lines.push(`LOCATION:${card(data.place)}`);
      if (data.note) lines.push(`DESCRIPTION:${card(data.note)}`);
      return [...lines, "END:VEVENT", "END:VCALENDAR"].join("\n");
    }
    case "location":
      return `geo:${data.lat},${data.lon}${data.label ? `?q=${data.lat},${data.lon}(${encodeURIComponent(data.label)})` : ""}`;
  }
}
