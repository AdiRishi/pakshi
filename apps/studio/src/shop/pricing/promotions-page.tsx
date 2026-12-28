import { DataTable, Mark, useCursorPages, useFormat, type Column, type Tone } from "@repo/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Plus } from "lucide-react";

import { ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { toAddress, toView, withKnownColumns } from "../../lists/address.ts";
import { usePageNames } from "../../shell/menu.tsx";
import { Page } from "../../shell/page.tsx";
import { followsSales } from "../data.ts";
import { groupsQuery, marketsQuery } from "./data.ts";
import { words } from "./promotion-words.ts";
import type { Promotion } from "./rules.ts";
import { useTerms } from "./terms.tsx";
import { useMarketName } from "./use-market-name.ts";
import { words as termWords } from "./words.ts";

const route = getRouteApi("/studio/shop/promotions/");

const standings = ["works", "not_yet", "over", "used_up"] as const;
const tones: Record<Promotion["standing"], Tone> = {
  works: "good",
  not_yet: "waiting",
  over: "neutral",
  used_up: "neutral",
};

export function StandingMark({ standing }: Pick<Promotion, "standing">) {
  const text = useWords(words);
  return <Mark tone={tones[standing]}>{text.standing[standing]}</Mark>;
}

/** Such as "10% off orders from £40.00". */
export function useGives() {
  const text = useWords(words);
  const { money, number } = useFormat();
  return ({ takes, least }: Pick<Promotion, "takes" | "least">) => {
    const off =
      "percent" in takes
        ? text.percentOff(number(takes.percent))
        : text.amountOff(money(...takes.amount.$money));
    return least ? text.offFrom(off, money(...least.$money)) : off;
  };
}

/** Every discount code that isn't archived, the newest first. */
export function PromotionsPage() {
  const text = useWords(words);
  const terms = useWords(termWords);
  const names = usePageNames();
  const { number } = useFormat();
  const navigate = useNavigate();
  const { nameOfGroup, when } = useTerms();
  const givesOf = useGives();
  const marketName = useMarketName();
  const { data: markets = [] } = useQuery(marketsQuery);
  const { data: groups = [] } = useQuery(groupsQuery);

  const columns: Column<Promotion>[] = [
    { name: "gives", label: text.gives, onPhone: "below", cell: givesOf },
    ...(markets.length > 1
      ? [
          {
            name: "market",
            label: terms.market,
            onPhone: "below",
            cell: ({ market }: Promotion) => {
              const found = markets.find(({ id }) => id === market);
              return found && marketName(found);
            },
          } as const,
        ]
      : []),
    {
      name: "who",
      label: terms.who,
      isExtra: groups.length === 0,
      onPhone: "hidden",
      cell: ({ group }) => nameOfGroup(group),
    },
    {
      name: "combines",
      label: text.withLists,
      isExtra: true,
      onPhone: "hidden",
      cell: ({ combineWithLists }) => (combineWithLists ? text.yes : text.no),
    },
    { name: "when", label: terms.period, onPhone: "hidden", cell: when },
    {
      name: "used",
      label: text.used,
      isNumber: true,
      onPhone: "hidden",
      cell: ({ used, most }) =>
        most === null ? number(used) : text.usedOf(number(used), number(most)),
    },
    {
      name: "state",
      label: terms.state,
      onPhone: "beside",
      cell: ({ standing }) => <StandingMark standing={standing} />,
    },
  ];
  const address = withKnownColumns(route.useSearch(), columns);
  const view = toView(address, "all");
  const { cursor, pages } = useCursorPages(view);
  const standing = standings.find((one) => one === view.id);
  const query = useQuery({
    ...ask("pricing.promotions", { search: view.search, cursor, ...(standing && { standing }) }),
    ...followsSales,
    placeholderData: keepPreviousData,
  });
  const add = {
    label: text.add,
    icon: <Plus aria-hidden />,
    link: <Link to="/shop/promotions/new" />,
  };
  return (
    <Page title={names.promotions} mainAction={add}>
      <DataTable
        label={names.promotions}
        rows={query.data?.items}
        title={{
          name: "code",
          label: text.code,
          textOf: ({ code }) => code,
          linkTo: ({ id }) => <Link to="/shop/promotions/$id" params={{ id }} />,
        }}
        columns={columns}
        search={text.search}
        view={view}
        onView={(next) => {
          navigate({ to: "/shop/promotions", search: toAddress(next), replace: true }).catch(
            reportError,
          );
        }}
        views={[
          { id: "all", name: text.lists.all, view: {} },
          ...standings.map((id) => ({
            id,
            name: text.lists[id],
            view: {},
            empty: { title: text.noneHere[id] },
          })),
        ]}
        pages={pages(query.data?.nextCursor)}
        isLoading={query.isPlaceholderData}
        error={query.error}
        onRetry={async () => {
          await query.refetch();
        }}
        empty={{ title: text.none, text: text.noneWhy, action: add }}
      />
    </Page>
  );
}
