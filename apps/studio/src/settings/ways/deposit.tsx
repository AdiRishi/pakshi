import { timesFactor, mustFit } from "@repo/definition/numbers";
import { Fields, Form, NumberField, Section, useForm, useUi } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";

import { api, type Answer } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { useCan } from "../../shell/me.ts";
import { waysQuery } from "./data.ts";
import { words } from "./words.ts";

export function Deposit({ depositRate }: Pick<Answer<"ways_to_pay.get">, "depositRate">) {
  const text = useWords(words);
  const { language } = useUi();
  const can = useCan();
  const client = useQueryClient();
  const percent = new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 2 });
  const current =
    depositRate === null ? text.inFull : text.split(percent.format(depositRate / 10_000));
  const form = useForm({
    saved: { rate: depositRate === null ? null : depositRate / 100 },
    save: async ({ rate }) => {
      try {
        await api.call("ways_to_pay.save_deposit", {
          from: depositRate,
          rate: rate === null ? null : mustFit(timesFactor(1, rate, "half-up", 2)),
        });
      } finally {
        await client.invalidateQueries({ queryKey: waysQuery.queryKey });
      }
    },
  });
  if (!can("settings.edit")) return <Section title={text.deposit}>{current}</Section>;
  return (
    <Form form={form}>
      <Fields title={text.deposit} description={current}>
        <NumberField
          label={text.rate}
          hint={text.rateHint}
          decimals={2}
          min={0.01}
          max={99.99}
          unit="%"
          {...form.field("rate")}
        />
      </Fields>
    </Form>
  );
}
