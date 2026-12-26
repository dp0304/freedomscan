import type { InboxItem } from "@freedomscan/schema";
import { ArtIcon, faceOf } from "../ui/Art.tsx";
import { Icon } from "../ui/icons.tsx";
import type { ItemStatus } from "./checklist.ts";

/** The picture of a requested item, with a mark once it has pages. The words next to it say the same. */
export function ItemArt({ item, status = "empty", size = 40 }: { item: InboxItem; status?: ItemStatus; size?: number }) {
  return (
    <span className="item-art">
      <ArtIcon name={faceOf(item).icon} size={size} />
      {status === "empty" ? null : (
        <span className={`item-mark is-${status}`}>
          <Icon name={status === "ready" ? "check" : "more"} size={14} />
        </span>
      )}
    </span>
  );
}
