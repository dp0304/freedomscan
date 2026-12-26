/**
 * Draws strips with eastern digits 32 px high, as the reader cuts them out of a line, with the installed Chrome:
 *
 *   node draw.mjs <samples> <out> <seed> <train|held|all> [look]
 *
 * "held": only the six typefaces that "train" leaves out. Writes <out>.bin (grey, one strip after the other), <out>.json
 * (signs, width, place, text, typeface) and with "look" a picture of the first sixty.
 */
import fs from "node:fs";
import { chromium } from "playwright-core";
const [count, out, seed, which] = [Number(process.argv[2]), process.argv[3], Number(process.argv[4] ?? 1), process.argv[5] ?? "all"];
let s = seed * 7919 + 13;
const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const pick = (l) => l[Math.floor(rnd() * l.length)];
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));

/** What the net tells apart besides digits: 0 is the blank, 1 to 10 are eastern digits by their value, whatever country's they are, 11 to 20 western ones, then these, then any letter. */
const SIGNS = [" ", "/", ",", "٬", ".", ":", "-", "%", "(", ")", "+"];
/** Typefaces of macOS … */
const LOCAL = ["Geeza Pro", "Geeza Pro", "Al Bayan", "Al Nile", "Al Tarikh", "Arial", "Arial", "Arial Unicode MS", "Baghdad", "Beirut", "Courier New", "Damascus", "Damascus", "DecoType Naskh", "Diwan Kufi", "Farah", "KufiStandardGK", "Microsoft Sans Serif", "Mishafi Gold", "Muna", "Nadeem", "Sana", "Tahoma", "Tahoma", "Times New Roman", "Times New Roman", "system-ui", "ui-rounded"];
/** … and open ones from Google Fonts. */
const WEB = ["Vazirmatn", "Vazirmatn", "Vazirmatn", "Amiri", "Amiri", "Cairo", "Tajawal", "Noto Naskh Arabic", "Noto Naskh Arabic", "Noto Kufi Arabic", "Noto Sans Arabic", "Noto Sans Arabic", "Almarai", "Changa", "El Messiri", "Lalezar", "Lateef", "Scheherazade New", "Markazi Text", "Mada", "Harmattan", "Reem Kufi", "Readex Pro", "IBM Plex Sans Arabic", "Rakkas", "Aref Ruqaa", "Gulzar", "Mirza", "Katibeh", "Jomhuria"];
const HELD = new Set(["Geeza Pro", "Arial", "Vazirmatn", "Noto Naskh Arabic", "Times New Roman", "Cairo"]);
const FONTS = [...LOCAL, ...WEB].filter((f) => (which === "all" ? true : which === "held" ? HELD.has(f) : !HELD.has(f)));
const LATIN = ["Arial", "Helvetica", "Times New Roman", "Courier New", "Tahoma", "Verdana", "Georgia", "Menlo"];

