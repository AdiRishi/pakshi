import { download, FormDialog, RadioField, SelectField, useForm } from "@repo/ui";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { useClock } from "../shell/site.ts";
import { periodsOf } from "./periods.ts";
import { words } from "./words.ts";

const lengths = { month: 1, quarter: 3 };
/** Mostly somebody wants the last one that is over. */
const lastOne = "1";

/** Gives all payments of a month or a quarter as a file. */
export function ChoosePeriod({ onClose }: { onClose: () => void }) {
  const text = useWords(words);
  const clock = useClock();
  const form = useForm<{ each: keyof typeof lengths | null; period: string | null }>({
    saved: { each: "month", period: lastOne },
    required: ["each", "period"],
    save: async ({ each, period }) => {
      const chosen = each && periodsOf(lengths[each], clock)[Number(period)];
      if (!chosen) return;
      const { from, until } = chosen;
      const file = await api.call("money.export", { from, until });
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
        label={text.howLong}
        choices={[
          { value: "month", label: text.month },
          { value: "quarter", label: text.quarter },
        ]}
        {...form.field("each")}
        onChange={(next) => {
          form.change("each", next);
          form.change("period", lastOne);
        }}
      />
      <SelectField
        label={text.whichPeriod}
        choices={periodsOf(lengths[each ?? "month"], clock).map(({ name }, at) => ({
          value: String(at),
          label: name,
        }))}
        {...form.field("period")}
      />
    </FormDialog>
  );
}
