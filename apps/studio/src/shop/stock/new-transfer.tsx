import { StaffRefusal } from "@repo/staff-client";
import {
  Button,
  Empty,
  FieldRow,
  Form,
  Loaded,
  NumberField,
  PickField,
  SelectField,
  TextField,
  toast,
  useForm,
  useFormat,
} from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useState, type ReactElement } from "react";

import { api, ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { refreshShopAndMoney } from "../../money/data.ts";
import { useMayOpen } from "../../shell/menu.tsx";
import { Page } from "../../shell/page.tsx";
import { levelAt, searchItems, useItems, useLocations, type Item, type Location } from "./items.ts";
import { words } from "./words.ts";

const route = getRouteApi("/studio/inventory/transfers/new");
const none: readonly string[] = [];

export function NewTransfer() {
  const text = useWords(words);
  const { items: ids = none, from } = route.useSearch();
  const locations = useLocations();
  const mayAdd = useMayOpen()("/settings/locations");
  const { query } = useItems(ids);
  const back = { label: text.transfers, link: <Link to="/inventory/transfers" /> };
  return (
    <Loaded from={locations.query}>
      {() => {
        if (!locations.isSeveral)
          return (
            <Page title={text.transferStock} back={back}>
              <Empty
                title={text.onePlace}
                action={
                  mayAdd
                    ? { label: text.addLocation, link: <Link to="/settings/locations/new" /> }
                    : undefined
                }
              >
                {text.onePlaceWhy}
              </Empty>
            </Page>
          );
        if (!ids.length)
          return <TransferForm back={back} chosen={[]} locations={locations.open} from={from} />;
        return (
          <Loaded from={query}>
            {({ items }) => (
              <TransferForm back={back} chosen={items} locations={locations.open} from={from} />
            )}
          </Loaded>
        );
      }}
    </Loaded>
  );
}

interface Line {
  readonly item: string;
  readonly units: number | null;
}
interface Values {
  readonly from: string | null;
  readonly to: string | null;
  readonly lines: readonly Line[];
  readonly note: string;
}

interface TransferFormProps {
  back: { readonly label: string; readonly link: ReactElement };
  chosen: readonly Item[];
  locations: readonly Location[];
  from: string | undefined;
}

function TransferForm({ back, chosen, locations, from }: TransferFormProps) {
  const text = useWords(words);
  const { number } = useFormat();
  const client = useQueryClient();
  const navigate = useNavigate();
  /** Names this transfer, so that saving it again after a lost answer sends the pieces once. */
  const [id] = useState(() => crypto.randomUUID());
  const [picked, setPicked] = useState<ReadonlyMap<string, Item>>(new Map());
  const start = locations.find((one) => one.id === from) ?? locations[0];
  const open = () =>
    navigate({
      to: "/inventory/transfers/$id",
      params: { id },
      replace: true,
      ignoreBlocker: true,
    });

  const [first] = chosen;
  const form = useForm<Values>({
    saved: {
      from: start?.id ?? null,
      to: locations.length === 2 ? (locations.find((one) => one !== start)?.id ?? null) : null,
      lines: chosen.map((item) => ({ item: item.id, units: null })),
      note: "",
    },
    required: ["from", "to", "lines"],
    check: ({ from: origin, to, lines }) => ({
      to: to !== null && to === origin ? text.otherPlace : undefined,
      ...(lines.every(({ units }) => !units) && lines.length > 0 && { lines: text.howManyEach }),
    }),
    save: async ({ from: origin, to, lines, note }) => {
      if (origin === null || to === null) return undefined;
      try {
        await api.call("stock.transfer", {
          id,
          from: origin,
          to,
          lines: lines.flatMap(({ item, units }) => (units ? [{ item, units }] : [])),
          note: note.trim() || null,
        });
      } catch (error) {
        if (!(error instanceof StaffRefusal) || error.code !== "condition") throw error;
        const [sent] = await client.query({ ...ask("stock.transfers", { id }), staleTime: 0 });
        await refreshShopAndMoney(client);
        if (!sent) return { problem: error.message };
        // The answer to the first try got lost, and they changed something since.
        toast.warning(text.sentBefore);
      }
      await refreshShopAndMoney(client);
      return undefined;
    },
  });
  const { lines } = form.values;
  // Asked again while the page is open, because buyers go on buying.
  const { itemOf } = useItems(lines.map(({ item }) => item));
  const known = (item: string) =>
    itemOf(item) ?? picked.get(item) ?? chosen.find((one) => one.id === item);
  const freeAt = (item: string) => {
    const found = known(item);
    if (!found || found.free === null || form.values.from === null) return 0;
    const level = levelAt(found, form.values.from);
    return Math.max(0, Math.min(level?.available ?? 0, found.free - found.held));
  };
  const nameOfStart = locations.find((one) => one.id === form.values.from)?.name ?? "";
  const change = (next: readonly Line[]) => form.change("lines", next);
  const choices = locations.map(({ id: value, name: label }) => ({ value, label }));

  return (
    <Page
      title={text.transferStock}
      back={back}
      facts={text.transferWhy}
      saving={{
        submit: text.sendTransfer,
        done: text.transferSent,
        isNew: true,
        onSaved: () => {
          open().catch(reportError);
        },
      }}
    >
      <Form form={form}>
        <div className="grid max-w-3xl gap-4">
          <FieldRow>
            <SelectField label={text.from} choices={choices} {...form.field("from")} />
            <SelectField label={text.to} choices={choices} {...form.field("to")} />
          </FieldRow>
          <ul aria-label={text.items} className="divide-border divide-y empty:hidden">
            {lines.map(({ item, units }) => {
              const found = known(item);
              const name = found?.name ?? text.unnamed;
              const free = freeAt(item);
              return (
                <li key={item} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2.5">
                  <span className="min-w-0 flex-1 basis-48">
                    <span className="block font-medium wrap-anywhere">{name}</span>
                    <span className="text-muted-foreground block">
                      {[found?.sku, text.freeThere(number(free), nameOfStart)]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  <div className="flex items-center gap-2">
                    <NumberField
                      label={text.numberOf(text.howMany, name)}
                      isLabelHidden
                      min={0}
                      max={free}
                      value={units}
                      onChange={(next) =>
                        change(
                          lines.map((line) =>
                            line.item === item ? { ...line, units: next } : line,
                          ),
                        )
                      }
                    />
                    <Button
                      isIconOnly
                      variant="quiet"
                      label={text.leaveOut(name)}
                      icon={<X aria-hidden />}
                      onAction={() => change(lines.filter((line) => line.item !== item))}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
          <PickField
            label={first ? text.addAnother : text.addItem}
            value={null}
            onChange={(found) => {
              if (found && !lines.some(({ item }) => item === found.value))
                change([...lines, { item: found.value, units: null }]);
            }}
            error={form.field("lines").error}
            search={async (typed, options) => {
              const { items, hasMore } = await searchItems(typed, options);
              setPicked(
                (now) => new Map([...now, ...items.map((item) => [item.id, item] as const)]),
              );
              return {
                hasMore,
                items: items.map((item) => ({
                  value: item.id,
                  label: item.name ?? text.unnamed,
                  ...(item.sku !== null && { hint: item.sku }),
                })),
              };
            }}
          />
          <TextField label={text.note} hint={text.transferNote} {...form.field("note")} />
        </div>
      </Form>
    </Page>
  );
}
