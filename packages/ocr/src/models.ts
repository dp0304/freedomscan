/** Where the model files come from. Downloaded by `pnpm --filter @freedomscan/ocr models` and by the apps' build. */
export interface ModelFile {
  /** File name inside the models folder / app assets. */
  name: string;
  url: string;
  sha256: string;
  bytes: number;
}

export type ModelId = "detector" | "recognizer";

/** Pinned revisions. `HF_ENDPOINT` (e.g. a mirror) replaces the host when downloading. */
const HF = "https://huggingface.co/PaddlePaddle";

/**
 * PP-OCRv6 small (June 2026, Apache-2.0): one model for Simplified and Traditional Chinese,
 * English, Japanese and 46 Latin-script languages, printed and handwritten. `config` is the
 * published inference.yml, which carries the recognizer's character list.
 */
export const MODELS: { license: "Apache-2.0"; source: string; files: Record<ModelId | "config", ModelFile> } = {
  license: "Apache-2.0",
  source: "PaddleOCR PP-OCRv6 — https://github.com/PaddlePaddle/PaddleOCR",
  files: {
    detector: {
      name: "ppocrv6-det.onnx",
      url: `${HF}/PP-OCRv6_small_det_onnx/resolve/28fe5895c24fd108c19eb3e8479f4ab385fbfc62/inference.onnx`,
      sha256: "d73e0058b7a8086bbd57f3d10b8bcd4ff95363f67e06e2762b5e814fe9c9410e",
      bytes: 9880512,
    },
    recognizer: {
      name: "ppocrv6-rec.onnx",
      url: `${HF}/PP-OCRv6_small_rec_onnx/resolve/b8f84f0b80c529de40b4fbb3544b84fa7233a513/inference.onnx`,
      sha256: "5435fd747c9e0efe15a96d0b378d5bd157e9492ed8fd80edf08f30d02fa24634",
      bytes: 21159378,
    },
    config: {
      name: "ppocrv6-rec.yml",
      url: `${HF}/PP-OCRv6_small_rec_onnx/resolve/b8f84f0b80c529de40b4fbb3544b84fa7233a513/inference.yml`,
      sha256: "ab078671bb49f06228eadccd34f1bb501e157f7a047095ffb943ba81512c77d1",
      bytes: 150579,
    },
  },
};

/** Characters listed under `character_dict:` in a PaddleOCR inference.yml, in class order. */
export function parseDictionary(yml: string): string[] {
  const at = yml.indexOf("character_dict:");
  if (at < 0) throw new Error("@freedomscan/ocr: no character_dict in the recognizer config");
  const out: string[] = [];
  for (const line of yml.slice(at + "character_dict:".length).split("\n")) {
    const m = /^\s*- (.*)$/.exec(line);
    if (!m) {
      if (line.trim() && !line.startsWith(" ")) break;
      continue;
    }
    let v = m[1]!;
    if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) v = v.slice(1, -1).replace(/''/g, "'");
    else if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) v = JSON.parse(v) as string;
    out.push(v);
  }
  if (out.length < 100) throw new Error(`@freedomscan/ocr: character list looks truncated (${out.length} entries)`);
  return out;
}
