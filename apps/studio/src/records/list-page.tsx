import { useInfiniteQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { buttonClass } from "../components/button.tsx";
import { DownloadButton } from "../components/download-button.tsx";
import { Empty } from "../components/states.tsx";
import { formatRecent } from "../format/dates.ts";
import { MainFilter, MoreFilters } from "../listing/filters.tsx";
import { ListPage } from "../listing/list-page.tsx";
import { Table, useFieldColumns } from "../listing/table.tsx";
import { listingOf, type ListView } from "../listing/view.ts";
import { NotFound } from "../shell/not-found.tsx";
import { useClock, useCollection, type Collection } from "../shell/site.ts";
import { recordsQuery, useWaitingIn } from "./data.ts";

const route = getRouteApi("/studio/records/$collection/");

export function RecordsPage() {
  const { collection: name } = route.useParams();
  const collection = useCollection(name);
  if (collection?.made !== "records") return <NotFound />;
  return <Records key={name} collection={collection} />;
}

function Records({ collection }: { collection: Collection }) {
  const { t } = useTranslation();
  const clock = useClock();
  const navigate = useNavigate();
  const view = route.useSearch();
  const { name, label } = collection;
  const waiting = useWaitingIn(name);
  const onView = (change: Partial<ListView>) => {
    navigate({
      to: "/records/$collection",
      params: { collection: name },
      search: { ...view, ...change },
      replace: true,
    }).catch(reportError);
  };
  const show = view.show === "deleted" ? "deleted" : "all";
  const query = useInfiniteQuery(recordsQuery(name, show, view));
  const { items, titles } = query.data ?? { items: [], titles: [] };
  const { title, columns, pictureOf } = useFieldColumns<(typeof items)[number]>(
    collection,
    titles,
    4,
  );

  return (
    <ListPage
      title={show === "deleted" ? t("records.deletedOf", { label }) : label}
      note={show === "deleted" ? t("records.deletedHelp") : undefined}
      actions={
        <>
          {items.length > 0 && (
            <DownloadButton
              make={() =>
                api.call("records.export", { collection: name, show, ...listingOf(view) })
              }
            />
          )}
          {collection.can.create && (
            <Link
              to="/records/$collection/new"
              params={{ collection: name }}
              className={buttonClass({ variant: "primary" })}
            >
              <Plus aria-hidden />
              {t("common.new")}
            </Link>
          )}
        </>
      }
      tabs={<MainFilter collection={collection} view={view} onView={onView} count={waiting} />}
      filters={<MoreFilters collection={collection} view={view} onView={onView} />}
      view={view}
      onView={onView}
      query={query}
      isEmpty={items.length === 0}
      empty={
        <Empty
          title={t("records.none")}
          help={t(collection.can.create ? "records.noneHelpCreate" : "records.noneHelp")}
        />
      }
    >
      <Table
        label={label}
        rows={items}
        titleOf={(row) => row.title}
        title={{ ...title, label: title.label || t("listing.name") }}
        linkTo={({ id }) => ({
          to: "/records/$collection/$id",
          params: { collection: name, id },
        })}
        columns={[
          ...columns,
          {
            name: "createdAt",
            label: t(show === "deleted" ? "records.deletedAt" : "records.added"),
            isSortable: show === "all" && collection.filters.includes("createdAt"),
            cell: ({ createdAt, deletedAt }) => (
              <span className="text-muted-foreground">
                {formatRecent(deletedAt ?? createdAt, clock)}
              </span>
            ),
          },
        ]}
        view={view}
        onView={onView}
        pictureOf={pictureOf}
      />
    </ListPage>
  );
}
