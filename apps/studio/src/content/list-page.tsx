import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { Button, buttonClass } from "../components/button.tsx";
import { Segments } from "../components/choices.tsx";
import { Empty, Loading, LoadFailed } from "../components/states.tsx";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";
import { formatMoment, formatRecent } from "../format/dates.ts";
import { Page } from "../layout/page.tsx";
import { MoreFilters } from "../listing/filters.tsx";
import { ListPage } from "../listing/list-page.tsx";
import { Table, useFieldColumns } from "../listing/table.tsx";
import type { ListView } from "../listing/view.ts";
import { useClock, useSite, type Collection } from "../shell/site.ts";
import { additionsTo } from "../shop/products/additions.tsx";
import { deletedQuery, entriesQuery, refreshLists } from "./data.ts";
import { EntryMark } from "./state.tsx";

const route = getRouteApi("/studio/content/$collection/");
const shows = ["all", "draft", "changed", "scheduled", "published"] as const;

export function EntriesPage({ collection }: { collection: Collection }) {
  const view = route.useSearch();
  return view.show === "deleted" ? (
    <Deleted collection={collection} />
  ) : (
    <Entries key={collection.name} collection={collection} view={view} />
  );
}

function Entries({ collection, view }: { collection: Collection; view: ListView }) {
  const { t } = useTranslation();
  const clock = useClock();
  const { languages } = useSite();
  const navigate = useNavigate();
  const { name, label } = collection;
  const onView = (change: Partial<ListView>) => {
    navigate({
      to: "/content/$collection",
      params: { collection: name },
      search: { ...view, ...change },
      replace: true,
    }).catch(reportError);
  };
  const show = shows.find((one) => one === view.show) ?? "all";
  const query = useInfiniteQuery(entriesQuery(name, languages[0], show, view));
  const { items, titles } = query.data ?? { items: [], titles: [] };
  const { title, columns, pictureOf } = useFieldColumns<(typeof items)[number]>(
    collection,
    titles,
    2,
  );
  const added = additionsTo(name).useColumns(items);
  return (
    <ListPage
      title={label}
      actions={
        collection.can.create && (
          <Link
            to="/content/$collection/$id"
            params={() => ({ collection: name, id: crypto.randomUUID() })}
            search={{ isNew: true }}
            className={buttonClass({ variant: "primary" })}
          >
            <Plus aria-hidden />
            {t("common.new")}
          </Link>
        )
      }
      tabs={
        <Segments
          label={t("listing.show")}
          value={show}
          options={shows.map((value) => ({ value, label: t(`content.show.${value}`) }))}
          onChange={(next) => onView({ show: next === "all" ? undefined : next })}
        />
      }
      filters={<MoreFilters hasMain collection={collection} view={view} onView={onView} />}
      view={view}
      onView={onView}
      query={query}
      isEmpty={items.length === 0}
      empty={<Empty title={t("content.none")} help={t("content.noneHelp")} />}
    >
      <Table
        label={label}
        rows={items}
        titleOf={(row) => row.title}
        title={{ ...title, label: title.label || t("listing.name") }}
        linkTo={({ id }) => ({
          to: "/content/$collection/$id",
          params: { collection: name, id },
        })}
        pictureOf={pictureOf}
        columns={[
          {
            name: "state",
            label: t("content.stateLabel"),
            isSortable: false,
            cell: (row) => <EntryMark state={row} />,
          },
          ...added,
          ...columns,
          {
            name: "updatedAt",
            label: t("content.changedAt"),
            isSortable: collection.filters.includes("updatedAt"),
            cell: ({ updatedAt, updatedBy }) => (
              <span className="text-muted-foreground">
                {formatRecent(updatedAt, clock)}
                {updatedBy && `, ${updatedBy}`}
              </span>
            ),
          },
        ]}
        view={view}
        onView={onView}
      />
      {collection.can.delete && (
        <p className="mt-6">
          <Link
            to="/content/$collection"
            params={{ collection: name }}
            search={{ show: "deleted" }}
            className="text-muted-foreground hover:text-ink inline-flex min-h-11 items-center gap-2"
          >
            <Trash2 aria-hidden className="size-4" />
            {t("content.deleted")}
          </Link>
        </p>
      )}
    </ListPage>
  );
}

function Deleted({ collection }: { collection: Collection }) {
  const { t } = useTranslation();
  const clock = useClock();
  const { languages } = useSite();
  const client = useQueryClient();
  const explain = useExplain();
  const navigate = useNavigate();
  const { name, label } = collection;
  const query = useInfiniteQuery(deletedQuery(name, languages[0]));
  const bring = useMutation({
    mutationFn: (id: string) => api.call("content.bring_back", { collection: name, id }),
    onSuccess: async (_state, id) => {
      toasts.add({ title: t("content.isBack") });
      await navigate({ to: "/content/$collection/$id", params: { collection: name, id } });
      await refreshLists(client);
    },
    onError: (error) => toasts.add({ type: "error", title: explain(error) }),
  });
  return (
    <Page
      title={t("content.deleted")}
      note={t("content.deletedHelp")}
      back={{ to: { to: "/content/$collection", params: { collection: name } }, label }}
      width="text"
    >
      {query.isPending && <Loading rows={3} />}
      {query.isLoadingError && <LoadFailed error={query.error} retry={() => query.refetch()} />}
      {query.data?.length === 0 && <Empty title={t("content.noneDeleted")} />}
      <ul className="divide-line divide-y">
        {query.data?.map(({ id, title, deletedAt }) => (
          <li key={id} className="flex items-center gap-4 py-3">
            <div className="min-w-0 flex-1">
              <p className="font-medium wrap-anywhere">{title || t("common.untitled")}</p>
              <p className="text-muted-foreground text-sm">{formatMoment(deletedAt, clock)}</p>
            </div>
            <Button
              pending={bring.isPending && bring.variables === id}
              onClick={() => bring.mutate(id)}
            >
              {t("common.bringBack")}
            </Button>
          </li>
        ))}
      </ul>
      {query.hasNextPage && (
        <Button
          pending={query.isFetchingNextPage}
          onClick={() => {
            query.fetchNextPage().catch(reportError);
          }}
        >
          {t("listing.more")}
        </Button>
      )}
    </Page>
  );
}
