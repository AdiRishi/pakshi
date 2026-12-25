import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import { Action, Problem, typedIn, useTask } from "../components";
import { openOffer, take } from "../projects/transfer-pages";

export const Route = createFileRoute("/projects/$name_/take")({
  loader: ({ params }) => openOffer({ data: params }),
  head: ({ params }) => ({ meta: [{ title: `Take over ${params.name} | Pakshi Cloud` }] }),
  component: Take,
});

function Take() {
  const { email, offer } = Route.useLoaderData();
  return (
    <main className="page py-10 sm:py-14">
      {offer ? <Offer {...offer} /> : <NoOffer email={email} />}
    </main>
  );
}

const NoOffer = ({ email }: { readonly email: string }) => (
  <>
    <h1>Nobody offers you this project</h1>
    <p className="mt-4 max-w-xl">
      You are signed in as <strong className="break-all">{email}</strong>. If the email with the
      link went to another address, sign out under{" "}
      <Link to="/account" className="link">
        Account
      </Link>
      , and sign in with that one. An offer also ends after a week, and when somebody takes it back.
    </p>
    <p className="mt-6">
      <Link to="/projects" className="link">
        See your projects
      </Link>
    </p>
  </>
);

type Offered = NonNullable<Awaited<ReturnType<typeof openOffer>>["offer"]>;

const listed = new Intl.ListFormat("en-GB");

function Offer({ by, until, ends, isOnline, host, hasDomain, secrets, homes }: Offered) {
  const { name } = Route.useParams();
  const confirm = useServerFn(take);
  const { run, isBusy, problem } = useTask();
  const [home] = homes;
  return (
    <>
      <h1 className="break-words">Take over {name}</h1>
      <p className="mt-4 max-w-xl">
        <strong className="break-all">{by}</strong> hands this website over to you. The offer ends
        on {ends}.
      </p>
      <ul className="mt-6 max-w-xl list-disc space-y-3 pl-5">
        <li>You become its admin. It counts as one of your projects.</li>
        <li>
          {isOnline ? (
            <>
              The website stays online at <span className="break-words">{host}</span>, with its data
              and its Studio.
              {hasDomain &&
                ` Whoever manages the domain decides where it leads. Ask ${by} to move it to an account of yours.`}
            </>
          ) : (
            "The website isn’t online yet."
          )}
        </li>
        <li>
          {by} and everybody else who worked on it can’t open or deploy it any more, and its deploy
          keys end.
        </li>
        <Secrets secrets={secrets} />
        {isOnline && (
          <li>
            Whoever could deploy it could read all of its data, and an admin could make a backup of
            it. Ask {by} who still has a copy.
          </li>
        )}
        {isOnline && (
          <li>
            Whoever has an account in Studio keeps it, until an owner of the website removes it
            there.
          </li>
        )}
      </ul>
      <form
        className="mt-8 max-w-xl"
        onSubmit={(event) => {
          event.preventDefault();
          const { organization, keep } = typedIn(event.currentTarget);
          run(() =>
            confirm({
              data: {
                name,
                until,
                organizationId: organization ?? null,
                keepsGiver: keep !== undefined,
              },
            }),
          );
        }}
      >
        {homes.length > 1 ? (
          <div className="mb-6 max-w-md">
            <label htmlFor="organization" className="block font-semibold">
              Into which organization?
            </label>
            <select id="organization" name="organization" className="input mt-1.5">
              {homes.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </div>
        ) : (
          home && <input type="hidden" name="organization" value={home.id} />
        )}
        <div className="flex gap-3">
          <input
            type="checkbox"
            id="keep"
            name="keep"
            className="accent-accent mt-1 size-5 shrink-0"
          />
          <label htmlFor="keep">
            Keep <span className="break-all">{by}</span> as a developer of this project. They can
            then deploy it, and so read all of its data. Tick this if they still look after the
            website for you.
          </label>
        </div>
        <Problem>{problem}</Problem>
        <div className="mt-7 flex flex-wrap items-center gap-6">
          <Action isBusy={isBusy}>Take over {name}</Action>
          <Link to="/projects" className="link">
            Not now
          </Link>
        </div>
      </form>
    </>
  );
}

function Secrets({ secrets }: Pick<Offered, "secrets">) {
  if (secrets === null)
    return (
      <li>Its secrets stay, such as keys for payments. Whoever set them may still know them.</li>
    );
  const { names, companies } = secrets;
  if (!names.length) return null;
  return (
    <li>
      These secrets stay:{" "}
      <span className="font-mono text-[0.95em] break-words">{names.join(", ")}</span>. Whoever set
      them may still know them.
      {companies.length > 0 && (
        <>
          {" "}
          <strong>
            Payments go to the account at {listed.format(companies)} that these keys belong to,
            until you change them.
          </strong>
        </>
      )}
    </li>
  );
}
