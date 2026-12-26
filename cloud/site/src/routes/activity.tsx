import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";

import { describeDeed } from "../deeds/words";
import { openDeeds } from "../people/people-pages";
import { say } from "../words";

export const Route = createFileRoute("/activity")({
  validateSearch: z.object({ cursor: z.string().optional() }),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => openDeeds({ cursor: deps.cursor ?? null }),
  head: () => ({ meta: [{ title: "Who did what | Pakshi Cloud" }] }),
  component: Activity,
});

function Activity() {
  const { items, nextCursor } = Route.useLoaderData();
  return (
    <main className="page py-8 sm:py-12">
      <h1>Who did what</h1>
      <ul className="border-line divide-line mt-6 max-w-2xl divide-y border-y">
        {items.map((deed) => (
          <li key={deed.id} className="py-3">
            <span className="block break-words">{describeDeed(deed)}</span>
            <span className="text-muted block break-words">
              {deed.by}
              {deed.deployKey !== null && `, with the deploy key ${deed.deployKey}`}, {say(deed.at)}
            </span>
          </li>
        ))}
      </ul>
      {nextCursor !== null && (
        <p className="mt-6">
          <Link to="/activity" search={{ cursor: nextCursor }} className="link">
            Earlier
          </Link>
        </p>
      )}
    </main>
  );
}
