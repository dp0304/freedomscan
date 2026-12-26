/**
 * Scenario × variant table. easy = good light, dark background, small tilt; medium = typical desk
 * shot (wood, 15–22° tilt, warm lamp, soft hand shadow, JPEG 85); hard = low-contrast white table
 * or busy granite, 28–35° tilt, hard shadow / glare / blur, cool or strong warm cast, JPEG 70.
 */
import { Rng } from "./rng.ts";
import type { SceneSpec } from "./scene.ts";

export type Variant = "easy" | "medium" | "hard";

export interface ScenarioDef {
  id: string;
  title: string;
  /** App capture mode this scenario exercises. */
  mode: string;
  docs: string[];
  orientation: "portrait" | "landscape";
}

export const SCENARIOS: ScenarioDef[] = [
  { id: "contract", title: "合同 A4 contract (CN+EN, seals, signatures)", mode: "document/contract", docs: ["contract"], orientation: "portrait" },
  { id: "invoice", title: "发票 invoice (brown form, red seals, small print)", mode: "invoice", docs: ["invoice"], orientation: "landscape" },
  { id: "idcard", title: "身份证 ID card front+back → 复印件 (A4 1:1)", mode: "id_card", docs: ["idcard-front", "idcard-back"], orientation: "landscape" },
  { id: "passport", title: "护照 passport data page (TD3, MRZ)", mode: "passport", docs: ["passport"], orientation: "landscape" },
  { id: "exam", title: "试卷 exam paper (blue/black/pencil + red marks)", mode: "exam_paper", docs: ["exam"], orientation: "portrait" },
  { id: "customs", title: "报关单 customs carbon form (pink/yellow paper)", mode: "form (customs)", docs: ["customs"], orientation: "portrait" },
  { id: "book", title: "书本 book spread (curl, gutter, fingers)", mode: "book", docs: ["book"], orientation: "landscape" },
  { id: "whiteboard", title: "白板 whiteboard", mode: "whiteboard", docs: ["whiteboard"], orientation: "landscape" },
  { id: "receipt", title: "小票 long receipt (single shot + 3-shot stitch)", mode: "receipt", docs: ["receipt"], orientation: "portrait" },
  { id: "showthrough", title: "薄纸透印 thin paper show-through", mode: "document", docs: ["showthrough"], orientation: "portrait" },
  { id: "screen", title: "屏幕翻拍 LCD screen photo (moiré)", mode: "document", docs: ["screen"], orientation: "portrait" },
  { id: "notes", title: "笔记 handwritten notes on ruled paper", mode: "handwritten_notes", docs: ["notes"], orientation: "portrait" },
];

interface Preset {
  background: SceneSpec["background"];
  clutter: boolean;
  tilt: [number, number];
  yaw: number;
  fill: number;
  exposure: number;
  gradient: number;
  vignette: number;
  wb: [number, number, number];
  shadow: SceneSpec["shadow"] | null;
  glare: number;
  noise: number;
  chroma: number;
  blur: number;
  motion: number;
  sharpen: number;
  jpegQ: number;
}

