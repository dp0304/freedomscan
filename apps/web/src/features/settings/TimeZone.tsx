import { useMemo, useState } from "react";
import { Banner, Button, Dialog, ListRow, SelectField, useToast } from "@freedomscan/ui";
import type { ApiClient } from "../../api/client.ts";
import { useServices } from "../../app/services.tsx";
import { useSubmit } from "../../components/states.tsx";
import { useI18n } from "../../i18n/index.tsx";
import { deviceZone, sameClock, timeThere, zoneChoices, zoneName } from "../../lib/time-zone.ts";

/** Where the server thinks somebody is: their reminders come at nine in the morning there. The browser has told it once. */
export function TimeZone({ api, zone }: { api: ApiClient; zone: string }) {
  const { t, locale } = useI18n();
  const { refreshMe } = useServices();
  const toast = useToast();
  const [choosing, setChoosing] = useState(false);
  const { busy, error, submit } = useSubmit();
  const here = deviceZone();
  const elsewhere = here && !sameClock(here, zone) ? here : null;
  const save = async (timeZone: string) => {
    await refreshMe(await api.call("PATCH /v1/me", { body: { timeZone } }));
    toast.show({ message: t("settings.account.zoneSaved", { zone: zoneName(timeZone, locale) }), tone: "success" });
  };
  return (
    <>
      <h2 className="section-header__title">{t("settings.account.zone")}</h2>
      <ListRow
        title={zoneName(zone, locale)}
        leadingIcon="clock"
        meta={t("settings.account.zoneHint", { time: timeThere(zone, locale) })}
        trailing={
          <Button size="sm" variant="secondary" onClick={() => setChoosing(true)} aria-label={t("settings.account.zoneChange")}>
            {t("act.change")}
          </Button>
        }
      />
      {elsewhere ? (
        <Banner tone="info" action={{ label: t("settings.account.zoneUse"), onClick: () => void submit(() => save(elsewhere)), loading: busy }}>
          {t("settings.account.zoneElsewhere", { zone: zoneName(elsewhere, locale), time: timeThere(elsewhere, locale) })}
        </Banner>
      ) : null}
      {error ? <Banner tone="error">{error}</Banner> : null}
      {choosing ? <ZoneDialog zone={zone} onClose={() => setChoosing(false)} onSave={(z) => save(z).then(() => setChoosing(false))} /> : null}
    </>
  );
}

function ZoneDialog({ zone, onClose, onSave }: { zone: string; onClose: () => void; onSave: (zone: string) => Promise<void> }) {
  const { t, locale } = useI18n();
  const [value, setValue] = useState(zone);
  const { busy, error, submit } = useSubmit();
  const options = useMemo(() => zoneChoices(locale, zone), [locale, zone]);
  return (
    <Dialog
      open
      onClose={onClose}
      title={t("settings.account.zone")}
      closeLabel={t("shell.close")}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("act.cancel")}
          </Button>
          <Button variant="primary" loading={busy} disabled={value === zone} onClick={() => void submit(() => onSave(value))}>
            {t("act.save")}
          </Button>
        </>
      }
    >
      <SelectField label={t("settings.account.zoneWhere")} value={value} options={options} onChange={(e) => setValue(e.currentTarget.value)} data-autofocus="" />
      {error ? <Banner tone="error">{error}</Banner> : null}
    </Dialog>
  );
}
