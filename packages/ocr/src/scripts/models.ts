/**
 * Readers for scripts that the one in the app doesn't know. Each is a file to download; the app asks
 * for the one a page needs (`DocPage.wants`). They take the same lines and answer the same way as the
 * base reader, so a runtime needs nothing new but the file.
 */
import type { ModelFile } from "../models.ts";

/** ISO 15924, in lower case. */
export type ScriptId = "kore" | "cyrl" | "thai" | "arab" | "grek" | "deva";

export interface ScriptReader {
  /** `urls`: the same file from its publisher and from a mirror, to be tried in this order. */
  net: ModelFile & { urls: readonly string[] };
  /** The published inference.yml with its characters. Only `scripts/build-dictionary.ts` needs it. */
  config: ModelFile;
  /** What it reads, the most common first. (All of them know English and digits, too.) */
  languages: readonly string[];
}

const HF = "https://huggingface.co";
const MIRROR = "https://hf-mirror.com";
const reader = (id: ScriptId, name: string, revision: string, net: [bytes: number, sha256: string], config: [bytes: number, sha256: string], languages: string[]): ScriptReader => {
  const at = `PaddlePaddle/${name}_PP-OCRv5_mobile_rec_onnx/resolve/${revision}`;
  const file = `${at}/inference.onnx`;
  return {
    net: { name: `ppocrv5-rec-${id}.onnx`, url: `${HF}/${file}`, urls: [`${HF}/${file}`, `${MIRROR}/${file}`], bytes: net[0], sha256: net[1] },
    config: { name: `ppocrv5-rec-${id}.yml`, url: `${HF}/${at}/inference.yml`, bytes: config[0], sha256: config[1] },
    languages,
  };
};

export const SCRIPT_READERS_LICENCE = "Apache-2.0";
export const SCRIPT_READERS_SOURCE = "PaddleOCR PP-OCRv5 mobile, multilingual recognizers — https://github.com/PaddlePaddle/PaddleOCR";

/** Pinned revisions (May 2026). */
export const SCRIPT_READERS: Record<ScriptId, ScriptReader> = {
  kore: reader("kore", "korean", "5c6f574b8e2230adf4287b33e736d71b9fabd28e", [13418787, "92f0b7785e64fc9090106a241cf4c1eb97472824558272751b88a2a4476d3a08"], [96039, "f757fa1c40e99edcf27e9cce879b93eb2a51fa46f5ef39095689b8c37dd75998"], ["ko"]),
  cyrl: reader("cyrl", "cyrillic", "2cef88145434beb8afa9dd82d77d799eb1ad7b29", [8048799, "5371ee1ddaa7983cc62d0818d99e982b6804638c85e4f960d59a574094e172e5"], [6991, "5c76cc91fa98410178a09f498db10050d0ec1634a660053d3005ab7be581f501"], ["ru", "uk", "bg", "sr", "be", "mk", "kk", "ky", "mn", "tg"]),
  thai: reader("thai", "th", "1d4adbbafb1034a2fd6618498575b81ea7b69f69", [7891015, "27618be66018f8598ac0a526a593f9f1cebf794e7eded93428e8fb016e537f5f"], [4667, "f6ba7fefc38ca1ff398ddafa75d67d16e0b3757c4e6c833adffee98a981766c9"], ["th"]),
  // Not Urdu: in its typefaces the letters of a word stand above each other, and one in five comes out wrong.
  arab: reader("arab", "arabic", "14aaedcd75825982689ecf5cd64ab33ee083215a", [7998947, "799113ebf267fbe742deb99eb36e8d42c9ddc5291ceacf92add41b4d52a59110"], [6165, "21368419e6c016c31db55d316d59e11c128e1913e6e6fe10287084710043d3a6"], ["ar", "fa"]),
  grek: reader("grek", "el", "8152b89d2ee0e1d4c92decab75fe75e5e3d836b6", [7808735, "2acf17fcaea2bc81b878e311e6263b8885f48bb03796f75f9f30ed3242bbaa6d"], [3317, "17d85b2fe2d2f24cd4ab07bcbc33e0c126859b956ced36e281dc65e2d0c1f0bf"], ["el"]),
  deva: reader("deva", "devanagari", "251aec19e36739540d35e2cc943f6aa7503b98e5", [7912311, "cb789212ce96c69d3e74728ae4309d179281d68cb3945d0616b67cafab41c986"], [5027, "9bd172dd26440c8ce94d1cde5d5baea6aefdc7cf3c5c8492e0beedef656d4e54"], ["hi", "mr", "ne", "sa"]),
};

export const SCRIPT_IDS = Object.keys(SCRIPT_READERS) as ScriptId[];
export const isScriptId = (v: unknown): v is ScriptId => typeof v === "string" && v in SCRIPT_READERS;
/** The reader for a language ("ko-KR" → "kore"); null: the one in the app reads it, or nobody does. */
export const scriptOf = (language: string): ScriptId | null => {
  const lang = language.toLowerCase().split("-")[0]!;
  return SCRIPT_IDS.find((id) => SCRIPT_READERS[id].languages.includes(lang)) ?? null;
};
