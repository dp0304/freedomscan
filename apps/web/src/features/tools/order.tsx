/** Files in an order: what gets merged, the photos of a document. */
import { useEffect, useState, type ReactNode } from "react";
import { Button, Icon } from "@freedomscan/ui";
import { useI18n } from "../../i18n/index.tsx";

/** One item of a list taken to another place. */
export const moved = <T,>(list: T[], from: number, to: number): T[] => {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};

/** Cards that can be put in order: dragged with a mouse, or moved with the arrows under them. The last one adds more. */
export function OrderGrid<T>({ items, onChange, name, card, onAdd, addLabel, label }: { items: T[]; onChange: (items: T[]) => void; name: (item: T) => string; card: (item: T) => ReactNode; onAdd: () => void; addLabel: string; label: string }) {
  const { t } = useI18n();
  const [held, setHeld] = useState<number | null>(null);
  return (
    <ol className="order-grid" aria-label={label}>
      {items.map((item, i) => (
        <li
          key={name(item) + String(i)}
          className={`order-card${held === i ? " order-card--held" : ""}`}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = "move";
            setHeld(i);
          }}
          onDragOver={(e) => {
            if (held === null) return;
            e.preventDefault();
            if (held === i) return;
            onChange(moved(items, held, i));
            setHeld(i);
          }}
          onDrop={(e) => e.preventDefault()}
          onDragEnd={() => setHeld(null)}
        >
          <span className="order-card__n">{i + 1}</span>
          <Button className="order-card__remove" size="sm" variant="ghost" icon="close" iconOnly onClick={() => onChange(items.filter((_, j) => j !== i))}>
            {`${t("act.remove")}: ${name(item)}`}
          </Button>
          {card(item)}
          <span className="order-card__moves">
            <Button size="sm" variant="text" icon="arrowLeft" iconOnly disabled={i === 0} onClick={() => onChange(moved(items, i, i - 1))}>
              {`${t("tools.merge.moveUp")}: ${name(item)}`}
            </Button>
            <Button size="sm" variant="text" icon="arrowRight" iconOnly disabled={i === items.length - 1} onClick={() => onChange(moved(items, i, i + 1))}>
              {`${t("tools.merge.moveDown")}: ${name(item)}`}
            </Button>
          </span>
        </li>
      ))}
      <li className="order-add">
        <button type="button" onClick={onAdd}>
          <Icon name="plus" size={22} />
          {addLabel}
        </button>
      </li>
    </ol>
  );
}

/** What an image file on such a card shows. */
export function ImageCover({ file }: { file: File }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const mine = URL.createObjectURL(file);
    setUrl(mine);
    return () => URL.revokeObjectURL(mine);
  }, [file]);
  return (
    <>
      <span className="order-card__paper">{url ? <img src={url} alt="" draggable={false} onError={() => setUrl(null)} /> : <Icon name="image" size={28} />}</span>
      <span className="order-card__name">{file.name}</span>
    </>
  );
}
