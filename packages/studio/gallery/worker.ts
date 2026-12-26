/** Runs inside a Worker, as in the app's engine: draws one template and posts the PNG back to the script. */
import type { CardAspect, Lang } from "../src/compose/types.ts";
import { renderSample } from "../src/compose/index.ts";
import { useAndroidFonts } from "./android-fonts.ts";

export interface Job {
  name: string;
  template: string;
  lang: Lang;
  width: number;
  aspect?: CardAspect;
  /** `false`: leave the photo slot empty. */
  photo?: boolean;
  /** Replace the sample texts. */
  content?: Record<string, unknown>;
  /** A picture served by the script, for the photo slot. */
  picture?: string;
}

self.onmessage = async (e: MessageEvent<{ start?: { androidFonts: boolean }; job?: Job }>) => {
  try {
    if (e.data.start) {
      if (e.data.start.androidFonts) await useAndroidFonts("/fonts");
      self.postMessage({ ready: true });
      return;
    }
    const job = e.data.job as Job;
    const picture = job.picture ? await createImageBitmap(await (await fetch(job.picture)).blob()) : undefined;
    const t0 = performance.now();
    const canvas = await renderSample(job.template, {
      lang: job.lang,
      width: job.width,
      ...(job.aspect ? { aspect: job.aspect } : {}),
      ...(job.photo === false ? { photo: null } : picture ? { photo: picture } : {}),
      ...(job.content ? { content: job.content } : {}),
    });
    const ms = performance.now() - t0;
    const blob = await canvas.convertToBlob({ type: "image/png" });
    await fetch(`/save/${encodeURIComponent(job.name)}`, { method: "POST", body: blob });
    self.postMessage({ done: job.name, width: canvas.width, height: canvas.height, ms: Math.round(ms) });
  } catch (err) {
    self.postMessage({ failed: e.data.job?.name ?? "start", error: err instanceof Error ? (err.stack ?? err.message) : String(err) });
  }
};
