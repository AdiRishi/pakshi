import { createFileRoute, Link, Outlet, useMatchRoute } from "@tanstack/react-router";

import { openProject } from "../pages";

export const Route = createFileRoute("/projects/$name")({
  loader: ({ params }) => openProject({ data: params }),
  head: ({ params }) => ({ meta: [{ title: `${params.name} | Pakshi Cloud` }] }),
  component: Project,
});

const parts = [
  { to: "/projects/$name", words: "Status" },
  { to: "/projects/$name/data", words: "Data" },
  { to: "/projects/$name/domains", words: "Domains" },
  { to: "/projects/$name/secrets", words: "Secrets" },
  { to: "/projects/$name/people", words: "People" },
  { to: "/projects/$name/keys", words: "Keys" },
] as const;

function Project() {
  const { name } = Route.useParams();
  const { dataGoesAt } = Route.useLoaderData();
  const isStatus = useMatchRoute()({ to: "/projects/$name", params: { name } }) !== false;
  return (
    <main className="page py-8 sm:py-12">
      <h1 className="break-words">{name}</h1>
      <nav
        aria-label={name}
        className="border-line mt-4 -mb-px flex flex-wrap gap-x-3 border-b text-[0.95rem] font-medium sm:gap-x-6 sm:text-[1.0625rem]"
      >
        {parts.map(({ to, words }) => (
          <Link
            key={to}
            to={to}
            params={{ name }}
            activeOptions={{ exact: true }}
            className="text-muted hover:text-ink data-[status=active]:text-ink data-[status=active]:border-accent -mb-px border-b-2 border-transparent py-2.5"
          >
            {words}
          </Link>
        ))}
      </nav>
      {dataGoesAt === null || isStatus ? (
        <Outlet />
      ) : (
        <p className="mt-8 max-w-xl">
          {name} is deleted, so nothing in it can be changed. Until its data goes on {dataGoesAt},
          an admin can{" "}
          <Link to="/projects/$name" params={{ name }} className="link">
            bring it back
          </Link>
          .
        </p>
      )}
    </main>
  );
}
