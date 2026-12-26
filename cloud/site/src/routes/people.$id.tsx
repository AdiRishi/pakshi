import { createFileRoute, Link } from "@tanstack/react-router";
import { useAction } from "pakshi/react";

import { Problem, Quiet, Sure, whyNot } from "../components";
import { describeDeed } from "../deeds/words";
import { describeOpen } from "../people/describe-open";
import { chooseAdministrator, openOne, removeFromAll } from "../people/people-pages";
import { say } from "../words";

export const Route = createFileRoute("/people/$id")({
  loader: ({ params }) => openOne(params),
  head: () => ({ meta: [{ title: "Person | Pakshi Cloud" }] }),
  component: Person,
});

function Person() {
  const { id, isMe, organization, email, name, isAdministrator, removed, ...theirs } =
    Route.useLoaderData();
  const changing = useAction(chooseAdministrator);
  const removing = useAction(removeFromAll);
  return (
    <main className="page py-8 sm:py-12">
      <p>
        <Link to="/people" className="link">
          People
        </Link>
      </p>
      <h1 className="mt-2 break-words">{name ?? email}</h1>
      <p className="text-muted mt-1 break-all">{email}</p>
      {removed && (
        <div className="mt-6 max-w-xl">
          <p>
            {removed.by} removed them, {say(removed.at)}.{" "}
            {!removed.open && "They are out of the Studio of every website."}
          </p>
          {removed.open && (
            <>
              <h2 className="mt-4">Still open</h2>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {describeOpen(removed.open).map((line) => (
                  <li key={line} className="break-words">
                    {line}
                  </li>
                ))}
              </ul>
              <p className="text-muted mt-2">It is tried again every few minutes.</p>
              <div className="mt-4">
                <Quiet disabled={removing.pending} onClick={() => removing.run({ id })}>
                  Try again
                </Quiet>
              </div>
              <Problem>{whyNot(removing.refused)}</Problem>
            </>
          )}
        </div>
      )}
      <dl className="mt-6 max-w-xl space-y-4">
        <List title="Teams" items={theirs.teams.map(({ name, role }) => `${name}, ${role}`)} />
        <List title="Computers that can deploy" items={theirs.computers} />
        <List
          title="Deploy keys"
          items={theirs.keys.map(({ name, project }) => `${name}, of ${project}`)}
        />
        <List
          title="What they know, and a removal doesn’t end"
          items={theirs.known.map(describeDeed)}
        />
        <List
          title="Still on the staff of a website. Look whether one of these is they themselves"
          items={theirs.staying.map(({ email, project, why }) =>
            why === "invited"
              ? `${email}, in ${project}, invited by them`
              : `${email}, in ${project}, with the same mailbox`,
          )}
        />
      </dl>
      {theirs.sameMailbox.length > 0 && (
        <div className="mt-4 max-w-xl">
          <h2>Others with the same mailbox</h2>
          <p>A removal is about one person, so these keep their access.</p>
          <ul>
            {theirs.sameMailbox.map(({ id, name }) => (
              <li key={id}>
                <Link to="/people/$id" params={{ id }} className="link break-words">
                  {name}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      {!isMe && !removed && (
        <div className="mt-8 max-w-xl">
          <Quiet
            disabled={changing.pending}
            onClick={() => changing.run({ id, isOne: !isAdministrator })}
          >
            {isAdministrator ? "End their role as an administrator" : "Make them an administrator"}
          </Quiet>
          <Problem>{whyNot(changing.refused)}</Problem>
          <Sure
            label={`Remove from ${organization}`}
            yes={`Remove ${email}`}
            isBusy={removing.pending}
            onYes={() => removing.run({ id })}
          >
            Close their mailbox and its aliases first, or they can come back with one of these. They
            are signed out at once and can’t sign in again. Their computers and deploy keys stop
            working. A deployment of theirs that isn’t online yet and the previews of their teams
            end. Their account in the Studio of every website goes within a minute, or as soon as
            the website answers. Websites and releases stay.
          </Sure>
          <Problem>{whyNot(removing.refused)}</Problem>
        </div>
      )}
    </main>
  );
}

const List = ({ title, items }: { readonly title: string; readonly items: readonly string[] }) =>
  items.length > 0 && (
    <div>
      <dt className="font-semibold">{title}</dt>
      {items.map((item) => (
        <dd key={item} className="break-words">
          {item}
        </dd>
      ))}
    </div>
  );
