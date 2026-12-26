import type { CaptureHint, DocumentKind, Quad } from "@freedomscan/imaging";
import { useCallback, useEffect, useRef, useState } from "react";
import { useT } from "../context.ts";
import { Icon } from "../ui/icons.tsx";
import { AutoCaptureGate } from "./autoCapture.ts";
import { DETECT_SIDE, liveDetector, lookFor, photoToPage, scaleQuad, warmUp } from "./cleanup.ts";
import type { Detector } from "./detector.ts";
import { grabFrame, MAX_PAGE_SIDE, rgbaToJpeg } from "./frames.ts";
import { pageOf, type CapturedPage } from "./types.ts";

export type CameraFailure = "denied" | "unavailable";

export interface CameraViewProps {
  /** Pages this camera session may still add (null = unlimited). */
  remaining: number | null;
  /** Pages the item already has (for "Page n captured" and "Done (n)"). */
  existing: number;
  lastThumbUrl?: string;
  /** Retake: one capture, then close. */
  single?: boolean;
  /** The shape of what is photographed. */
  expect?: DocumentKind;
  onCapture(page: CapturedPage): void;
  onClose(): void;
  onFailure(kind: CameraFailure): void;
}

/** ~5 fps detection; frames are skipped while the worker is still busy. */
const FRAME_MS = 200;
/** How long "Page 1 captured" stays in place of the hint. */
const SAID_MS = 1600;
/** Keep "Document found" on screen briefly through flickery frames. */
const FOUND_GRACE_MS = 700;
const MIN_QUAD_CONFIDENCE = 0.6;

interface Overlay {
  quad: Quad | null;
  locked: boolean;
  w: number;
  h: number;
  available: boolean;
  hint: CaptureHint | null;
  found: boolean;
  /** This page is taken; time to turn to the next one. */
  taken: boolean;
}

function cornerPath(q: Quad): string {
  const seg = (a: { x: number; y: number }, b: { x: number; y: number }) => ({ x: a.x + (b.x - a.x) * 0.18, y: a.y + (b.y - a.y) * 0.18 });
  return q
    .map((p, i) => {
      const prev = seg(p, q[(i + 3) % 4]!);
      const next = seg(p, q[(i + 1) % 4]!);
      return `M${prev.x},${prev.y} L${p.x},${p.y} L${next.x},${next.y}`;
    })
    .join(" ");
}

function guideQuad(w: number, h: number): Quad {
  const mx = w * 0.12;
  const my = h * 0.08;
  return [
    { x: mx, y: my },
    { x: w - mx, y: my },
    { x: w - mx, y: h - my },
    { x: mx, y: h - my },
  ];
}

/**
 * Browser camera (§8.2.1, §12.6 camera spec): live preview, edge overlay from @freedomscan/imaging
 * (Web Worker), auto-capture after 0.5 s stable, manual shutter, perspective fix + auto filter.
 * Always dark (§12.2). Without a working detector it becomes a plain manual camera.
 */
