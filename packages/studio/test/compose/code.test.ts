/// <reference types="node" />
/** QR and barcode encoders, checked with two independent decoders. The drawn styles are checked in `styles.test.ts`. */
import jsQR from "jsqr";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { beforeAll, describe, expect, it } from "vitest";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import { code128Modules, ean13Digits, ean13Modules, eanCheckDigit } from "../../src/compose/code/barcode.ts";
import { encodeQr, type QrMatrix } from "../../src/compose/code/encode.ts";
import { qrText } from "../../src/compose/code/payload.ts";
import type { QrLevel } from "../../src/compose/types.ts";

beforeAll(async () => {
  const wasm = createRequire(import.meta.url).resolve("zxing-wasm/reader/zxing_reader.wasm");
  const b = readFileSync(wasm);
  await prepareZXingModule({ overrides: { wasmBinary: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer }, fireImmediately: true });
});

interface Bitmap {
  data: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
}

function raster(w: number, h: number, scale: number, margin: number, dark: (x: number, y: number) => boolean): Bitmap {
  const width = (w + margin * 2) * scale;
  const height = (h + margin * 2) * scale;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const mx = Math.floor(x / scale) - margin;
      const my = Math.floor(y / scale) - margin;
      if (mx >= 0 && my >= 0 && mx < w && my < h && dark(mx, my)) data.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3);
    }
  }
  return { data, width, height };
}
const draw = (m: QrMatrix, hidden: (x: number, y: number) => boolean = () => false): Bitmap => raster(m.size, m.size, 4, 4, (x, y) => m.isDark(x, y) && !hidden(x, y));

async function zxing(b: Bitmap, format: "QRCode" | "EAN13" | "Code128" = "QRCode"): Promise<string | null> {
  const found = await readBarcodes({ ...b, colorSpace: "srgb" } as unknown as ImageData, { formats: [format], tryHarder: true });
  return found[0]?.isValid ? found[0].text : null;
}

const LEVELS: readonly QrLevel[] = ["L", "M", "Q", "H"];

describe("QR encoder", () => {
  it("writes every version at every level so that it can be read", async () => {
    for (let version = 1; version <= 40; version++) {
      for (const level of LEVELS) {
        const text = `v${version}${level} ${"The quick brown fox 0123456789. ".repeat(3).slice(0, version * 2)}`.slice(0, 7 + (version - 1) * 9);
        const m = encodeQr(text, { level, minVersion: version, maxVersion: version, boost: false });
        expect(m.version).toBe(version);
        expect(m.level).toBe(level);
        expect(m.size).toBe(17 + version * 4);
        expect(await zxing(draw(m)), `version ${version} ${level}`).toBe(text);
      }
    }
  }, 60_000);

  it("fills a version to its last byte", async () => {
    // Byte capacity of ISO 18004 table 7.
    for (const [version, level, bytes] of [[1, "L", 17], [1, "H", 7], [5, "M", 84], [10, "Q", 151], [15, "H", 220], [27, "M", 1125]] as const) {
      const text = "é".repeat(Math.floor(bytes / 2)) + "x".repeat(bytes % 2);
      const m = encodeQr(text, { level, boost: false });
      expect(m.version).toBe(version);
      expect(encodeQr(`${text}!`, { level, boost: false }).version).toBe(version + 1);
      expect(await zxing(draw(m))).toBe(text);
    }
  });

  it("reads with all eight masks, in both decoders", async () => {
    const text = "https://example.com/掃描?id=20261222&名=林";
    for (let mask = 0; mask < 8; mask++) {
      const m = encodeQr(text, { mask });
      expect(m.mask).toBe(mask);
      expect(await zxing(draw(m)), `mask ${mask}`).toBe(text);
      const b = draw(m);
      expect(jsQR(b.data, b.width, b.height)?.data, `jsQR mask ${mask}`).toBe(text);
    }
  });

  it("mixes digits, capitals and other text for the shortest code", async () => {
    expect(encodeQr("0".repeat(41), { level: "L", boost: false }).version).toBe(1);
    expect(encodeQr("A".repeat(25), { level: "L", boost: false }).version).toBe(1);
    const text = `order-ß ${"7".repeat(60)} HTTP://EXAMPLE.COM/ABCDEF 你好 🎉`;
    const m = encodeQr(text, { level: "L", boost: false });
    // All of it as bytes would need 116 bytes: version 6.
    expect(m.version).toBeLessThan(6);
    expect(await zxing(draw(m))).toBe(text);
  });

  it("raises the level when that is free", () => {
    expect(encodeQr("hi", { level: "L" }).level).toBe("H");
    expect(encodeQr("hi", { level: "L", boost: false }).level).toBe("L");
  });

  it("refuses what doesn't fit", () => {
    expect(() => encodeQr("x".repeat(3000))).toThrow(RangeError);
    expect(() => encodeQr("")).not.toThrow();
  });

  it("knows how much damage a covered area does", async () => {
    const text = "https://example.com/a-somewhat-longer-address/2026";
    const m = encodeQr(text, { level: "H", minVersion: 3 });
    const square = (half: number) => (x: number, y: number) => Math.abs(x + 0.5 - m.size / 2) < half && Math.abs(y + 0.5 - m.size / 2) < half;
    expect(m.damage(() => false)).toBe(0);
    let last = 0;
    for (let half = 1.5; half < m.size / 2; half += 1) {
      const d = m.damage(square(half));
      expect(d).toBeGreaterThanOrEqual(last);
      last = d;
      // Up to the limit it has to be readable, whatever is printed there.
      if (d <= 1) expect(await zxing(draw(m, square(half))), `half ${half}, damage ${d.toFixed(2)}`).toBe(text);
    }
    expect(last).toBeGreaterThan(1);
  });
});

