/** What is slow in @freedomscan/imaging, compiled from Rust: the same pictures in a third to a half of the time. */
import { installNative } from "@freedomscan/imaging/native";
import url from "@freedomscan/imaging/native.wasm?url";

async function load(): Promise<void> {
  installNative(await WebAssembly.compileStreaming(fetch(url)));
}
let loading: Promise<unknown> | undefined;

/** Once in each worker that works on pictures. It is there in no time; where it is not, or cannot run, the TypeScript begins. */
export const loadNative = (): Promise<unknown> => (loading ??= Promise.race([load().catch(() => {}), new Promise((done) => setTimeout(done, 1000))]));
