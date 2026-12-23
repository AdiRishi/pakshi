import { StaffError, type StaffPage } from "@pakshi/staff";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigate, useNavigate, useParams } from "@tanstack/react-router";
import clsx from "clsx";
import { useId, useRef } from "react";
import { useTranslation } from "react-i18next";

import { api, describeError, recordCollectionsQuery } from "../api.ts";
import { Button } from "../components/button.tsx";
import { controlClass } from "../components/field.tsx";
import { Alert, Empty, Loading, LoadFailed } from "../components/states.tsx";

type Card = StaffPage["items"][number];

const recordsKey = (collection: string) => ["records", collection] as const;

export function RecordsPage() {
  const { t } = useTranslation();
  const { collection } = useParams({ strict: false });
  const navigate = useNavigate();
  const { data: collections, ...query } = useQuery(recordCollectionsQuery);

  if (!collections) {
    if (!query.isError) return <Loading rows={6} />;
    return <LoadFailed error={query.error} retry={() => query.refetch()} />;
  }
  const [first] = collections;
  if (!first) return <Empty title={t("records.none")} help={t("records.noneHelp")} />;
  if (collection === undefined) {
    return <Navigate to="/records/$collection" params={{ collection: first.id }} replace />;
  }
  const shown = collections.find(({ id }) => id === collection);
  if (!shown) return <Empty title={t("error.notFound")} />;

  return (
    <div className="h-full overflow-y-auto">
      <title>{shown.label}</title>
      <div className="mx-auto max-w-3xl pt-5 pb-16 lg:pt-10">
        <header className="grid gap-4 px-5 lg:px-8">
          <h1 className="truncate text-xl">{shown.label}</h1>
          {collections.length > 1 && (
            <select
              aria-label={t("records.collection")}
              value={collection}
              onChange={({ target }) => {
                navigate({
                  to: "/records/$collection",
                  params: { collection: target.value },
                }).catch(reportError);
              }}
              className={clsx(controlClass, "lg:hidden")}
            >
              {collections.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          )}
        </header>
        <Records key={collection} collection={collection} />
      </div>
    </div>
  );
}

function Records({ collection }: { collection: string }) {
  const { t, i18n } = useTranslation();
  const records = useInfiniteQuery({
    queryKey: [...recordsKey(collection), i18n.language],
    queryFn: ({ pageParam }) => api.records(collection, i18n.language, pageParam || undefined),
    initialPageParam: "",
    getNextPageParam: (page: StaffPage) => page.nextCursor,
    staleTime: 0,
    refetchInterval: 60_000,
  });
  const items = records.data?.pages.flatMap((page) => page.items);

  if (records.isRefetchError)
    return <LoadFailed error={records.error} retry={() => records.refetch()} />;
  if (!items) {
    if (!records.isError) return <Loading rows={6} />;
    return <LoadFailed error={records.error} retry={() => records.refetch()} />;
  }
  if (!items.length && !records.hasNextPage) {
    return <Empty title={t("records.empty")} help={t("records.emptyHelp")} />;
  }
  return (
    <>
      <ul className="mt-3 px-5 lg:px-8">
        {items.map((card) => (
          <Record key={card.id} collection={collection} card={card} />
        ))}
      </ul>
      {records.hasNextPage && (
        <div className="px-5 pt-3 lg:px-8">
          <Button
            pending={records.isFetchingNextPage}
            onClick={() => {
              records.fetchNextPage().catch(reportError);
            }}
          >
            {t("records.more")}
          </Button>
        </div>
      )}
    </>
  );
}

function Record({ collection, card }: { collection: string; card: Card }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const titleId = useId();
  const title = useRef<HTMLHeadingElement>(null);
  const { id, version, choices } = card;
  const apply = useMutation({
    mutationFn: (value: string) => api.applyRecord(collection, { id, version, value }),
    // The choices can disappear, so focus moves to the record before they do.
    onSuccess: async () => {
      title.current?.focus();
      await client.invalidateQueries({ queryKey: recordsKey(collection) });
    },
    onError: async (error) => {
      title.current?.focus();
      const refreshed = client.invalidateQueries({ queryKey: recordsKey(collection) });
      if (error instanceof StaffError) await refreshed;
    },
  });
  const conflict = apply.error instanceof StaffError && apply.error.status === 409;

  return (
    <li className="border-line grid gap-3 border-b py-5 last:border-b-0">
      <div>
        <h2
          id={titleId}
          ref={title}
          tabIndex={-1}
          className="text-base font-medium wrap-anywhere outline-none"
        >
          {card.title}
        </h2>
        <p className="text-muted mt-0.5 wrap-anywhere whitespace-pre-line">{card.description}</p>
      </div>
      {apply.isError && (
        <Alert>{conflict ? t("records.conflict") : describeError(t, apply.error)}</Alert>
      )}
      {choices.length > 0 && (
        <fieldset aria-labelledby={titleId} className="flex min-w-0 flex-wrap gap-2">
          {choices.map(({ label, value }) => (
            <Button
              key={value}
              pending={apply.isPending && apply.variables === value}
              disabled={apply.isPending}
              onClick={() => apply.mutate(value)}
            >
              {label}
            </Button>
          ))}
        </fieldset>
      )}
      <output className="sr-only">{apply.isSuccess && t("records.saved")}</output>
    </li>
  );
}
