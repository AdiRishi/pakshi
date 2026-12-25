import { createFileRoute, Link } from "@tanstack/react-router";

import { Invite, People } from "../people/people-list";
import { openProjectPeople } from "../people/people-pages";

export const Route = createFileRoute("/projects/$name/people")({
  loader: ({ params }) => openProjectPeople({ data: params }),
  head: ({ params }) => ({ meta: [{ title: `People of ${params.name} | Pakshi Cloud` }] }),
  component: ProjectPeople,
});

function ProjectPeople() {
  const { name } = Route.useParams();
  const { me, isAdmin, members, organization } = Route.useLoaderData();
  const place = { project: name };
  return (
    <div className="mt-8 max-w-xl">
      <h2>Only in this project</h2>
      {members.length > 0 ? (
        <People place={place} members={members} me={me} isAdmin={isAdmin} />
      ) : (
        <p className="text-muted mt-1">
          Nobody. Invite somebody here who shouldn’t see your other projects.
        </p>
      )}
      {isAdmin && <Invite place={place} label={`Invite somebody to ${name}`} />}
      {organization && (
        <section className="mt-12">
          <h2>Everybody in the organization</h2>
          <p className="text-muted mt-1">
            They have the same role in all projects of the organization.
          </p>
          <ul className="border-line divide-line mt-4 divide-y border-y">
            {organization.members.map(({ id, email, role }) => (
              <li key={id} className="flex flex-wrap justify-between gap-x-6 py-3">
                <span className="break-all">{email}</span>
                <span className="text-muted">{role === "admin" ? "Admin" : "Developer"}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3">
            <Link to="/organizations/$id" params={{ id: organization.id }} className="link">
              People of {organization.name}
            </Link>
          </p>
        </section>
      )}
    </div>
  );
}
