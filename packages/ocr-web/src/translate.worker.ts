/// <reference lib="webworker" />
/** Translates off the page's thread; the networks are fetched, checked and unpacked here too. */
import { createTongues } from "./tongues.ts";
import type { ToTongues } from "./wire.ts";

declare const self: DedicatedWorkerGlobalScope;

const hear = createTongues((m) => self.postMessage(m));
self.onmessage = (e: MessageEvent<ToTongues>) => void hear(e.data);
