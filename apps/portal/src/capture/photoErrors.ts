import type { PictureKind } from "@freedomscan/imaging/picture-file";

/** This browser can't open the picture. `kind`: what it is, as far as its first bytes tell. */
export class DecodeError extends Error {
  readonly kind: PictureKind | null;
  constructor(kind: PictureKind | null) {
    super(`This browser can't open the picture (${kind ?? "unknown"})`);
    this.name = "DecodeError";
    this.kind = kind;
  }
}

/** What a photo's work ends with when somebody pressed "stop". */
export const stoppedError = (): Error => Object.assign(new Error("stopped"), { name: "AbortError" });
