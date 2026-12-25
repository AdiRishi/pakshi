import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";

import { Action, Code, Command, Field, Problem, Sure, typedIn, useChange } from "../components";
import { newKey, openKeys, stopKey } from "../projects/settings-pages";

export const Route = createFileRoute("/projects/$name/keys")({
  loader: ({ params }) => openKeys({ data: params }),
  head: ({ params }) => ({ meta: [{ title: `Deploy keys of ${params.name} | Pakshi Cloud` }] }),
  component: Keys,
});

const project = getRouteApi("/projects/$name");

function Keys() {
  const keys = Route.useLoaderData();
  const { isAdmin } = project.useLoaderData();
  const { name } = Route.useParams();
  const stop = useServerFn(stopKey);
  const { change, isBusy, problem } = useChange();
  return (
    <section className="mt-8 max-w-xl">
      <h2>Deploy keys</h2>
      <p className="text-muted mt-1">
        For a service that deploys this project without a person, such as GitHub Actions. A key can
        deploy, make a preview, roll back and read the status, and nothing else.
      </p>
      {keys.length > 0 && (
        <ul className="border-line divide-line mt-6 divide-y border-y">
          {keys.map(({ id, name: keyName, madeBy, used }) => (
            <li key={id} className="flex flex-wrap items-center justify-between gap-x-6 py-3">
              <span className="min-w-0">
                <span className="block font-semibold break-words">{keyName}</span>
                <span className="text-muted block break-words">
                  {madeBy === null
                    ? "Doesn’t work any more, because whoever made it has no account now"
                    : `${used ? `Last used ${used}` : "Never used"}, made by ${madeBy}`}
                </span>
              </span>
              {isAdmin && (
                <Sure
                  label="End"
                  yes={`End ${keyName}`}
                  isBusy={isBusy}
                  onYes={() => change(() => stop({ data: { name, id } }))}
                >
                  Whatever deploys with it can’t do that from now on.
                </Sure>
              )}
            </li>
          ))}
        </ul>
      )}
      <Problem>{problem}</Problem>
      {isAdmin ? (
        <NewKey />
      ) : (
        <p className="text-muted mt-4">Only an admin can make and end deploy keys.</p>
      )}
    </section>
  );
}

function NewKey() {
  const { name } = Route.useParams();
  const make = useServerFn(newKey);
  const [key, setKey] = useState<string>();
  const { change, isBusy, problem } = useChange();
  if (key !== undefined)
    return (
      <output className="mt-8 block">
        <h3 className="font-bold">Copy the key now. You can’t see it again.</h3>
        <div className="mt-3">
          <Command>{key}</Command>
        </div>
        <p className="mt-4">
          Store it in your service as the secret <Code>PAKSHI_DEPLOY_KEY</Code>, and let the service
          run <Code>npx pakshi deploy</Code>. It stops working when you aren’t an admin of this
          project any more.
        </p>
      </output>
    );
  return (
    <form
      className="mt-8 max-w-md"
      onSubmit={(event) => {
        event.preventDefault();
        const { "key-name": keyName = "" } = typedIn(event.currentTarget);
        change(async () => {
          const answer = await make({ data: { name, keyName } });
          if ("problem" in answer) return answer.problem;
          setKey(answer.key);
          return undefined;
        });
      }}
    >
      <Field
        id="key-name"
        label="New key for"
        placeholder="GitHub Actions"
        autoCapitalize="words"
        maxLength={60}
      />
      <Problem>{problem}</Problem>
      <div className="mt-5">
        <Action isBusy={isBusy}>Make a key</Action>
      </div>
    </form>
  );
}
