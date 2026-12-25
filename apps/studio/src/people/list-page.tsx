import { useInfiniteQuery } from "@tanstack/react-query";
import { getRouteApi, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { Empty } from "../components/states.tsx";
import { formatRecent } from "../format/dates.ts";
import { ListPage } from "../listing/list-page.tsx";
import { Table } from "../listing/table.tsx";
import type { ListView } from "../listing/view.ts";
import { NotFound } from "../shell/not-found.tsx";
import { useClock, useSite } from "../shell/site.ts";
import { nameOfPerson, peopleQuery } from "./data.ts";

const route = getRouteApi("/studio/people/");

/** Everybody who has an account on the website. */
export function PeoplePage() {
  const { accounts } = useSite();
  return accounts ? <People /> : <NotFound />;
}

function People() {
  const { t } = useTranslation();
  const clock = useClock();
  const navigate = useNavigate();
  const view = route.useSearch();
  const query = useInfiniteQuery(peopleQuery(view.q?.trim() || null));
  const people = query.data ?? [];
  const onView = (change: Partial<ListView>) => {
    navigate({ to: "/people", search: { ...view, ...change }, replace: true }).catch(reportError);
  };
  return (
    <ListPage
      title={t("people.title")}
      view={view}
      onView={onView}
      query={query}
      isEmpty={people.length === 0}
      empty={<Empty title={t("people.none")} help={t("people.noneHelp")} />}
    >
      <Table
        label={t("people.title")}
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
            name: "createdAt",
            label: t("people.since"),
            isSortable: false,
            cell: ({ createdAt }) => (
              <span className="text-muted">{formatRecent(createdAt, clock)}</span>
            ),
          },
        ]}
        view={view}
        onView={onView}
      />
    </ListPage>
  );
}
