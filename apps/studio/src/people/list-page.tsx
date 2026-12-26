import { useInfiniteQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { buttonClass } from "../components/button.tsx";
import { Empty } from "../components/states.tsx";
import { formatRecent } from "../format/dates.ts";
import { ListPage } from "../listing/list-page.tsx";
import { Table } from "../listing/table.tsx";
import type { ListView } from "../listing/view.ts";
import { useCan } from "../shell/me.ts";
import { NotFound } from "../shell/not-found.tsx";
import { useClock, useSite, type Site } from "../shell/site.ts";
import { nameOfPerson, peopleQuery } from "./data.ts";

const route = getRouteApi("/studio/people/");

/** Everybody whom the website knows, also without an account. */
export function PeoplePage() {
  const { accounts } = useSite();
  return accounts ? <People join={accounts.join} /> : <NotFound />;
}

function People({ join }: Pick<NonNullable<Site["accounts"]>, "join">) {
  const { t } = useTranslation();
  const clock = useClock();
  const navigate = useNavigate();
  const view = route.useSearch();
  const query = useInfiniteQuery(peopleQuery(view.q?.trim() || null));
  const can = useCan();
  const people = query.data ?? [];
  const onView = (change: Partial<ListView>) => {
    navigate({ to: "/people", search: { ...view, ...change }, replace: true }).catch(reportError);
  };
  return (
    <ListPage
      title={t("menu.people")}
      actions={
        can("people.edit") && (
          <Link to="/people/new" className={buttonClass({ variant: "primary" })}>
            <Plus aria-hidden />
            {t("people.add")}
          </Link>
        )
      }
      view={view}
      onView={onView}
      query={query}
      isEmpty={people.length === 0}
      empty={
        <Empty
          title={t("people.none")}
          help={t(join === "invited" ? "people.noneHelpInvited" : "people.noneHelp")}
        />
      }
    >
      <Table
        label={t("menu.people")}
        rows={people}
        titleOf={nameOfPerson}
        title={{ name: "name", label: t("listing.name"), isSortable: false }}
        linkTo={({ id }) => ({ to: "/people/$id", params: { id } })}
        columns={[
          {
            name: "email",
            label: t("people.email"),
            isSortable: false,
            cell: ({ name, email }) => name && email,
          },
          {
            name: "phone",
            label: t("people.phone"),
            isSortable: false,
            cell: ({ name, email, phone }) => (name || email) && phone,
          },
          {
            name: "hasAccount",
            label: t("people.account"),
            isSortable: false,
            cell: ({ hasAccount }) => t(hasAccount ? "people.canSignIn" : "people.noAccount"),
          },
          {
            name: "createdAt",
            label: t("people.since"),
            isSortable: false,
            cell: ({ createdAt }) => (
              <span className="text-muted-foreground">{formatRecent(createdAt, clock)}</span>
            ),
          },
        ]}
        view={view}
        onView={onView}
      />
    </ListPage>
  );
}
