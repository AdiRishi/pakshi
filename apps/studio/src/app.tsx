import { StaffError, type Session } from "@pakshi/staff";
import {
  MutationCache,
  onlineManager,
  QueryCache,
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { useState } from "react";

import { entriesQuery, sessionQuery } from "./api.ts";
import { AcceptInvitation } from "./auth/accept-invitation.tsx";
import { AuthFrame } from "./auth/frame.tsx";
import type { AuthLink } from "./auth/link.ts";
import { ResetPassword, SignIn, SignInAgain } from "./auth/sign-in.tsx";
import { LoadFailed } from "./components/states.tsx";
import { ToastProvider } from "./components/toasts.tsx";
import { createStudioRouter } from "./router.tsx";
import { SessionProvider } from "./session.ts";
import { EntriesProvider } from "./shell/entries.ts";

export function App({ link }: { link: AuthLink | undefined }) {
  const [client] = useState(createClient);
  const [access, setAccess] = useState<AuthLink | { kind: "changed"; email: string } | undefined>(
    link,
  );

  function screen() {
    if (access?.kind === "invite")
      return <AcceptInvitation token={access.token} onDone={() => setAccess(undefined)} />;
    if (access?.kind === "reset")
      return (
        <ResetPassword
          token={access.token}
          onDone={(email) => {
            client.clear();
            client.setQueryData(sessionQuery.queryKey, null);
            setAccess({ kind: "changed", email });
          }}
        />
      );
    return <Gate resetEmail={access?.email} />;
  }

  return (
    <QueryClientProvider client={client}>
      <ToastProvider>{screen()}</ToastProvider>
    </QueryClientProvider>
  );
}

function createClient(): QueryClient {
  function onError(error: Error) {
    if (!(error instanceof StaffError)) return;
    if (error.status === 401) client.setQueryData(sessionQuery.queryKey, null);
    if (error.status === 403)
      for (const query of [sessionQuery, entriesQuery])
        client.invalidateQueries({ queryKey: query.queryKey }).catch(reportError);
  }
  const client = new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({
      onError: (error, _input, _result, mutation) => {
        if (mutation.meta?.signIn !== true) onError(error);
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 10_000,
        retry: (failures, error) =>
          !(error instanceof StaffError) && failures < 2 && onlineManager.isOnline(),
        // The default holds a request made offline without telling anyone.
        networkMode: "always",
        // That mode turns this off.
        refetchOnReconnect: true,
      },
      mutations: { networkMode: "always" },
    },
  });
  return client;
}

function Gate({ resetEmail }: { resetEmail: string | undefined }) {
  const session = useQuery(sessionQuery);
  const [known, setKnown] = useState<Session>();
  if (session.data && session.data !== known) setKnown(session.data);

  if (known) {
    return (
      <>
        <SessionProvider value={known}>
          <Studio key={known.id} />
        </SessionProvider>
        {session.data === null && <SignInAgain member={known} />}
      </>
    );
  }
  if (session.isError) {
    return (
      <AuthFrame>
        <LoadFailed error={session.error} retry={() => session.refetch()} />
      </AuthFrame>
    );
  }
  return session.data === null ? <SignIn resetEmail={resetEmail} /> : null;
}

function Studio() {
  const [router] = useState(createStudioRouter);
  const entries = useQuery(entriesQuery);
  if (entries.data)
    return (
      <EntriesProvider value={entries.data}>
        <RouterProvider router={router} />
      </EntriesProvider>
    );
  return entries.isError ? (
    <AuthFrame>
      <LoadFailed error={entries.error} retry={() => entries.refetch()} />
    </AuthFrame>
  ) : null;
}
