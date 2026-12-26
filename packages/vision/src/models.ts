/**
 * The networks: where they come from, their licences, sizes and hashes. Revisions are pinned.
 * Apps download them when they are first needed; `scripts/fetch-models.ts` gets them for tests.
 */
export interface NetFile {
  /** Name on the device and in `models/`. */
  name: string;
  /** Tried in this order. The second host serves the same files in mainland China. */
  urls: readonly string[];
  bytes: number;
  /** Of the file, lower case hex. */
  sha256: string;
  license: string;
  source: string;
}

const hf = (path: string): string[] => [`https://huggingface.co/${path}`, `https://hf-mirror.com/${path}`];

/** Faces, eyes and mouth. Small enough to be a part of every app. */
export const FACES: NetFile = {
  name: "yunet.onnx",
  urls: hf("pollen-robotics/face_detection_yunet_2026may/resolve/2b8e922362946a0db67e861bae0f77826980effd/face_detection_yunet_2026may.onnx"),
  bytes: 229_738,
  // The same file as models/face_detection_yunet/face_detection_yunet_2026may.onnx of opencv_zoo at 26cc381e.
  sha256: "ebafce4e3c118d6554634be5c27ab333b4c047a9a8c3faf1d7cf93101c22f0f0",
  license: "MIT",
  source: "YuNet, https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet",
};

/** Cutting people out: first who it is, then every hair. */
export const PORTRAIT: { person: NetFile; hair: NetFile } = {
  person: {
    name: "modnet.onnx",
    urls: hf("Xenova/modnet/resolve/fa2fa546052fba4c08921230a26cc69a333fca12/onnx/model_fp16.onnx"),
    bytes: 12_984_781,
    sha256: "25f165da9bfd30830a575f1f0490f1acd995975cb349bc02f3d79332e1fe5cf6",
    license: "Apache-2.0",
    source: "MODNet photographic portrait matting, https://github.com/ZHKKKe/MODNet",
  },
  hair: {
    name: "vitmatte.onnx",
    urls: hf("Xenova/vitmatte-small-composition-1k/resolve/6bc1297f6140f055a227b6d2cfe8c093281f35d2/onnx/model_quantized.onnx"),
    bytes: 27_499_369,
    sha256: "8216103d998864e122333e17d7d346feb1d6558d96bf08695a9838dba4f114e0",
    license: "Apache-2.0",
    source: "ViTMatte small, https://huggingface.co/hustvl/vitmatte-small-composition-1k",
  },
};

/** Small and spoiled photos made clean and twice as large. */
export const CLEAR: NetFile = {
  name: "nerve2x.onnx",
  urls: hf("Phips/NERVE/resolve/f096235d764d851c4264ce853bf66f2d8a7f7111/onnx/2x_NERVE_OTF_gan_1x3xHxW_fp32_op20.onnx"),
  bytes: 7_145_533,
  sha256: "85a6f5d8afc1b8cd1d2513ab6f87dafc083c921e9d5a7fb948ccaa98f3c7cb38",
  license: "Apache-2.0",
  source: "NERVE 2x OTF GAN by Philip Hofmann, trained on CC0 pictures, https://huggingface.co/Phips/NERVE",
};

export const ALL_FILES: readonly NetFile[] = [FACES, PORTRAIT.person, PORTRAIT.hair, CLEAR];
