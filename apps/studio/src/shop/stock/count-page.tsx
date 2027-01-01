import { decide, type Decision } from "@repo/staff-client";
import {
  DataTable,
  FieldRow,
  Form,
  NumberField,
  SelectField,
  TextField,
  toast,
  useCursorPages,
  useForm,
  useFormat,
  useUi,
  type Column,
  type ListView,
} from "@repo/ui";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";

import { api, ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { backToList } from "../../lists/way.ts";
import { refreshShopAndMoney } from "../../money/data.ts";
import { useRefusalWords } from "../../mutations/use-recorded.ts";
import { words as mutationWords } from "../../mutations/words.ts";
import { usePageNames } from "../../shell/menu.tsx";
import { Page } from "../../shell/page.tsx";
import { followsSales } from "../data.ts";
import { useColumn } from "../orders/use-column.ts";
import { readCount } from "./counting.ts";
import {
  filledIn,
  saveEntries,
  typeEntry,
  works,
  type Entries,
  type Filled,
  type Shelved,
  type Work,
} from "./entries.ts";
import { inventoryWay } from "./inventory-page.tsx";
import { levelAt, mostItems, readItem, useLocations, type Item } from "./items.ts";
import { OnHand } from "./numbers.tsx";
import { words } from "./words.ts";

const route = getRouteApi("/studio/inventory/count");
const pageSize = 50;
const main = "main";

/** Whoever counts goes along a shelf and types one number after the other, in one place. */
export function CountPage() {
  const text = useWords(words);
  const names = usePageNames();
  const { at, items: ids } = route.useSearch();
  const navigate = useNavigate();
  const locations = useLocations();
  const [work, setWork] = useState<Work>("count");
  const [isWriting, setIsWriting] = useState(false);
  const here = locations.open.find(({ id }) => id === at)?.id ?? main;
  const fields = (
    <>
      <SelectField
        label={text.work}
        choices={works.map((value) => ({ value, label: text.works[value] }))}
        value={work}
        onChange={(next) => next && setWork(next)}
        isDisabled={isWriting}
        hint={isWriting ? text.changeFirst : undefined}
      />
      {locations.isSeveral && work !== "warnings" && (
        <SelectField
          label={text.location}
          choices={locations.open.map(({ id, name }) => ({ value: id, label: name }))}
          value={here}
          onChange={(next) => {
            if (!next) return;
            navigate({
              to: "/inventory/count",
              search: (now) => ({ ...now, at: next }),
              replace: true,
            }).catch(reportError);
          }}
          isDisabled={isWriting}
        />
      )}
    </>
  );
  const props = { ids, fields, onWriting: setIsWriting };
  const isWarnings = work === "warnings";
  const heading = {
    title: isWarnings ? text.works.warnings : text.countStock,
    back: {
      label: names.stock,
      link: <Link to="/inventory" {...backToList(inventoryWay)} />,
    },
    facts: text.why[work],
  };
  return isWarnings ? (
    <Warnings heading={heading} {...props} />
  ) : (
    <Shelf key={`${work} ${here}`} heading={heading} work={work} location={here} {...props} />
  );
}

interface WritingProps {
  heading: Pick<ComponentProps<typeof Page>, "title" | "back" | "facts">;
  /** Only these, if somebody chose them in the list. */
  ids: readonly string[] | undefined;
  fields: ReactNode;
  onWriting: (isWriting: boolean) => void;
}

/** The rows, with a search that a scanner can use and a column that somebody can paste into. */
function useRows(ids: readonly string[] | undefined, location?: string) {
  const text = useWords(words);
  const [view, setView] = useState<ListView>({
    id: "all",
    search: "",
    filters: {},
    sort: null,
    columns: null,
  });
  const { cursor, pages } = useCursorPages(view);
  const show = view.id === "uncounted" ? "uncounted" : "all";
  const asked = {
    show,
    search: view.search.trim() || null,
    limit: ids ? mostItems : pageSize,
    ...(show === "uncounted" && location !== undefined && { location }),
    ...(ids && { ids }),
  } as const;
  const query = useQuery({
    ...ask("stock.items", { ...asked, cursor, ...(cursor === null && { total: true }) }),
    ...followsSales,
    placeholderData: keepPreviousData,
  });
  return {
    rows: query.data?.items,
    usual: query.data?.usual ?? null,
    answeredSearch: query.isSuccess && !query.isPlaceholderData ? view.search : undefined,
    table: {
      label: text.items,
      rows: query.data?.items,
      total: query.data?.total ?? undefined,
      view,
      onView: setView,
      views:
        ids || location === undefined
          ? [{ id: "all", name: text.lists.all, view: {} }]
          : (["all", "uncounted"] as const).map((id) => ({
              id,
              name: text.lists[id],
              view: {},
              empty: id === "all" ? undefined : { title: text.none[id] },
            })),
      search: text.search,
      pages: pages(query.data?.nextCursor),
      isLoading: query.isPlaceholderData,
      error: query.error,
      onRetry: async () => {
        await query.refetch();
      },
      empty: { title: text.nothingYet, text: text.nothingYetWhy },
      title: {
        name: "name",
        label: text.item,
        textOf: ({ name }: Item) => name ?? text.unnamed,
        ...(query.data?.items.some(({ image }) => image) && {
          pictureOf: ({ image }: Item) => image?.$image.url,
        }),
        linkTo: ({ id }: Item) => <Link to="/inventory/$item" params={{ item: id }} />,
      },
    },
  };
}

/** Puts pasted lines into the fields below each other, or says which line doesn't fit. */
function usePaste(
  rows: readonly Item[],
  least: number,
  write: (typed: readonly (readonly [Item, number])[]) => void,
  answeredSearch: string | undefined,
) {
  const text = useWords(words);
  const { number } = useFormat();
  return useColumn((from, lines) => {
    const below = rows.slice(from);
    const pasted: [Item, number][] = [];
    for (const [index, line] of lines.entries()) {
      const row = below[index];
      const units = readCount(line);
      if (!row || units === undefined || units < least) {
        const at = number(index + 1);
        toast.error(row ? text.badLine(at) : text.noRow(at));
        return;
      }
      pasted.push([row, units]);
    }
    write(pasted);
  }, answeredSearch);
}

interface Written {
  readonly entries: Entries;
  readonly note: string;
}

function Shelf({
  heading,
  ids,
  fields,
  onWriting,
  work,
  location,
}: WritingProps & { work: Shelved; location: string }) {
  const text = useWords(words);
  const { number } = useFormat();
  const { explain } = useUi();
  const explainRefusal = useRefusalWords();
  const { busy } = useWords(mutationWords);
  const client = useQueryClient();
  const { rows = [], table, answeredSearch } = useRows(ids, location);
  /** What is wrong with single rows. The form only knows that some are. */
  const [problems, setProblems] = useState<Readonly<Record<string, string>>>({});

  /**
   * One for each item. It stays when its number leaves the form, because one without an answer can
   * still arrive, and the next number for that item must not be added to it. Once all is saved and the
   * page shows the stock of now, whatever they type is another decision.
   */
  const decisions = useRef(new Map<string, Decision<void>>());

  async function send({ item, units, revision }: Filled, note: string | null) {
    const decision = decisions.current.get(item) ?? decide(api);
    decisions.current.set(item, decision);
    return work === "count"
      ? decision.send("stock.count_level", (once) => ({
          once,
          item,
          location,
          revision,
          units,
          note,
        }))
      : decision.send("stock.adjust", (once) => ({
          once,
          location,
          reason: work,
          lines: [{ item, units }],
          note,
        }));
  }

  const form = useForm<Written>({
    saved: { entries: {}, note: "" },
    save: async ({ entries, note }) => {
      const written = filledIn(work, entries);
      const { done, refused, stopped } = await saveEntries(written, (entry) =>
        send(entry, note.trim() || null),
      );
      await refreshShopAndMoney(client);
      if (!refused.length && stopped === undefined) return undefined;

      const settled = new Set(done);
      const wrong: Record<string, string> = {};
      for (const { item, message, isRecorded, isUnsure } of refused) {
        // What they counted before somebody else did says nothing about the shelf now.
        if (work === "count" || isRecorded) settled.add(item);
        // The shop has said what became of the number, also if it can't say now what is there.
        const now = await readItem(client, item).catch(() => undefined);
        const level = now && levelAt(now, location);
        const shown = now && (level?.isCounted ? number(level.onShelf ?? 0) : text.uncounted);
        wrong[item] = isRecorded
          ? text.savedBefore(shown)
          : explainRefusal({ isUnsure, message: work === "count" ? text.isOther(shown) : message });
      }
      setProblems(wrong);
      form.change(
        "entries",
        Object.fromEntries(Object.entries(entries).filter(([item]) => !settled.has(item))),
      );
      const saved = done.length ? `${text.savedSome(done.length)} ` : "";
      const reason = stopped === "busy" ? busy : stopped && explain(stopped);
      const why = reason === undefined ? text.lookAgain : `${reason} ${text.restStays}`;
      return { problem: `${saved}${why}` };
    },
  });
  const { entries } = form.values;
  const written = filledIn(work, entries);
  useEffect(() => onWriting(form.hasChanges), [form.hasChanges, onWriting]);

  function write(typed: readonly (readonly [Item, number | null])[]) {
    const next = { ...entries };
    const right = { ...problems };
    for (const [item, units] of typed) {
      next[item.id] = typeEntry(entries[item.id], units, levelAt(item, location)?.revision ?? 0);
      delete right[item.id];
    }
    setProblems(right);
    form.change("entries", next);
  }
  const canType = (item: Item) => levelAt(item, location)?.onShelf !== null && item.free !== null;
  const typable = rows.filter(canType);
  const column = usePaste(typable, 0, write, answeredSearch);

  const columns: readonly Column<Item>[] = [
    { name: "sku", label: text.sku, onPhone: "hidden", cell: ({ sku }) => sku },
    {
      name: "onHand",
      label: text.onHand,
      isNumber: true,
      onPhone: "below",
      cell: (item) => {
        const level = levelAt(item, location);
        return (
          level && (
            <>
              <OnHand {...level} />
              {/* A phone has no heading above it. */}
              {level.isCounted && <span className="@2xl:hidden"> {text.onHandOnes}</span>}
            </>
          )
        );
      },
    },
    {
      name: "units",
      label: text.units[work],
      onPhone: "beside",
      cell: (item) =>
        canType(item) && (
          <NumberField
            label={text.numberOf(text.units[work], item.name ?? text.unnamed)}
            isLabelHidden
            min={0}
            isDisabled={form.isSaving}
            value={entries[item.id]?.units ?? null}
            onChange={(units) => write([[item, units]])}
            error={problems[item.id]}
          />
        ),
    },
    {
      name: "difference",
      label: text.difference,
      isNumber: true,
      onPhone: "hidden",
      cell: (item) => {
        const level = levelAt(item, location);
        const units = entries[item.id]?.units ?? null;
        if (units === null || !level || (work === "count" && !level.isCounted)) return null;
        const change =
          work === "count" ? units - (level.onShelf ?? 0) : work === "received" ? units : -units;
        return change === 0 ? text.same : text.signed(change > 0, number(Math.abs(change)));
      },
    },
  ];

  return (
    <Page
      {...heading}
      saving={{
        submit: text.save(written.length, number(written.length)),
        note: text.saveWhy,
        done: text.saved,
        onSaved: () => {
          decisions.current.clear();
          form.reset();
        },
      }}
    >
      <Form form={form}>
        <div className="max-w-3xl">
          <FieldRow>
            {fields}
            <TextField
              label={text.note}
              hint={text.noteWhy}
              isDisabled={form.isSaving}
              {...form.field("note")}
            />
          </FieldRow>
        </div>
        <div ref={column}>
          <DataTable {...table} columns={columns} />
        </div>
      </Form>
    </Page>
  );
}

interface Limits {
  readonly usual: number | null;
  /** By item. An empty one follows the shop. */
  readonly numbers: Readonly<Record<string, number | null>>;
}

/** Below which number the team hears about an item. It counts for all places together. */
function Warnings({ heading, ids, fields, onWriting }: WritingProps) {
  const text = useWords(words);
  const { number } = useFormat();
  const client = useQueryClient();
  const { rows, usual, table, answeredSearch } = useRows(ids);
  const form = useForm<Limits>({
    saved: { usual, numbers: {} },
    required: ["usual"],
    save: async ({ numbers }, changed) => {
      const changes = Object.entries(numbers).map(([variant, lowAt]) => ({ variant, lowAt }));
      const batches = Map.groupBy(changes, (_, index) => Math.floor(index / mostItems));
      if (!batches.size) batches.set(0, []);
      for (const [index, some] of batches)
        await api.call("stock.set_warnings", {
          ...(index === 0 && typeof changed.usual === "number" && { usual: changed.usual }),
          changes: some,
        });
      await refreshShopAndMoney(client);
    },
  });
  useEffect(() => onWriting(form.hasChanges), [form.hasChanges, onWriting]);
  const { numbers } = form.values;
  // A warning is about something that buyers choose, and a part of a kit alone isn't that.
  const own = rows?.filter(({ id, variants }) => variants.some(({ variant }) => variant === id));
  const write = (typed: readonly (readonly [Item, number | null])[]) =>
    form.change("numbers", {
      ...numbers,
      ...Object.fromEntries(typed.map(([{ id }, lowAt]) => [id, lowAt])),
    });
  const column = usePaste(own ?? [], 1, write, answeredSearch);
  return (
    <Page
      {...heading}
      saving={{
        submit: text.saveWarnings,
        note: text.warningMail,
        done: text.saved,
        onSaved: form.reset,
      }}
    >
      <Form form={form}>
        <div className="max-w-2xl">
          <FieldRow>
            {fields}
            <NumberField
              label={text.usual}
              min={1}
              isDisabled={form.isSaving}
              {...form.field("usual")}
            />
          </FieldRow>
        </div>
        <div ref={column}>
          <DataTable
            {...table}
            rows={own}
            columns={[
              { name: "sku", label: text.sku, onPhone: "hidden", cell: ({ sku }) => sku },
              {
                name: "free",
                label: text.available,
                isNumber: true,
                onPhone: "below",
                cell: ({ free, held }) =>
                  free === null ? text.endless : number(Math.max(0, free - held)),
              },
              {
                name: "units",
                label: text.units.warnings,
                onPhone: "beside",
                cell: (item) => (
                  <NumberField
                    label={text.numberOf(text.units.warnings, item.name ?? text.unnamed)}
                    isLabelHidden
                    min={1}
                    isDisabled={form.isSaving}
                    value={
                      Object.hasOwn(numbers, item.id) ? (numbers[item.id] ?? null) : item.lowAt
                    }
                    onChange={(lowAt) => write([[item, lowAt]])}
                  />
                ),
              },
            ]}
          />
        </div>
      </Form>
    </Page>
  );
}
