import { Link, createFileRoute, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { Unavailable } from "../components/notice";
import { RepairCard } from "../components/repair-card";
import { SignIn } from "../components/sign-in";
import { SiteHeader } from "../components/site-header";
import { shop } from "../shop";
import { visitors } from "../sign-in";
import { type RepairPage, getRider, listRepairs } from "../site.functions";

export const Route = createFileRoute("/repairs")({
  loader: async () => {
    const [rider, page] = await Promise.all([getRider(), listRepairs({ data: {} })]);
    return rider && page ? { rider, page } : null;
  },
  head: () => ({
    meta: [{ title: `My repairs | ${shop.name}` }, { name: "robots", content: "noindex" }],
  }),
  component: MyRepairs,
  errorComponent: Unavailable,
});

function MyRepairs() {
  const account = Route.useLoaderData();
  const router = useRouter();
  const [problem, setProblem] = useState("");

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      router.invalidate().catch(() => setProblem("Your repairs did not refresh. Reload the page."));
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [router]);

  if (!account) {
    return (
      <>
        <SiteHeader />
        <main className="page split pt-10 pb-24 sm:pt-20">
          <div>
            <h1 className="heading">My repairs</h1>
            <p className="mt-6 max-w-[28rem] text-lg leading-relaxed">
              Sign in to see your repairs and estimates. Use the email you booked with.
            </p>
          </div>
          <SignIn onSignedIn={() => router.invalidate()} />
        </main>
      </>
    );
  }

  const { rider, page } = account;
  return (
    <>
      <SiteHeader />
      <main className="page pt-10 pb-24 sm:pt-20">
        <div className="mb-12 flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
          <h1 className="heading">My repairs</h1>
          <p className="flex flex-wrap gap-x-5 gap-y-1">
            <span>{rider.email}</span>
            <button
              type="button"
              className="link cursor-pointer font-medium"
              onClick={() => {
                visitors
                  .signOut({ fetchOptions: { throw: true } })
                  .then(() => router.invalidate())
                  .catch(() => setProblem("We could not sign you out. Try again."));
              }}
            >
              Sign out
            </button>
          </p>
          {problem && (
            <p role="alert" className="text-signal w-full font-medium">
              {problem}
            </p>
          )}
        </div>
        {page.items.length === 0 ? (
          <div className="border-ink/20 border-t pt-10">
            <p className="mb-8 text-lg">You have no repairs yet.</p>
            <Link to="/book" className="button">
              Book a repair
            </Link>
          </div>
        ) : (
          <>
            <ul>
              {page.items.map((repair) => (
                <RepairCard key={repair.id} repair={repair} />
              ))}
            </ul>
            {page.nextCursor && <OlderRepairs key={page.nextCursor} first={page.nextCursor} />}
          </>
        )}
      </main>
    </>
  );
}

function OlderRepairs({ first }: { first: string }) {
  const router = useRouter();
  const [older, setOlder] = useState<RepairPage>({ items: [], nextCursor: first });
  const [state, setState] = useState<"idle" | "pending" | "failed">("idle");

  function load(cursor: string) {
    if (state === "pending") return;
    setState("pending");
    listRepairs({ data: { cursor } })
      .then((found) => {
        if (!found) return router.invalidate();
        setOlder({ ...found, items: [...older.items, ...found.items] });
        setState("idle");
      })
      .catch(() => setState("failed"));
  }

  const { items, nextCursor } = older;
  return (
    <>
      <ul className="mt-10 sm:mt-14">
        {items.map((repair) => (
          <RepairCard key={repair.id} repair={repair} />
        ))}
      </ul>
      {nextCursor && (
        <button
          type="button"
          className="button mt-10"
          aria-disabled={state === "pending"}
          onClick={() => load(nextCursor)}
        >
          {state === "pending" ? "Loading older repairs" : "Show older repairs"}
        </button>
      )}
      {state === "failed" && (
        <p role="alert" className="text-signal mt-4 font-medium">
          Older repairs did not load. Try again.
        </p>
      )}
    </>
  );
}
