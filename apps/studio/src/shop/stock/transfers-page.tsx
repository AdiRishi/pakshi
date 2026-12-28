import { DataTable, LinkList, Mark, useCursorPages, useFormat, type ListView } from "@repo/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeftRight } from "lucide-react";

import { ask } from "../../api.ts";
import { useWords } from "../../i18n/words.ts";
import { toAddress, toView } from "../../lists/address.ts";
import { backToList } from "../../lists/way.ts";
import { usePageNames } from "../../shell/menu.tsx";
import { Page } from "../../shell/page.tsx";
import { followsSales } from "../data.ts";
import { inventoryWay, StockTabs } from "./inventory-page.tsx";
import { useLocations, type Transfer } from "./items.ts";
import { words } from "./words.ts";

const { useSearch } = getRouteApi("/studio/inventory/transfers");

export const totalsOf = ({ lines }: Pick<Transfer, "lines">) => {
  const sum = (of: "units" | "remaining" | "received" | "damaged" | "missing") =>
    lines.reduce((total, line) => total + line[of], 0);
  return {
    units: sum("units"),
    remaining: sum("remaining"),
    received: sum("received"),
    lost: sum("damaged") + sum("missing"),
  };
};

/** How far it is. */
export function TransferMark({ transfer }: { transfer: Transfer }) {
  const text = useWords(words);
  const { units, remaining, lost } = totalsOf(transfer);
  if (remaining === units) return <Mark tone="waiting">{text.states.moving}</Mark>;
  if (remaining > 0) return <Mark tone="waiting">{text.states.part}</Mark>;
  return lost > 0 ? (
    <Mark tone="bad">{text.states.short(lost)}</Mark>
  ) : (
    <Mark tone="good">{text.states.received}</Mark>
  );
}

export function useRoute() {
  const text = useWords(words);
  const { nameOf } = useLocations();
  return ({ from, to }: Pick<Transfer, "from" | "to">) => text.fromTo(nameOf(from), nameOf(to));
}

export function TransferList({ transfers }: { transfers: readonly Transfer[] }) {
  const text = useWords(words);
  const { momentInside } = useFormat();
  const routeOf = useRoute();
  return (
    <LinkList
      label={text.transfers}
      rows={transfers.map((transfer) => ({
        id: transfer.id,
        label: routeOf(transfer),
        detail: text.leftWith(totalsOf(transfer).units, momentInside(transfer.at)),
        end: <TransferMark transfer={transfer} />,
        link: <Link to="/inventory/transfers/$id" params={{ id: transfer.id }} />,
      }))}
    />
  );
}

export function TransfersPage() {
  const text = useWords(words);
  const names = usePageNames();
  const { moment, number } = useFormat();
  const navigate = useNavigate();
  const routeOf = useRoute();
  const { isSeveral } = useLocations();
  const view: ListView = toView(useSearch(), "open");
  const isClosed = view.id === "closed";
  const query = useQuery({
    ...ask("stock.transfers", isClosed ? { closed: true } : {}),
    ...followsSales,
    placeholderData: keepPreviousData,
  });
  const { pages } = useCursorPages(view);
  return (
    <Page
      title={text.transfers}
      back={{ label: names.stock, link: <Link to="/inventory" {...backToList(inventoryWay)} /> }}
      tabs={<StockTabs />}
      {...(isSeveral && {
        mainAction: {
          label: text.transfer,
          icon: <ArrowLeftRight aria-hidden />,
          link: <Link to="/inventory/transfers/new" />,
        },
      })}
    >
      <DataTable
        label={text.transfers}
        rows={query.data}
        title={{
          name: "route",
          label: text.transfers,
          textOf: routeOf,
          saysMore: ({ at }) => moment(at),
          linkTo: ({ id }) => <Link to="/inventory/transfers/$id" params={{ id }} />,
        }}
        columns={[
          { name: "at", label: text.left, onPhone: "below", cell: ({ at }) => moment(at) },
          { name: "by", label: text.by, onPhone: "hidden", cell: ({ by }) => by },
          {
            name: "note",
            label: text.note,
            isText: true,
            onPhone: "hidden",
            cell: ({ note }) => note,
          },
          {
            name: "units",
            label: text.pieces,
            isNumber: true,
            onPhone: "hidden",
            cell: (transfer) => number(totalsOf(transfer).units),
          },
          {
            name: "remaining",
            label: text.stillComing,
            isNumber: true,
            onPhone: "hidden",
            cell: (transfer) => number(totalsOf(transfer).remaining),
          },
          {
            name: "state",
            label: text.state,
            onPhone: "beside",
            cell: (transfer) => <TransferMark transfer={transfer} />,
          },
        ]}
        view={view}
        onView={(next) => {
          navigate({
            to: "/inventory/transfers",
            search: toAddress(next),
            replace: true,
            resetScroll: false,
          }).catch(reportError);
        }}
        views={[
          { id: "open", name: text.lists.open, view: {}, empty: { title: text.none.open } },
          { id: "closed", name: text.lists.closed, view: {}, empty: { title: text.none.closed } },
        ]}
        pages={pages(null)}
        isLoading={query.isPlaceholderData}
        error={query.error}
        onRetry={async () => {
          await query.refetch();
        }}
        empty={{ title: text.none.open }}
      />
    </Page>
  );
}
