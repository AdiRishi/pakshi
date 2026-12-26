import { createFileRoute, Link } from "@tanstack/react-router";
import { useAction } from "pakshi/react";

import { connection } from "../command/connection";
import { Action, Problem, whyNot } from "../components";
import { connect, openConnection } from "../pages";

export const Route = createFileRoute("/connect")({
  validateSearch: connection.catch({ request: "", computer: "" }),
  loader: () => openConnection(),
  head: () => ({ meta: [{ title: "Connect a computer | Pakshi Cloud" }] }),
  component: Connect,
});

const abilities = [
  "Deploy the websites of your teams, and go back to an earlier release",
  "Read what is online, and why a deployment was refused",
  "Change their secrets, import content, and sign in there as a visitor",
  "Where you are a lead: copy all data, change domains, make links with which somebody becomes an owner in Studio, and delete them",
];

function Connect() {
  const search = Route.useSearch();
  const { email } = Route.useLoaderData();
  const { run: allow, pending, refused, value: code } = useAction(connect);

  if (!search.request)
    return (
      <main className="page py-10">
        <h1>This link isn’t complete</h1>
        <p className="mt-4">Copy the whole link that the command printed.</p>
      </main>
    );
  if (code)
    return (
      <main className="page py-10 sm:py-14">
        <h1>Type this code on {search.computer}</h1>
        <p className="mt-8 font-mono text-4xl font-bold tracking-widest sm:text-6xl">
          <output>{code}</output>
        </p>
        <p className="mt-8 max-w-lg">
          It works for ten minutes, and only in the terminal where you ran{" "}
          <code className="font-mono text-[0.95em]">npx pakshi login</code>. Give it to nobody who
          asks for it. Then you can close this page.
        </p>
      </main>
    );
  return (
    <main className="page py-10 sm:py-14">
      <h1>Let {search.computer} deploy for you?</h1>
      <p className="mt-4">
        You are signed in as <strong>{email}</strong>. The{" "}
        <code className="font-mono text-[0.95em]">pakshi</code> command on {search.computer} can
        then:
      </p>
      <ul className="mt-4 max-w-lg space-y-2">
        {abilities.map((ability) => (
          <li key={ability} className="flex gap-3">
            <span aria-hidden className="text-accent font-bold">
              ✓
            </span>
            {ability}
          </li>
        ))}
      </ul>
      <p className="text-muted mt-5 max-w-lg">
        Go on only if you ran <code className="font-mono text-[0.95em]">npx pakshi login</code>{" "}
        yourself, a moment ago.
      </p>
      <Problem>{whyNot(refused)}</Problem>
      <div className="mt-7 flex flex-wrap items-center gap-6">
        <Action isBusy={pending} onClick={() => allow(search)}>
          Let it in and show the code
        </Action>
        <Link to="/projects" className="link">
          No, go to my projects
        </Link>
      </div>
    </main>
  );
}
