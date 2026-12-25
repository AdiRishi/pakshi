import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { getRouteApi, Link, Navigate, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { Button, buttonClass } from "../components/button.tsx";
import { Segments } from "../components/choices.tsx";
import { Empty } from "../components/states.tsx";
import { formatRecent } from "../format/dates.ts";
import { MoreFilters } from "../listing/filters.tsx";
import { ListPage } from "../listing/list-page.tsx";
import { Table, useFieldColumns } from "../listing/table.tsx";
import { listingOf, type ListView } from "../listing/view.ts";
import { countsQuery, recordsQuery } from "../records/data.ts";
import { ExportButton } from "../records/export-button.tsx";
import { NotFound } from "../shell/not-found.tsx";
import { useClock, useCollection, useSite, type Collection } from "../shell/site.ts";

const route = getRouteApi("/studio/messages/$form");

const useForms = () => useSite().collections.filter(({ made }) => made === "form");

/** Opens the form with something new, so that nobody has to look for it. */
export function MessagesStart() {
  const forms = useForms();
  const { data, isPending } = useQuery(countsQuery);
  if (isPending) return null;
  const waiting = forms.find(({ name }) =>
    data?.some(({ collection, count }) => collection === name && count > 0),
  );
  const form = (waiting ?? forms[0])?.name;
  return form === undefined ? (
    <NotFound />
  ) : (
    <Navigate to="/messages/$form" params={{ form }} replace />
  );
}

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
  const forms = useForms();
  const counts = useQuery(countsQuery);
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
  const { title, columns } = useFieldColumns({ ...collection, columns: shown }, items, titles, 2);
  const countOf = (name: string) => counts.data?.find((one) => one.collection === name)?.count ?? 0;

  return (
    <ListPage
      title={t("messages.title")}
      actions={
        <>
          {collection.can.changeQuestions && (
            <Link to="/messages/$form/questions" params={{ form }} className={buttonClass()}>
              {t("messages.questions")}
            </Link>
          )}
          {items.length > 0 && (
            <ExportButton input={{ collection: form, show, ...listingOf(view) }} />
          )}
        </>
      }
      tabs={
        <div className="grid gap-1">
          {forms.length > 1 && (
            <Segments
              label={t("messages.forms")}
              value={form}
              options={forms.map((one) => ({
                value: one.name,
                label: one.label,
                count: countOf(one.name) || undefined,
              }))}
              onChange={(next) => {
                navigate({ to: "/messages/$form", params: { form: next } }).catch(reportError);
              }}
            />
          )}
          <Segments
            label={t("listing.show")}
            value={show}
            options={shows.map((value) => ({
              value,
              label: t(`messages.show.${value}`),
              count: value === "new" ? countOf(form) || undefined : undefined,
            }))}
            onChange={(next) => onView({ show: next === "new" ? undefined : next })}
          />
        </div>
      }
      filters={<MoreFilters collection={collection} view={view} onView={onView} />}
      view={view}
      onView={onView}
      query={query}
      isEmpty={items.length === 0}
      empty={
        <Empty title={t("messages.none")} help={t("messages.noneHelp")}>
          <Button onClick={() => onView({ show: "all" })}>{t("messages.seeAll")}</Button>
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
              <span className="text-muted">{formatRecent(createdAt, clock)}</span>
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
                      <span className="text-muted">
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
