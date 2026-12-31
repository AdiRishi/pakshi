import { useQuery } from "@tanstack/react-query";

/** On a scoped site the last successful answer may no longer belong to this reader. */
export function useReportResult<T>(
  options: {
    readonly queryKey: readonly (string | undefined)[];
    readonly queryFn: () => Promise<T>;
    readonly staleTime?: number;
  },
  scoped: boolean,
) {
  const query = useQuery({
    ...options,
    ...(scoped && { staleTime: 0, gcTime: 0 }),
  });
  const { data, error, refetch, dataUpdatedAt } = query;
  const current = !scoped || (query.isFetchedAfterMount && !query.isFetching && !error);
  return { data: current ? data : undefined, error, refetch, dataUpdatedAt };
}
