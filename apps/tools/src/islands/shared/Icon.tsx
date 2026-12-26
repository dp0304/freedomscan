/**
 * Inline outline icons (24 grid, 1.75 stroke, round caps — §12.5 custom-icon rules). Decorative by
 * default (aria-hidden); controls always carry a text label.
 */
export type IconName =
  | "upload"
  | "camera"
  | "download"
  | "check"
  | "warn"
  | "info"
  | "up"
  | "down"
  | "rotate"
  | "close"
  | "shield"
  | "file"
  | "left"
  | "right"
  | "sparkle"
  | "undo"
  | "eraser"
  | "brush"
  | "plus"
  | "reset"
  | "corners"
  | "stop";

const PATHS: Record<IconName, string> = {
  upload: "M12 16V4m0 0-5 5m5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3",
  camera: "M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8",
  download: "M12 4v12m0 0-5-5m5 5 5-5M4 20h16",
  check: "M5 12.5 10 17 19 7",
  warn: "M12 4 2.5 20h19zM12 10v4m0 3v.01",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18m0-10v6m0-9v.01",
  up: "M12 19V5m0 0-6 6m6-6 6 6",
  down: "M12 5v14m0 0-6-6m6 6 6-6",
  rotate: "M20 12a8 8 0 1 1-2.34-5.66M20 4v5h-5",
  close: "M6 6l12 12M18 6 6 18",
  shield: "M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6zM9 12l2 2 4-4",
  file: "M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7zM14 3v4h4",
  left: "M19 12H5m0 0 6-6m-6 6 6 6",
  right: "M5 12h14m0 0-6-6m6 6-6 6",
  sparkle: "M10 3.5l1.7 4.8 4.8 1.7-4.8 1.7L10 16.5l-1.7-4.8L3.5 10l4.8-1.7zM18 14.5l.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9z",
  undo: "M9 14 4.5 9.5 9 5M4.5 9.5H15a5 5 0 0 1 0 10h-3.5",
  eraser: "m14.4 4.6 5 5a1.5 1.5 0 0 1 0 2.1l-7.3 7.3H8l-3.4-3.4a1.5 1.5 0 0 1 0-2.1l7.7-8.9a1.5 1.5 0 0 1 2.1 0zM8.7 9.7l5.6 5.6M12 19h8",
  brush: "M19.5 4.5 11 13M10.5 13.5c-2.3 0-3.8 1.5-3.8 3.7 0 1.4-.7 2.4-2.2 3.3 3.2.6 7.4-.2 8-3.4.3-1.8-.5-3.6-2-3.6z",
  plus: "M12 5v14M5 12h14",
  reset: "M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4.5v4h4",
  corners: "M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4M8.5 8.5h7v7h-7z",
  stop: "M7.5 6h9A1.5 1.5 0 0 1 18 7.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 16.5v-9A1.5 1.5 0 0 1 7.5 6z",
};

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
