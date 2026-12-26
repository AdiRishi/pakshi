import { createFileRoute, Link } from "@tanstack/react-router";
import { ActionForm } from "pakshi/react";

import { Action, Field, Problem } from "../components";
import { inviteAnybody, newTeam, openPeople, removeByAddress } from "../people/people-pages";
import { say } from "../words";

export const Route = createFileRoute("/people/")({
  loader: () => openPeople(),
  head: () => ({ meta: [{ title: "People | Pakshi Cloud" }] }),
  component: People,
});

function People() {
  const { organization, domains, people, removed, teams } = Route.useLoaderData();
  return (
    <main className="page py-8 sm:py-12">
      <h1>People of {organization}</h1>
      <p className="text-muted mt-2 max-w-xl">
        Whoever has an address at {domains.join(" or ")} can sign in, and whom an administrator
        invited.
      </p>
      <ul className="border-line divide-line mt-6 max-w-xl divide-y border-y">
        {people.map(({ id, email, name, isAdministrator, teams }) => (
          <li key={id} className="py-3">
            <Link to="/people/$id" params={{ id }} className="link font-semibold break-words">
              {name ?? email}
            </Link>
            <span className="text-muted block break-words">
              {[
                ...(name === null ? [] : [email]),
                ...(isAdministrator ? ["Administrator"] : []),
                ...teams.map(({ name, role }) => `${name} (${role})`),
                ...(isAdministrator || teams.length ? [] : ["New, in no team yet"]),
              ].join(", ")}
            </span>
          </li>
        ))}
      </ul>
      {removed.people.length > 0 && (
        <section className="mt-10 max-w-xl">
          <h2>Removed</h2>
          <ul className="border-line divide-line mt-4 divide-y border-y">
            {removed.people.map(({ id, email, name, by, at, open }) => (
              <li key={id} className="py-3">
                <Link to="/people/$id" params={{ id }} className="link font-semibold break-words">
                  {name ?? email}
                </Link>
                <span className="text-muted block break-words">
                  By {by}, {say(at)}. {open && "Something is still open."}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {removed.ownerless.length > 0 && (
        <p className="mt-6 max-w-xl">
          Nobody is an owner any more in the Studio of {removed.ownerless.join(", ")}. A lead can
          make a link for a new one with <code className="font-mono">npx pakshi owner</code>.
        </p>
      )}
      <ActionForm action={inviteAnybody} className="mt-10 max-w-md">
        {(form) => (
          <>
            <h2>Invite somebody</h2>
            <div className="mt-4 space-y-5">
              <Field
                {...form.field("email")}
                label="Email address"
                error={form.errors.email}
                help="Also from outside. They get an email that says how to sign in."
              />
              <label htmlFor={form.field("team").id} className="block font-semibold">
                Team
              </label>
              <select {...form.field("team")} className="input">
                <option value="">None yet</option>
                {teams.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
              <label htmlFor={form.field("role").id} className="block font-semibold">
                Role there
              </label>
              <select {...form.field("role")} className="input">
                <option value="developer">Developer</option>
                <option value="lead">Lead</option>
              </select>
              <label className="flex gap-3">
                <input {...form.field("isAdministrator")} className="accent-accent size-5" />
                Administrator, who looks after everything here
              </label>
            </div>
            <Problem>{form.refused?.message}</Problem>
            <div className="mt-5">
              <Action isBusy={form.pending}>Invite</Action>
            </div>
          </>
        )}
      </ActionForm>
      <ActionForm action={removeByAddress} className="mt-12 max-w-md">
        {(form) => (
          <>
            <h2>Remove an address</h2>
            <div className="mt-4">
              <Field
                {...form.field("email")}
                label="Address to remove"
                error={form.errors.email}
                help="For somebody who isn’t in the list, such as after they deleted their own account here. Nobody can sign in with it any more, and it goes from the Studio of every website."
              />
            </div>
            <Problem>{form.refused?.message}</Problem>
            <div className="mt-5">
              <Action isBusy={form.pending}>Remove</Action>
            </div>
          </>
        )}
      </ActionForm>
      <section className="mt-12 max-w-md">
        <h2>Teams</h2>
        <ul className="border-line divide-line mt-4 divide-y border-y">
          {teams.map(({ id, name }) => (
            <li key={id} className="py-3">
              <Link to="/teams/$id" params={{ id }} className="link font-semibold break-words">
                {name}
              </Link>
            </li>
          ))}
        </ul>
        <ActionForm action={newTeam} className="mt-6">
          {(form) => (
            <>
              <Field
                {...form.field("name")}
                label="Name of a new team"
                autoCapitalize="words"
                error={form.errors.name}
              />
              <Problem>{form.refused?.message}</Problem>
              <div className="mt-5">
                <Action isBusy={form.pending}>Make the team</Action>
              </div>
            </>
          )}
        </ActionForm>
      </section>
      <p className="mt-12">
        <Link to="/activity" className="link">
          Who did what
        </Link>
      </p>
    </main>
  );
}
