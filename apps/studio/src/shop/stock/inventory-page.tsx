import {
  DataTable,
  PageTabs,
  useFormat,
  type Action,
  type Column,
  type Filter,
  type ListView,
  type Selected,
} from "@repo/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeftRight, ListChecks, ListOrdered } from "lucide-react";

import { api, ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { toAddress, toView } from "../../lists/address.ts";
import { useWhileHere } from "../../lists/use-while-here.ts";
import { useKeepWay, useListPages } from "../../lists/way.ts";
import { usePageNames } from "../../shell/menu.tsx";
import { Page } from "../../shell/page.tsx";
import { followsSales } from "../data.ts";
import { levelAt, mostItems, useLocations, type Item } from "./items.ts";
import { Available, ItemMark, numbersOf, OnHand } from "./numbers.tsx";
import { words } from "./words.ts";

const { useSearch } = getRouteApi("/studio/inventory/");
const shows = ["all", "uncounted", "low", "out", "expected"] as const;
const pageSize = 50;
/** With more places than this, their columns say less than the filter. */
const mostColumns = 4;

/** Its list, as the address of the page has it. */
export const inventoryWay = "inventory";

const locationIn = ({ filters }: Pick<ListView, "filters">) => {
  const chosen = filters["location"];
  return chosen && "choices" in chosen ? chosen.choices[0] : undefined;
};

/** The pages about stock. A shop that keeps everything in one place has only one of them. */
export function StockTabs() {
  const text = useWords(words);
  const names = usePageNames();
  if (!useLocations().isSeveral) return null;
  return (
    <PageTabs
      label={names.stock}
      links={[
        { label: text.items, link: <Link to="/inventory" activeOptions={{ exact: true }} /> },
        { label: text.transfers, link: <Link to="/inventory/transfers" /> },
      ]}
    />
  );
}

export function InventoryPage() {
  const text = useWords(words);
  const names = usePageNames();
  const { number } = useFormat();
  const search = useSearch();
  const navigate = useNavigate();
  const whileHere = useWhileHere();
  const locations = useLocations();
  const view = toView(search, "all");
  const show = shows.find((one) => one === view.id) ?? "all";
  const location = locationIn(view);
  const asked = {
    show,
    search: view.search.trim() || null,
    ...(location !== undefined && { location }),
  };
  const { cursor, pages, chosenIn, position } = useListPages(inventoryWay, view, asked);
  const first = { ...asked, limit: pageSize, cursor: null, total: true };
  const { data: { total, seen } = {} } = useQuery({
    ...ask("stock.items", first),
    placeholderData: keepPreviousData,
  });
  const query = useQuery({
    ...ask("stock.items", cursor === null ? first : { ...asked, limit: pageSize, cursor }),
    ...followsSales,
    placeholderData: keepPreviousData,
  });
  const rows = query.data?.items;
  useKeepWay(position, search, query.isPlaceholderData ? undefined : rows?.map(({ id }) => id));

  const nameOf = ({ name }: Item) => name ?? text.unnamed;
  const numbers = (item: Item) =>
    numbersOf(item, location === undefined ? undefined : levelAt(item, location));
  const showsPlaces =
    location === undefined && locations.isSeveral && locations.open.length <= mostColumns;

  const columns: readonly Column<Item>[] = [
    { name: "sku", label: text.sku, onPhone: "hidden", cell: ({ sku }) => sku },
    ...(showsPlaces
      ? locations.open.map(({ id, name }): Column<Item> => ({
          name: `at ${id}`,
          label: name,
          isNumber: true,
          onPhone: "hidden",
          cell: (item) => {
            const level = levelAt(item, id);
            return level && <OnHand {...level} />;
          },
        }))
      : []),
    {
      name: "onHand",
      label: text.onHand,
      isNumber: true,
      onPhone: "hidden",
      cell: (item) => <OnHand {...numbers(item)} />,
    },
    {
      name: "committed",
      label: text.committed,
      isNumber: true,
      onPhone: "hidden",
      cell: (item) => number(numbers(item).committed),
    },
    {
      name: "available",
      label: text.available,
      isNumber: true,
      onPhone: "beside",
      cell: (item) => <Available {...numbers(item)} />,
    },
    {
      name: "incoming",
      label: text.incoming,
      isNumber: true,
      onPhone: "hidden",
      cell: (item) => {
        const { coming } = numbers(item);
        return coming > 0 && number(coming);
      },
    },
    {
      name: "state",
      label: text.state,
      onPhone: "below",
      cell: (item) => <ItemMark item={item} />,
    },
  ];
  const filters: readonly Filter[] = locations.isSeveral
    ? [
        {
          name: "location",
          label: text.location,
          kind: "choice",
          takesOne: true,
          choices: locations.open.map(({ id, name }) => ({ value: id, label: name })),
        },
      ]
    : [];

  /** The rows of other pages have only their IDs here. */
  async function idsOf({ selection }: Selected) {
    if (selection.kind === "rows") return [...selection.ids];
    const { items } = await api.call("stock.items", { ...asked, limit: mostItems, cursor: null });
    return items.flatMap(({ id }) => (selection.except.includes(id) ? [] : [id]));
  }
  const bulkActions = (selected: Selected): readonly Action[] => [
    {
      label: text.countThem,
      icon: <ListOrdered aria-hidden />,
      onAction: async () => {
        const items = await idsOf(selected);
        await navigate({ to: "/inventory/count", search: { items, at: location } });
      },
    },
    ...(locations.isSeveral
      ? [
          {
            label: text.transfer,
            icon: <ArrowLeftRight aria-hidden />,
            onAction: async () => {
              const items = await idsOf(selected);
              await navigate({ to: "/inventory/transfers/new", search: { items, from: location } });
            },
          },
        ]
      : []),
  ];

  return (
    <Page
      title={names.stock}
      tabs={<StockTabs />}
      mainAction={{
        label: text.countStock,
        icon: <ListChecks aria-hidden />,
        link: <Link to="/inventory/count" search={{ at: location }} />,
      }}
      actions={
        locations.isSeveral
          ? [
              {
                label: text.transfer,
                icon: <ArrowLeftRight aria-hidden />,
                link: <Link to="/inventory/transfers/new" search={{ from: location }} />,
              },
            ]
          : []
      }
    >
      <DataTable
        label={names.stock}
        rows={rows}
        total={total ?? undefined}
        seen={seen}
        title={{
          name: "name",
          label: text.item,
          textOf: nameOf,
          ...(rows?.some(({ image }) => image) && {
            pictureOf: ({ image }: Item) => image?.$image.url,
          }),
          linkTo: ({ id }) => <Link to="/inventory/$item" params={{ item: id }} />,
        }}
        columns={columns}
        filters={filters}
        search={text.search}
        chosenIn={chosenIn}
        bulkActions={bulkActions}
        mostAtOnce={mostItems}
        view={{ ...view, id: show }}
        onView={(next) =>
          whileHere(() =>
            navigate({
              to: "/inventory",
              search: toAddress(next),
              replace: true,
              resetScroll: false,
            }),
          )
        }
        views={shows.map((id) => ({
          id,
          name: text.lists[id],
          view: {},
          empty: id === "all" ? undefined : { title: text.none[id] },
        }))}
        pages={pages(query.data?.nextCursor)}
        isLoading={query.isPlaceholderData}
        error={query.error}
        onRetry={async () => {
          await query.refetch();
        }}
        empty={{
          title: location === undefined ? text.nothingYet : text.nothingHere,
          text: location === undefined ? text.nothingYetWhy : text.nothingHereWhy,
        }}
      />
    </Page>
  );
}
