/**
 * Faces and cut-outs on portraits with known names only by their NASA number: public domain, of
 * people in public office. Downloads them once, prints what was found and how long it took, and
 * writes everything on white, blue and red to look at: bench/out/portraits-*.jpg
 *
 *   node bench/portraits.ts            all pictures
 *   node bench/portraits.ts a.jpg …    own files
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resize, type RgbaImage } from "@freedomscan/imaging";
import { cutOut, findFaces, rivals } from "../src/index.ts";
import { nodeRuntime, readPicture, writePicture } from "../src/node.ts";

// https://images.nasa.gov: short, long, curly, grey and hardly any hair; dark, light and painted walls; suits, flags.
const NASA =
  "201011180002HQ KSC-00pp1520 KSC-01pp1513 KSC-01pp1585 KSC-02pd0637 KSC-02pd1127 KSC-02pd1161 KSC-02pp0489 KSC-02pp0491 KSC-05PD-2561 KSC-05PD-2563 KSC-97pc0516 KSC-98pc1480 KSC-99pc0067 NHQ202105170001 NHQ202106250001 NHQ202208090007 NHQ202303020038 jsc2003e41874 jsc2009e031388 jsc2016e000683 jsc2016e010167 jsc2016e026853 jsc2016e096719 jsc2018e095073_alt jsc2019e026848_alt jsc2020e002539_alt jsc2021e013795_alt jsc2023e047050_alt jsc2025e058846_alt jsc2025e073892_alt jsc2026e000701_alt jsc2026e035015_alt".split(
    " ",
  );
const GROUNDS = [
  [255, 255, 255],
  [67, 142, 219],
  [210, 40, 40],
] as const;
const HEIGHT = 480;
const PER_SHEET = 6;

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, "out");
const photos = path.join(out, "photos");
fs.mkdirSync(photos, { recursive: true });

async function all(): Promise<string[]> {
  const files: string[] = [];
  for (const id of NASA) {
    const file = path.join(photos, `${id}.jpg`);
    if (!fs.existsSync(file)) {
      const res = await fetch(`https://images-assets.nasa.gov/image/${id}/${id}~large.jpg`);
      if (!res.ok) {
        console.log(`${id}: HTTP ${res.status}`);
        continue;
      }
      fs.writeFileSync(file, new Uint8Array(await res.arrayBuffer()));
    }
    files.push(file);
  }
  return files;
}

/** The person on another colour, as the app does it. */
function onto(person: RgbaImage, mask: RgbaImage, ground: readonly [number, number, number]): RgbaImage {
  const wall = person.data.slice(0, 3);
  const data = new Uint8ClampedArray(person.data.length).fill(255);
  for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) data[i + c] = (person.data[i + c] as number) + (1 - (mask.data[i] as number) / 255) * ((ground[c] as number) - (wall[c] as number));
  return { width: person.width, height: person.height, data };
}
function sideBySide(rows: RgbaImage[][]): RgbaImage {
  const width = Math.max(...rows.map((r) => r.reduce((n, p) => n + p.width, 0)));
  const data = new Uint8ClampedArray(width * rows.length * HEIGHT * 4).fill(255);
  rows.forEach((row, n) => {
    let x = 0;
    for (const p of row) {
      for (let y = 0; y < p.height; y++) data.set(p.data.subarray(y * p.width * 4, (y + 1) * p.width * 4), ((n * HEIGHT + y) * width + x) * 4);
      x += p.width;
    }
  });
  return { width, height: rows.length * HEIGHT, data };
}

const times = new Map<string, number[]>();
const runtime = nodeRuntime({ models: path.join(here, "..", "models"), out: path.join(out, "files"), onRun: (net, ms) => times.set(net, [...(times.get(net) ?? []), ms]) });
const files = process.argv.length > 2 ? process.argv.slice(2).map((f) => path.resolve(f)) : await all();
let rows: RgbaImage[][] = [];
let sheet = 0;
for (const [n, file] of files.entries()) {
  const image = pathToFileURL(file).href;
  const { faces, width, height } = await findFaces(runtime, image);
  const cut = await cutOut(runtime, { image, width, height, face: faces[0] });
  console.log(`${path.basename(file).padEnd(26)} faces ${faces.length} (${rivals(faces)} more that count), score ${faces[0]?.score.toFixed(2) ?? "-"}, tilt ${faces[0]?.tilt.toFixed(1) ?? "-"}°, ${cut ? `person ${Math.round(cut.share * 100)} % of the picture` : "nobody"}`);
  if (cut) {
    const [person, mask] = [readPicture(cut.person.uri), readPicture(cut.mask.uri)];
    const small = (p: RgbaImage) => resize(p, Math.round((p.width * HEIGHT) / p.height), HEIGHT);
    rows.push([small(readPicture(file)), ...GROUNDS.map((g) => small(onto(person, mask, g)))]);
  }
  if (rows.length === PER_SHEET || (n === files.length - 1 && rows.length > 0)) {
    writePicture(path.join(out, `portraits-${++sheet}.jpg`), sideBySide(rows), 88);
    rows = [];
  }
}
fs.rmSync(path.join(out, "files"), { recursive: true, force: true });
const median = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1] as number;
console.log([...times].map(([net, v]) => `${net} ${Math.round(median(v))} ms`).join(", "));
