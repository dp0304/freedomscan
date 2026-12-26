import { Scene } from "./Art.tsx";
import { ProgressBar } from "./controls.tsx";

/** Files on their way: how far, in words and as a bar. */
export function SendingCard({ value, text, note }: { value: number; text: string; note?: string }) {
  return (
    <div className="sending card" aria-live="polite">
      <Scene name="delivered" className="sending-art" />
      <p className="status-line">{text}</p>
      <ProgressBar value={value} label={text} />
      {note ? <p className="muted small">{note}</p> : null}
    </div>
  );
}
