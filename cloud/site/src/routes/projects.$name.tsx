import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

import { Command, State } from "../components";
import { openProject } from "../pages";

export const Route = createFileRoute("/projects/$name")({
  loader: ({ params }) => openProject({ data: params }),
  head: ({ params }) => ({ meta: [{ title: `${params.name} | Pakshi Cloud` }] }),
  component: Project,
});

/** Somebody may deploy from a terminal while this page is open. */
function useFreshStatus(isWorking: boolean) {
  const router = useRouter();
  useEffect(() => {
    const look = () => {
      if (document.visibilityState === "visible") router.invalidate().catch(() => {});
    };
    const timer = setInterval(look, isWorking ? 1500 : 30_000);
    // A terminal beside the browser doesn't hide the page, so coming back is only a focus.
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", look);
    };
  }, [router, isWorking]);
}

function Project() {
  const { name, address, studio, suspended, live, working, refused, earlier } =
    Route.useLoaderData();
  useFreshStatus(working !== null);
  const isNew = !live && !working && !refused && !suspended;
  return (
    <main className="page py-8 sm:py-12">
      <h1>{name}</h1>
      <p className="mt-3 text-lg">
        {suspended ? (
          <State tone="suspended">
            Suspended by Pakshi Cloud. Visitors find no site. Its data is still there. Write to us.
          </State>
        ) : live ? (
          <State tone="online">
            Release {live.release} has been online since {live.since}
          </State>
        ) : (
          <State tone="new">Not online yet</State>
        )}
      </p>

      {live && !suspended && (
        <dl className="mt-6 grid gap-x-8 gap-y-3 sm:grid-cols-[auto_1fr]">
          <Address label="Website" url={address} />
          <Address label="Studio" url={studio} />
        </dl>
      )}

      <div aria-live="polite">
        {working && (
          <section className="bg-beak-wash mt-8 rounded-lg px-5 py-4">
            <h2 className="text-base">
              <State tone="working">{live ? "A change is on its way" : "Going online"}</State>
            </h2>
            <p className="mt-1">{working}</p>
          </section>
        )}
        {refused && (
          <section className="border-danger mt-8 border-l-4 pl-5">
            <h2>The last deployment was refused</h2>
            <p className="mt-2 break-words whitespace-pre-wrap">{refused.reason}</p>
            <p className="text-muted mt-2">
              Mend it and run <code className="font-mono text-[0.95em]">npx pakshi deploy</code>{" "}
              again.
            </p>
          </section>
        )}
      </div>

      {isNew && <FirstDeployment name={name} />}

      {earlier.length > 0 && !suspended && (
        <section className="mt-12">
          <h2>Earlier releases</h2>
          <p className="text-muted mt-1">
            Bring one back with its number. The data stays as it is.
          </p>
          <ol className="border-line divide-line mt-4 divide-y border-y">
            {earlier.map(({ release, since, by }) => (
              <li key={release} className="flex items-baseline gap-5 py-3">
                <span className="w-10 shrink-0 text-2xl font-bold tabular-nums">{release}</span>
                <span className="min-w-0">
                  <span className="block">Went online {since}</span>
                  <span className="text-muted block truncate">{by ?? "Somebody who has left"}</span>
                </span>
              </li>
            ))}
          </ol>
          <div className="mt-4 max-w-md">
            <Command>{`npx pakshi rollback ${earlier[0]?.release}`}</Command>
          </div>
        </section>
      )}
    </main>
  );
}

const Address = ({ label, url }: { readonly label: string; readonly url: string }) => (
  <>
    <dt className="text-muted">{label}</dt>
    <dd className="-mt-3 min-w-0 sm:mt-0">
      <a href={url} className="link font-semibold break-all">
        {new URL(url).host}
      </a>
    </dd>
  </>
);

const FirstDeployment = ({ name }: { readonly name: string }) => (
  <section className="mt-10 max-w-lg">
    <h2>Put it online</h2>
    <p className="text-muted mt-1">In a terminal, in the folder of the website.</p>
    <ol className="mt-5 space-y-6">
      <li>
        <p className="mb-2">Let this computer deploy. You need this once.</p>
        <Command>npx pakshi login</Command>
      </li>
      <li>
        <p className="mb-2">
          Deploy. When it asks where the site should run, choose Pakshi Cloud and {name}.
        </p>
        <Command>npx pakshi deploy</Command>
      </li>
    </ol>
    <p className="text-muted mt-6">
      The last command ends with a link with which you become the owner of the site’s Studio.
    </p>
  </section>
);
