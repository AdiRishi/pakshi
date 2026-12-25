import { useInfiniteQuery } from "@tanstack/react-query";
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { api } from "../api.ts";
import { Button, buttonClass } from "../components/button.tsx";
import { Segments } from "../components/choices.tsx";
import { DownloadButton } from "../components/download-button.tsx";
import { Empty } from "../components/states.tsx";
import { formatRecent } from "../format/dates.ts";
import { MoreFilters } from "../listing/filters.tsx";
import { ListPage } from "../listing/list-page.tsx";
import { Table, useFieldColumns } from "../listing/table.tsx";
import { listingOf, type ListView } from "../listing/view.ts";
import { recordsQuery, useWaitingIn } from "../records/data.ts";
import { NotFound } from "../shell/not-found.tsx";
import { useClock, useCollection, type Collection } from "../shell/site.ts";

const route = getRouteApi("/studio/messages/$form");

export function MessagesPage() {
  const { form } = route.useParams();
  const collection = useCollection(form);
  if (collection?.made !== "form") return <NotFound />;
  return <Messages key={form} collection={collection} />;
}

const shows = ["new", "handled", "all", "deleted"] as const;

function Messages({ collection }: { collection: Collection }) {
  const { t } = useTranslation();
  const clock = useClock();
  const navigate = useNavigate();
  const view = route.useSearch();
  const { name: form, label } = collection;
  const onView = (change: Partial<ListView>) => {
    navigate({
      to: "/messages/$form",
      params: { form },
      search: { ...view, ...change },
      replace: true,
    }).catch(reportError);
  };
  const show = shows.find((one) => one === view.show) ?? "new";
  const query = useInfiniteQuery(recordsQuery(form, show, view));
  const { items, titles } = query.data ?? { items: [], titles: [] };
  // The message itself says more than anything else, although it's too long for other lists.
  const long = Object.entries(collection.fields).find(
    ([, field]) => field.kind === "text" && field.multiline,
  )?.[0];
  const shown =
    long === undefined || collection.columns.includes(long)
      ? collection.columns
      : [...collection.columns.slice(0, 1), long, ...collection.columns.slice(1)];
  const { title, columns } = useFieldColumns<(typeof items)[number]>(
    { ...collection, columns: shown },
    titles,
    2,
  );
  const waiting = useWaitingIn(form);

  return (
    <ListPage
      title={label}
      actions={
        <>
          {collection.can.changeQuestions && (
            <Link to="/messages/$form/questions" params={{ form }} className={buttonClass()}>
              {t("messages.questions")}
            </Link>
          )}
          {items.length > 0 && (
            <DownloadButton
              make={() =>
                api.call("records.export", { collection: form, show, ...listingOf(view) })
              }
            />
          )}
        </>
      }
      tabs={
        <Segments
          label={t("listing.show")}
          value={show}
          options={shows.map((value) => ({
            value,
            label: t(`messages.show.${value}`),
            count: value === "new" ? waiting || undefined : undefined,
          }))}
          onChange={(next) => onView({ show: next === "new" ? undefined : next })}
        />
      }
      filters={<MoreFilters collection={collection} view={view} onView={onView} />}
      view={view}
      onView={onView}
      query={query}
      isEmpty={items.length === 0}
      empty={
        <Empty title={t("messages.none")} help={t("messages.noneHelp")}>
          <Button onClick={() => onView({ show: "all" })}>{t("listing.showAll")}</Button>
        </Empty>
      }
    >
      <Table
        label={label}
        rows={items}
        titleOf={(row) => row.title}
        title={{ ...title, label: title.label || t("messages.from") }}
        linkTo={({ id }) => ({ to: "/messages/$form/$id", params: { form, id } })}
        isNew={({ handled }) => handled === null}
        columns={[
          ...columns,
          {
            name: "createdAt",
            label: t("messages.sent"),
            isSortable: collection.filters.includes("createdAt"),
            cell: ({ createdAt }) => (
              <span className="text-muted-foreground">{formatRecent(createdAt, clock)}</span>
            ),
          },
          ...(show === "new"
            ? []
            : [
                {
                  name: "handled",
                  label: t("messages.handledBy"),
                  isSortable: false,
                  cell: ({ handled }: (typeof items)[number]) =>
                    handled ? (
                      <span className="text-muted-foreground">
                        {t("messages.handledByName", { name: handled.by })}
                      </span>
                    ) : null,
                },
              ]),
        ]}
        view={view}
        onView={onView}
      />
    </ListPage>
  );
}
