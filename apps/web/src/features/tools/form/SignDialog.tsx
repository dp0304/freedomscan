/** A signature for one line of a form. Nothing is ever signed by itself. */
import { useState } from "react";
import { Button, Dialog } from "@freedomscan/ui";
import { useI18n } from "../../../i18n/index.tsx";
import { type Ink as Written, SignatureMaker } from "../signature.tsx";
import type { Ink } from "./answers.ts";

interface Props {
  open: boolean;
  /** Which line it is for. */
  name: string;
  /** Something stands there already. */
  signed: boolean;
  /** What was written last on this form. */
  last: Ink | null;
  onClose: () => void;
  onUse: (ink: Ink) => void;
  onRemove: () => void;
}

export function SignDialog({ open, name, signed, last, onClose, onUse, onRemove }: Props) {
  const { t } = useI18n();
  const [ink, setInk] = useState<Written | null>(null);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("form.sign.title")}
      description={name}
      closeLabel={t("shell.close")}
      footer={
        <>
          {signed ? (
            <Button variant="text" icon="trash" onClick={onRemove}>
              {t("form.sign.remove")}
            </Button>
          ) : null}
          <Button variant="primary" icon="pen" disabled={!ink} onClick={() => ink && onUse({ id: `ink-${Date.now().toString(36)}`, url: ink.url, width: ink.width, height: ink.height })}>
            {t("form.sign.use")}
          </Button>
        </>
      }
    >
      <div className="sign-form">
        {last ? (
          <button type="button" className="sign-form__last" onClick={() => onUse(last)}>
            <img src={last.url} alt="" />
            <span>{t("form.sign.last")}</span>
          </button>
        ) : null}
        <SignatureMaker onInk={setInk} />
      </div>
    </Dialog>
  );
}
