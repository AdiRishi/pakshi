import { dayOf } from "@repo/definition/values";
import { DateRangeField, SelectField, useUi } from "@repo/ui";
import type { ReactNode } from "react";

import { addDays } from "../format/clock.ts";
import { useNow } from "../format/now.ts";
import { useWords } from "../i18n/words.ts";
import { useClock } from "../shell/site.ts";
import { words } from "./time-words.ts";
import { periods, timeOf, usual, type TimeAddress } from "./times.ts";

interface ChooseTimeProps {
  address: TimeAddress;
  onChange: (address: TimeAddress) => void;
}

const other = "other";
const tenYears = 3652;

/** Chooses the days of a report: a period with a name, or any others. */
export function ChooseTime({ address, onChange }: ChooseTimeProps) {
  const text = useWords(words);
  const clock = useClock();
  const now = useNow();
  const { first, last } = timeOf(address, clock, now);
  const today = dayOf(now, clock.timeZone);
  return (
    <ChoosePeriod
      first={first}
      last={last}
      choices={[
        ...periods.map((value) => ({ value, label: text.periods[value] })),
        { value: other, label: text.other },
      ]}
      value={address.days ? other : (address.time ?? usual)}
      onChange={(next) => {
        if (next === other) onChange({ days: [first, last] });
        else onChange({ time: next });
      }}
    >
      {address.days && (
        <DateRangeField
          label={text.days}
          value={address.days}
          min={addDays(today, -tenYears)}
          max={today}
          onChange={(days) => {
            if (days) onChange({ days });
          }}
        />
      )}
    </ChoosePeriod>
  );
}

interface PeriodProps<Period extends string> {
  /** The days of the period, once they are known. */
  first: string | undefined;
  last: string | undefined;
  value: Period;
  choices: readonly { value: Period; label: string }[];
  onChange: (next: Period) => void;
  children?: ReactNode;
}

export function ChoosePeriod<Period extends string>({
  first,
  last,
  value,
  choices,
  onChange,
  children,
}: PeriodProps<Period>) {
  const text = useWords(words);
  const { language } = useUi();
  const days = new Intl.DateTimeFormat(language, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  return (
    <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
      <div className="w-56">
        <SelectField
          label={text.when}
          choices={choices}
          value={value}
          onChange={(next) => {
            if (next !== null) onChange(next);
          }}
        />
      </div>
      {children ||
        (first !== undefined && last !== undefined && (
          <p className="text-muted-foreground py-1.5">
            {days.formatRange(new Date(first), new Date(last))}
          </p>
        ))}
    </div>
  );
}
