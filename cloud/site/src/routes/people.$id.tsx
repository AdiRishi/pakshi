import { createFileRoute, Link } from "@tanstack/react-router";
import { useAction } from "pakshi/react";

import { Problem, Quiet, Sure, whyNot } from "../components";
import { describeDeed } from "../deeds/words";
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
        <p className="mt-6 max-w-xl">
          {removed.by} removed them, {say(removed.at)}.{" "}
          {removed.open.length
            ? `They still have to be taken out of the Studio of ${removed.open.join(", ")}. It is tried again every few minutes.`
            : "They are out of the Studio of every website."}
        </p>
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
      </dl>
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
            They are signed out at once and can’t sign in again. Their computers and deploy keys
            stop working, and within a minute their account in the Studio of every website goes.
            Websites and releases stay.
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
