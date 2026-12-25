import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import type { Answer } from "../api.ts";
import { Button } from "../components/button.tsx";
import { CopyIcon } from "../components/copy-button.tsx";
import { Mark, type Tone } from "../components/mark.tsx";
import { Loading, LoadFailed } from "../components/states.tsx";
import { Page, Section } from "../layout/page.tsx";
import { NotFound } from "../shell/not-found.tsx";
import { useSite } from "../shell/site.ts";
import { providersQuery } from "./data.ts";
import { MoneyTabs } from "./tabs.tsx";

type Provider = Answer<"money.providers">[number];

export function GettingPaidPage() {
  return useSite().payments ? <Providers /> : <NotFound />;
}

/** Who collects the money, whether that works, and what to do if it doesn't. */
function Providers() {
  const { t } = useTranslation();
  const query = useQuery(providersQuery);
  return (
    <Page title={t("gettingPaid.title")}>
      <MoneyTabs />
      {query.isPending && <Loading rows={3} />}
      {query.isLoadingError && <LoadFailed error={query.error} retry={() => query.refetch()} />}
      <div className="max-w-[46rem]">
        {query.data?.map((provider) => (
          <Section
            key={provider.title}
            title={provider.title}
            actions={
              provider.state !== "ready" &&
              provider.state !== "pretend" && (
                <Button
                  pending={query.isFetching}
                  onClick={() => {
                    query.refetch().catch(reportError);
                  }}
                >
                  {t("common.retry")}
                </Button>
              )
            }
          >
            <OneProvider provider={provider} />
          </Section>
        ))}
      </div>
    </Page>
  );
}

const tones: Record<Provider["state"], Tone> = {
  ready: "good",
  test: "attention",
  missing: "bad",
  refused: "bad",
  unclear: "attention",
  pretend: "off",
};

function OneProvider({ provider }: { provider: Provider }) {
  const { t, i18n } = useTranslation();
  const { title, state, missing, said, noticesTo } = provider;
  const currencies = new Intl.ListFormat(i18n.language).format(provider.currencies);
  return (
    <div className="grid gap-3">
      <p>
        <Mark tone={tones[state]}>{t(`gettingPaid.state.${state}`)}</Mark>
      </p>
      <p className="text-pretty">{t(`gettingPaid.${state}`, { provider: title, currencies })}</p>
      {missing.length > 0 && (
        <>
          <ol className="border-line divide-line divide-y border-y">
            {missing.map(({ name, help }) => (
              <li key={name} className="py-3">
                <span className="block text-pretty">{help}</span>
                <span className="text-muted block text-sm wrap-anywhere select-all">{name}</span>
              </li>
            ))}
          </ol>
          <p className="text-pretty">{t("gettingPaid.missingNext")}</p>
          {noticesTo && (
            <div>
              <p className="text-muted text-pretty">
                {t("gettingPaid.notices", { provider: title })}
              </p>
              <p className="flex items-center gap-1">
                <span className="min-w-0 wrap-anywhere">{noticesTo}</span>
                <CopyIcon text={noticesTo} label={t("gettingPaid.copyAddress")} />
              </p>
            </div>
          )}
        </>
      )}
      {said && <p className="text-muted wrap-anywhere">{t("gettingPaid.said", { said })}</p>}
    </div>
  );
}
