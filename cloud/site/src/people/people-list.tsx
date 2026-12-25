import type { PersonRole } from "@repo/cloud-contract";
import { useHydrated, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";

import { Action, Field, Problem, Sure, typedIn, useChange } from "../components";
import type { Member } from "./members";
import { invite, type Place, remove, setRole } from "./people-pages";

const words = { admin: "Admin", developer: "Developer" } satisfies Record<PersonRole, string>;

interface PeopleProps {
  readonly place: Place;
  readonly members: readonly Member[];
  /** The account of whoever looks. */
  readonly me: string;
  readonly isAdmin: boolean;
}

export const People = ({ members, ...shared }: PeopleProps) => (
  <ul className="border-line divide-line mt-4 divide-y border-y">
    {members.map((member) => (
      <Person key={member.id} member={member} {...shared} />
    ))}
  </ul>
);

function Person({
  member: { id, accountId, email, name, role },
  place,
  me,
  isAdmin,
}: Omit<PeopleProps, "members"> & { readonly member: Member }) {
  const saveRole = useServerFn(setRole);
  const end = useServerFn(remove);
  const navigate = useNavigate();
  const { change, isBusy, problem } = useChange();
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
          {isAdmin ? (
            <select
              aria-label={`Role of ${email}`}
              className="input w-auto pr-8"
              value={role}
              disabled={!isReady}
              onChange={({ target }) =>
                change(() =>
                  saveRole({
                    data: { place, id, role: target.value === "admin" ? "admin" : "developer" },
                  }),
                )
              }
            >
              <option value="developer">{words.developer}</option>
              <option value="admin">{words.admin}</option>
            </select>
          ) : (
            <span className="text-muted">{words[role]}</span>
          )}
          {(isAdmin || isMe) && (
            <Sure
              label={isMe ? "Leave" : "Remove"}
              yes={isMe ? "Leave" : `Remove ${email}`}
              isBusy={isBusy}
              onYes={() =>
                change(async () => {
                  const refusal = await end({ data: { place, id } });
                  if (isMe && refusal === undefined) await navigate({ to: "/projects" });
                  return refusal;
                })
              }
            >
              {isMe ? "You" : "They"} can do nothing here from then on, and the deploy keys that{" "}
              {isMe ? "you" : "they"} made stop working. An account in the Studio of a website
              stays, and an owner of that website ends it there.
            </Sure>
          )}
        </div>
      </div>
      <Problem>{problem}</Problem>
    </li>
  );
}

export function Invite({ place, label }: { readonly place: Place; readonly label: string }) {
  const send = useServerFn(invite);
  const [invited, setInvited] = useState<string>();
  const { change, isBusy, problem } = useChange();
  return (
    <form
      className="mt-10 max-w-md"
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const { email = "", role } = typedIn(form);
        change(async () => {
          setInvited(undefined);
          const refusal = await send({
            data: { place, email, role: role === "admin" ? "admin" : "developer" },
          });
          if (refusal === undefined) {
            setInvited(email);
            form.reset();
          }
          return refusal;
        });
      }}
    >
      <h2>{label}</h2>
      <div className="mt-4 space-y-5">
        <Field id="email" label="Email address" type="email" />
        <fieldset className="space-y-3">
          <legend className="mb-1 font-semibold">Role</legend>
          <RoleChoice value="developer">
            Deploys, rolls back and sees everything. Whoever can deploy can also read all data of
            the website, because their code can.
          </RoleChoice>
          <RoleChoice value="admin">
            The same, and invites people, changes domains and secrets, makes deploy keys and
            deletes.
          </RoleChoice>
        </fieldset>
      </div>
      <Problem>{problem}</Problem>
      {invited !== undefined && (
        <output className="mt-3 block">{invited} gets an email that says how to sign in.</output>
      )}
      <div className="mt-5">
        <Action isBusy={isBusy}>Invite</Action>
      </div>
    </form>
  );
}

const RoleChoice = ({
  value,
  children,
}: {
  readonly value: PersonRole;
  readonly children: string;
}) => (
  <div className="flex gap-3">
    <input
      type="radio"
      name="role"
      id={value}
      aria-describedby={`${value}-help`}
      className="accent-accent mt-1 size-5 shrink-0"
      value={value}
      defaultChecked={value === "developer"}
    />
    <div>
      <label htmlFor={value} className="block font-medium">
        {words[value]}
      </label>
      <p id={`${value}-help`} className="text-muted">
        {children}
      </p>
    </div>
  </div>
);
