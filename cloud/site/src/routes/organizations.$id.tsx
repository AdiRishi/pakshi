import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import { Field, Problem, Quiet, typedIn, useChange } from "../components";
import { Invite, People } from "../people/people-list";
import { openOrganizationPeople, rename } from "../people/people-pages";

export const Route = createFileRoute("/organizations/$id")({
  loader: ({ params }) => openOrganizationPeople({ data: params }),
  head: () => ({ meta: [{ title: "People | Pakshi Cloud" }] }),
  component: Organization,
});

function Organization() {
  const { id } = Route.useParams();
  const { me, name, longestName, isAdmin, members } = Route.useLoaderData();
  const place = { organization: id };
  return (
    <main className="page py-8 sm:py-12">
      <h1 className="break-words">{name}</h1>
      <p className="text-muted mt-2">These people work on all projects of the organization.</p>
      <div className="max-w-xl">
        {isAdmin && <Rename id={id} name={name} longestName={longestName} />}
        <People place={place} members={members} me={me} isAdmin={isAdmin} />
        {isAdmin && <Invite place={place} label="Invite somebody to all projects" />}
      </div>
    </main>
  );
}

function Rename({
  id,
  name,
  longestName,
}: {
  readonly id: string;
  readonly name: string;
  readonly longestName: number;
}) {
  const save = useServerFn(rename);
  const { change, isBusy, problem } = useChange();
  return (
    <form
      className="mt-6 mb-10 max-w-md"
      onSubmit={(event) => {
        event.preventDefault();
        const typed = typedIn(event.currentTarget);
        change(() => save({ data: { id, name: typed["organization-name"] ?? "" } }));
      }}
    >
      <Field
        id="organization-name"
        label="Name of the organization"
        autoCapitalize="words"
        maxLength={longestName}
        defaultValue={name}
      />
      <Problem>{problem}</Problem>
      <Quiet type="submit" disabled={isBusy}>
        Save the name
      </Quiet>
    </form>
  );
}
