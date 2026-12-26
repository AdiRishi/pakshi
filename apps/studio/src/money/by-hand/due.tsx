import { dayOf } from "@repo/definition/values";
import { DateField } from "@repo/ui";
import type { ComponentProps } from "react";

import { useNow } from "../../format/now.ts";
import { useWords } from "../../i18n/words.ts";
import { useClock } from "../../shell/site.ts";
import { words } from "./words.ts";

const day = 86_400_000;

/** Two weeks from now, as a date of the site. */
export const useUsualDue = () => {
  const { timeZone } = useClock();
  return dayOf(useNow() + 14 * day, timeZone);
};

/** The last day to pay a bill. */
export function DueField({
  hint,
  ...field
}: Omit<ComponentProps<typeof DateField>, "label" | "min" | "max">) {
  const text = useWords(words);
  const { timeZone } = useClock();
  const now = useNow();
  return (
    <DateField
      label={text.due}
      hint={hint}
      min={dayOf(now, timeZone)}
      max={dayOf(now + 365 * day, timeZone)}
      {...field}
    />
  );
}
