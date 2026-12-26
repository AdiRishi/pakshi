import { createFileRoute } from "@tanstack/react-router";
import { ActionForm } from "pakshi/react";

import { Field, Problem, Quiet } from "../components";
import { Invite, People } from "../people/people-list";
import { openOrganizationPeople, rename } from "../people/people-pages";

export const Route = createFileRoute("/organizations/$id")({
  loader: ({ params }) => openOrganizationPeople(params),
  head: () => ({ meta: [{ title: "People | Pakshi Cloud" }] }),
  component: Organization,
});

function Organization() {
  const { id } = Route.useParams();
  const { me, name, isAdmin, members } = Route.useLoaderData();
  const place = { organization: id };
  return (
    <main className="page py-8 sm:py-12">
      <h1 className="break-words">{name}</h1>
      <p className="text-muted mt-2">These people work on all projects of the organization.</p>
      <div className="max-w-xl">
        {isAdmin && <Rename id={id} name={name} />}
        <People place={place} members={members} me={me} isAdmin={isAdmin} />
        {isAdmin && <Invite place={place} label="Invite somebody to all projects" />}
      </div>
    </main>
  );
}

const Rename = ({ id, name }: { readonly id: string; readonly name: string }) => (
  <ActionForm action={rename} values={{ id }} className="mt-6 mb-10 max-w-md">
    {(form) => (
      <>
        <Field
          {...form.field("name")}
          label="Name of the organization"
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
