import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";

import { Action, State } from "../components";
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
  const { projects, canMake, ending } = Route.useLoaderData();
  return (
    <main className="page py-8 sm:py-12">
      <h1>{projects.length ? "Projects" : "Make your first project"}</h1>
      {projects.length > 0 && (
        <ul className="border-line divide-line mt-6 divide-y border-y">
          {projects.map(({ name, host, state }) => (
            <li key={name}>
              <Link
                to="/projects/$name"
                params={{ name }}
                className="hover:bg-wash -mx-3 flex flex-wrap items-baseline justify-between gap-x-6 rounded-lg px-3 py-4"
              >
                <span className="min-w-0">
                  <span className="block text-xl font-bold">{name}</span>
                  <span className="text-muted block truncate">{host}</span>
                </span>
                <State tone={state}>{words[state]}</State>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {canMake ? (
        <NewProject ending={ending} isFirst={!projects.length} />
      ) : (
        <p className="text-muted mt-8">
          Your organization has as many projects as it can have. Write to us if you need more.
        </p>
      )}
    </main>
  );
}

function NewProject({ ending, isFirst }: { readonly ending: string; readonly isFirst: boolean }) {
  const create = useServerFn(createProject);
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string>();
  const [isBusy, setBusy] = useState(false);
  return (
    <form
      className={isFirst ? "mt-4 max-w-md" : "mt-12 max-w-md"}
      onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        void create({ data: new FormData(event.currentTarget) })
          .then(setProblem)
          .finally(() => setBusy(false));
      }}
    >
      {!isFirst && <h2>New project</h2>}
      <p className="text-muted mt-1" id="about-name">
        One project is one website. Its name is in its address and can’t change later.
      </p>
      <label htmlFor="name" className="mt-5 block font-semibold">
        Name
      </label>
      <input
        id="name"
        name="name"
        required
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        onChange={({ target }) => setName(target.value)}
        aria-describedby={problem ? "problem" : "about-name"}
        aria-invalid={problem !== undefined}
        className="input mt-1.5"
      />
      {problem ? (
        <p id="problem" role="alert" className="text-danger mt-2">
          {problem}
        </p>
      ) : (
        <p className="text-muted mt-2 break-all">
          {name.trim().toLowerCase() || "name"}
          {ending}
        </p>
      )}
      <div className="mt-5">
        <Action isBusy={isBusy}>Make the project</Action>
      </div>
    </form>
  );
}
