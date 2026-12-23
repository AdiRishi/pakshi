import { Link } from "@tanstack/react-router";
import { type ReactNode, type Ref, useEffect, useRef, useState } from "react";

import { accountMessages } from "../account-messages";
import { type Visitor, getVisitor } from "../auth";
import { type Locale, locales } from "../locale";
import { messages } from "../messages";
import { Button } from "./button";
import { SignIn } from "./sign-in";
import { SiteHeader } from "./site-header";

type Session =
  | { status: "checking" | "unavailable"; verified?: boolean }
  | { status: "signed-out"; verified?: boolean; ended?: boolean }
  | { status: "signed-in"; visitor: Visitor };

function sessionOf(visitor: Visitor | null): Session {
  return visitor ? { status: "signed-in", visitor } : { status: "signed-out" };
}

export interface SignedInProps {
  visitor: Visitor;
  locale: Locale;
  /** Takes focus once the visitor signs in. */
  heading: Ref<HTMLHeadingElement>;
  onSignedOut: () => void;
  /** Call this when the server no longer accepts the session. */
  onSessionEnded: () => void;
}

interface VisitorPageProps {
  locale: Locale;
  path: "/$locale/account" | "/$locale/request-a-date";
  title: string;
  signInTitle: string;
  signInIntro: string;
  children: (props: SignedInProps) => ReactNode;
}

/** Asks the visitor to sign in before it shows the page. */
export function VisitorPage({
  locale,
  path,
  title,
  signInTitle,
  signInIntro,
  children,
}: VisitorPageProps) {
  const t = messages[locale];
  const [session, setSession] = useState<Session>({ status: "checking" });
  const heading = useRef<HTMLHeadingElement>(null);
  const movesFocus = useRef(false);

  function moveTo(reached: Session) {
    movesFocus.current = true;
    setSession(reached);
  }

  useEffect(() => {
    if (session.status !== "checking") return;
    let current = true;
    getVisitor()
      .then(
        (visitor) =>
          current &&
          setSession(visitor ? sessionOf(visitor) : { ...session, status: "signed-out" }),
      )
      .catch(() => current && setSession({ ...session, status: "unavailable" }));
    return () => {
      current = false;
    };
  }, [session]);

  useEffect(() => {
    if (!movesFocus.current || session.status === "checking") return;
    movesFocus.current = false;
    heading.current?.focus();
  }, [session]);

  // Another tab can sign out while this one still shows the visitor's email.
  useEffect(() => {
    if (session.status !== "signed-in") return;
    const recheck = () => {
      if (document.visibilityState !== "visible") return;
      getVisitor()
        .then((visitor) => setSession((shown) => (shown === session ? sessionOf(visitor) : shown)))
        .catch(() => {
          // A failed check doesn't mean the visitor signed out.
        });
    };
    document.addEventListener("visibilitychange", recheck);
    window.addEventListener("pageshow", recheck);
    return () => {
      document.removeEventListener("visibilitychange", recheck);
      window.removeEventListener("pageshow", recheck);
    };
  }, [session]);

  return (
    <div className={session.status === "signed-in" ? undefined : "bg-foam min-h-svh"}>
      <SiteHeader locale={locale}>
        {locales
          .filter((other) => other !== locale)
          .map((other) => (
            <Link
              key={other}
              to={path}
              params={{ locale: other }}
              lang={other}
              hrefLang={other}
              className="link"
            >
              {messages[other].language}
            </Link>
          ))}
      </SiteHeader>
      {session.status === "signed-in" ? (
        <main key={session.visitor.email}>
          {children({
            visitor: session.visitor,
            locale,
            heading,
            onSignedOut: () => moveTo(sessionOf(null)),
            onSessionEnded: () => moveTo({ status: "signed-out", ended: true }),
          })}
        </main>
      ) : (
        <main className="page pt-8 pb-20 sm:pt-16">
          {session.status === "checking" ? (
            <>
              <output className="late block text-xl">{t.checkingAccount}</output>
              <noscript>{t.scriptNeeded}</noscript>
            </>
          ) : (
            <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_26rem] lg:gap-16">
              <div>
                <h1 ref={heading} tabIndex={-1} className="display outline-none">
                  {session.status === "signed-out" ? signInTitle : title}
                </h1>
                {session.status === "signed-out" && (
                  <p className="mt-6 max-w-[26rem] text-xl leading-relaxed">
                    {session.ended ? accountMessages[locale].signedOutIntro : signInIntro}
                  </p>
                )}
              </div>
              <div className="lg:pt-4">
                {session.status === "signed-out" ? (
                  <SignIn
                    locale={locale}
                    cookiesBlocked={session.verified === true}
                    onVerified={() => moveTo({ status: "checking", verified: true })}
                  />
                ) : (
                  <>
                    <p className="text-xl leading-relaxed">{t.accountUnavailable}</p>
                    <Button
                      type="button"
                      pending={false}
                      className="mt-8"
                      onClick={() => moveTo({ ...session, status: "checking" })}
                    >
                      {t.retry}
                    </Button>
                  </>
                )}
              </div>
            </div>
          )}
        </main>
      )}
    </div>
  );
}
