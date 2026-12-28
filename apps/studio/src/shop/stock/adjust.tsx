import { StaffRefusal } from "@repo/staff-client";
import {
  FormDialog,
  Mark,
  NumberField,
  SelectField,
  TextField,
  useForm,
  useFormat,
} from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { api } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { refreshShopAndMoney } from "../../money/data.ts";
import { works, type Shelved } from "./entries.ts";
import { levelAt, readItem, useLocations, wasRecorded, type Item } from "./items.ts";
import { words } from "./words.ts";

interface AdjustProps {
  item: Item;
  location: string;
  close: () => void;
}

/** One change to one shelf, with what it will say afterwards. */
export function Adjust({ item, location, close }: AdjustProps) {
  const text = useWords(words);
  const { number } = useFormat();
  const client = useQueryClient();
  const locations = useLocations();
  /** What somebody looks at while they count, also when a colleague changes it meanwhile. */
  const [seen, setSeen] = useState(item);
  const [once, setOnce] = useState(() => crypto.randomUUID());
  const form = useForm<{
    location: string | null;
    work: Shelved | null;
    units: number | null;
    note: string;
  }>({
    saved: { location, work: "count", units: null, note: "" },
    required: ["location", "work", "units"],
    save: async ({ location: at, work, units, note: typed }) => {
      if (at === null || work === null || units === null) return undefined;
      const note = typed.trim() || null;
      try {
        if (work === "count")
          await api.call("stock.count_level", {
            once,
            item: item.id,
            location: at,
            revision: levelAt(seen, at)?.revision ?? 0,
            units,
            note,
          });
        else
          await api.call("stock.adjust", {
            once,
            location: at,
            reason: work,
            lines: [{ item: item.id, units }],
            note,
          });
      } catch (error) {
        if (!(error instanceof StaffRefusal) || error.code !== "condition") throw error;
        const isRecorded = await wasRecorded(client, item.id, once);
        const now = await readItem(client, item.id);
        setSeen(now);
        // The shop has answered, so what they save next is another change.
        setOnce(crypto.randomUUID());
        await refreshShopAndMoney(client);
        const shelf = levelAt(now, at);
        const shown = shelf?.isCounted ? number(shelf.onShelf ?? 0) : text.uncounted;
        if (isRecorded) {
          form.change("units", null);
          return { problem: text.savedBefore(shown) };
        }
        return { problem: work === "count" ? text.isOther(shown) : error.message };
      }
      await refreshShopAndMoney(client);
      return undefined;
    },
  });
  const { work, units } = form.values;
  const level = levelAt(seen, form.values.location ?? location);
  const onShelf = level?.onShelf ?? 0;
  const after =
    units === null
      ? null
      : work === "count"
        ? units
        : work === "received"
          ? onShelf + units
          : onShelf - units;
  const promised = (level?.committed ?? 0) + (level?.held ?? 0);
  return (
    <FormDialog
      isOpen
      onOpenChange={close}
      title={text.adjustStock}
      description={item.name ?? text.unnamed}
      form={form}
      submit={work === "count" ? text.saveCount : text.saveChange}
      done={text.saved}
    >
      {locations.isSeveral && (
        <SelectField
          label={text.location}
          choices={locations.open.map(({ id, name }) => ({ value: id, label: name }))}
          {...form.field("location")}
        />
      )}
      <SelectField
        label={text.work}
        choices={works.flatMap((value) =>
          value === "warnings" ? [] : [{ value, label: text.works[value] }],
        )}
        {...form.field("work")}
      />
      <NumberField
        label={text.units[work ?? "count"]}
        hint={work === "count" ? text.why.count : undefined}
        min={work === "count" ? 0 : 1}
        {...form.field("units")}
      />
      <TextField label={text.note} hint={text.noteWhy} {...form.field("note")} />
      <dl className="bg-muted rounded-ui grid gap-1 p-3 tabular-nums">
        {(
          [
            [text.onHandNow, level?.isCounted ? number(onShelf) : text.uncounted],
            [text.promisedThere, promised > 0 && number(promised)],
            [text.after, after !== null && number(after)],
          ] as const
        ).map(
          ([label, value]) =>
            value !== false && (
              <div key={label} className="flex justify-between gap-4">
                <dt className="text-muted-foreground">{label}</dt>
                <dd>{value}</dd>
              </div>
            ),
        )}
        {after !== null && after < promised && (
          <div className="mt-1">
            <Mark tone="waiting">{text.fewerThanPromised}</Mark>
          </div>
        )}
      </dl>
    </FormDialog>
  );
}
