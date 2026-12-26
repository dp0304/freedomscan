import type { IconArt, SceneArt } from "@freedomscan/ui/art/native";
import type { ImageMetadata } from "astro";

/**
 * The product's pictures (packages/ui/art), by name, with their size (no layout shift). Each stays a
 * file of its own: a page loads the ones it shows. Build time only.
 */
const byName = (files: Record<string, ImageMetadata>) =>
  new Map(Object.entries(files).map(([path, image]) => [path.slice(path.lastIndexOf("/") + 1, -".webp".length), image]));

const icons = byName(import.meta.glob<ImageMetadata>("../../../../packages/ui/art/icons/*.webp", { eager: true, import: "default" }));
const scenes = byName(import.meta.glob<ImageMetadata>("../../../../packages/ui/art/scenes/*.webp", { eager: true, import: "default" }));

function pick(from: Map<string, ImageMetadata>, name: string): ImageMetadata {
  const image = from.get(name);
  if (!image) throw new Error(`no picture "${name}" in packages/ui/art`);
  return image;
}

export const iconArt = (name: IconArt) => pick(icons, name);
export const sceneArt = (name: SceneArt) => pick(scenes, name);