const PRESETS: Record<Variant, Preset> = {
  easy: {
    background: "cloth",
    clutter: false,
    tilt: [3, 8],
    yaw: 4,
    fill: 0.8,
    exposure: 0.72,
    gradient: 0.1,
    vignette: 0.12,
    wb: [1.0, 1.0, 0.97],
    shadow: null,
    glare: 0,
    noise: 1.6,
    chroma: 0.6,
    blur: 0.6,
    motion: 0,
    sharpen: 0.35,
    jpegQ: 0.92,
  },
  medium: {
    background: "wood",
    clutter: false,
    tilt: [15, 22],
    yaw: 8,
    fill: 0.76,
    exposure: 0.6,
    gradient: 0.25,
    vignette: 0.25,
    wb: [1.06, 1.0, 0.84],
    shadow: { strength: 0.38, softness: 0.045, side: "bottom", depth: 0.32, from: 0.15, to: 0.62 },
    glare: 0,
    noise: 3,
    chroma: 1.4,
    blur: 0.8,
    motion: 0,
    sharpen: 0.4,
    jpegQ: 0.85,
  },
  hard: {
    background: "white",
    clutter: true,
    tilt: [28, 35],
    yaw: 12,
    fill: 0.86,
    exposure: 0.42,
    gradient: 0.42,
    vignette: 0.35,
    wb: [0.86, 1.0, 1.14],
    shadow: { strength: 0.52, softness: 0.018, side: "right", depth: 0.42, from: 0.35, to: 0.95 },
    glare: 0.55,
    noise: 5,
    chroma: 2.6,
    blur: 1.5,
    motion: 0,
    sharpen: 0.5,
    jpegQ: 0.7,
  },
};

function base(id: string, scenario: ScenarioDef, docId: string, variant: Variant, orientation: "portrait" | "landscape", size = 4032): SceneSpec {
  const p = PRESETS[variant];
  const rng = new Rng("spec:" + id);
  const W = orientation === "portrait" ? Math.round((size * 3) / 4) : size;
  const H = orientation === "portrait" ? size : Math.round((size * 3) / 4);
  return {
    id,
    docId,
    scenario: scenario.id,
    variant,
    width: W,
    height: H,
    background: p.background,
    clutter: p.clutter,
    tiltDeg: rng.range(p.tilt[0], p.tilt[1]),
    tiltAxisDeg: rng.range(0, 360),
    yawDeg: rng.range(-p.yaw, p.yaw),
    fill: p.fill,
    offset: [rng.range(-0.03, 0.03), rng.range(-0.03, 0.03)],
    exposure: p.exposure,
    gradient: p.gradient,
    gradientAngleDeg: rng.range(0, 360),
    vignette: p.vignette,
    wb: p.wb,
    shadow: p.shadow ?? undefined,
    glare: p.glare > 0 ? { u: rng.range(0.3, 0.7), v: rng.range(0.25, 0.6), radius: 0.07, strength: p.glare } : undefined,
    noise: p.noise,
    chromaNoise: p.chroma,
    blur: p.blur,
    motion: p.motion > 0 ? { len: p.motion, angleDeg: rng.range(0, 180) } : undefined,
    sharpen: p.sharpen,
    jpegQ: p.jpegQ,
  };
}

