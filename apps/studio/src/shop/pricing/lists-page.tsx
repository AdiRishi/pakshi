import { DataTable, Mark, useFormat, type Column, type Tone } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Plus } from "lucide-react";

import { useNow } from "../../format/now.ts";
import { useWords } from "../../i18n/words.ts";
import { toAddress, toView, withKnownColumns } from "../../lists/address.ts";
import { usePageNames } from "../../shell/menu.tsx";
import { Page } from "../../shell/page.tsx";
import { listsQuery, marketsQuery } from "./data.ts";
import { words } from "./list-words.ts";
import { stateOfList, type ListState, type PriceList } from "./rules.ts";
import { useTerms } from "./terms.tsx";
import { useMarketName } from "./use-market-name.ts";
import { words as termWords } from "./words.ts";

const route = getRouteApi("/studio/shop/price-lists/");

const tones: Record<ListState, Tone> = {
  active: "good",
  scheduled: "waiting",
  ended: "neutral",
  empty: "neutral",
};

export function ListMark({ list }: { list: PriceList }) {
  const text = useWords(words);
  const state = stateOfList(list, useNow());
  return <Mark tone={tones[state]}>{text.states[state]}</Mark>;
}

const views = ["active", "scheduled", "ended"] as const;

/** Prices beside the regular ones: for a group, for a time, or both. */
export function PriceListsPage() {
  const text = useWords(words);
  const terms = useWords(termWords);
  const names = usePageNames();
  const { number } = useFormat();
  const navigate = useNavigate();
  const now = useNow();
  const { nameOfGroup, when } = useTerms();
  const marketName = useMarketName();
  const { data: markets = [] } = useQuery(marketsQuery);
  const query = useQuery(listsQuery);
  const columns: Column<PriceList>[] = [
    {
      name: "who",
      label: terms.who,
      onPhone: "below",
      cell: ({ group }) => nameOfGroup(group),
    },
    ...(markets.length > 1
      ? [
          {
            name: "market",
            label: terms.market,
            onPhone: "below",
            cell: ({ market }: PriceList) => {
              const found = markets.find(({ id }) => id === market);
              return found && marketName(found);
            },
          } as const,
        ]
      : []),
    {
      name: "prices",
      label: text.prices,
      isNumber: true,
      onPhone: "hidden",
      cell: ({ prices }) => number(prices.length),
    },
    { name: "when", label: terms.period, onPhone: "below", cell: when },
    {
      name: "state",
      label: terms.state,
      onPhone: "beside",
      cell: (list) => <ListMark list={list} />,
    },
  ];
  const address = withKnownColumns(route.useSearch(), columns);
  const view = toView(address, "all");
  const all = query.data;
  const typed = view.search.trim().toLocaleLowerCase();
  const shown = all
    ?.filter((list) => view.id === "all" || stateOfList(list, now) === view.id)
    .filter(({ name }) => name.toLocaleLowerCase().includes(typed));
  const add = {
    label: text.add,
    icon: <Plus aria-hidden />,
    link: <Link to="/shop/price-lists/new" />,
  };
  return (
    <Page title={names.priceLists} facts={text.about} mainAction={add}>
      <DataTable
        label={names.priceLists}
        rows={shown}
        total={shown?.length}
        title={{
          name: "name",
          label: terms.name,
          textOf: ({ name }) => name,
          linkTo: ({ id }) => <Link to="/shop/price-lists/$id" params={{ id }} />,
        }}
        columns={columns}
        search={text.search}
        view={view}
        onView={(next) => {
          navigate({ to: "/shop/price-lists", search: toAddress(next), replace: true }).catch(
            reportError,
          );
        }}
        views={[
          { id: "all", name: text.lists.all, view: {} },
          ...views.map((id) => ({
            id,
            name: text.lists[id],
            view: {},
            count: all?.filter((list) => stateOfList(list, now) === id).length,
            empty: { title: text.noneHere[id] },
          })),
        ]}
        error={query.error}
        onRetry={async () => {
          await query.refetch();
        }}
        empty={{ title: text.none, text: text.noneWhy, action: add }}
      />
    </Page>
  );
}
