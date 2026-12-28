import { productsCollection } from "@repo/definition";
import { nameOfThing } from "@repo/definition/values";
import { StaffRefusal } from "@repo/staff-client";
import {
  Button,
  DataTable,
  FieldRow,
  Form,
  Mark,
  NumberField,
  SelectField,
  TextField,
  toast,
  useCursorPages,
  useForm,
  useFormat,
  type Column,
} from "@repo/ui";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { History, Infinity as Endless, ListOrdered } from "lucide-react";
import { useRef, useState } from "react";

import { api, ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { toAddress, toView } from "../../lists/address.ts";
import { useWhileHere } from "../../lists/use-while-here.ts";
import { refreshShopAndMoney } from "../../money/data.ts";
import { useCan } from "../../shell/me.ts";
import { usePageNames } from "../../shell/menu.tsx";
import { Page } from "../../shell/page.tsx";
import { followsSales, type Stock } from "../data.ts";
import { useColumn } from "../orders/use-column.ts";
import { readCount } from "./counting.ts";
import { Expected } from "./expected.tsx";
import { StockHistory } from "./history.tsx";
import { words } from "./words.ts";
import {
  questionsOf,
  saidIn,
  typeUnits,
  works,
  type Numbers,
  type Typed,
  type Work,
} from "./writing-down.ts";

const { useSearch } = getRouteApi("/studio/inventory");
const shows = ["low", "out", "expected", "all"] as const;
const pageSize = 50;

/** Whoever scans or looks for something wants it wherever it is. */
const listIn = (list: string | undefined, search: string) =>
  shows.find((show) => show === list) ?? (search ? "all" : "low");

function useList() {
  const search = useSearch();
  const navigate = useNavigate();
  const whileHere = useWhileHere();
  const text = useWords(words);
  const view = toView(search, listIn(search.list, search.q ?? ""));
  const show = listIn(view.id, view.search);
  const { cursor, pages } = useCursorPages(view);
  const asked = { show, search: view.search.trim() || null, limit: pageSize } as const;
  const first = useQuery({
    ...ask("stock.list", { ...asked, cursor: null, total: true }),
    placeholderData: keepPreviousData,
  });
  const query = useQuery({
    ...ask("stock.list", { ...asked, cursor, ...(cursor === null && { total: true }) }),
    ...followsSales,
    placeholderData: keepPreviousData,
  });
  const rows = query.data?.items.map((item) => ({ ...item, id: item.variant }));
  return {
    rows,
    answeredSearch:
      query.isSuccess && !query.isFetching && !query.isPlaceholderData ? view.search : undefined,
    usual: query.data?.usual ?? null,
    table: {
      rows,
      total: first.data?.total ?? undefined,
      view,
      onView: (next: typeof view) =>
        whileHere(async () =>
          navigate({
            to: "/inventory",
            search: toAddress(next),
            replace: true,
            resetScroll: false,
            // What somebody typed stays, also for a row that isn't in view.
            ignoreBlocker: true,
          }),
        ),
      views: shows.map((id) => ({
        id,
        name: text.lists[id],
        view: {},
        empty: { title: text.none[id] },
      })),
      pages: pages(query.data?.nextCursor),
      isLoading: query.isPlaceholderData,
      error: query.error,
      onRetry: async () => {
        await query.refetch();
      },
    },
  };
}

type Row = Stock & { readonly id: string };
interface Written {
  readonly usual: number | null;
  readonly numbers: Numbers;
  readonly note: string;
}

export function StockPage() {
  const text = useWords(words);
  const names = usePageNames();
  const { number } = useFormat();
  const client = useQueryClient();
  const seesProducts = useCan()("products.read");
  const { rows = [], table, answeredSearch, usual } = useList();
  const [work, setWork] = useState<Work>("count");
  const [incoming, setIncoming] = useState<Row>();
  const [opened, setOpened] = useState<Row>();
  /** Names what somebody writes down until it is saved, or they discard it. */
  const once = useRef("");
  /** Those that somebody had counted when they were typed. */
  const [counted, setCounted] = useState<ReadonlySet<string>>(new Set());

  const warnings = work === "warnings";
  const form = useForm<Written>({
    saved: { numbers: {}, note: "", usual },
    required: warnings ? ["usual"] : [],
    save: async ({ note, numbers }, changes) => {
      try {
        for (const { ask: name, input } of questionsOf(work, said, {
          once: once.current,
          note,
          usual: changes.usual ?? undefined,
        }))
          await api.call(name, input);
      } catch (error) {
        await refreshShopAndMoney(client);
        if (error instanceof StaffRefusal && error.code === "condition" && work === "count")
          return lookAgain(numbers, error);
        throw error;
      }
      await refreshShopAndMoney(client);
      return undefined;
    },
  });
  const { numbers } = form.values;
  const said = saidIn(work, numbers, (variant) => counted.has(variant));
  const isWriting = said.length > 0 || form.hasChanges;

  /** Starts from what is on the shelf now, and shows where that isn't what somebody saw. */
  async function lookAgain(numbers: Numbers, error: StaffRefusal) {
    const products = [...new Set(Object.values(numbers).map(({ product }) => product))];
    const now = await client.query({ ...ask("stock.of", { products }), staleTime: 0 });
    const others = now.filter(({ variant, revision, onShelf }) => {
      const typed = numbers[variant];
      return typed && (typed.revision !== revision || typed.from !== onShelf);
    });
    if (!others.length) return { problem: error.message };
    const next = { ...numbers };
    for (const { variant, revision, onShelf } of others) {
      const typed = numbers[variant];
      if (typed?.revision !== revision) delete next[variant];
      else next[variant] = { ...typed, from: onShelf };
    }
    form.change("numbers", next);
    return {
      mistakes: Object.fromEntries(
        others.map(({ variant, onShelf }) => [
          `numbers.${variant}`,
          text.isOther(onShelf === null ? text.endless : number(onShelf)),
        ]),
      ),
    };
  }

  function write(some: readonly (readonly [Row, Pick<Typed, "units" | "isEndless">])[]) {
    if (!isWriting) once.current = crypto.randomUUID();
    const known = some.flatMap(([{ variant, isCounted }]) => (isCounted ? [variant] : []));
    setCounted((now) => new Set([...now, ...known]));
    const typed = some.map(([row, units]) => [
      row.variant,
      typeUnits(work, numbers[row.variant], row, units),
    ]);
    form.change("numbers", { ...numbers, ...Object.fromEntries(typed) });
  }

  const isEndless = ({ variant, onShelf }: Row) =>
    work === "count" ? (numbers[variant]?.isEndless ?? onShelf === null) : onShelf === null;
  const column = useColumn((from, lines) => {
    const below = rows.filter((row) => !isEndless(row)).slice(from);
    const pasted: [Row, Pick<Typed, "units" | "isEndless">][] = [];
    for (const [index, line] of lines.entries()) {
      const row = below[index];
      const units = readCount(line);
      if (!row || units === undefined || (warnings && units === 0)) {
        const message = row ? text.badLine(number(index + 1)) : text.noRow(number(index + 1));
        toast.error(message);
        return;
      }
      pasted.push([row, { units, isEndless: false }]);
    }
    write(pasted);
  }, answeredSearch);

  const freeOf = ({ isCounted, free, held, isLow, sells, available }: Row) => {
    if (!isCounted) return <Mark tone="waiting">{text.uncounted}</Mark>;
    if (free === null) return text.endless;
    if (free + sells < 0) return <Mark tone="bad">{text.missing(number(-free - sells))}</Mark>;
    if ((available ?? 0) <= 0) return <Mark tone="bad">{text.soldOut}</Mark>;
    const left = number(Math.max(0, free));
    return (
      <>
        {isLow && free > 0 && <Mark tone="waiting">{text.low}</Mark>}{" "}
        {held > 0 ? text.held(left, number(held)) : left}
        {/* A phone has no heading above it. */}
        <span className="@2xl:hidden"> {text.freeOnes}</span>
      </>
    );
  };
  const fieldOf = (row: Row) => {
    const { variant, onShelf, isCounted } = row;
    if (isEndless(row)) return <span className="text-muted-foreground">{text.endless}</span>;
    const typed = numbers[variant];
    const known = warnings
      ? row.lowAt
      : work === "count" && isCounted && (onShelf ?? -1) >= 0
        ? onShelf
        : null;
    return (
      <NumberField
        label={text.numberOf(text.units[work], nameOfThing(row))}
        isLabelHidden
        min={warnings ? 1 : 0}
        isDisabled={form.isSaving}
        value={typed ? typed.units : known}
        onChange={(units) => write([[row, { units, isEndless: false }]])}
        error={form.mistakeAt(`numbers.${variant}`)}
      />
    );
  };
  const columns: readonly Column<Row>[] = [
    { name: "sku", label: text.sku, onPhone: "hidden", cell: ({ sku }) => sku },
    {
      name: "promised",
      label: text.promised,
      isNumber: true,
      onPhone: "below",
      cell: ({ promised }) => (
        <>
          {number(promised)}
          <span className="@2xl:hidden"> {text.promisedOnes}</span>
        </>
      ),
    },
    {
      name: "incoming",
      label: text.expected,
      onPhone: "below",
      cell: (row) =>
        row.incoming > 0 && (
          <Button
            variant="quiet"
            label={text.coming(number(row.incoming))}
            onAction={() => setIncoming(row)}
          />
        ),
    },
    { name: "free", label: text.free, isNumber: true, onPhone: "below", cell: freeOf },
    ...(work === "count"
      ? []
      : [
          {
            name: "onShelf",
            label: text.onShelf,
            isNumber: true,
            onPhone: "hidden",
            cell: ({ onShelf }: Row) => (onShelf === null ? text.endless : number(onShelf)),
          } as const,
        ]),
    { name: "units", label: text.units[work], onPhone: "beside", cell: fieldOf },
  ];

  return (
    <Page
      title={names.stock}
      facts={text.why[work]}
      saving={{
        submit: warnings ? text.saveWarnings : text.save(said.length, number(said.length)),
        note: warnings ? text.warningMail : text.saveWhy,
        done: text.saved,
        onSaved: form.reset,
      }}
    >
      <Form form={form}>
        <div className="max-w-2xl">
          <FieldRow>
            <SelectField
              label={text.work}
              choices={works.map((value) => ({ value, label: text.works[value] }))}
              value={work}
              onChange={(next) => next && setWork(next)}
              isDisabled={isWriting}
              hint={isWriting ? text.changeFirst : undefined}
            />
            {warnings ? (
              <NumberField
                label={text.usual}
                min={1}
                isDisabled={form.isSaving}
                {...form.field("usual")}
              />
            ) : (
              isWriting && (
                <TextField
                  isDisabled={form.isSaving}
                  label={text.note}
                  hint={text.noteWhy}
                  {...form.field("note")}
                />
              )
            )}
          </FieldRow>
        </div>
        <div ref={column}>
          <DataTable
            label={names.stock}
            title={{
              name: "name",
              label: text.name,
              textOf: nameOfThing,
              pictureOf: ({ image }) => image?.$image.url,
              ...(seesProducts && {
                linkTo: ({ product: id }: Row) => (
                  <Link
                    to="/content/$collection/$id"
                    params={{ collection: productsCollection, id }}
                  />
                ),
              }),
            }}
            columns={columns}
            search={text.search}
            actionsOf={(row) => [
              [
                {
                  label: text.history,
                  icon: <History aria-hidden />,
                  onAction: () => setOpened(row),
                },
              ],
              row.onShelf === null
                ? []
                : [{ label: text.expected, onAction: () => setIncoming(row) }],
              work === "count"
                ? [
                    isEndless(row)
                      ? {
                          label: text.countIt,
                          isDisabled: form.isSaving,
                          icon: <ListOrdered aria-hidden />,
                          onAction: () => write([[row, { units: null, isEndless: false }]]),
                        }
                      : {
                          label: text.makeEndless,
                          isDisabled: form.isSaving,
                          icon: <Endless aria-hidden />,
                          onAction: () => write([[row, { units: null, isEndless: true }]]),
                        },
                  ]
                : [],
            ]}
            {...table}
            empty={{ title: text.nothingYet, text: text.nothingYetWhy }}
          />
        </div>
      </Form>
      {incoming && <Expected item={incoming} close={() => setIncoming(undefined)} />}
      <StockHistory
        variant={opened?.variant ?? ""}
        name={opened ? nameOfThing(opened) : ""}
        isOpen={opened !== undefined}
        onOpenChange={() => setOpened(undefined)}
      />
    </Page>
  );
}