describe("QR contents", () => {
  it("escapes Wi-Fi names and passwords", () => {
    expect(qrText({ type: "wifi", ssid: 'Caf;é "1"', password: "a,b:c\\d" })).toBe('WIFI:T:WPA;S:Caf\\;é \\"1\\";P:a\\,b\\:c\\\\d;;');
    expect(qrText({ type: "wifi", ssid: "Open" })).toBe("WIFI:T:nopass;S:Open;;");
    expect(qrText({ type: "wifi", ssid: "Hid", password: "x", hidden: true })).toBe("WIFI:T:WPA;S:Hid;P:x;H:true;;");
  });

  it("writes contacts, events, places and messages in the usual formats", () => {
    const card = qrText({ type: "contact", name: "林予安", familyName: "林", givenName: "予安", phone: "0912-000-148", email: "ian@example.com", company: "青禾; 設計", note: "a\nb" });
    expect(card.split("\n")).toEqual(["BEGIN:VCARD", "VERSION:3.0", "N:林;予安;;;", "FN:林予安", "ORG:青禾\\; 設計", "TEL;TYPE=CELL:0912000148", "EMAIL:ian@example.com", "NOTE:a\\nb", "END:VCARD"]);
    expect(qrText({ type: "url", url: "example.com/a" })).toBe("https://example.com/a");
    expect(qrText({ type: "url", url: "mailto:a@example.com" })).toBe("mailto:a@example.com");
    expect(qrText({ type: "email", to: "a@example.com", subject: "你好 & hi" })).toBe("mailto:a@example.com?subject=%E4%BD%A0%E5%A5%BD%20%26%20hi");
    expect(qrText({ type: "sms", phone: "+886 912 000 148", text: "hi" })).toBe("SMSTO:+886912000148:hi");
    expect(qrText({ type: "phone", phone: "(02) 5550-0148" })).toBe("tel:0255500148");
    expect(qrText({ type: "location", lat: 25.03396, lon: 121.56447 })).toBe("geo:25.03396,121.56447");
    const event = qrText({ type: "event", title: "茶會", start: "2027-04-24T14:30", end: "2027-04-24T06:30:00Z", place: "二樓, 展廳" });
    expect(event).toContain("DTSTART:20270424T143000\n");
    expect(event).toContain("DTEND:20270424T063000Z\n");
    expect(event).toContain("LOCATION:二樓\\, 展廳");
    expect(qrText({ type: "event", title: "x", start: "2027-04-24", allDay: true })).toContain("DTSTART;VALUE=DATE:20270424");
  });
});

describe("barcodes", () => {
  it("completes and checks EAN-13", async () => {
    expect(eanCheckDigit("400638133393")).toBe(1);
    expect(ean13Digits("4006381333931")).toBe("4006381333931");
    expect(() => ean13Digits("4006381333930")).toThrow(/check digit/);
    expect(() => ean13Digits("12345")).toThrow(RangeError);
    // Every first digit has its own parity pattern.
    for (let d = 0; d <= 9; d++) {
      const digits = ean13Digits(`${d}00000001487`);
      const bars = ean13Modules(digits);
      expect(bars).toHaveLength(95);
      expect(await zxing(raster(95, 40, 3, 12, (x) => bars[x] === "1"), "EAN13"), digits).toBe(digits);
    }
  });

  it("writes Code 128 with digits in pairs", async () => {
    for (const text of ["FS-2027-0148", "1234567890", "12345", "A1234567B", "abc~{}|", "x99999", "00001111222233334444"]) {
      const bars = code128Modules(text);
      expect(await zxing(raster(bars.length, 40, 3, 12, (x) => bars[x] === "1"), "Code128"), text).toBe(text);
    }
    // Ten digits: start, five pairs, check, stop.
    expect(code128Modules("1234567890")).toHaveLength(7 * 11 + 13);
    expect(() => code128Modules("中文")).toThrow(RangeError);
  });
});
