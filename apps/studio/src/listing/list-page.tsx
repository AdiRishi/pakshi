import type { UseInfiniteQueryResult } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";
import { SearchBox } from "../components/search-box.tsx";
import { Alert, Empty, Loading, LoadFailed } from "../components/states.tsx";
import { useExplain } from "../errors.ts";
import { Page } from "../layout/page.tsx";
import type { ChangeView, ListView } from "./view.ts";

interface ListPageProps<Data> {
  title: string;
  note?: ReactNode;
  actions?: ReactNode;
  /** What stands above the search, such as ways to other lists. */
  intro?: ReactNode;
  /** The choices above the list, such as its states. */
  tabs?: ReactNode;
  filters?: ReactNode;
  view: ListView;
  onView: ChangeView;
  query: UseInfiniteQueryResult<Data>;
  isEmpty: boolean;
  /** It starts with a part, such as what waits, so an empty list still has its choices. */
  isPart?: boolean;
  /** When there is nothing at all, and not only nothing that fits the filters. */
  empty: ReactNode;
  children: ReactNode;
}

/** The frame of every long list: search, filters, its states and the way to the rest of it. */
export function ListPage<Data>({
  title,
  note,
  actions,
  intro,
  tabs,
  filters,
  view,
  onView,
  query,
  isEmpty,
  isPart = false,
  empty,
  children,
}: ListPageProps<Data>) {
  const { t } = useTranslation();
  const explain = useExplain();
  const isNarrowed = Boolean(view.q ?? view.where ?? (isPart ? undefined : view.show));
  const hasTools = isPart || isNarrowed || !isEmpty || query.isPending;
  return (
    <Page title={title} note={note} actions={actions}>
      {intro}
      {hasTools && (
        <div className="mb-4 grid gap-3">
          {tabs}
          <div className="flex flex-wrap items-center gap-2">
            <SearchBox
              label={t("common.searchIn", { what: title })}
              value={view.q ?? ""}
              onChange={(q) => onView({ q: q || undefined })}
            />
            {filters}
          </div>
        </div>
      )}
      {query.isPending && <Loading rows={6} />}
      {query.isLoadingError && query.error && (
        <LoadFailed error={query.error} retry={() => query.refetch()} />
      )}
      {query.data !== undefined &&
        (isEmpty ? (
          isNarrowed ? (
            <Empty title={t("common.nothingFound")} help={t("listing.nothingFits")}>
              <Button onClick={() => onView({ q: undefined, where: undefined, show: undefined })}>
                {t("listing.showAll")}
              </Button>
            </Empty>
          ) : (
            empty
          )
        ) : (
          <>
            {children}
            {query.isFetchNextPageError && query.error && (
              <div className="mt-4">
                <Alert>{explain(query.error)}</Alert>
              </div>
            )}
            {query.hasNextPage && (
              <div className="mt-5">
                <Button
                  pending={query.isFetchingNextPage}
                  onClick={() => {
                    query.fetchNextPage().catch(reportError);
                  }}
                >
                  {t("listing.more")}
                </Button>
              </div>
            )}
          </>
        ))}
    </Page>
  );
}
