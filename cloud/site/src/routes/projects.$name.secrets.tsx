import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { useAction } from "pakshi/react";
import { type ReactNode, useState } from "react";

import { Action, Code, Field, Problem, Quiet, Sure, typedIn, whyNot } from "../components";
import { forgetSecret, openSecrets, save } from "../projects/settings-pages";

export const Route = createFileRoute("/projects/$name/secrets")({
  loader: ({ params }) => openSecrets(params),
  head: ({ params }) => ({ meta: [{ title: `Secrets of ${params.name} | Pakshi Cloud` }] }),
  component: Secrets,
});

const project = getRouteApi("/projects/$name");

interface Named {
  readonly name: string;
  readonly reader: "site" | "runtime";
}
interface Missing extends Named {
  readonly company: string | null;
}

function Secrets() {
  const found = Route.useLoaderData();
  const { isAdmin } = project.useLoaderData();
  return (
    <section className="mt-8 max-w-xl">
      <h2>Secrets</h2>
      <p className="text-muted mt-1">
        Keys and passwords for other services. Nobody can read a value again, not even you.
      </p>
      {"problem" in found ? (
        <Problem>{found.problem}</Problem>
      ) : (
        <>
          {isAdmin && (
            <>
              <MissingSecrets
                title="The site can’t go online without these"
                missing={found.missing.filter(({ company }) => company === null)}
              >
                Once all of them are saved, the deployment goes on by itself.
              </MissingSecrets>
              <MissingSecrets
                title="Nobody can pay without these"
                missing={found.missing.filter(({ company }) => company !== null)}
              >
                You don’t have to deploy again.
              </MissingSecrets>
            </>
          )}
          {found.saved.length > 0 ? (
            <ul className="border-line divide-line mt-6 divide-y border-y">
              {found.saved.map((secret) => (
                <Saved key={secret.name} secret={secret} isAdmin={isAdmin} />
              ))}
            </ul>
          ) : (
            <p className="mt-6">None is saved yet.</p>
          )}
          <p className="text-muted mt-4">
            {isAdmin ? (
              <>
                When a deployment needs a new one, this page asks for it. In a terminal, in the
                folder of the website: <Code>npx pakshi secret set WEATHER_KEY</Code>
              </>
            ) : (
              "Only an admin can change them."
            )}
          </p>
        </>
      )}
    </section>
  );
}

/** One form for all, because the project is busy for a moment after each change. */
function MissingSecrets({
  title,
  missing,
  children,
}: {
  readonly title: string;
  readonly missing: readonly Missing[];
  /** What comes after saving them. */
  readonly children: ReactNode;
}) {
  const { name: project } = Route.useParams();
  const { run, pending, refused } = useAction(save);
  if (!missing.length) return null;
  return (
    <form
      className="bg-beak-wash mt-6 space-y-5 rounded-lg px-5 py-5"
      onSubmit={(event) => {
        event.preventDefault();
        const typed = typedIn(event.currentTarget);
        const secrets = missing.flatMap(({ name, reader }) => {
          const value = typed[name]?.trim();
          return value ? [{ name, reader, value }] : [];
        });
        if (secrets.length) void run({ name: project, secrets });
      }}
    >
      <h3 className="font-bold">{title}</h3>
      {missing.map(({ name, company }) => (
        <Field
          key={name}
          id={name}
          label={name}
          type="password"
          required={false}
          help={company === null ? undefined : `For payments with ${company}`}
        />
      ))}
      <Problem>{whyNot(refused)}</Problem>
      <Action isBusy={pending} needsScript>
        Save
      </Action>
      <p>{children}</p>
    </form>
  );
}

function Saved({
  secret: { name, reader },
  isAdmin,
}: {
  readonly secret: Named;
  readonly isAdmin: boolean;
}) {
  const { name: project } = Route.useParams();
  const saving = useAction(save);
  const forgetting = useAction(forgetSecret);
  const isBusy = saving.pending || forgetting.pending;
  const [isReplacing, setIsReplacing] = useState(false);
  async function replace(value: string) {
    const { ok } = await saving.run({ name: project, secrets: [{ name, reader, value }] });
    if (ok) setIsReplacing(false);
  }
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-x-6">
        <span className="min-w-0">
          <span className="block font-mono text-[0.95rem] font-semibold break-all">{name}</span>
          <span className="text-muted block">
            {reader === "site" ? "For the site’s own code" : "For payments, emails or signing in"}
          </span>
        </span>
        {isAdmin && !isReplacing && (
          <div className="flex flex-wrap gap-x-6">
            <Quiet disabled={isBusy} onClick={() => setIsReplacing(true)}>
              Replace
            </Quiet>
            <Sure
              label="Delete"
              yes={`Delete ${name}`}
              isBusy={isBusy}
              onYes={() => forgetting.run({ name: project, secret: name })}
            >
              What needs it stops working at once.
            </Sure>
          </div>
        )}
      </div>
      {isReplacing && (
        <form
          className="mt-3 max-w-md space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            const { [name]: value = "" } = typedIn(event.currentTarget);
            void replace(value);
          }}
        >
          <Field id={name} label="New value" type="password" />
          <div className="flex flex-wrap items-center gap-6">
            <Action isBusy={isBusy}>Save</Action>
            <Quiet onClick={() => setIsReplacing(false)}>Keep the old one</Quiet>
          </div>
        </form>
      )}
      <Problem>{whyNot(saving.refused ?? forgetting.refused)}</Problem>
    </li>
  );
}
