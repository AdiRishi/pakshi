import { DataTable, Page, useCursorPages, type ListView } from "@repo/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";

import { useWords } from "../i18n/words.ts";
import { toAddress, toView, withKnownColumns } from "../lists/address.ts";
import { useWhileHere } from "../lists/use-while-here.ts";
import { keepWay } from "../lists/way.ts";
import { membershipLists, membershipsQuery, type MembershipLine } from "./data.ts";
import { MembershipMark } from "./marks.tsx";
import { useBuyerName, useMoney } from "./names.ts";
import { MoneyTabs } from "./tabs.tsx";
import { words } from "./words.ts";

export function MembershipsPage() {
  const text = useWords(words);
  const money = useMoney();
  const nameOf = useBuyerName();
  const navigate = useNavigate();
  const whileHere = useWhileHere();
  const columns = [
    { name: "title", label: text.what, isText: true, cell: ({ title }: MembershipLine) => title },
    {
      name: "state",
      label: text.comesNext,
      onPhone: "below",
      cell: (membership: MembershipLine) => <MembershipMark membership={membership} />,
    },
    {
      name: "amount",
      label: text.price,
      isNumber: true,
      onPhone: "beside",
      cell: ({ amount, every }: MembershipLine) => text.every[every](money(amount)),
    },
  ] as const;
  const address = withKnownColumns(
    getRouteApi("/studio/payments/memberships").useSearch(),
    columns,
  );
  const show = membershipLists.find((one) => one === address.list) ?? "running";
  const view = toView({ ...address, list: show }, "running");
  const { cursor, pages } = useCursorPages(view);
  const query = useQuery({
    ...membershipsQuery({ search: view.search.trim(), show, cursor }),
    placeholderData: keepPreviousData,
  });
  const rows = query.data?.items;
  useEffect(() => {
    if (rows) keepWay("memberships", { address, ids: rows.map(({ id }) => id) });
  }, [address, rows]);
  return (
    <Page title={text.memberships} tabs={<MoneyTabs />}>
      <DataTable
        label={text.memberships}
        rows={rows}
        title={{
          name: "buyer",
          label: text.who,
          textOf: ({ buyer }) => nameOf(buyer),
          linkTo: ({ id }) => <Link to="/payments/memberships/$id" params={{ id }} />,
        }}
        columns={columns}
        search={text.search}
        view={view}
        onView={(next: ListView) =>
          whileHere(() =>
            navigate({ to: "/payments/memberships", search: toAddress(next), replace: true }),
          )
        }
        views={membershipLists.map((id) => ({ id, name: text.membershipLists[id], view: {} }))}
        pages={pages(query.data?.nextCursor)}
        isLoading={query.isPlaceholderData}
        error={query.error}
        onRetry={async () => {
          await query.refetch();
        }}
        empty={{ title: text.membershipsNone, text: text.membershipsNoneWhy }}
      />
    </Page>
  );
}
