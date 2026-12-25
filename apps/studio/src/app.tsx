import { StaffRefusal } from "@repo/staff-client";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { meQuery, onRefusal } from "./api.ts";
import { ToastProvider } from "./components/toasts.tsx";
import { createStudioRouter } from "./router.tsx";

export function App() {
  const [client] = useState(createClient);
  const [router] = useState(createStudioRouter);
  useEffect(
    () =>
      onRefusal(({ code }) => {
        if (code === "signed_out") client.setQueryData(meQuery.queryKey, null);
        // An owner changed their role, so the menu has to change too.
        if (code === "not_allowed")
          client.invalidateQueries({ queryKey: meQuery.queryKey }).catch(reportError);
      }),
    [client],
  );
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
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
