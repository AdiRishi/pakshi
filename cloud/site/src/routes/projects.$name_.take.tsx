import { createFileRoute, Link } from "@tanstack/react-router";
import { ActionForm } from "pakshi/react";

import { Action, Problem } from "../components";
import { openOffer, take } from "../projects/transfer-pages";

export const Route = createFileRoute("/projects/$name_/take")({
  loader: ({ params }) => openOffer(params),
  head: ({ params }) => ({ meta: [{ title: `Take over ${params.name} | Pakshi Cloud` }] }),
  component: Take,
});

function Take() {
  const { name } = Route.useParams();
  const { email, offer } = Route.useLoaderData();
  if (!offer)
    return (
      <main className="page py-10 sm:py-14">
        <h1>Nobody offers you this project</h1>
        <p className="mt-4 max-w-xl">
          You are signed in as <strong className="break-all">{email}</strong>. Only a lead of the
          team that gets it can take it over. The offer is also gone if somebody took it back.
        </p>
        <p className="mt-6">
          <Link to="/projects" className="link">
            See your projects
          </Link>
        </p>
      </main>
    );
  const { by, team, isOnline, host } = offer;
  return (
    <main className="page py-10 sm:py-14">
      <h1 className="break-words">
        Take {name} over to {team.name}
      </h1>
      <p className="mt-4 max-w-xl">
        <strong className="break-all">{by}</strong> wants to give this website to your team.
      </p>
      <ul className="mt-6 max-w-xl list-disc space-y-3 pl-5">
        <li>
          {isOnline ? (
            <>
              It stays online at <strong className="break-all">{host}</strong>, with its data, its
              domains and its Studio.
            </>
          ) : (
            "It isn’t online now."
          )}
        </li>
        <li>Its secrets stay, and nobody can read them.</li>
        <li>The team that has it now can’t open or deploy it any more.</li>
      </ul>
      <ActionForm action={take} values={{ name, team: team.id }} className="mt-8">
        {(form) => (
          <>
            <Problem>{form.refused?.message}</Problem>
            <Action isBusy={form.pending}>Take it over</Action>
          </>
        )}
      </ActionForm>
    </main>
  );
}
