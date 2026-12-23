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
import { AuthLinkGuard, takeAuthLink, type AuthLink, type LinkGuard } from "./auth/link.ts";
import { ResetPassword, SignIn, SignInAgain } from "./auth/sign-in.tsx";
import { LoadFailed } from "./components/states.tsx";
import { ToastProvider } from "./components/toasts.tsx";
import { createStudioRouter } from "./router.tsx";
import { SessionProvider } from "./session.ts";

export function App({ link }: { link: AuthLink | undefined }) {
  const [client] = useState(createClient);
  const [guards] = useState(() => new Set<LinkGuard>());
  const [access, setAccess] = useState<AuthLink | { kind: "changed"; email: string } | undefined>(
    link,
  );

  // Opening a private link in a tab that already shows Studio only changes the hash. This
  // listener precedes the router's, which would otherwise rewrite the token as a path.
  useEffect(() => {
    function onPopState(event: PopStateEvent) {
      const current = guards.values().next().value;
      const next = takeAuthLink(current?.location());
      if (next === undefined) return;
      event.stopImmediatePropagation();
      if (current) current.confirm(() => setAccess(next));
      else setAccess(next);
    }
    addEventListener("popstate", onPopState);
    return () => removeEventListener("popstate", onPopState);
  }, [guards]);

  function screen() {
    if (access?.kind === "invite")
      return (
        <AcceptInvitation
          key={access.token}
          token={access.token}
          onDone={() => setAccess(undefined)}
        />
      );
    if (access?.kind === "reset")
      return (
        <ResetPassword
          key={access.token}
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
      <AuthLinkGuard value={guards}>
        <ToastProvider>{screen()}</ToastProvider>
      </AuthLinkGuard>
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
  return <RouterProvider router={router} />;
}
