import type { UseInfiniteQueryResult } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { describeError } from "../api.ts";
import { Button } from "./button.tsx";
import { Alert } from "./states.tsx";

interface LoadMoreProps {
  query: Pick<
    UseInfiniteQueryResult,
    "error" | "fetchNextPage" | "hasNextPage" | "isFetchingNextPage" | "isFetchNextPageError"
  >;
  label: string;
  className: string;
}

/** Reads on from the end of a list, and keeps the list if that fails. */
export function LoadMore({ query, label, className }: LoadMoreProps) {
  const { t } = useTranslation();
  if (!query.hasNextPage) return null;
  return (
    <div className={className}>
      {query.isFetchNextPageError && query.error && (
        <div className="mb-3">
          <Alert>{describeError(t, query.error)}</Alert>
        </div>
      )}
      <Button
        pending={query.isFetchingNextPage}
        onClick={() => {
          query.fetchNextPage().catch(reportError);
        }}
      >
        {label}
      </Button>
    </div>
  );
}
