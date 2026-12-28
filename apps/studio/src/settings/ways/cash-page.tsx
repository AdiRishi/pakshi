import { wireMoney } from "@repo/definition/wire";
import {
  CheckField,
  ChecksField,
  FieldRow,
  Fields,
  Form,
  Loaded,
  MoneyField,
  SwitchField,
  useForm,
  useFormat,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { api, type Answer } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { Page } from "../../shell/page.tsx";
import { useSite } from "../../shell/site.ts";
import { deliveriesQuery, type Delivery } from "../delivery/data.ts";
import { waysQuery } from "./data.ts";
import { words } from "./words.ts";

type Cash = Answer<"ways_to_pay.get">["cash"];

/** Whether buyers can pay whoever brings the order, and on which terms. */
export function CashPage() {
  const text = useWords(words);
  const ways = useQuery(waysQuery);
  const deliveries = useQuery(deliveriesQuery);
  return (
    <Page
      title={text.cash}
      back={{ label: text.title, link: <Link to="/settings/ways" /> }}
      saving={{ done: text.done }}
    >
      <Loaded from={ways}>
        {({ cash }) => (
          <Loaded from={deliveries}>
            {(all) => <CashForm cash={cash} deliveries={all.filter(({ collects }) => !collects)} />}
          </Loaded>
        )}
      </Loaded>
    </Page>
  );
}

function CashForm({ cash, deliveries }: { cash: Cash; deliveries: readonly Delivery[] }) {
  const text = useWords(words);
  const { money } = useFormat();
  const client = useQueryClient();
  const { languages, shop } = useSite();
  const currency = shop?.currency ?? "";
  const all = deliveries.map(({ id }) => id);
  const form = useForm({
    saved: {
      isOn: cash.isOn,
      fee: cash.fee.$money[0] || null,
      most: cash.most?.$money[0] ?? null,
      onlyWhole: cash.onlyWhole,
      deliveries: cash.deliveries ?? all,
    },
    check: ({ isOn, deliveries: chosen }) => ({
      deliveries: isOn && all.length > 0 && !chosen.length ? text.noDeliveries : undefined,
    }),
    save: async ({ isOn, fee, most, onlyWhole, deliveries: chosen }) => {
      await api.call("ways_to_pay.save_cash", {
        isOn,
        fee: wireMoney(fee ?? 0, currency),
        most: most === null ? null : wireMoney(most, currency),
        onlyWhole,
        // With all of them, one that staff add later is in it too.
        deliveries: all.every((id) => chosen.includes(id)) ? null : chosen,
      });
      await client.invalidateQueries({ queryKey: waysQuery.queryKey });
    },
  });
  return (
    <div className="max-w-xl">
      <Form form={form}>
        <Fields title={text.terms} description={text.cashWhy}>
          <SwitchField label={text.isOn} hint={text.isOnHint} {...form.field("isOn")} />
          {form.values.isOn && (
            <>
              <FieldRow>
                <MoneyField
                  label={text.fee}
                  hint={text.feeHint}
                  currency={currency}
                  {...form.field("fee")}
                />
                <MoneyField
                  label={text.most}
                  hint={text.mostHint}
                  currency={currency}
                  {...form.field("most")}
                />
              </FieldRow>
              {deliveries.length > 1 && (
                <ChecksField
                  label={text.deliveries}
                  choices={deliveries.map(({ id, name }) => ({
                    value: id,
                    label: name[languages[0]] ?? "",
                  }))}
                  {...form.field("deliveries")}
                />
              )}
              <CheckField
                label={text.onlyWhole(money(120_000, currency))}
                hint={text.onlyWholeHint}
                {...form.field("onlyWhole")}
              />
            </>
          )}
        </Fields>
      </Form>
    </div>
  );
}
