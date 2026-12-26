/// <reference lib="webworker" />
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import wasm from "zxing-wasm/reader/zxing_reader.wasm?url";
import { serve } from "../serve.ts";

serve<Blob, string[]>(
  async (picture) => {
    // A slip of the Taiwanese e-invoice has two next to each other.
    const found = await readBarcodes(picture, { formats: ["QRCode"], tryHarder: true, maxNumberOfSymbols: 8 });
    return found.filter((c) => c.isValid && c.text).map((c) => c.text);
  },
  // From our own site: the library would fetch it from a server for everybody.
  () => prepareZXingModule({ overrides: { locateFile: () => new URL(wasm, self.location.href).href }, fireImmediately: true }),
);
