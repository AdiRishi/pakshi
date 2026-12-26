import { createFileRoute, useHydrated } from "@tanstack/react-router";
import { ActionForm, useAction } from "pakshi/react";

import { Action, Field, Problem, Quiet, Sure, whyNot } from "../components";
import type { Member } from "../people/members";
import { addMember, endTeam, openTeam, rename, setRole, takeOut } from "../people/people-pages";

export const Route = createFileRoute("/teams/$id")({
  loader: ({ params }) => openTeam(params),
  head: () => ({ meta: [{ title: "Team | Pakshi Cloud" }] }),
  component: Team,
});

const words = { developer: "Developer", lead: "Lead" };

function Team() {
  const { id } = Route.useParams();
  const { name, isLead, isAdministrator, members, newcomers } = Route.useLoaderData();
  return (
    <main className="page py-8 sm:py-12">
      <h1 className="break-words">{name}</h1>
      <p className="text-muted mt-2">These people work on all projects of the team.</p>
      <div className="max-w-xl">
        {isAdministrator && <Rename id={id} name={name} />}
        <ul className="border-line divide-line mt-4 divide-y border-y">
          {members.map((member) => (
            <Person key={member.id} member={member} />
          ))}
        </ul>
        {isAdministrator && <End id={id} name={name} />}
        {isLead && (
          <ActionForm action={addMember} values={{ team: id }} className="mt-10 max-w-md">
            {(form) => (
              <>
                <h2>Add somebody</h2>
                <div className="mt-4 space-y-5">
                  <Field
                    {...form.field("email")}
                    label="Email address"
                    list="new"
                    error={form.errors.email}
                    help="Somebody of the organization. Only an administrator can invite others."
                  />
                  <datalist id="new">
                    {newcomers.map(({ email, name }) => (
                      <option key={email} value={email}>
                        {name}
                      </option>
                    ))}
                  </datalist>
                  <label htmlFor={form.field("role").id} className="block font-semibold">
                    Role
                  </label>
                  <select {...form.field("role")} className="input">
                    <option value="developer">Developer: deploys and sees everything</option>
                    <option value="lead">Lead: also domains, keys, people and deleting</option>
                  </select>
                </div>
                <Problem>{form.refused?.message}</Problem>
                <div className="mt-5">
                  <Action isBusy={form.pending}>Add</Action>
                </div>
              </>
            )}
          </ActionForm>
        )}
      </div>
    </main>
  );
}

function Person({ member: { id, accountId, email, name, role } }: { readonly member: Member }) {
  const { id: team } = Route.useParams();
  const { me, isLead } = Route.useLoaderData();
  const changing = useAction(setRole);
  const leaving = useAction(takeOut);
  const isBusy = changing.pending || leaving.pending;
  const isReady = useHydrated() && !isBusy;
  const isMe = accountId === me;
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
        <span className="min-w-0">
          <span className="block font-semibold break-words">
            {name ?? email}
            {isMe && " (you)"}
          </span>
          {name !== null && <span className="text-muted block break-all">{email}</span>}
        </span>
        <div className="flex flex-wrap items-center gap-x-6">
          {isLead ? (
            <select
              aria-label={`Role of ${email}`}
              className="input w-auto pr-8"
              value={role}
              disabled={!isReady}
              onChange={({ target }) =>
                changing.run({ team, id, role: target.value === "lead" ? "lead" : "developer" })
              }
            >
              <option value="developer">{words.developer}</option>
              <option value="lead">{words.lead}</option>
            </select>
          ) : (
            <span className="text-muted">{words[role]}</span>
          )}
          {(isLead || isMe) && (
            <Sure
              label={isMe ? "Leave" : "Take out"}
              yes={isMe ? "Leave" : `Take ${email} out`}
              isBusy={isBusy}
              onYes={() => leaving.run({ team, id })}
            >
              {isMe ? "You" : "They"} can’t open the projects of this team any more, and the deploy
              keys that {isMe ? "you" : "they"} made stop working. An account in the Studio of a
              website stays.
            </Sure>
          )}
        </div>
      </div>
      <Problem>{whyNot(changing.refused ?? leaving.refused)}</Problem>
    </li>
  );
}

const Rename = ({ id, name }: { readonly id: string; readonly name: string }) => (
  <ActionForm action={rename} values={{ id }} className="mt-6 mb-10 max-w-md">
    {(form) => (
      <>
        <Field
          {...form.field("name")}
          label="Name of the team"
          error={form.errors.name}
          autoCapitalize="words"
          defaultValue={name}
        />
        <Problem>{form.refused?.message}</Problem>
        <Quiet type="submit" disabled={form.pending}>
          Save the name
        </Quiet>
      </>
    )}
  </ActionForm>
);

function End({ id, name }: { readonly id: string; readonly name: string }) {
  const { run, pending, refused } = useAction(endTeam);
  return (
    <div className="mt-6">
      <Sure
        label="Delete this team"
        yes={`Delete ${name}`}
        isBusy={pending}
        onYes={() => run({ id })}
      >
        Its people stay in the organization, and in their other teams.
      </Sure>
      <Problem>{whyNot(refused)}</Problem>
    </div>
  );
}
