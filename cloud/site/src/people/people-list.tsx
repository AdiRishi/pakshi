import type { PersonRole } from "@repo/cloud-contract";
import { useHydrated } from "@tanstack/react-router";
import { ActionForm, useAction } from "pakshi/react";
import type { ComponentProps, ReactNode } from "react";

import { Action, Field, Problem, Sure, whyNot } from "../components";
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
  const changing = useAction(setRole);
  const removing = useAction(remove);
  const isBusy = changing.pending || removing.pending;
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
                changing.run({
                  ...place,
                  id,
                  role: target.value === "admin" ? "admin" : "developer",
                })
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
              onYes={() => removing.run({ ...place, id })}
            >
              {isMe ? "You" : "They"} can do nothing here from then on, and the deploy keys that{" "}
              {isMe ? "you" : "they"} made stop working. An account in the Studio of a website
              stays, and an owner of that website ends it there.
            </Sure>
          )}
        </div>
      </div>
      <Problem>{whyNot(changing.refused ?? removing.refused)}</Problem>
    </li>
  );
}

export const Invite = ({ place, label }: { readonly place: Place; readonly label: string }) => (
  <ActionForm
    action={invite}
    values={{ organization: null, project: null, ...place }}
    className="mt-10 max-w-md"
  >
    {(form) => (
      <>
        <h2>{label}</h2>
        <div className="mt-4 space-y-5">
          <Field
            {...form.field("email")}
            label="Email address"
            error={form.errors.email}
            help="They get an email that says how to sign in."
          />
          <fieldset className="space-y-3">
            <legend className="mb-1 font-semibold">Role</legend>
            <RoleChoice {...form.option("role", "developer")} label={words.developer}>
              Deploys, rolls back and sees everything. Whoever can deploy can also read all data of
              the website, because their code can.
            </RoleChoice>
            <RoleChoice {...form.option("role", "admin")} label={words.admin}>
              The same, and invites people, changes domains and secrets, makes deploy keys and
              deletes.
            </RoleChoice>
          </fieldset>
        </div>
        <Problem>{form.refused?.message}</Problem>
        <div className="mt-5">
          <Action isBusy={form.pending}>Invite</Action>
        </div>
      </>
    )}
  </ActionForm>
);

const RoleChoice = ({
  label,
  children,
  ...input
}: ComponentProps<"input"> & { readonly label: string; readonly children: ReactNode }) => (
  <div className="flex gap-3">
    <input
      {...input}
      aria-describedby={`${input.id}-help`}
      className="accent-accent mt-1 size-5 shrink-0"
    />
    <div>
      <label htmlFor={input.id} className="block font-medium">
        {label}
      </label>
      <p id={`${input.id}-help`} className="text-muted">
        {children}
      </p>
    </div>
  </div>
);
