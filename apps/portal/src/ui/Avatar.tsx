import { folderHue } from "@freedomscan/ui/hues";

/** The first letter of a name on a colour of its own. The name always stands next to it. */
export function Avatar({ name, size = 28 }: { name: string; size?: number }) {
  return (
    <span className="avatar" data-hue={folderHue({ name })} style={{ width: size, height: size, fontSize: Math.round(size * 0.46) }} aria-hidden="true">
      {[...name.trim()][0]?.toUpperCase() ?? ""}
    </span>
  );
}
