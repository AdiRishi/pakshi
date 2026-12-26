import { dayOf, nameOfThing } from "@repo/definition/values";
import {
  Button,
  CheckField,
  DateField,
  FormDialog,
  Loaded,
  Mark,
  NumberField,
  SidePanel,
  TextField,
  TextLink,
  useForm,
  useFormat,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { api, ask, type Answer } from "../../api.ts";
import { useNow } from "../../format/now.ts";
import { useWords } from "../../i18n/words.ts";
import { refreshShopAndMoney } from "../../money/data.ts";
import { useClock } from "../../shell/site.ts";
import { followsSales, type Stock } from "../data.ts";
import { words } from "./words.ts";

type Delivery = Answer<"stock.expected">[number];
type Action = { kind: "add" } | { kind: "arrive" | "move"; row: Delivery };

export function Expected({ item, close }: { item: Stock; close: () => void }) {
  const text = useWords(words);
  const { day, number } = useFormat();
  const [action, setAction] = useState<Action>();
  const query = useQuery({ ...ask("stock.expected", { variant: item.variant }), ...followsSales });
  return (
    <SidePanel isOpen onOpenChange={close} title={nameOfThing(item)} description={text.expected}>
      <Loaded from={query}>
        {(rows) => (
          <div className="grid gap-5">
            {rows.some((row) => row.sells && row.late) && <p>{text.paused}</p>}
            {rows.map((row) => (
              <section key={row.id} className="border-border grid gap-2 border-b pb-5">
                <h3 className="font-semibold">
                  {number(row.units)} · {day(row.day)}{" "}
                  {row.late && <Mark tone="bad">{text.late}</Mark>}
                </h3>
                {row.note && <p className="wrap-anywhere">{row.note}</p>}
                <p className="text-muted-foreground">
                  {row.sells ? text.waiting(row.waiting) : text.noOrders}
                </p>
                {row.buyers.map((buyer) => (
                  <TextLink
                    key={buyer.number}
                    link={<Link to="/orders/$order" params={{ order: buyer.number }} />}
                  >
                    {text.order(buyer.number)} · {buyer.name}
                  </TextLink>
                ))}
                <div className="flex flex-wrap gap-2">
                  <Button label={text.arrive} onAction={() => setAction({ kind: "arrive", row })} />
                  <Button label={text.move} onAction={() => setAction({ kind: "move", row })} />
                </div>
              </section>
            ))}
            <Button label={text.add} onAction={() => setAction({ kind: "add" })} />
          </div>
        )}
      </Loaded>
      {action && <Write item={item} action={action} close={() => setAction(undefined)} />}
    </SidePanel>
  );
}

function Write({ item, action, close }: { item: Stock; action: Action; close: () => void }) {
  const text = useWords(words);
  const client = useQueryClient();
  const today = dayOf(useNow(), useClock().timeZone);
  const [id] = useState(() => crypto.randomUUID());
  const row = action.kind === "add" ? null : action.row;
  const adding = action.kind === "add";
  const arriving = action.kind === "arrive";
  const canTell = row?.canTell && action.kind === "move";
  const form = useForm<{
    units: number | null;
    day: string | null;
    note: string;
    sells: boolean;
    tellBuyers: boolean;
  }>({
    saved: {
      units: row?.units ?? null,
      day: row?.day ?? null,
      note: "",
      sells: false,
      tellBuyers: Boolean(canTell),
    },
    required: adding ? ["units", "day"] : arriving ? ["units"] : ["day"],
    check: ({ day }) => ({
      day: action.kind === "move" && day === action.row.day ? text.anotherDay : undefined,
    }),
    save: async ({ units, day, note, sells, tellBuyers }) => {
      if (action.kind === "arrive" && units !== null)
        await api.call("stock.arrive", { id: action.row.id, units });
      if (action.kind === "move" && day)
        await api.call("stock.reschedule", {
          id: action.row.id,
          day,
          from: action.row.day,
          tellBuyers,
        });
      if (adding && day && units !== null)
        await api.call("stock.expect", {
          id,
          variant: item.variant,
          units,
          day,
          note: note.trim() || null,
          sells,
        });
      await refreshShopAndMoney(client);
    },
  });
  return (
    <FormDialog
      isOpen
      onOpenChange={close}
      title={text[action.kind]}
      description={nameOfThing(item)}
      form={form}
      submit={
        arriving
          ? text.received
          : canTell && form.values.tellBuyers
            ? text.saveAndTell
            : text.confirm
      }
      done={text.saved}
    >
      {(adding || arriving) && (
        <NumberField
          label={arriving ? text.arrived : text.expectedUnits}
          min={arriving ? 0 : 1}
          {...(arriving && { max: action.row.units, hint: text.arriveWhy })}
          {...form.field("units")}
        />
      )}
      {!arriving && <DateField label={text.day} min={today} {...form.field("day")} />}
      {adding && (
        <>
          <TextField label={text.note} {...form.field("note")} />
          <CheckField label={text.sell} hint={text.sellWhy} {...form.field("sells")} />
        </>
      )}
      {canTell && <CheckField label={text.tell} {...form.field("tellBuyers")} />}
    </FormDialog>
  );
}
