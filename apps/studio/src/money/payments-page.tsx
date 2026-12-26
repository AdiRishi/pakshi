import { DataTable, Page, useCursorPages, useFormat, type ListView } from "@repo/ui";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Download } from "lucide-react";
import { useEffect, useState } from "react";

import { useWords } from "../i18n/words.ts";
import { toAddress, toView, withKnownColumns } from "../lists/address.ts";
import { useWhileHere } from "../lists/use-while-here.ts";
import { keepWay } from "../lists/way.ts";
import { AllAlerts } from "./alerts.tsx";
import { ChoosePeriod } from "./bookkeeper.tsx";
import { useAskForMoney } from "./by-hand/ask.tsx";
import { paymentLists, paymentsQuery, type PaymentLine } from "./data.ts";
import { CannotPay } from "./getting-paid.tsx";
import { PaymentMark } from "./marks.tsx";
import { useBuyerName, useMoney } from "./names.ts";
import { MoneyTabs } from "./tabs.tsx";
import { words } from "./words.ts";

export function PaymentsPage() {
  const text = useWords(words);
  const { moment } = useFormat();
  const money = useMoney();
  const nameOf = useBuyerName();
  const navigate = useNavigate();
  const whileHere = useWhileHere();
  const [isChoosing, setIsChoosing] = useState(false);
  const asking = useAskForMoney();
  const columns = [
    { name: "title", label: text.what, isText: true, cell: ({ title }: PaymentLine) => title },
    {
      name: "standing",
      label: text.state,
      onPhone: "below",
      cell: (payment: PaymentLine) => <PaymentMark payment={payment} />,
    },
    {
      name: "amount",
      label: text.amount,
      isNumber: true,
      onPhone: "beside",
      cell: ({ amount }: PaymentLine) => money(amount),
    },
    {
      name: "at",
      label: text.when,
      onPhone: "below",
      cell: ({ at }: PaymentLine) => moment(at),
    },
  ] as const;
  const address = withKnownColumns(getRouteApi("/studio/payments/").useSearch(), columns);
  const show = paymentLists.find((one) => one === address.list) ?? "all";
  const view = toView({ ...address, list: show }, "all");
  const { cursor, pages } = useCursorPages(view);
  const query = useQuery({
    ...paymentsQuery({ search: view.search.trim(), show, cursor }),
    placeholderData: keepPreviousData,
  });
  const rows = query.data?.items;
  useEffect(() => {
    if (rows) keepWay("payments", { address, ids: rows.map(({ id }) => id) });
  }, [address, rows]);
  return (
    <Page
      title={text.title}
      actions={[
        {
          label: text.file,
          icon: <Download aria-hidden />,
          onAction: () => setIsChoosing(true),
        },
      ]}
      {...(asking.action && { mainAction: asking.action })}
      tabs={<MoneyTabs />}
    >
      <div className="mb-6 grid gap-6 empty:hidden">
        <CannotPay />
        <AllAlerts />
      </div>
      <DataTable
        label={text.title}
        rows={rows}
        title={{
          name: "buyer",
          label: text.who,
          textOf: ({ buyer }) => nameOf(buyer),
          linkTo: ({ id }) => <Link to="/payments/$id" params={{ id }} />,
        }}
        columns={columns}
        search={text.search}
        view={view}
        onView={(next: ListView) =>
          whileHere(() => navigate({ to: "/payments", search: toAddress(next), replace: true }))
        }
        views={paymentLists.map((id) => ({
          id,
          name: text.lists[id],
          view: {},
          ...((id === "bills" || id === "failed") && { empty: { title: text.listDone[id] } }),
        }))}
        pages={pages(query.data?.nextCursor)}
        isLoading={query.isPlaceholderData}
        error={query.error}
        onRetry={async () => {
          await query.refetch();
        }}
        empty={{ title: text.none, text: text.noneWhy }}
      />
      {isChoosing && <ChoosePeriod onClose={() => setIsChoosing(false)} />}
      {asking.dialog}
    </Page>
  );
}
