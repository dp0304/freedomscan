/**
 * The network that reads formulas: Pix2Text-MFR 1.0 by Breezedeus (MIT; it started from Microsoft's
 * TrOCR, MIT), int8, exported again with a memory for the decoder. The three files are downloaded
 * once; `graph/build.py` joins them into one graph that comes with the app.
 */
const REPO = "allahurodrigues/pix2text-mfr-int8-kv";
const REVISION = "5898078734e94d1a83047245e43fe9c8d66ae202";

const file = (name: string, bytes: number, sha256: string) => ({ name, bytes, sha256, urls: [`https://huggingface.co/${REPO}/resolve/${REVISION}/${name}`, `https://hf-mirror.com/${REPO}/resolve/${REVISION}/${name}`] as readonly string[] });

export const FORMULA_MODEL = {
  licence: "MIT",
  source: `https://huggingface.co/${REPO}/tree/${REVISION}`,
  /** The graph refers to them by these names and has to lie in the same folder. */
  files: [
    file("encoder_model_quantized.onnx", 23_895_824, "7a1a0b2152f4b2fc0ab86ca1de47224724e4198ba237f3d75650175427184d12"),
    file("decoder_model_quantized.onnx", 9_294_554, "e13b85a47701d8a45754a92109eea0e064d167808f34b64e3ee4a58d672d106d"),
    file("decoder_with_past_model_quantized.onnx", 8_021_211, "8c872acc11d0d8dbb7a07f1da49942456c5cdd5c2fda90fdea2b56c7a35af8e1"),
  ],
  /** Name of the joined graph. */
  graph: "formula.onnx",
} as const;