/** All scene specs. `quick` keeps only the medium variants (+ ID back side). */
export function sceneSpecs(quick: boolean): SceneSpec[] {
  const out: SceneSpec[] = [];
  const variants: Variant[] = quick ? ["medium"] : ["easy", "medium", "hard"];
  const S = (id: string) => SCENARIOS.find((s) => s.id === id)!;
  for (const sc of SCENARIOS) {
    for (const v of variants) {
      if (sc.id === "idcard") {
        for (const side of ["front", "back"] as const) {
          const s = base(`idcard-${side}-${v}`, sc, `idcard-${side}`, v, "landscape");
          s.fill = v === "hard" ? 0.66 : 0.58;
          s.thicknessMm = 0.8;
          if (v !== "easy") s.glare = { u: side === "front" ? 0.62 : 0.35, v: 0.4, radius: 0.12, strength: v === "hard" ? 0.9 : 0.45 };
          if (v === "hard") s.background = "white";
          out.push(s);
        }
        continue;
      }
      const s = base(`${sc.id}-${v}`, sc, sc.docs[0], v, sc.orientation);
      switch (sc.id) {
        case "contract":
          if (v === "hard") s.shadow = { strength: 0.55, softness: 0.012, side: "left", depth: 0.38, from: 0.2, to: 0.85 };
          break;
        case "invoice":
          if (v === "easy") s.background = "darkwood";
          if (v === "hard") {
            s.background = "granite";
            s.motion = { len: 7, angleDeg: 20 };
            s.blur = 0.8;
            s.glare = { u: 0.7, v: 0.3, radius: 0.1, strength: 0.5 };
          }
          break;
        case "passport":
          s.border = { mm: [92, 4, 4, 4], color: [236, 228, 230], fold: true };
          s.fill = 0.82;
          if (v !== "easy") s.glare = { u: 0.45, v: 0.45, radius: 0.12, strength: v === "hard" ? 0.85 : 0.45 };
          break;
        case "exam":
          if (v === "easy") s.background = "darkwood";
          if (v === "hard") s.wb = [1.12, 1.0, 0.72];
          break;
        case "customs":
          if (v === "hard") {
            s.background = "granite";
            s.glare = { u: 0.4, v: 0.7, radius: 0.08, strength: 0.4 };
          }
          break;
        case "book":
          s.border = { mm: [5, 5, 5, 5], color: [92, 38, 40] };
          s.thicknessMm = 6;
          s.curl =
            v === "easy" ? { alpha0Deg: 35, tauMm: 16, droopDeg: 2 } : v === "medium" ? { alpha0Deg: 55, tauMm: 30, droopDeg: 4 } : { alpha0Deg: 70, tauMm: 42, droopDeg: 6 };
          s.fingers = v !== "easy";
          s.tiltDeg = Math.min(s.tiltDeg, v === "hard" ? 24 : s.tiltDeg);
          s.fill = 0.86;
          s.glare = undefined;
          break;
        case "whiteboard":
          s.background = "wall";
          s.clutter = false;
          s.border = { mm: [22, 22, 22, 22], color: [176, 180, 184] };
          s.thicknessMm = 12;
          s.fill = 0.88;
          s.glare = { u: 0.62, v: 0.35, radius: v === "easy" ? 0.1 : v === "medium" ? 0.13 : 0.16, strength: v === "easy" ? 0.25 : v === "medium" ? 0.38 : 0.9, aspect: 2.2 };
          s.shadow = undefined;
          break;
        case "receipt":
          s.id = `receipt-full-${v}`;
          s.fill = 0.93;
          if (v === "hard") s.background = "granite";
          break;
        case "showthrough":
          break;
        case "screen":
          s.border = { mm: [9, 9, 9, 9], color: [14, 14, 16] };
          s.lcd = { brightness: 0.85 };
          s.physicalMm = [157, 226];
          s.fill = v === "easy" ? 0.78 : v === "medium" ? 0.86 : 0.93;
          s.shadow = undefined;
          s.glare = v === "hard" ? { u: 0.3, v: 0.3, radius: 0.2, strength: 0.18 } : undefined;
          s.thicknessMm = 6;
          break;
        case "notes":
          break;
      }
      out.push(s);
    }
  }
  // extra: yellow customs copy, low-resolution captures, receipt segments
  if (!quick) {
    const y = base("customs-yellow-medium", S("customs"), "customs-yellow", "medium", "portrait");
    y.background = "darkwood";
    out.push(y);
    for (const id of ["contract", "invoice"]) {
      const sc = S(id);
      const s = base(`${id}-lowres`, sc, sc.docs[0], "medium", sc.orientation, 1600);
      s.variant = "lowres" as Variant;
      s.jpegQ = 0.8;
      s.noise = 2.4;
      out.push(s);
    }
  }
  const segs: [number, number][] = [
    [0, 0.42],
    [0.33, 0.75],
    [0.62, 1.0],
  ];
  segs.forEach((seg, i) => {
    const s = base(`receipt-seg${i + 1}`, S("receipt"), "receipt", "medium", "portrait");
    s.variant = `seg${i + 1}` as Variant;
    s.segment = seg;
    s.fill = 0.94;
    s.tiltDeg = 6 + 3 * i;
    s.shadow = undefined;
    s.offset = [0, 0];
    out.push(s);
  });
  return out;
}