export default function CameraView(props: CameraViewProps) {
  const t = useT();
  const tRef = useRef(t);
  tRef.current = t;
  const videoRef = useRef<HTMLVideoElement>(null);
  const shutterRef = useRef<HTMLButtonElement>(null);
  const latest = useRef(props);
  latest.current = props;
  const [live, setLive] = useState(false);
  const [auto, setAuto] = useState(true);
  const [overlay, setOverlay] = useState<Overlay>({ quad: null, locked: false, w: 16, h: 9, available: true, hint: null, found: false, taken: false });
  const [pending, setPending] = useState(0);
  const [captured, setCaptured] = useState(0);
  const [flash, setFlash] = useState(0);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  const s = useRef({
    auto: true,
    closed: false,
    pending: 0,
    captured: 0,
    remainingAtOpen: props.remaining,
    // The list behind the camera grows with every capture; the count starts from here.
    existingAtOpen: props.existing,
    lastQuad: null as Quad | null,
    lastConfidence: 0,
    lastW: 0,
    lastFoundAt: 0,
    detector: null as Detector | null,
    gate: new AutoCaptureGate(),
  });

  useEffect(() => {
    s.current.auto = auto;
  }, [auto]);

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), SAID_MS);
    return () => clearTimeout(timer);
  }, [message]);

  const roomLeft = () => {
    const r = s.current.remainingAtOpen;
    return r === null ? Number.POSITIVE_INFINITY : r - s.current.captured - s.current.pending;
  };

  const capture = useCallback(
    async (how: "auto" | "manual") => {
      const st = s.current;
      const video = videoRef.current;
      if (!video || st.closed) return;
      if (roomLeft() <= 0) {
        setMessage({ text: tRef.current("camera.full"), ok: false });
        return;
      }
      const now = performance.now();
      if (how === "manual") st.gate.noteManualCapture(now);
      const full = grabFrame(video, MAX_PAGE_SIDE);
      if (!full) return;
      const quad = st.lastQuad && st.lastW && st.lastConfidence >= MIN_QUAD_CONFIDENCE ? scaleQuad(st.lastQuad, full.width / st.lastW) : null;
      st.pending += 1;
      setPending(st.pending);
      setFlash((f) => f + 1);
      try {
        navigator.vibrate?.(15);
      } catch {
        /* not supported */
      }
      try {
        const { expect } = latest.current;
        const made = await photoToPage(full, { quad, filter: lookFor(expect), find: expect ? { expect } : {} }, { camera: true }).catch(async () => {
          // The worker died with the picture: the camera is most likely still over the page.
          const again = grabFrame(video, MAX_PAGE_SIDE);
          if (!again) throw new Error("no picture");
          return { plain: await rgbaToJpeg(again), scan: null };
        });
        // Even if the camera was closed meanwhile, the page is kept (onCapture still runs).
        st.captured += 1;
        setCaptured(st.captured);
        latest.current.onCapture(pageOf(made, { source: "camera" }));
        setMessage({ text: tRef.current("camera.captured", { n: st.existingAtOpen + st.captured }), ok: true });
        if (latest.current.single) {
          st.closed = true;
          latest.current.onClose();
        }
      } catch {
        /* encoding failed; nothing to add */
      } finally {
        st.pending -= 1;
        setPending(st.pending);
      }
    },
    // Stable for the camera's lifetime: everything it reads lives in refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const st = s.current;
    const md = typeof navigator !== "undefined" ? navigator.mediaDevices : undefined;
    if (!md?.getUserMedia) {
      latest.current.onFailure("unavailable");
      return;
    }
    const canvas = document.createElement("canvas");

    const tick = async () => {
      if (cancelled) return;
      const video = videoRef.current;
      const det = st.detector;
      if (det && video && video.readyState >= 2 && document.visibilityState === "visible") {
        const frame = grabFrame(video, DETECT_SIDE, canvas);
        if (frame) {
          try {
            const r = await det.detect(frame, latest.current.expect);
            if (cancelled) return;
            const now = performance.now();
            const { locked, fire } = st.gate.update(r.detection, r.stable, now, st.auto && r.available);
            st.lastQuad = r.detection?.quad ?? null;
            st.lastConfidence = r.detection?.confidence ?? 0;
            st.lastW = frame.width;
            if (st.lastQuad && st.lastConfidence >= MIN_QUAD_CONFIDENCE) st.lastFoundAt = now;
            setOverlay({
              quad: st.lastQuad,
              locked,
              w: frame.width,
              h: frame.height,
              available: r.available,
              hint: r.hints[0] ?? null,
              found: now - st.lastFoundAt < FOUND_GRACE_MS,
              taken: st.gate.waiting,
            });
            if (fire) void capture("auto");
          } catch {
            /* skip this frame */
          }
        }
      }
      if (!cancelled) timer = setTimeout(tick, FRAME_MS);
    };

    (async () => {
      try {
        stream = await md.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        });
      } catch (e) {
        if (cancelled) return;
        const name = (e as { name?: string })?.name;
        latest.current.onFailure(name === "NotAllowedError" || name === "SecurityError" ? "denied" : "unavailable");
        return;
      }
      if (cancelled) {
        stream.getTracks().forEach((tr) => tr.stop());
        return;
      }
      const video = videoRef.current;
      if (!video) return;
      video.muted = true;
      video.srcObject = stream;
      try {
        await video.play();
      } catch {
        /* autoplay policies: the stream still renders once the user interacts */
      }
      if (cancelled) return;
      setLive(true);
      shutterRef.current?.focus();
      warmUp();
      try {
        st.detector = await liveDetector();
      } catch {
        st.detector = null;
        setOverlay((o) => ({ ...o, available: false }));
      }
      void tick();
    })();

    return () => {
      cancelled = true;
      st.closed = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((tr) => tr.stop());
    };
  }, [capture]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") latest.current.onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const total = s.current.existingAtOpen + captured + pending;
  const full = roomLeft() <= 0;
  let hint: string;
  if (!live) hint = t("camera.starting");
  else if (message) hint = message.text;
  else if (full) hint = t("camera.full");
  else if (!overlay.available) hint = t("camera.manual");
  else if (overlay.hint) hint = t(`camera.hint.${overlay.hint as "too_dark" | "glare" | "blurry"}`);
  else if (overlay.found && overlay.taken) hint = t("camera.next");
  else if (overlay.found) hint = t("camera.found");
  else hint = t("camera.searching");

  const quad = overlay.quad && overlay.available ? overlay.quad : null;

  return (
    <div className="camera" role="dialog" aria-modal="true" aria-label={t("camera.label")}>
      <video ref={videoRef} className="camera-video" playsInline muted autoPlay aria-hidden="true" />
      <svg className="camera-overlay" viewBox={`0 0 ${overlay.w} ${overlay.h}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        {quad ? (
          <>
            <polygon className={`quad-fill${overlay.locked ? " is-locked" : ""}`} points={quad.map((p) => `${p.x},${p.y}`).join(" ")} />
            <path className={`quad-corners${overlay.locked ? " is-locked" : ""}`} d={cornerPath(quad)} />
          </>
        ) : live && !overlay.available ? (
          <path className="quad-corners is-guide" d={cornerPath(guideQuad(overlay.w, overlay.h))} />
        ) : null}
      </svg>
      {flash > 0 ? <div key={flash} className="camera-flash" aria-hidden="true" /> : null}

      <div className="camera-top">
        <button
          type="button"
          className={`camera-chip${auto ? " is-on" : ""}`}
          aria-pressed={auto}
          onClick={() => setAuto((a) => !a)}
          disabled={!overlay.available}
        >
          <Icon name="auto" size={20} />
          {auto && overlay.available ? t("camera.autoOn") : t("camera.autoOff")}
        </button>
        <button type="button" className="camera-icon-btn" onClick={() => props.onClose()} aria-label={t("camera.close")}>
          <Icon name="close" />
        </button>
      </div>

      <p className="camera-hint" aria-live="polite">
        {message?.ok ? <Icon name="check_circle" size={20} /> : null}
        {hint}
      </p>

      <div className="camera-bottom">
        <div className={`camera-thumb${props.lastThumbUrl || pending > 0 ? "" : " is-empty"}`} aria-hidden="true">
          {props.lastThumbUrl ? <img key={props.lastThumbUrl} src={props.lastThumbUrl} alt="" /> : null}
          {pending > 0 ? <span className="camera-thumb-busy" /> : null}
        </div>
        <button
          ref={shutterRef}
          type="button"
          className="camera-shutter"
          aria-label={t("camera.shutter")}
          onClick={() => void capture("manual")}
          disabled={!live || full}
        >
          <span aria-hidden="true" />
        </button>
        {total > 0 && !props.single ? (
          <button type="button" className="camera-done" onClick={() => props.onClose()} disabled={pending > 0}>
            {t("camera.done", { count: total })}
          </button>
        ) : (
          <span />
        )}
      </div>
    </div>
  );
}
