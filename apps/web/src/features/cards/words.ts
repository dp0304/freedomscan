/** How the values of a data card are called and shown. */
import { useMemo } from "react";
import { countryOf, type CardKey } from "@freedomscan/core";
import { displayValue, maskedValue } from "@freedomscan/core/cards";
import { useI18n, type MessageKey } from "../../i18n/index.tsx";

export interface CardWords {
  nameOf(key: CardKey): string;
  /** A day written out, "Male" for "M", the name of a country. Numbers that open doors stay hidden unless `reveal`. */
  shown(key: CardKey, value: string, reveal?: boolean): string;
  /** Back from the name of a country to its code. */
  stored(key: CardKey, value: string): string;
}

export function useCardWords(): CardWords {
  const { t, fmt, locale } = useI18n();
  return useMemo(
    () => ({
      nameOf: (key) => t(`cards.key.${key === "previousAddresses" ? "address" : key}` as MessageKey),
      shown(key, value, reveal = false) {
        const text = displayValue(key, value, { date: (d) => fmt.date(d), sex: (s) => t(`cards.sex.${s}`), country: (iso2) => countryOf(iso2)?.names[locale]?.[0] ?? null });
        return reveal ? text : maskedValue(key, text);
      },
      stored: (key, value) => (key === "nationality" ? (countryOf(value)?.iso3 ?? value) : value),
    }),
    [t, fmt, locale],
  );
}
