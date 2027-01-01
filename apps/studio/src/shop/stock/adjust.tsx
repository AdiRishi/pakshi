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

import { useWords } from "../../i18n/words.ts";
import { refreshShopAndMoney } from "../../money/data.ts";
import { useRecorded, useRefusalWords } from "../../mutations/use-recorded.ts";
import { works, type Shelved } from "./entries.ts";
import { levelAt, readItem, useLocations, type Item } from "./items.ts";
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
  const { decision, settled } = useRecorded(refreshShopAndMoney);
  const explain = useRefusalWords();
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
      const outcome =
        work === "count"
          ? await decision.send("stock.count_level", (once) => ({
              once,
              item: item.id,
              location: at,
              revision: levelAt(seen, at)?.revision ?? 0,
              units,
              note,
            }))
          : await decision.send("stock.adjust", (once) => ({
              once,
              location: at,
              reason: work,
              lines: [{ item: item.id, units }],
              note,
            }));
      if (outcome.status === "unanswered" || outcome.status === "busy") return settled(outcome);
      const refreshing = refreshShopAndMoney(client);
      if (outcome.status === "saved") {
        await refreshing;
        return undefined;
      }
      const { refusal } = outcome;
      if (outcome.status === "refused" && refusal.code !== "condition") return settled(outcome);
      // The shop has said what became of their number, also if it can't say now what is there.
      const now = await readItem(client, item.id).catch(() => undefined);
      if (now) setSeen(now);
      const shelf = now && levelAt(now, at);
      const shown = now && (shelf?.isCounted ? number(shelf.onShelf ?? 0) : text.uncounted);
      if (outcome.status === "saved_earlier") {
        form.change("units", null);
        return { problem: text.savedBefore(shown) };
      }
      return {
        problem: explain({
          ...outcome,
          message: work === "count" ? text.isOther(shown) : refusal.message,
        }),
      };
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
