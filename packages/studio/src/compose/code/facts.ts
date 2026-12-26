/** What a screen has to know about codes before anything is drawn: no canvas, no templates. */
import type { QrPosterId } from "../types.ts";

export { qrText } from "./payload.ts";

/** The colour each sign is made of when `accent` isn't given. */
export const QR_POSTER_COLORS: Record<QrPosterId, string> = { "qr-poster-wifi": "#1F5A4C", "qr-poster-contact": "#2148E0", "qr-poster-link": "#E8552D" };
