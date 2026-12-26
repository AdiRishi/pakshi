import {
  DateRangeField,
  download,
  FormDialog,
  RadioField,
  SelectField,
  useForm,
  type Days,
} from "@repo/ui";

import { api, type Question } from "../api.ts";
import { addDays, fromLocalInput } from "../format/clock.ts";
import { useWords } from "../i18n/words.ts";
import { useClock } from "../shell/site.ts";
import { periodsOf } from "./periods.ts";
import { words } from "./words.ts";

const lengths = { month: 1, quarter: 3 };
/** Mostly somebody wants the last one that is over. */
const lastOne = "1";

/** Gives all payments of a month, a quarter or other days as a file. */
export function ChoosePeriod({ onClose }: { onClose: () => void }) {
  const text = useWords(words);
  const clock = useClock();
  const midnight = (day: string) => fromLocalInput(`${day}T00:00`, clock);
  const form = useForm<{
    each: keyof typeof lengths | "days" | null;
    period: string | null;
    days: Days | null;
    by: Question<"money.export">["by"] | null;
  }>({
    saved: { each: "month", period: lastOne, days: null, by: "sale" },
    required: ({ each }) => ["by", "each", each === "days" ? "days" : "period"],
    save: async ({ each, period, days, by }) => {
      const chosen =
        each === "days"
          ? days && { from: midnight(days[0]), until: midnight(addDays(days[1], 1)) }
          : each && periodsOf(lengths[each], clock)[Number(period)];
      if (chosen?.from === undefined || chosen.until === undefined || !by) return;
      const { from, until } = chosen;
      const file = await api.call("money.export", { from, until, by });
      download({ name: file.name, type: "text/csv", content: file.csv });
      onClose();
    },
  });
  const { each } = form.values;
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.fileTitle}
      description={text.fileWhy}
      submit={text.download}
    >
      <RadioField
        label={text.whichDay}
        choices={[
          { value: "sale", label: text.bySale, hint: text.bySaleHint },
          { value: "payout", label: text.byPayout, hint: text.byPayoutHint },
        ]}
        {...form.field("by")}
      />
      <RadioField
        label={text.howLong}
        choices={[
          { value: "month", label: text.month },
          { value: "quarter", label: text.quarter },
          { value: "days", label: text.otherDays, hint: text.otherDaysHint },
        ]}
        {...form.field("each")}
        onChange={(next) => {
          form.change("each", next);
          form.change("period", lastOne);
        }}
      />
      {each === "days" ? (
        <DateRangeField label={text.whichDays} {...form.field("days")} />
      ) : (
        <SelectField
          label={text.whichPeriod}
          choices={periodsOf(lengths[each ?? "month"], clock).map(({ name }, at) => ({
            value: String(at),
            label: name,
          }))}
          {...form.field("period")}
        />
      )}
    </FormDialog>
  );
}
