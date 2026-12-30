import { StaffRefusal } from "@repo/staff-client";
import { english, french, UiProvider } from "@repo/ui";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { useEffect, useState } from "react";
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
  const { i18n } = useTranslation();
  return (
    <QueryClientProvider client={client}>
      <UiProvider
        language={useLocale()}
        timeZone={Intl.DateTimeFormat().resolvedOptions().timeZone}
        texts={i18n.language === "fr" ? french : english}
        explain={useExplain()}
        loadPlaceForm={loadPlaceForm}
      >
        <RouterProvider router={router} />
        <CodeQuestion />
      </UiProvider>
    </QueryClientProvider>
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