const digits = (n, first) => Array.from({ length: n }, (_, i) => (i === 0 && first ? int(1, 9) : rnd() < 0.3 ? 0 : int(0, 9))).join("");
const two = (n) => String(n).padStart(2, "0");
function number() {
  const r = rnd();
  if (r < 0.34) { // money
    const sep = pick([",", ",", "٬", "٬", "،", "", "", " ", "/", "."]);
    let whole = digits(int(1, 9), true);
    if (rnd() < 0.45) whole = whole.slice(0, Math.max(1, whole.length - 3)) + "000";
    whole = whole.replace(/\B(?=(\d{3})+$)/g, sep);
    const dec = rnd() < 0.42 ? pick(["٫", "٫", ".", ","]) + (rnd() < 0.4 ? "00" : digits(pick([2, 2, 2, 1, 3]))) : "";
    return whole + dec;
  }
  if (r < 0.56) { // days
    const y = pick([int(1395, 1412), int(1340, 1400), int(1440, 1460), int(2015, 2035), int(2015, 2035), int(1950, 2014)]);
    const [m, d] = [int(1, 12), int(1, 31)];
    const c = pick(["/", "/", "/", "-", ".", " / "]);
    const [mm, dd] = rnd() < 0.75 ? [two(m), two(d)] : [m, d];
    const yy = rnd() < 0.12 ? two(y % 100) : y;
    return rnd() < 0.5 ? `${yy}${c}${mm}${c}${dd}` : `${dd}${c}${mm}${c}${yy}`;
  }
  if (r < 0.62) return `${two(int(0, 23))}:${two(int(0, 59))}${rnd() < 0.25 ? `:${two(int(0, 59))}` : ""}`;
  if (r < 0.7) return `${rnd() < 0.7 ? "0" : ""}${digits(int(2, 4))}${pick(["-", " ", "-"])}${digits(int(3, 4))}${rnd() < 0.6 ? pick(["-", " "]) + digits(4) : ""}`;
  if (r < 0.8) return digits(int(5, 16), rnd() < 0.5);
  if (r < 0.94) return rnd() < 0.3 ? String(int(1350, 2035)) : digits(int(1, 4), true);
  if (r < 0.96) return pick([`${int(1, 100)}%`, `%${int(1, 100)}`]);
  if (r < 0.98) return `(${digits(int(1, 4), true)})`;
  return `+${digits(int(9, 12), true)}`;
}
const EAST = ["٠١٢٣٤٥٦٧٨٩", "۰۱۲۳۴۵۶۷۸۹"];
const WORDS = [];
for (const l of ["ar", "ar", "fa", "fa"]) {
  const add = (t) => { for (const w of (t ?? "").split(/[\s()]+/)) if (/^[\u0620-\u06d3\u200c]{2,}$/.test(w)) WORDS.push(w); };
  for (let a = 65; a < 91; a++) for (let b = 65; b < 91; b++) { const c = String.fromCharCode(a, b); try { add(new Intl.DisplayNames(l, { type: "region", fallback: "none" }).of(c)); } catch {} try { add(new Intl.DisplayNames(l, { type: "language", fallback: "none" }).of(c.toLowerCase())); } catch {} }
  for (const c of Intl.supportedValuesOf("currency")) add(new Intl.DisplayNames(l, { type: "currency", fallback: "none" }).of(c));
  for (let m = 0; m < 12; m++) for (const month of ["long", "short"]) add(new Intl.DateTimeFormat(l, { weekday: month, day: "numeric", month: "long", year: "numeric" }).format(new Date(2026, m, 3 + m)));
}
console.error(WORDS.length, "words");
const word = () => Array.from({ length: int(2, 9) }, () => pick([..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"])).join("");
/** What is drawn, and what the net should say: numbers of the classes. */
function job() {
  const r = rnd();
  if (r < 0.68) {
    const own = EAST[rnd() < 0.5 ? 0 : 1];
    const t = number();
    const mark = (c) => (c === "%" ? (rnd() < 0.7 ? "٪" : "%") : c);
    return { text: Array.from(t, (c) => (/\d/.test(c) ? own[+c] : mark(c))).join(""), label: t, east: true };
  }
  // Words of the language itself, when the other reader lost them: each is one sign that is no number.
  if (r < 0.78) { const w = Array.from({ length: int(1, 3) }, () => pick(WORDS)); return { text: w.join(" "), label: w.map(() => "?").join(" "), east: true, arabic: true }; }
  if (r < 0.81) { const t = pick(["•", "*", "□", "☐", "☒", "«", "»", "؟", "؛", ".", ":", "-", "...", "…", "ـــ", "✓", "■", "|", "=", "x", "×", "&", "@", "#"]); return { text: t, label: Array.from(t, (c) => (/[.:\-]/.test(c) ? c : "?")).join(""), east: true, arabic: true }; }
  if (r < 0.92) { const t = number().replace(/[٬،]/g, ",").replace(/٫/g, "."); return { text: t, label: t, east: false }; }
  let t = word();
  if (rnd() < 0.4) t = rnd() < 0.5 ? `${t.toUpperCase().slice(0, 3)}${pick(["-", "", " "])}${digits(int(2, 6))}` : `${t} ${word()}`;
  return { text: t, label: t, east: false };
}
const classOf = (c, east) => {
  if (/\d/.test(c)) return (east ? 1 : 11) + Number(c);
  if (c === "،" || c === "٫") c = ",";
  const k = SIGNS.indexOf(c);
  return k >= 0 ? 21 + k : 21 + SIGNS.length;
};
const LETTERS = ["ب", "م", "ر", "د", "ا", "ل", "ه", "ى", "ن", "ع", "ﺎ", "ﻪ", "ﻲ", "ریال", "جنيه", "رقم", "تاریخ", ":"];
const b = await chromium.launch({ channel: "chrome", headless: true });
const p = await b.newPage();
await p.goto("https://fonts.googleapis.com/robots.txt").catch(() => {});
await p.setContent(`<html><head><link rel="stylesheet" href="https://fonts.googleapis.com/css2?${[...new Set(WEB)].map((f) => `family=${f.replace(/ /g, "+")}${["Amiri", "Cairo", "Tajawal", "Vazirmatn", "Noto Naskh Arabic", "Noto Kufi Arabic", "Noto Sans Arabic", "Almarai", "Changa", "El Messiri", "Scheherazade New", "Markazi Text", "Harmattan", "Reem Kufi", "Readex Pro", "IBM Plex Sans Arabic", "Aref Ruqaa", "Mirza"].includes(f) ? ":wght@400;700" : ""}`).join("&")}&display=block"></head><body></body></html>`, { waitUntil: "load" });
const there = await p.evaluate(async (fonts) => { const ok = []; for (const f of fonts) { try { const l = await document.fonts.load(`20px "${f}"`, "٠١۴۵۶"); const l2 = await document.fonts.load(`bold 20px "${f}"`, "٠١۴۵۶"); if (l.length || l2.length) ok.push(f); } catch {} } return ok; }, [...new Set(WEB)]);
console.error("web fonts", there.length, "of", new Set(WEB).size);
const usable = FONTS.filter((f) => LOCAL.includes(f) || there.includes(f));
const fd = fs.openSync(out + ".bin", "w");
const meta = [];
let at = 0;
for (let done = 0; done < count; done += 200) {
  const jobs = Array.from({ length: 200 }, () => {
    const j = job();
    const latin = !j.east && rnd() < 0.7;
    return { ...j, arabic: !!j.arabic, font: latin ? pick(LATIN) : pick(usable), px: 13 + rnd() * 34, bold: rnd() < 0.3, italic: rnd() < 0.05, spacing: rnd() < 0.15 ? rnd() * 0.2 : 0, squeeze: 0.84 + rnd() * 0.32, tilt: (rnd() - 0.5) * 0.04, blur: rnd() < 0.45 ? 0 : rnd() * 1.4, soft: rnd() * 0.5, ink: rnd() < 0.7 ? rnd() * 60 : rnd() * 130, paper: 255 - rnd() * (rnd() < 0.6 ? 30 : 90), slope: (rnd() - 0.5) * 50, inverse: rnd() < 0.05, noise: rnd() < 0.4 ? 0 : rnd() * 14, jpeg: rnd() < 0.6 ? 0.4 + rnd() * 0.55 : 0,
      line: 1.05 + rnd() * 1.3, top: rnd() * 0.12 - 0.02, bottom: rnd() * 0.12 - 0.02, left: 0.02 + rnd() * 0.25, right: 0.02 + rnd() * 0.25, before: rnd() < 0.12 ? pick(LETTERS) : "", after: rnd() < 0.12 ? pick(LETTERS) : "", sliver: rnd() * 0.22, rule: rnd() < 0.06 ? rnd() : 0, thick: rnd() < 0.15 ? rnd() * 0.05 : 0, seed: Math.floor(rnd() * 2 ** 31) };
  });
  const strips = await p.evaluate(async (jobs) => {
    const res = [];
    for (const j of jobs) {
      let sd = j.seed; const rr = () => ((sd = (sd * 1664525 + 1013904223) >>> 0) / 2 ** 32);
      const font = `${j.italic ? "italic " : ""}${j.bold ? "bold " : ""}${j.px}px "${j.font}", "Geeza Pro", sans-serif`;
      const m = new OffscreenCanvas(10, 10).getContext("2d"); m.font = font; m.letterSpacing = `${j.spacing * j.px}px`;
      const text = j.arabic ? j.text : `\u202d${j.text}\u202c`;
      const mt = m.measureText(text);
      const tall = m.measureText(j.east ? (/[\u06f0-\u06f9]/.test(j.text) ? "\u06f1\u06f7" : "\u0661\u0667") : "17");
      const d = tall.actualBoundingBoxAscent + tall.actualBoundingBoxDescent;
      // The strip is cut to the ink, but never lower than half of the line.
      const [up, down] = [mt.actualBoundingBoxAscent, mt.actualBoundingBoxDescent];
      const ink = up + down;
      const least = 0.5 * j.line * d;
      const room = Math.max(0, least - ink);
      // (Where it is cut then: the middle of the ink stays in the middle.)
      const [above, below] = [room / 2 + j.top * d, room / 2 + j.bottom * d];
      const H = Math.max(6, Math.round(ink + above + below));
      const w = (mt.actualBoundingBoxLeft + mt.actualBoundingBoxRight) * j.squeeze;
      const W = Math.max(6, Math.min(Math.round(w + (j.left + j.right) * d), H * 16));
      const c = new OffscreenCanvas(W, H).getContext("2d", { willReadFrequently: true });
      const [inkC, paper] = j.inverse ? [j.paper, j.ink] : [j.ink, j.paper];
      const g = c.createLinearGradient(0, 0, W, 0); g.addColorStop(0, `rgb(${paper},${paper},${paper})`); const e = Math.max(0, Math.min(255, paper + j.slope)); g.addColorStop(1, `rgb(${e},${e},${e})`);
      c.fillStyle = g; c.fillRect(0, 0, W, H);
      if (j.blur + j.soft) c.filter = `blur(${((j.blur + j.soft) * j.px) / 34}px)`;
      c.fillStyle = `rgb(${inkC},${inkC},${inkC})`; c.strokeStyle = c.fillStyle; c.font = font; c.letterSpacing = `${j.spacing * j.px}px`;
      const base = above + up;
      c.save(); c.translate(j.left * d + mt.actualBoundingBoxLeft * j.squeeze, base); c.rotate(j.tilt * Math.min(1, (6 * H) / W)); c.scale(j.squeeze, 1);
      c.fillText(text, 0, 0);
      if (j.thick) { c.lineWidth = j.thick * j.px; c.strokeText(text, 0, 0); }
      c.restore();
      // A bit of the letter beside it.
      if (j.before) { const bw = c.measureText(j.before).width; c.fillText(j.before, -bw + j.sliver * d * j.left * 2, base); }
      if (j.after) c.fillText(j.after, W - j.sliver * d * j.right * 2, base);
      if (j.rule) { const y = j.rule < 0.5 ? H - 1 - rr() * H * 0.06 : rr() * H * 0.06; c.fillRect(0, y, W, Math.max(1, j.px / 26)); }
      c.filter = "none";
      const TW = Math.max(16, Math.min(512, Math.round((32 * W) / H)));
      let src = c.canvas;
      if (j.jpeg) src = await createImageBitmap(await c.canvas.convertToBlob({ type: "image/jpeg", quality: j.jpeg }));
      const t = new OffscreenCanvas(TW, 32).getContext("2d", { willReadFrequently: true }); t.imageSmoothingQuality = "medium"; t.drawImage(src, 0, 0, W, H, 0, 0, TW, 32);
      const dd = t.getImageData(0, 0, TW, 32).data; const o = new Uint8Array(TW * 32);
      for (let i = 0; i < o.length; i++) o[i] = Math.max(0, Math.min(255, Math.round(dd[i * 4] * 0.3 + dd[i * 4 + 1] * 0.59 + dd[i * 4 + 2] * 0.11 + (j.noise ? (rr() + rr() + rr() - 1.5) * j.noise : 0))));
      let s = ""; for (let i = 0; i < o.length; i += 8192) s += String.fromCharCode(...o.subarray(i, i + 8192));
      res.push([TW, btoa(s)]);
    }
    return res;
  }, jobs);
  strips.forEach(([w, b64], i) => { const buf = Buffer.from(b64, "base64"); fs.writeSync(fd, buf); meta.push([Array.from(jobs[i].label, (c) => classOf(c, jobs[i].east)), w, at, jobs[i].text, jobs[i].font]); at += buf.length; });
}
fs.closeSync(fd);
fs.writeFileSync(out + ".json", JSON.stringify(meta));
if (process.argv[6]) {
  const rows = meta.slice(0, 60);
  const bin = fs.readFileSync(out + ".bin");
  const url = await p.evaluate(async ([rows, b64]) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const c = new OffscreenCanvas(1240, 20 * 44).getContext("2d"); c.fillStyle = "#cde"; c.fillRect(0, 0, 1240, 880); c.font = "13px Arial";
    rows.forEach(([, w, at, text, font], i) => { const im = new ImageData(w, 32); for (let k = 0; k < w * 32; k++) { im.data[k * 4] = im.data[k * 4 + 1] = im.data[k * 4 + 2] = bytes[at + k]; im.data[k * 4 + 3] = 255; } c.putImageData(im, 8 + (i % 3) * 410, Math.floor(i / 3) * 44 + 2); });
    const blob = await c.canvas.convertToBlob({ type: "image/png" }); const a = new Uint8Array(await blob.arrayBuffer()); let s = ""; for (let i = 0; i < a.length; i += 8192) s += String.fromCharCode(...a.subarray(i, i + 8192)); return btoa(s);
  }, [rows, bin.subarray(0, rows.at(-1)[2] + rows.at(-1)[1] * 32).toString("base64")]);
  fs.writeFileSync(out + ".png", Buffer.from(url, "base64"));
}
await b.close();
console.log(count, "strips", (at / 1e6).toFixed(0), "MB");
