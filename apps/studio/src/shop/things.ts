import { describeThing } from "@repo/definition/values";
import { useTranslation } from "react-i18next";

/** Gives a function that lists some things in a sentence, such as "Moor jumper, S × 2 and Scarf". */
export function useThings() {
  const { i18n } = useTranslation();
  const list = new Intl.ListFormat(i18n.language);
  return (things: readonly Parameters<typeof describeThing>[0][]) =>
    list.format(things.map(describeThing));
}
