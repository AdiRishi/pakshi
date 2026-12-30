import { Button, Loading, Shell as Frame, UiClock } from "@repo/ui";
import { useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { Link, Outlet } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";

import { meQuery, type Me } from "../api.ts";
import { Anchor } from "../components/anchor.tsx";
import { useWords } from "../i18n/words.ts";
import { ManyProvider } from "../many/provider.tsx";
import { ConnectFirst } from "../me/connect-first.tsx";
import { inStaffWords } from "../shop/labels.ts";
import { words as shopWords } from "../shop/words.ts";
import { Account } from "./account.tsx";
import { BelowNotices } from "./below-notices.tsx";
import { useFocusOnNewPage } from "./focus.ts";
import { MeProvider, useMe } from "./me.ts";
import { useIsHere, useMenu } from "./menu.tsx";
import { NotFound } from "./not-found.tsx";
import { lazyPage, loadPart } from "./part.ts";
import { homeLink } from "./places.ts";
import { Search } from "./search.tsx";
import { SiteProvider, siteQuery, useClock, useSite } from "./site.ts";
import { Unreachable } from "./unreachable.tsx";
import { words } from "./words.ts";

const SitePage = lazyPage(() => import("../own/page.tsx"), "SitePage");

// Most days, somebody who opens Studio has signed in already.
const signIn = () => loadPart(() => import("../sign-in/sign-in.tsx"));
const SignIn = lazy(async () => ({ default: (await signIn()).SignIn }));
const SignInAgain = lazy(async () => ({ default: (await signIn()).SignInAgain }));

/** Asks who is there, and keeps the page while somebody signs in again. */
export function Shell() {
  const me = useQuery(meQuery);
  const [known, setKnown] = useState<Me>();
  if (me.data && me.data !== known) setKnown(me.data);
  // Whoever has Studio open already keeps what they were typing.
  const [isOpen, setIsOpen] = useState(false);
  if (known && !known.mustConnect && !isOpen) setIsOpen(true);

  if (known) {
    return (
      <>
        <MeProvider value={known}>
          {isOpen && <Studio key={known.id} />}
          {me.data && <ConnectFirst isNeeded={known.mustConnect} />}
        </MeProvider>
        <Suspense>{me.data === null && <SignInAgain member={known} />}</Suspense>
      </>
    );
  }
  if (me.isError) return <Unreachable error={me.error} onRetry={() => me.refetch()} />;
  return <Suspense>{me.data === null && <SignIn />}</Suspense>;
}

function Studio() {
  const text = useWords(shopWords);
  const site = useQuery(siteQuery);
  const client = useQueryClient();
  const { isDeveloper, accessRevision } = useMe();
  const known = useRef(accessRevision);
  useEffect(() => {
    if (known.current === accessRevision) return;
    known.current = accessRevision;
    const isOther = ({ queryKey }: { queryKey: QueryKey }) => queryKey[0] !== meQuery.queryKey[0];
    // Another page could show what this person can't see any more before it asks again.
    client.removeQueries({ type: "inactive", predicate: isOther });
    client.invalidateQueries({ predicate: isOther }).catch(reportError);
  }, [client, accessRevision]);
  useEffect(() => {
    if (!isDeveloper) return undefined;
    const changes = new EventSource("/simulation/changes");
    let build: string | undefined;
    changes.onmessage = ({ data }: MessageEvent<string>) => {
      if (build !== undefined && build !== data) {
        for (const queryKey of [siteQuery.queryKey, ["studio.page"]])
          client.invalidateQueries({ queryKey }).catch(reportError);
      }
      build = data;
    };
    return () => changes.close();
  }, [client, isDeveloper]);
  const named = useMemo(() => site.data && inStaffWords(site.data, text), [site.data, text]);
  if (site.isLoadingError) {
    return <Unreachable error={site.error} onRetry={() => site.refetch()} />;
  }
  return (
    named && (
      <SiteProvider value={named}>
        <Opened />
      </SiteProvider>
    )
  );
}

function Opened() {
  return (
    <UiClock clock={useClock()}>
      <ManyProvider>
        <Layout />
      </ManyProvider>
    </UiClock>
  );
}

function Layout() {
  const site = useSite();
  const { openWebsite } = useWords(words);
  const { menu, replacement } = useMenu();
  const isHere = useIsHere();
  useFocusOnNewPage();
  return (
    <Frame
      brand={site.name}
      home={<Link {...homeLink(site)} />}
      site={
        <Button
          isIconOnly
          variant="quiet"
          label={openWebsite}
          icon={<ExternalLink aria-hidden />}
          link={<Anchor href={site.address} target="_blank" />}
        />
      }
      search={<Search />}
      menu={menu}
      account={<Account />}
    >
      <BelowNotices>
        {/* Without it, the menu would go away while the file of a page loads. */}
        <Suspense fallback={<PageLoads />}>
          {!isHere ? <NotFound /> : replacement ? <SitePage {...replacement} /> : <Outlet />}
        </Suspense>
      </BelowNotices>
    </Frame>
  );
}

const PageLoads = () => (
  <div className="mx-auto w-full max-w-7xl px-3 pt-5 md:px-8 md:pt-6">
    <Loading />
  </div>
);
