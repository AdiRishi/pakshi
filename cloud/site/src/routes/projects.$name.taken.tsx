import { createFileRoute, getRouteApi, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";

import { Action, Command, Problem, useTask } from "../components";
import { becomeOwner, openTaken } from "../projects/transfer-pages";

export const Route = createFileRoute("/projects/$name/taken")({
  loader: ({ params }) => openTaken({ data: params }),
  head: ({ params }) => ({ meta: [{ title: `${params.name} is yours | Pakshi Cloud` }] }),
  component: Taken,
});

const project = getRouteApi("/projects/$name");

/** What only the person who took a project over can do, so that nobody else has a way in. */
function Taken() {
  const { name } = Route.useParams();
  const { live, studio } = project.useLoaderData();
  const { secrets, domain } = Route.useLoaderData();
  return (
    <section className="mt-8 max-w-xl">
      <h2>{name} is yours. This is left to do</h2>
      <ol className="mt-6 list-decimal space-y-8 pl-5">
        {live && (
          <>
            <li>
              <h3 className="font-bold">Become an owner in Studio</h3>
              <p className="mt-1 mb-3">
                Studio is where the website’s staff work. It has accounts of its own, and you need
                one.
              </p>
              <Studio />
            </li>
            <li>
              <h3 className="font-bold">Look who else can open Studio</h3>
              <p className="mt-1">
                Whoever had an account there still has it. In{" "}
                <a href={studio} className="link">
                  Studio
                </a>
                , open People and remove those who shouldn’t.
              </p>
            </li>
          </>
        )}
        {secrets?.names.length !== 0 && (
          <li>
            <h3 className="font-bold">Replace the secrets</h3>
            <p className="mt-1">
              Whoever set them may still know them. Make new ones at each service, and{" "}
              <Link to="/projects/$name/secrets" params={{ name }} className="link">
                save them here
              </Link>
              .
            </p>
            {secrets !== null && secrets.companies.length > 0 && (
              <p className="mt-2">
                <strong>
                  Payments go to an account at {secrets.companies.join(" and ")}. Ask whoever gave
                  you the website whose it is.
                </strong>{" "}
                If it is yours, make a new key there. If it is theirs, the money goes to them. Agree
                with them before you save the key of an account of your own, because saved cards and
                memberships stay in the old one.
              </p>
            )}
          </li>
        )}
        {domain !== null && (
          <li>
            <h3 className="font-bold">Get the domain</h3>
            <p className="mt-1">
              <span className="break-words">{domain}</span> is managed where somebody bought it.
              Whoever can sign in there decides where it leads, and who gets its email. Ask whoever
              gave you the website to move it to an account of yours.
            </p>
          </li>
        )}
        <li>
          <h3 className="font-bold">Get the source</h3>
          {live?.hasSource ? (
            <>
              <p className="mt-1 mb-3">
                Whoever changes the website for you, a person or a coding agent, needs it. Somebody
                else wrote it, so let them read it before the next deployment.{" "}
                <Link to="/projects/$name/people" params={{ name }} className="link">
                  Invite them
                </Link>{" "}
                first, and then they run this:
              </p>
              <Command>{`npx @pakshi/cli pull ${name}`}</Command>
            </>
          ) : (
            <p className="mt-1">
              Pakshi Cloud has no copy of it. Ask whoever gave you the project for the folder of the
              website. Without it, nobody can change the website.
            </p>
          )}
        </li>
      </ol>
      <p className="mt-10">
        <Link to="/projects/$name" params={{ name }} className="link">
          Go to the project
        </Link>
      </p>
    </section>
  );
}

function Studio() {
  const { name } = Route.useParams();
  const make = useServerFn(becomeOwner);
  const [url, setUrl] = useState<string>();
  const { run, isBusy, problem } = useTask();
  if (url !== undefined)
    return (
      <output>
        <a href={url} className="link font-semibold">
          Open Studio and choose a password
        </a>
        <span className="text-muted block">This link works once. Give it to nobody.</span>
      </output>
    );
  return (
    <>
      <Action
        isBusy={isBusy}
        onClick={() =>
          run(async () => {
            const answer = await make({ data: { name } });
            if ("problem" in answer) return answer.problem;
            setUrl(answer.url);
          })
        }
      >
        Become an owner
      </Action>
      <Problem>{problem}</Problem>
    </>
  );
}
