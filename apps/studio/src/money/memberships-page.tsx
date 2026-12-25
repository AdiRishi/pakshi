import { useInfiniteQuery } from "@tanstack/react-query";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import * as z from "zod/mini";

import { Segments } from "../components/choices.tsx";
import { Empty } from "../components/states.tsx";
import { ListPage } from "../listing/list-page.tsx";
import { Table } from "../listing/table.tsx";
import type { ListView } from "../listing/view.ts";
import { NotFound } from "../shell/not-found.tsx";
import { useSite } from "../shell/site.ts";
import { membershipsQuery } from "./data.ts";
import { MembershipMark } from "./marks.tsx";
import { MoneyTabs } from "./tabs.tsx";
import { useBuyerName, useMoney } from "./words.ts";

const route = getRouteApi("/studio/payments/memberships");
const Show = z.catch(z.enum(["running", "failing", "stopped", "over"]), "running");

export function MembershipsPage() {
  return useSite().payments ? <Memberships /> : <NotFound />;
}

function Memberships() {
  const { t } = useTranslation();
  const money = useMoney();
  const nameOf = useBuyerName();
  const navigate = useNavigate();
  const view = route.useSearch();
  const show = Show.parse(view.show);
  const query = useInfiniteQuery(membershipsQuery({ search: view.q ?? "", show }));
  const memberships = query.data ?? [];
  const onView = (change: Partial<ListView>) => {
    navigate({
      to: "/payments/memberships",
      search: { ...view, ...change },
      replace: true,
    }).catch(reportError);
  };
  return (
    <ListPage
      title={t("memberships.title")}
      intro={<MoneyTabs />}
      tabs={
        <Segments
          label={t("listing.show")}
          value={show}
          onChange={(next) => onView({ show: next === "running" ? undefined : next })}
          options={Show.def.innerType.options.map((value) => ({
            value,
            label: t(`memberships.show.${value}`),
          }))}
        />
      }
      view={view}
      onView={onView}
      query={query}
      isEmpty={memberships.length === 0}
      empty={<Empty title={t("memberships.none")} help={t("memberships.noneHelp")} />}
    >
      <Table
        label={t("memberships.title")}
        rows={memberships}
        titleOf={({ buyer }) => nameOf(buyer)}
        title={{ name: "buyer", label: t("payments.who"), isSortable: false }}
        linkTo={({ id }) => ({ to: "/payments/memberships/$id", params: { id } })}
        columns={[
          {
            name: "title",
            label: t("payments.what"),
            isSortable: false,
            cell: ({ title }) => title,
          },
          {
            name: "state",
            label: t("memberships.next"),
            isSortable: false,
            cell: (membership) => <MembershipMark membership={membership} />,
          },
          {
            name: "amount",
            label: t("memberships.price"),
            isSortable: false,
            isNumber: true,
            cell: ({ amount, every }) => t(`memberships.every.${every}`, { amount: money(amount) }),
          },
        ]}
        view={view}
        onView={onView}
      />
    </ListPage>
  );
}
