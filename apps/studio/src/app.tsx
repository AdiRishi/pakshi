import { StaffError, type Session } from "@pakshi/staff";
import {
  MutationCache,
  QueryCache,
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { sessionQuery } from "./api.ts";
import { AcceptInvitation } from "./auth/accept-invitation.tsx";
import { AuthFrame } from "./auth/frame.tsx";
import { takeInvitation } from "./auth/invitation.ts";
import { SignIn, SignInAgain } from "./auth/sign-in.tsx";
import { LoadFailed } from "./components/states.tsx";
import { ToastProvider } from "./components/toasts.tsx";
import { createStudioRouter } from "./router.tsx";
import { SessionProvider } from "./session.ts";

export function App({ invitation }: { invitation: string | undefined }) {
  const [client] = useState(createClient);
  const [token, setToken] = useState(invitation);

  // Opening an invitation link in a tab that already shows Studio only changes the hash. This
  // listener precedes the router's, which would otherwise rewrite the token as a path.
  useEffect(() => {
    function onPopState(event: PopStateEvent) {
      const next = takeInvitation();
      if (next === undefined) return;
      event.stopImmediatePropagation();
      setToken(next);
    }
    addEventListener("popstate", onPopState);
    return () => removeEventListener("popstate", onPopState);
  }, []);

  return (
    <QueryClientProvider client={client}>
      <ToastProvider>
        {token === undefined ? (
          <Gate />
        ) : (
          <AcceptInvitation key={token} token={token} onDone={() => setToken(undefined)} />
        )}
      </ToastProvider>
    </QueryClientProvider>
  );
}

function createClient(): QueryClient {
  function onError(error: Error) {
    if (!(error instanceof StaffError)) return;
    if (error.status === 401) client.setQueryData(sessionQuery.queryKey, null);
    if (error.status === 403) client.invalidateQueries(sessionQuery).catch(reportError);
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
        retry: (failures, error) => !(error instanceof StaffError) && failures < 2,
      },
    },
  });
  return client;
}

function Gate() {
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
  return session.data === null ? <SignIn /> : null;
}

function Studio() {
  const [router] = useState(createStudioRouter);
  return <RouterProvider router={router} />;
}
