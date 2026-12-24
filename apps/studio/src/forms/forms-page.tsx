import { useQuery } from "@tanstack/react-query";
import { Link, Navigate } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import { formsQuery } from "../api.ts";
import { Empty, Loading, LoadFailed } from "../components/states.tsx";
import { displayName } from "../format.ts";

export function FormsPage() {
  const { t } = useTranslation();
  const forms = useQuery(formsQuery);
  const only = forms.data?.length === 1 ? forms.data[0] : undefined;
  if (only) return <Navigate to="/forms/$form" params={{ form: only.id }} replace />;

  return (
    <div className="h-full overflow-y-auto">
      <title>{t("forms.title")}</title>
      <div className="mx-auto max-w-3xl py-6 lg:py-10">
        <h1 className="px-5 text-xl lg:px-8">{t("forms.title")}</h1>
        {forms.isPending && <Loading rows={3} />}
        {forms.isError && !forms.data && (
          <LoadFailed error={forms.error} retry={() => forms.refetch()} />
        )}
        {forms.data?.length === 0 && <Empty title={t("forms.none")} help={t("forms.noneHelp")} />}
        <ul className="mt-5 grid gap-0.5 px-2 lg:px-5">
          {forms.data?.map(({ id, revision, questions, notification }) => (
            <li key={id}>
              <Link
                to="/forms/$form"
                params={{ form: id }}
                className="hover:bg-mist flex items-center gap-4 rounded-lg px-3 py-3 transition-colors duration-150"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-base font-medium">{displayName(id)}</span>
                  <span className="text-muted flex flex-wrap gap-x-4">
                    <span>{t("forms.live", { revision })}</span>
                    <span>{t("forms.questions", { count: questions.length })}</span>
                    {notification && (
                      <span>{t("forms.notifies", { destination: notification })}</span>
                    )}
                  </span>
                </span>
                <ChevronRight aria-hidden className="text-muted size-4" />
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
