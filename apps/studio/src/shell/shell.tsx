import { useQuery } from "@tanstack/react-query";
import { Outlet, useLocation } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { meQuery, type Me } from "../api.ts";
import { LoadFailed } from "../components/states.tsx";
import { SignInFrame } from "../sign-in/frame.tsx";
import { SignIn, SignInAgain } from "../sign-in/sign-in.tsx";
import { MeProvider } from "./me.ts";
import { Rail } from "./rail.tsx";
import { SiteProvider, siteQuery } from "./site.ts";
import { TabBar } from "./tab-bar.tsx";

/** Asks who is there, and keeps the page while somebody signs in again. */
export function Shell() {
  const { t } = useTranslation();
  const me = useQuery(meQuery);
  const [known, setKnown] = useState<Me>();
  if (me.data && me.data !== known) setKnown(me.data);

  if (known)
    return (
      <>
        <MeProvider value={known}>
          <Studio key={known.id} />
        </MeProvider>
        {me.data === null && <SignInAgain member={known} />}
      </>
    );
  if (me.isError)
    return (
      <SignInFrame title={t("common.studio")}>
        <LoadFailed error={me.error} retry={() => me.refetch()} />
      </SignInFrame>
    );
  return me.data === null ? <SignIn /> : null;
}

function Studio() {
  const { t } = useTranslation();
  const site = useQuery(siteQuery);
  const main = useFocusOnNewPage();
  if (site.isLoadingError)
    return (
      <SignInFrame title={t("common.studio")}>
        <LoadFailed error={site.error} retry={() => site.refetch()} />
      </SignInFrame>
    );
  if (!site.data) return null;
  return (
    <SiteProvider value={site.data}>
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
