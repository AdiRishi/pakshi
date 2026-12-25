import { createFileRoute } from "@tanstack/react-router";

import { Invite, People } from "../people-list";
import { openOrganizationPeople } from "../people-pages";

export const Route = createFileRoute("/organizations/$id")({
  loader: ({ params }) => openOrganizationPeople({ data: params }),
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
        <People place={place} members={members} me={me} isAdmin={isAdmin} />
        {isAdmin && <Invite place={place} label="Invite somebody to all projects" />}
      </div>
    </main>
  );
}
