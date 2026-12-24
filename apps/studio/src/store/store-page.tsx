import type { CommerceOverview as Overview } from "@pakshi/staff";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { ExportList } from "../components/export-link.tsx";
import { Loading, LoadFailed } from "../components/states.tsx";
import { SectionPicker } from "../shell/section-picker.tsx";
import { overviewQuery } from "./data.ts";

interface StorePageProps {
  section: "products" | "categories" | "stock" | "regions" | "discounts" | "giftCards";
  /** The file that holds this list, if there is one. */
  download?: "products" | "giftCards" | "discounts";
  /** Drawn beside the title once the shop has loaded. */
  action: (overview: Overview) => ReactNode;
  children: (overview: Overview) => ReactNode;
}

export function StorePage({ section, download, action, children }: StorePageProps) {
  const { t } = useTranslation();
  const { data: overview, ...query } = useQuery(overviewQuery);
  const title = t(`store.sections.${section}`);

  return (
    <div className="h-full overflow-y-auto">
      <title>{title}</title>
      <div className="mx-auto max-w-3xl pt-5 pb-16 lg:pt-10">
        <header className="grid grid-cols-1 gap-4 px-5 lg:px-8">
          <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-4 gap-y-3 lg:min-h-9">
            <h1 className="text-xl">{title}</h1>
            <div className="flex flex-wrap gap-2">
              {download && overview && overview[download].length > 0 && (
                <ExportList module="commerce" name={`${download}.export`} query={{}} />
              )}
              {overview && action(overview)}
            </div>
          </div>
          <SectionPicker />
        </header>
        {overview ? (
          children(overview)
        ) : query.isError ? (
          <LoadFailed error={query.error} retry={() => query.refetch()} />
        ) : (
          <Loading rows={6} />
        )}
      </div>
    </div>
  );
}
