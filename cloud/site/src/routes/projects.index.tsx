import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import { Action, State, useTask } from "../components";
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
  new: "Not online yet",
};

function Projects() {
  const { projects, canMake, sitesDomain } = Route.useLoaderData();
  return (
    <main className="page py-8 sm:py-12">
      <h1>{projects.length ? "Projects" : "Make your first project"}</h1>
      {projects.length > 0 && (
        <ul className="border-line divide-line mt-6 divide-y border-y">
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
      )}
      {canMake ? (
        <NewProject sitesDomain={sitesDomain} isFirst={!projects.length} />
      ) : (
        <p className="text-muted mt-8">
          Your organization has as many projects as it can have. Write to us if you need more.
        </p>
      )}
    </main>
  );
}

function NewProject({
  sitesDomain,
  isFirst,
}: {
  readonly sitesDomain: string;
  readonly isFirst: boolean;
}) {
  const create = useServerFn(createProject);
  const { run, isBusy, problem } = useTask();
  return (
    <form
      className={isFirst ? "mt-4 max-w-md" : "mt-12 max-w-md"}
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        run(() => create({ data }));
      }}
    >
      {!isFirst && <h2>New project</h2>}
      <p className="text-muted mt-1" id="about-name">
        One project is one website. Its name is in its address and can’t change later.
      </p>
      <label htmlFor="name" className="mt-5 block font-semibold">
        Name
      </label>
      <div className="input has-focus-visible:outline-beak mt-1.5 flex items-center has-focus-visible:outline-3 has-focus-visible:outline-offset-2">
        <input
          id="name"
          name="name"
          required
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          aria-describedby={problem ? "ending problem" : "ending about-name"}
          aria-invalid={problem !== undefined}
          className="min-w-0 flex-1 self-stretch outline-none"
        />
        <span id="ending" className="text-muted">
          .{sitesDomain}
        </span>
      </div>
      {problem && (
        <p id="problem" role="alert" className="text-danger mt-2">
          {problem}
        </p>
      )}
      <div className="mt-5">
        <Action isBusy={isBusy}>Make the project</Action>
      </div>
    </form>
  );
}
