import type { CSSProperties } from "react";
import type { IconArt, SceneArt } from "@freedomscan/ui/art/native";
import type { HueName } from "@freedomscan/ui/tokens";

export type { IconArt, SceneArt };

const byName = (files: Record<string, string>) => new Map(Object.entries(files).map(([path, url]) => [path.slice(path.lastIndexOf("/") + 1, -".webp".length), url]));
// Separate files, never inlined: a page loads the pictures it shows.
const icons = byName(import.meta.glob<string>("../../../../packages/ui/art/icons/*.webp", { eager: true, import: "default", query: "?url&no-inline" }));
const scenes = byName(import.meta.glob<string>("../../../../packages/ui/art/scenes/*.webp", { eager: true, import: "default", query: "?url&no-inline" }));

/** The illustrated icon of a tool. Its name always stands next to it, so it is silent for screen readers. */
export function ArtIcon({ name, size = 40, className = "" }: { name: IconArt; size?: number; className?: string }) {
  return <img src={icons.get(name)} width={size} height={size} alt="" loading="lazy" decoding="async" draggable={false} className={`art-icon ${className}`.trim()} />;
}

/** The picture of an empty page, on a tinted card of its own. */
export function EmptyScene({ name, hue }: { name: SceneArt; hue: HueName }) {
  return (
    <span className="empty-scene" data-hue={hue}>
      <Scene name={name} />
    </span>
  );
}

/** A picture of what a tool gives back, on the tint of its hue. The box around it sets the size. */
export function Scene({ name, className = "", style }: { name: SceneArt; className?: string; style?: CSSProperties }) {
  return <img src={scenes.get(name)} alt="" loading="lazy" decoding="async" draggable={false} className={`scene ${className}`.trim()} style={style} />;
}
