import { localeFor } from "@repo/definition/values";
import { StaffRefusal } from "@repo/staff-client";
import { english, french, UiProvider } from "@repo/ui";
import { onlineManager, QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { loadPlaceForm, meQuery, onRefusal } from "./api.ts";
import { useExplain } from "./errors.ts";
import { useLocale } from "./i18n/index.ts";
import { CodeQuestion } from "./me/code-question.tsx";
import { createStudioRouter } from "./router.tsx";
import { siteQuery } from "./shell/site.ts";

export function App() {
  const [client] = useState(createClient);
  const [router] = useState(createStudioRouter);
  useEffect(
    () =>
      onRefusal(({ code, fields }) => {
        if (code === "signed_out") client.setQueryData(meQuery.queryKey, null);
        // An owner has asked the whole team to use an authenticator app.
        if (code === "second_step" && fields.includes("app"))
          client.invalidateQueries({ queryKey: meQuery.queryKey }).catch(reportError);
        // An owner changed their role, and with it what the site has for them.
        if (code === "not_allowed") {
          for (const { queryKey } of [meQuery, siteQuery])
            client.invalidateQueries({ queryKey }).catch(reportError);
        }
      }),
    [client],
  );
  return (
    <QueryClientProvider client={client}>
      <Components>
        <RouterProvider router={router} />
        <CodeQuestion />
      </Components>
    </QueryClientProvider>
  );
}

/** Everything speaks the reader's language, on the clock of the site as soon as it is known. */
function Components({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation("start");
  const { data: site } = useQuery({ ...siteQuery, enabled: false });
  const locale = useLocale();
  return (
    <UiProvider
      language={site ? localeFor(locale, site.languages) : locale}
      timeZone={site?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone}
      texts={i18n.language === "fr" ? french : english}
      explain={useExplain()}
      loadPlaceForm={loadPlaceForm}
    >
      {children}
    </UiProvider>
  );
}

const createClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 10_000,
        retry: (failures, error) =>
          !(error instanceof StaffRefusal) && failures < 2 && onlineManager.isOnline(),
        // The default holds a request made offline without telling anyone.
        networkMode: "always",
        // That mode turns this off.
        refetchOnReconnect: true,
      },
      mutations: { networkMode: "always" },
    },
  });
