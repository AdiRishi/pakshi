import type { ProjectDomain } from "@repo/cloud-contract";
import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import {
  Action,
  Code,
  Field,
  Problem,
  Quiet,
  State,
  Sure,
  typedIn,
  useChange,
} from "../components";
import { connect, disconnect, openDomains } from "../settings-pages";

export const Route = createFileRoute("/projects/$name/domains")({
  loader: ({ params }) => openDomains({ data: params }),
  head: ({ params }) => ({ meta: [{ title: `Domains of ${params.name} | Pakshi Cloud` }] }),
  component: Domains,
});

const project = getRouteApi("/projects/$name");

const states = {
  unproven: { tone: "new", words: "Waits for the TXT record" },
  waiting: { tone: "working", words: "Waits for the CNAME record and the certificate" },
  ready: { tone: "online", words: "Shows the site" },
} as const;

function Domains() {
  const { address, main, domains } = Route.useLoaderData();
  const { isAdmin } = project.useLoaderData();
  return (
    <section className="mt-8">
      <h2>Domains</h2>
      <p className="text-muted mt-1">
        Every project has the first address. Emails and payments lead to the main one.
      </p>
      <ul className="border-line divide-line mt-4 divide-y border-y">
        <li className="py-4">
          <a href={address} className="link font-semibold break-all">
            {new URL(address).host}
          </a>
          {main === address && <Main />}
        </li>
        {domains.map((domain) => (
          <Domain key={domain.hostname} domain={domain} isAdmin={isAdmin} />
        ))}
      </ul>
      {isAdmin ? (
        <NewDomain />
      ) : (
        <p className="text-muted mt-4">Only an admin can add and remove domains.</p>
      )}
    </section>
  );
}

const Main = () => <span className="text-muted ml-3">Main address</span>;

function Domain({
  domain: { hostname, main, state, problem: found, records },
  isAdmin,
}: {
  readonly domain: ProjectDomain;
  readonly isAdmin: boolean;
}) {
  const { name } = Route.useParams();
  const add = useServerFn(connect);
  const remove = useServerFn(disconnect);
  const { change, isBusy, problem } = useChange();
  const { tone, words } = states[state];
  const look = (main: boolean) => change(() => add({ data: { name, hostname, main } }));
  return (
    <li className="py-4">
      <p>
        <a href={`https://${hostname}`} className="link font-semibold break-all">
          {hostname}
        </a>
        {main && <Main />}
      </p>
      <p className="mt-1">
        <State tone={tone}>{words}</State>
      </p>
      {state !== "ready" && (
        <>
          <p className="mt-3">Set these two records where the domain is managed:</p>
          <dl className="mt-2 space-y-3">
            {records.map(({ type, name, value }) => (
              <div key={type} className="bg-wash rounded-lg px-4 py-3">
                <dt className="font-semibold">
                  {type} <Code>{name}</Code>
                </dt>
                <dd className="mt-0.5 break-all">
                  <Code>{value}</Code>
                </dd>
              </div>
            ))}
          </dl>
          {found !== null && <p className="text-muted mt-3">Cloudflare says: {found}</p>}
        </>
      )}
      {isAdmin && (
        <div className="mt-1 flex flex-wrap items-start gap-x-6">
          {state !== "ready" && (
            <Quiet disabled={isBusy} onClick={() => look(false)}>
              {isBusy ? "Looking ..." : "I have set them, look again"}
            </Quiet>
          )}
          {state === "ready" && !main && (
            <Quiet disabled={isBusy} onClick={() => look(true)}>
              Make it the main address
            </Quiet>
          )}
          <Sure
            label="Remove"
            yes={`Remove ${hostname}`}
            isBusy={isBusy}
            onYes={() => change(() => remove({ data: { name, hostname } }))}
          >
            Visitors don’t find the site there any more. That can take a minute.
          </Sure>
        </div>
      )}
      <Problem>{problem}</Problem>
    </li>
  );
}

function NewDomain() {
  const { name } = Route.useParams();
  const add = useServerFn(connect);
  const { change, isBusy, problem } = useChange();
  return (
    <form
      className="mt-10 max-w-md"
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const { hostname = "" } = typedIn(form);
        change(async () => {
          const refusal = await add({ data: { name, hostname, main: false } });
          if (refusal === undefined) form.reset();
          return refusal;
        });
      }}
    >
      <Field
        id="hostname"
        label="Add a domain of your own"
        placeholder="www.example.com"
        inputMode="url"
        help="You then see the records to set. A name without www needs a DNS provider that can point it at another name, which is called ALIAS, ANAME or CNAME flattening."
      />
      <Problem>{problem}</Problem>
      <div className="mt-5">
        <Action isBusy={isBusy}>Add the domain</Action>
      </div>
      <p className="text-muted mt-4">
        In a terminal: <Code>npx pakshi domain add www.example.com</Code>
      </p>
    </form>
  );
}
