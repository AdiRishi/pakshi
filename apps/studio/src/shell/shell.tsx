import { useQuery } from "@tanstack/react-query";
import { Outlet, useLocation } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { meQuery, type Me } from "../api.ts";
import { LoadFailed } from "../components/states.tsx";
import { inStaffWords } from "../shop/labels.ts";
import { MeProvider } from "./me.ts";
import { loadPart } from "./part.ts";
import { Rail } from "./rail.tsx";
import { SiteProvider, siteQuery } from "./site.ts";
import { TabBar } from "./tab-bar.tsx";

// Most days, somebody who opens Studio has signed in already.
const signIn = () => loadPart(() => import("../sign-in/sign-in.tsx"));
const SignIn = lazy(async () => ({ default: (await signIn()).SignIn }));
const SignInAgain = lazy(async () => ({ default: (await signIn()).SignInAgain }));

/** Asks who is there, and keeps the page while somebody signs in again. */
export function Shell() {
  const me = useQuery(meQuery);
  const [known, setKnown] = useState<Me>();
  if (me.data && me.data !== known) setKnown(me.data);

  if (known)
    return (
      <>
        <MeProvider value={known}>
          <Studio key={known.id} />
        </MeProvider>
        <Suspense>{me.data === null && <SignInAgain member={known} />}</Suspense>
      </>
    );
  if (me.isError) return <Unreachable error={me.error} retry={() => me.refetch()} />;
  return <Suspense>{me.data === null && <SignIn />}</Suspense>;
}

const Unreachable = (props: Parameters<typeof LoadFailed>[0]) => (
  <main className="px-6 py-10">
    <LoadFailed {...props} />
  </main>
);

function Studio() {
  const { t } = useTranslation("start");
  const site = useQuery(siteQuery);
  const main = useFocusOnNewPage();
  const named = useMemo(() => site.data && inStaffWords(site.data, t), [site.data, t]);
  if (site.isLoadingError) return <Unreachable error={site.error} retry={() => site.refetch()} />;
  if (!named) return null;
  return (
    <SiteProvider value={named}>
      <a
        href="#content"
        onClick={(event) => {
          event.preventDefault();
          main.current?.focus();
        }}
        className="bg-raised focus:shadow-pop fixed top-3 left-3 z-50 -translate-y-20 rounded-lg px-4 py-2 font-medium focus:translate-y-0"
      >
        {t("shell.skip")}
      </a>
      <div className="min-h-dvh lg:grid lg:grid-cols-[15.5rem_minmax(0,1fr)]">
        <Rail />
        {/* Positioned, or a hidden text inside makes the page taller than it is. */}
        <main
          ref={main}
          id="content"
          tabIndex={-1}
          className="relative min-w-0 pb-[calc(4.25rem+env(safe-area-inset-bottom))] outline-none lg:pb-0"
        >
          <Outlet />
        </main>
      </div>
      <TabBar />
    </SiteProvider>
  );
}

/** A screen reader goes on where the new page starts, and not on the link that opened it. */
function useFocusOnNewPage() {
  const main = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  const [first] = useState(pathname);
  const last = useRef(first);
  useEffect(() => {
    if (last.current === pathname) return;
    last.current = pathname;
    main.current?.focus({ preventScroll: true });
  }, [pathname]);
  return main;
}
