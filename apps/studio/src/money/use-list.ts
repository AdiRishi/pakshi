import type { Fields } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import {
  useCursorPages,
  type Column,
  type Filter,
  type KeptView,
  type ListView,
  type SavedView,
} from "@repo/ui";
import { keepPreviousData, queryOptions, useQuery } from "@tanstack/react-query";
import { useEffect } from "react";

import { useWords } from "../i18n/words.ts";
import {
  stillThere,
  toAddress,
  toView,
  whereOf,
  withKnownColumns,
  type ListAddress,
} from "../lists/address.ts";
import { useTeamViews } from "../lists/team-views.ts";
import { useWhileHere } from "../lists/use-while-here.ts";
import { keepWay } from "../lists/way.ts";
import { useClock, useSite } from "../shell/site.ts";
import { words } from "./words.ts";

const pageSize = 50;

type Asked<Show> = {
  readonly search: string | null;
  readonly show: Show;
  readonly where: Readonly<Record<string, Json>>;
  readonly orderBy: readonly (readonly ["at" | "amount", "asc" | "desc"])[];
};
interface Page<Row> {
  readonly items: readonly Row[];
  readonly nextCursor: string | null;
  readonly total: number | null;
  readonly seen: string | null;
}
type Read<Row, Show> = (
  input: Asked<Show> & { limit: number; cursor: string | null; total?: boolean },
  options: { signal: AbortSignal },
) => Promise<Page<Row>>;

/** One that the page has by itself. */
type MoneyList<Show> = SavedView & { readonly show: Show };

interface Options<Row, Show> {
  readonly operation: "money.payments" | "money.memberships";
  /** The first one opens. */
  readonly lists: readonly [MoneyList<Show>, ...MoneyList<Show>[]];
  /** What it can be narrowed by, beside the amounts. */
  readonly filters: readonly Filter[];
  readonly fields: Fields;
  readonly columns: readonly Column<Row>[];
  readonly read: Read<Row, Show>;
  readonly search: ListAddress;
  readonly onAddress: (address: ListAddress) => void | Promise<void>;
}

/** A filter for the amounts in each currency, because £10 is neither more nor less than Rs 500. */
function useAmounts() {
  const { amount, amountIn } = useWords(words);
  const { currencies } = useSite();
  const all = currencies.map((currency) => ({
    name: `amount${currency}`,
    label: currencies.length > 1 ? amountIn(currency) : amount,
    kind: "amount" as const,
    currency,
  }));
  return {
    filters: all,
    fields: Object.fromEntries(
      all.map(({ name, currency }) => [name, { kind: "money", currency } as const]),
    ),
  };
}

/** The list of payments or of memberships, with what the team has saved of it. */
export function useMoneyList<Row extends { readonly id: string }, Show extends string>({
  operation,
  lists,
  columns,
  read,
  search,
  onAddress,
  ...options
}: Options<Row, Show>) {
  const clock = useClock();
  const whileHere = useWhileHere();
  const amounts = useAmounts();
  const filters = [...options.filters, ...amounts.filters];
  const fields: Fields = { ...options.fields, ...amounts.fields, amount: { kind: "number" } };
  const list = { fields, filters: [...filters.map(({ name }) => name), "amount"], owned: false };
  const [first] = lists;

  const askedOf = ({ show }: MoneyList<Show>, { search: typed, filters, sort }: KeptView) =>
    ({
      search: typed.trim() || null,
      show,
      where: whereOf(list, filters, clock),
      orderBy: sort
        ? [[sort.by === "amount" ? "amount" : "at", sort.isDescending ? "desc" : "asc"]]
        : [],
    }) satisfies Asked<Show>;
  const views = useTeamViews({
    operation,
    collection: null,
    lists,
    everything: first,
    askedOf,
    countOf: async (question, signal) =>
      (await read({ ...question, limit: 1, cursor: null, total: true }, { signal })).total ?? 0,
  });
  const wanted = stillThere(search, list, views.lists);
  const open = views.openOf(toView(wanted, first.id));
  // Whatever else the address asks for, a list that lost a part of its question shows nothing.
  const asks = open.isBroken ? { list: open.id } : wanted;
  const view = toView(asks, first.id);
  const { cursor, pages } = useCursorPages(view);
  const asked = askedOf(open, view);
  const pageOf = (input: Parameters<typeof read>[0]) =>
    queryOptions({
      queryKey: [operation, input],
      queryFn: ({ signal }) => read(input, { signal }),
      enabled: !open.isBroken && !(views.isLoading && search.list !== undefined),
      placeholderData: keepPreviousData<Page<Row>>,
    });
  const firstPage = { ...asked, limit: pageSize, cursor: null, total: true };
  const { data: counted } = useQuery(pageOf(firstPage));
  const query = useQuery(
    pageOf(cursor === null ? firstPage : { ...asked, limit: pageSize, cursor }),
  );
  const rows = query.data?.items;
  const total = counted?.total ?? undefined;

  const address = withKnownColumns(asks, columns);
  useEffect(() => {
    if (rows) keepWay(operation, { address, ids: rows.map(({ id }) => id) });
  }, [operation, address, rows]);

  return {
    /** Which of the page's own lists it is, or which one a saved list started from. */
    show: open.show,
    /** For whoever does something to many of them. */
    now: { asked, total: total ?? 0, seen: counted?.seen ?? "" },
    /** For `<LostFilters>`. */
    known: wanted,
    /** For the table. */
    table: {
      rows,
      total,
      columns,
      filters,
      chosenIn: JSON.stringify({ ...asked, orderBy: null }),
      view: toView(address, first.id),
      onView: (next: ListView) => {
        whileHere(async () => onAddress(toAddress(next)));
      },
      views: views.lists,
      ...views.savingOf(view),
      pages: pages(query.data?.nextCursor),
      isLoading: query.isPlaceholderData,
      error: query.error,
      onRetry: async () => {
        await query.refetch();
      },
    },
  };
}
