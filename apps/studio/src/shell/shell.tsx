import { Shell as Frame, TextLink } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, useLocation } from "@tanstack/react-router";
import { ExternalLink } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";

import { meQuery, type Me } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { inStaffWords } from "../shop/labels.ts";
import { Account } from "./account.tsx";
import { MeProvider } from "./me.ts";
import { useIsHere, useMenu } from "./menu.tsx";
import { NotFound } from "./not-found.tsx";
import { loadPart } from "./part.ts";
import { Search } from "./search.tsx";
import { SiteProvider, siteQuery, useSite } from "./site.ts";
import { Unreachable } from "./unreachable.tsx";
import { words } from "./words.ts";

// Most days, somebody who opens Studio has signed in already.
const signIn = () => loadPart(() => import("../sign-in/sign-in.tsx"));
const SignIn = lazy(async () => ({ default: (await signIn()).SignIn }));
const SignInAgain = lazy(async () => ({ default: (await signIn()).SignInAgain }));

/** Asks who is there, and keeps the page while somebody signs in again. */
export function Shell() {
  const me = useQuery(meQuery);
  const [known, setKnown] = useState<Me>();
  if (me.data && me.data !== known) setKnown(me.data);

  if (known) {
    return (
      <>
        <MeProvider value={known}>
          <Studio key={known.id} />
        </MeProvider>
        <Suspense>{me.data === null && <SignInAgain member={known} />}</Suspense>
      </>
    );
  }
  if (me.isError) return <Unreachable error={me.error} onRetry={() => me.refetch()} />;
  return <Suspense>{me.data === null && <SignIn />}</Suspense>;
}

function Studio() {
  const { t } = useTranslation("start");
  const site = useQuery(siteQuery);
  const named = useMemo(() => site.data && inStaffWords(site.data, t), [site.data, t]);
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
  const { name, address } = useSite();
  const { openWebsite } = useWords(words);
  const places = useMenu();
  const isHere = useIsHere();
  useFocusOnNewPage();
  return (
    <Frame
      brand={name}
      home={<Link to="/" />}
      site={
        <span className="text-muted-foreground flex items-center gap-1 pointer-coarse:[&_a]:py-3">
          <TextLink link={<Website to={address} />}>{openWebsite}</TextLink>
          <ExternalLink aria-hidden className="size-3.5" />
        </span>
      }
      search={<Search />}
      menu={[{ places }]}
      account={<Account />}
    >
      {isHere ? <Outlet /> : <NotFound />}
    </Frame>
  );
}

const Website = ({ to, children, ...props }: { to: string } & ComponentProps<"a">) => (
  <a href={to} target="_blank" rel="noreferrer" {...props}>
    {children}
  </a>
);

/** A screen reader goes on where the new page starts, and not on the link that opened it. */
function useFocusOnNewPage() {
  const { pathname } = useLocation();
  const [first] = useState(pathname);
  const last = useRef(first);
  useEffect(() => {
    if (last.current === pathname) return;
    last.current = pathname;
    document.querySelector("main")?.focus({ preventScroll: true });
  }, [pathname]);
}
