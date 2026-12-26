import { createFileRoute, getRouteApi, Link, useRouter } from "@tanstack/react-router";
import { useAction } from "pakshi/react";
import { useEffect } from "react";

import { Action, Code, Command, Notices, Problem, Quiet, State, whyNot } from "../components";
import { publishPreview, stopPreview } from "../pages";
import { undoDeletion } from "../projects/settings-pages";
import { becomeOwner } from "../projects/transfer-pages";

export const Route = createFileRoute("/projects/$name/")({ component: Status });

const project = getRouteApi("/projects/$name");

/** Somebody may deploy from a terminal while this page is open. */
function useFreshStatus(isWorking: boolean) {
  const router = useRouter();
  useEffect(() => {
    const look = () => {
      if (document.visibilityState === "visible") router.invalidate().catch(() => {});
    };
    // Something may have happened while another part of the project was open.
    look();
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

function Status() {
  const {
    name,
    isLead,
    address,
    studio,
    suspended,
    dataGoesAt,
    deletedBy,
    offer,
    otherTeams,
    needsOwner,
    live,
    working,
    refused,
    missingKeys,
    restoring,
    notices,
    preview,
    earlier,
  } = project.useLoaderData();
  useFreshStatus(working !== null);
  const isOffline = suspended || dataGoesAt !== null;
  const isNew = !live && !working && !refused && !isOffline && !restoring;
  return (
    <>
      <p className="mt-6 text-lg">
        {dataGoesAt ? (
          <State tone="deleted">
            Deleted{deletedBy !== null && ` by ${deletedBy}`}. Visitors find no site, and the data
            goes on {dataGoesAt}.
          </State>
        ) : suspended ? (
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
      {dataGoesAt && isLead && <BringBack name={name} />}

      {needsOwner && (
        <p className="mt-6 max-w-xl">
          Nobody is an owner in its Studio any more. A lead of the team can become one below, or
          make a link for somebody else with <Code>npx pakshi owner</Code>.
        </p>
      )}

      {live && !isOffline && (
        <dl className="mt-6 grid gap-x-8 gap-y-3 sm:grid-cols-[auto_1fr]">
          <Address label="Website" url={address} />
          <Address label="Studio" url={studio} />
          {isLead && <BecomeOwner name={name} />}
        </dl>
      )}

      <div aria-live="polite">
        {working && (
          <section className="bg-beak-wash mt-8 rounded-lg px-5 py-4">
            <h2 className="text-base">
              <State tone="working">
                {live
                  ? "A change is on its way"
                  : restoring
                    ? "Getting ready for the data of a backup"
                    : "Going online"}
              </State>
            </h2>
            <p className="mt-1">{working}</p>
          </section>
        )}
        {refused && (
          <section className="border-danger mt-8 border-l-4 pl-5">
            <h2>The last deployment was refused</h2>
            <p className="mt-2 break-words whitespace-pre-wrap">{refused.reason}</p>
          </section>
        )}
        <Notices notices={notices} />
      </div>

      {offer && (
        <p className="mt-8">
          The team <strong className="break-words">{offer.to}</strong> can take this project over.{" "}
          <Link to="/projects/$name/transfer" params={{ name }} className="link">
            See the offer
          </Link>
        </p>
      )}

      {preview && !isOffline && (
        <Preview
          {...preview}
          name={name}
          isLive={live?.build === preview.build}
          isWorking={working !== null}
        />
      )}

      {missingKeys.length > 0 && !isOffline && (
        <section className="mt-8">
          <h2>Nobody can pay yet</h2>
          <p className="mt-1 max-w-xl">
            The site is online without {missingKeys.map(({ name }) => name).join(", ")}. Once you{" "}
            <Link to="/projects/$name/secrets" params={{ name }} className="link">
              have set them
            </Link>
            , people can pay with{" "}
            {[...new Set(missingKeys.map(({ company }) => company))].join(" and ")}, and you don’t
            have to deploy again.
          </p>
        </section>
      )}

      {isNew && <FirstDeployment name={name} />}

      {live?.hasSource && !isOffline && (
        <section className="mt-12 max-w-md">
          <h2>Go on with this site on another computer</h2>
          <p className="text-muted mt-1">
            Its source is saved with each deployment, without secrets. This gets that of release{" "}
            {live.release}.
          </p>
          <div className="mt-4">
            <Command>{`npx @pakshi/cli pull ${name}`}</Command>
          </div>
        </section>
      )}

      {earlier.length > 0 && !isOffline && (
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
      {isLead && !dataGoesAt && (
        <p className="border-line mt-14 flex flex-wrap gap-x-6 gap-y-2 border-t pt-4">
          {!suspended && otherTeams.length > 0 && (
            <Link to="/projects/$name/transfer" params={{ name }} className="link">
              Move it to another team
            </Link>
          )}
          <Link to="/projects/$name/delete" params={{ name }} className="link text-danger">
            Delete this project
          </Link>
        </p>
      )}
    </>
  );
}

function BecomeOwner({ name }: { readonly name: string }) {
  const { run, pending, refused } = useAction(becomeOwner);
  return (
    <dd className="-mt-3 sm:col-start-2">
      <Quiet disabled={pending} onClick={() => run({ name })}>
        Become an owner in Studio
      </Quiet>
      <Problem>{whyNot(refused)}</Problem>
    </dd>
  );
}

function BringBack({ name }: { readonly name: string }) {
  const { run, pending, refused } = useAction(undoDeletion);
  return (
    <div className="mt-3">
      <Quiet disabled={pending} onClick={() => run({ name })}>
        Bring it back as it was
      </Quiet>
      <Problem>{whyNot(refused)}</Problem>
    </div>
  );
}

function Preview({
  name,
  address,
  until,
  build,
  isLive,
  isWorking,
}: {
  readonly name: string;
  readonly address: string;
  readonly until: string;
  readonly build: string;
  readonly isLive: boolean;
  readonly isWorking: boolean;
}) {
  const stopping = useAction(stopPreview);
  const publishing = useAction(publishPreview);
  const isBusy = stopping.pending || publishing.pending;
  return (
    <section className="border-line mt-8 rounded-lg border px-5 py-4">
      <h2>Preview</h2>
      <a href={address} className="link mt-1 inline-block font-semibold break-all">
        {new URL(address).host}
      </a>
      <p className="mt-2 max-w-xl">
        {isLive
          ? "Visitors of the website get this version already."
          : "Visitors of the website don’t get this version. Anybody with the link sees it, with the live content."}{" "}
        In the preview, nothing is saved, sent or paid. It ends on {until}.
      </p>
      <Problem>{whyNot(stopping.refused ?? publishing.refused)}</Problem>
      <div className="mt-4 flex flex-wrap items-center gap-6">
        {!isLive && (
          <Action isBusy={isBusy || isWorking} onClick={() => publishing.run({ name, build })}>
            Put it online
          </Action>
        )}
        <Quiet isDanger disabled={isBusy} onClick={() => stopping.run({ name })}>
          End it
        </Quiet>
      </div>
    </section>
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
    <p className="text-muted mt-3">
      A site that has data already can{" "}
      <Link to="/projects/$name/data" params={{ name }} className="link">
        bring it along
      </Link>
      .
    </p>
  </section>
);
