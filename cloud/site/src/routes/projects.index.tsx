import { type Place, placeNames, places } from "@repo/definition/hosting";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ActionForm } from "pakshi/react";

import { Action, Problem, State } from "../components";
import { createProject, openProjects } from "../pages";

export const Route = createFileRoute("/projects/")({
  loader: () => openProjects(),
  head: () => ({ meta: [{ title: "Projects | Pakshi Cloud" }] }),
  component: Projects,
});

const words = {
  online: "Online",
  working: "Changing now",
  suspended: "Suspended",
  deleted: "Deleted",
  new: "Not online yet",
};

function Projects() {
  const { organizations, alone, sitesDomain, place } = Route.useLoaderData();
  const hasProjects = alone.length > 0 || organizations.some(({ projects }) => projects.length);
  const own = organizations.filter(({ isAdmin }) => isAdmin);
  const open = own.filter(({ isFull }) => !isFull);
  return (
    <main className="page py-8 sm:py-12">
      <h1>{hasProjects || !own.length ? "Projects" : "Make your first project"}</h1>
      {!organizations.length && !alone.length && (
        <p className="mt-4 max-w-xl">
          You aren’t in any organization now. To see projects here again, ask an admin of one to
          invite you.
        </p>
      )}
      {organizations.map(({ id, name, projects }) => (
        <section key={id} className="mt-8">
          <div className="flex flex-wrap items-baseline justify-between gap-x-6">
            <h2 className="break-words">{name}</h2>
            <Link to="/organizations/$id" params={{ id }} className="link">
              People
            </Link>
          </div>
          {projects.length > 0 && <ProjectList projects={projects} sitesDomain={sitesDomain} />}
        </section>
      ))}
      {alone.length > 0 && (
        <section className="mt-8">
          <h2>Projects of others</h2>
          <ProjectList projects={alone} sitesDomain={sitesDomain} />
        </section>
      )}
      {open.length > 0 ? (
        <NewProject sitesDomain={sitesDomain} place={place} organizations={open} />
      ) : (
        own.length > 0 && (
          <p className="text-muted mt-8">
            Your organization has as many projects as it can have. Write to us if you need more.
          </p>
        )
      )}
    </main>
  );
}

interface Listed {
  readonly name: string;
  readonly state: keyof typeof words;
}

const ProjectList = ({
  projects,
  sitesDomain,
}: {
  readonly projects: readonly Listed[];
  readonly sitesDomain: string;
}) => (
  <ul className="border-line divide-line mt-3 divide-y border-y">
    {projects.map(({ name, state }) => (
      <li key={name}>
        <Link
          to="/projects/$name"
          params={{ name }}
          className="hover:bg-wash -mx-3 flex flex-wrap items-baseline justify-between gap-x-6 rounded-lg px-3 py-4"
        >
          <span className="min-w-0">
            <span className="block text-xl font-bold">{name}</span>
            <span className="text-muted block truncate">
              {name}.{sitesDomain}
            </span>
          </span>
          <State tone={state}>{words[state]}</State>
        </Link>
      </li>
    ))}
  </ul>
);

function NewProject({
  sitesDomain,
  place,
  organizations,
}: {
  readonly sitesDomain: string;
  /** Where this person is, if somebody knows. */
  readonly place: Place | null;
  /** Those in which this person can make one. */
  readonly organizations: readonly { readonly id: string; readonly name: string }[];
}) {
  const [first] = organizations;
  const isChoice = organizations.length > 1;
  return (
    <ActionForm action={createProject} className="mt-12 max-w-md">
      {(form) => (
        <>
          <h2>New project</h2>
          <p className="text-muted mt-1" id="about-name">
            One project is one website. Its name is in its address and can’t change later.
          </p>
          <label htmlFor={form.field("name").id} className="mt-5 block font-semibold">
            Name
          </label>
          <div className="input has-focus-visible:outline-beak mt-1.5 flex items-center has-focus-visible:outline-3 has-focus-visible:outline-offset-2">
            <input
              {...form.field("name")}
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              aria-describedby={form.refused ? "ending problem" : "ending about-name"}
              className="min-w-0 flex-1 self-stretch outline-none"
            />
            <span id="ending" className="text-muted">
              .{sitesDomain}
            </span>
          </div>
          <Problem id="problem">{form.refused?.message ?? form.errors.name}</Problem>
          <label htmlFor={form.field("visitors").id} className="mt-5 block font-semibold">
            Where are most of its visitors?
          </label>
          <select
            defaultValue={place ?? ""}
            {...form.field("visitors")}
            aria-describedby="about-visitors"
            className="input mt-1.5"
          >
            <option value="" disabled>
              Choose a place
            </option>
            {placeNames.map((name) => (
              <option key={name} value={name}>
                {places[name].title}
              </option>
            ))}
          </select>
          <Problem>{form.errors.visitors}</Problem>
          <p className="text-muted mt-1.5" id="about-visitors">
            The website keeps its data near them, so that its pages open quickly. This can’t change
            later.
          </p>
          {isChoice ? (
            <>
              <label htmlFor={form.field("organization").id} className="mt-5 block font-semibold">
                Organization
              </label>
              <select {...form.field("organization")} className="input mt-1.5">
                {organizations.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </>
          ) : (
            <input {...form.field("organization")} type="hidden" defaultValue={first?.id} />
          )}
          <div className="mt-5">
            <Action isBusy={form.pending}>Make the project</Action>
          </div>
        </>
      )}
    </ActionForm>
  );
}
