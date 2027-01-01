import { addDays } from "@repo/definition/time";
import { DateField } from "@repo/ui";
import type { ComponentProps } from "react";

import { useWords } from "../../i18n/words.ts";
import { useClock } from "../../shell/site.ts";
import { words } from "./words.ts";

/** Two weeks from now, as a date of the site. */
export const useUsualDue = () => {
  const { today } = useClock();
  return addDays(today, 14);
};

/** The last day to pay a bill. */
export function DueField({
  hint,
  ...field
}: Omit<ComponentProps<typeof DateField>, "label" | "min" | "max">) {
  const text = useWords(words);
  const { today } = useClock();
  return (
    <DateField
      label={text.due}
      hint={hint}
      min={today}
      max={Temporal.PlainDate.from(today).add({ years: 1 }).toString()}
      {...field}
    />
  );
}
