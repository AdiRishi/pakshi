import { dayOf } from "@repo/definition/time";
import {
  Button,
  CheckField,
  DateField,
  FormDialog,
  Loaded,
  Mark,
  NumberField,
  Section,
  SelectField,
  TextField,
  TextLink,
  useForm,
  useFormat,
  useNow,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useState } from "react";

import { api, ask, type Answer } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { refreshShopAndMoney } from "../../money/data.ts";
import { useRecorded } from "../../mutations/use-recorded.ts";
import { useClock } from "../../shell/site.ts";
import { followsSales } from "../data.ts";
import { useLocations, type Item } from "./items.ts";
import { words } from "./words.ts";

type Delivery = Answer<"stock.expected">[number];
type Action = { kind: "add" } | { kind: "arrive" | "move"; row: Delivery };

/** What a supplier still sends, and which orders wait for it. */
export function Incoming({ item }: { item: Item }) {
  const text = useWords(words);
  const { day, number } = useFormat();
  const locations = useLocations();
  const [action, setAction] = useState<Action>();
  const query = useQuery({ ...ask("stock.expected", { item: item.id }), ...followsSales });
  return (
    <Section
      title={text.deliveries}
      action={{
        label: text.add,
        icon: <Plus aria-hidden />,
        onAction: () => setAction({ kind: "add" }),
      }}
    >
      <Loaded from={query}>
        {(rows) => (
          <>
            {!rows.length && <p className="text-muted-foreground">{text.noDeliveries}</p>}
            {rows.some((row) => row.sells && row.late) && <p>{text.paused}</p>}
            {rows.map((row) => (
              <section
                key={row.id}
                className="border-border grid gap-1.5 border-t pt-3"
                aria-label={`${number(row.units)} · ${day(row.day)}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                  <div>
                    <h3 className="font-semibold">
                      {number(row.units)} · {day(row.day)}{" "}
                      {row.late && <Mark tone="bad">{text.late}</Mark>}
                    </h3>
                    <p className="text-muted-foreground">
                      {[
                        locations.isSeveral && text.toPlace(locations.nameOf(row.location)),
                        row.sells ? text.waiting(row.waiting) : text.noOrders,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      label={text.arrive}
                      onAction={() => setAction({ kind: "arrive", row })}
                    />
                    <Button
                      label={text.move}
                      variant="quiet"
                      onAction={() => setAction({ kind: "move", row })}
                    />
                  </div>
                </div>
                {row.note && <p className="wrap-anywhere">{row.note}</p>}
                {row.buyers.map((buyer) => (
                  <TextLink
                    key={buyer.number}
                    link={<Link to="/orders/$order" params={{ order: buyer.number }} />}
                  >
                    {text.order(buyer.number)} · {buyer.name}
                  </TextLink>
                ))}
              </section>
            ))}
          </>
        )}
      </Loaded>
      {action && <Write item={item} action={action} close={() => setAction(undefined)} />}
    </Section>
  );
}

function Write({ item, action, close }: { item: Item; action: Action; close: () => void }) {
  const text = useWords(words);
  const client = useQueryClient();
  const locations = useLocations();
  const today = dayOf(useNow(), useClock().timeZone);
  const { decision, settled } = useRecorded(refreshShopAndMoney);
  const row = action.kind === "add" ? null : action.row;
  const adding = action.kind === "add";
  const arriving = action.kind === "arrive";
  const canTell = row?.canTell && action.kind === "move";
  const form = useForm<{
    units: number | null;
    location: string | null;
    day: string | null;
    note: string;
    sells: boolean;
    more: boolean;
    tellBuyers: boolean;
  }>({
    saved: {
      units: row?.units ?? null,
      location: row?.location ?? "main",
      day: row?.day ?? null,
      note: "",
      sells: false,
      more: false,
      tellBuyers: Boolean(canTell),
    },
    required: adding ? ["units", "location", "day"] : arriving ? ["units"] : ["day"],
    check: ({ day, units, more }) => ({
      day: action.kind === "move" && day === action.row.day ? text.anotherDay : undefined,
      units:
        action.kind === "arrive" && more && (!units || units >= action.row.units)
          ? text.notAll(action.row.units)
          : undefined,
    }),
    save: async ({ units, location, day, note, sells, more, tellBuyers }) => {
      if (action.kind === "move" && day)
        await api.call("stock.reschedule", {
          id: action.row.id,
          day,
          from: action.row.day,
          tellBuyers,
        });
      const outcome =
        action.kind === "arrive" && units !== null
          ? await decision.send("stock.arrive", (once) => ({
              id: action.row.id,
              units,
              once,
              ...(more && { partial: true }),
            }))
          : adding && day && units !== null && location !== null
            ? await decision.send("stock.expect", (id) => ({
                id,
                item: item.id,
                location,
                units,
                day,
                note: note.trim() || null,
                sells,
              }))
            : undefined;
      if (outcome?.status !== "unanswered") await refreshShopAndMoney(client);
      return outcome && settled(outcome);
    },
  });
  return (
    <FormDialog
      isOpen
      onOpenChange={close}
      title={text[action.kind]}
      description={item.name ?? text.unnamed}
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
          {...(arriving && {
            max: action.row.units,
            hint: form.values.more ? undefined : text.arriveWhy,
          })}
          {...form.field("units")}
        />
      )}
      {arriving && (
        <CheckField label={text.isPartial} hint={text.isPartialWhy} {...form.field("more")} />
      )}
      {adding && locations.isSeveral && (
        <SelectField
          label={text.toWhere}
          choices={locations.open.map(({ id, name }) => ({ value: id, label: name }))}
          {...form.field("location")}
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
