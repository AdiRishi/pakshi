import type { CommerceOverview as Overview } from "@pakshi/staff";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Select } from "../components/select.tsx";
import { Loading, LoadFailed } from "../components/states.tsx";
import { overviewQuery } from "./data.ts";
import { storeSections, type StoreSection } from "./sections.ts";

interface StorePageProps {
  section: StoreSection["label"];
  /** Drawn beside the title once the shop has loaded. */
  action: (overview: Overview) => ReactNode;
  children: (overview: Overview) => ReactNode;
}

export function StorePage({ section, action, children }: StorePageProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data: overview, ...query } = useQuery(overviewQuery);
  const title = t(`store.sections.${section}`);

  return (
    <div className="h-full overflow-y-auto">
      <title>{title}</title>
      <div className="mx-auto max-w-3xl pt-5 pb-16 lg:pt-10">
        <header className="grid grid-cols-1 gap-4 px-5 lg:px-8">
          <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-4 gap-y-3 lg:min-h-9">
            <h1 className="text-xl">{title}</h1>
            {overview && action(overview)}
          </div>
          <div className="lg:hidden">
            <Select
              aria-label={t("store.section")}
              value={section}
              onChange={({ target }) => {
                const next = storeSections.find(({ label }) => label === target.value);
                if (next) navigate({ to: next.to }).catch(reportError);
              }}
            >
              {storeSections.map(({ label }) => (
                <option key={label} value={label}>
                  {t(`store.sections.${label}`)}
                </option>
              ))}
            </Select>
          </div>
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
