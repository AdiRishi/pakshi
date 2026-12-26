import { useInfiniteQuery } from "@tanstack/react-query";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import * as z from "zod/mini";

import { Segments } from "../components/choices.tsx";
import { Empty } from "../components/states.tsx";
import { formatRecent } from "../format/dates.ts";
import { ListPage } from "../listing/list-page.tsx";
import { Table } from "../listing/table.tsx";
import type { ListView } from "../listing/view.ts";
import { useClock } from "../shell/site.ts";
import { AllAlerts } from "./alerts.tsx";
import { Bookkeeper } from "./bookkeeper.tsx";
import { AskForMoney } from "./by-hand/ask.tsx";
import { paymentsQuery } from "./data.ts";
import { CannotPay } from "./getting-paid.tsx";
import { PaymentMark } from "./marks.tsx";
import { MoneyTabs } from "./tabs.tsx";
import { useBuyerName, useMoney } from "./words.ts";

const route = getRouteApi("/studio/payments/");
const Show = z.catch(z.enum(["all", "bills", "failed", "refunded"]), "all");

export function PaymentsPage() {
  const { t } = useTranslation();
  const clock = useClock();
  const money = useMoney();
  const nameOf = useBuyerName();
  const navigate = useNavigate();
  const view = route.useSearch();
  const show = Show.parse(view.show);
  const query = useInfiniteQuery(paymentsQuery({ search: view.q ?? "", show }));
  const payments = query.data ?? [];
  const onView = (change: Partial<ListView>) => {
    navigate({ to: "/payments", search: { ...view, ...change }, replace: true }).catch(reportError);
  };
  return (
    <ListPage
      title={t("menu.payments")}
      actions={
        <>
          <AskForMoney />
          <Bookkeeper />
        </>
      }
      intro={
        <>
          <MoneyTabs />
          <CannotPay />
          <AllAlerts />
        </>
      }
      tabs={
        <Segments
          label={t("listing.show")}
          value={show}
          onChange={(next) => onView({ show: next === "all" ? undefined : next })}
          options={Show.def.innerType.options.map((value) => ({
            value,
            label: t(`payments.show.${value}`),
          }))}
        />
      }
      view={view}
      onView={onView}
      query={query}
      isEmpty={payments.length === 0}
      empty={<Empty title={t("payments.none")} help={t("payments.noneHelp")} />}
    >
      <Table
        label={t("menu.payments")}
        rows={payments}
        titleOf={({ buyer }) => nameOf(buyer)}
        title={{ name: "buyer", label: t("payments.who"), isSortable: false }}
        linkTo={({ id }) => ({ to: "/payments/$id", params: { id } })}
        columns={[
          {
            name: "title",
            label: t("payments.what"),
            isSortable: false,
            cell: ({ title }) => title,
          },
          {
            name: "standing",
            label: t("payments.state"),
            isSortable: false,
            cell: (payment) => <PaymentMark payment={payment} />,
          },
          {
            name: "amount",
            label: t("payments.amount"),
            isSortable: false,
            isNumber: true,
            cell: ({ amount }) => money(amount),
          },
          {
            name: "at",
            label: t("payments.when"),
            isSortable: false,
            cell: ({ at }) => (
              <span className="text-muted-foreground">{formatRecent(at, clock)}</span>
            ),
          },
        ]}
        view={view}
        onView={onView}
      />
    </ListPage>
  );
}
