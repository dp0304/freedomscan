/** Marian's binary model file: a list of named tensors, and its settings as YAML. */
export interface Tensor {
  /** Offset in the file. */
  at: number;
  shape: readonly number[];
  bytes: number;
}

export interface ModelFile {
  tensors: ReadonlyMap<string, Tensor>;
  setting(key: string): string | undefined;
}

export function readModelFile(file: Uint8Array): ModelFile {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  let p = 0;
  const u64 = (): number => {
    const v = view.getUint32(p, true) + view.getUint32(p + 4, true) * 2 ** 32;
    p += 8;
    return v;
  };
  if (u64() !== 1) throw new Error("not a model file of a known version");
  const heads = Array.from({ length: u64() }, () => ({ name: u64(), type: u64(), dims: u64(), bytes: u64() }));
  const text = new TextDecoder();
  const names = heads.map((h) => text.decode(file.subarray(p, (p += h.name) - 1)));
  const shapes = heads.map((h) => Array.from({ length: h.dims }, () => (p += 4) && view.getInt32(p - 4, true)));
  // Padding up to the first tensor.
  const padding = u64();
  p += padding;
  const tensors = new Map<string, Tensor>();
  heads.forEach((h, i) => {
    tensors.set(names[i]!, { at: p, shape: shapes[i]!, bytes: h.bytes });
    p += h.bytes;
  });
  if (p !== file.byteLength) throw new Error("the model file is cut off");
  const yml = tensors.get("special:model.yml");
  const settings = new Map<string, string>();
  if (yml) for (const line of text.decode(file.subarray(yml.at, yml.at + yml.bytes)).split("\n")) {
    const m = /^([\w-]+): (.*?)\0*$/.exec(line);
    if (m) settings.set(m[1]!, m[2]!.replace(/^"(.*)"$/, "$1"));
  }
  return { tensors, setting: (k) => settings.get(k) };
}
