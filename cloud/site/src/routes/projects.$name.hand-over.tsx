import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import { Action, Code, Command, Field, Problem, Quiet, typedIn, useChange } from "../components";
import { offer, takeBack } from "../projects/transfer-pages";

export const Route = createFileRoute("/projects/$name/hand-over")({
  head: ({ params }) => ({ meta: [{ title: `Hand over ${params.name} | Pakshi Cloud` }] }),
  component: HandOver,
});

const project = getRouteApi("/projects/$name");

function HandOver() {
  const { name } = Route.useParams();
  const { isAdmin, offer: open } = project.useLoaderData();
  return (
    <section className="mt-8 max-w-xl">
      <h2>Hand over {name}</h2>
      {!isAdmin ? (
        <p className="mt-4">Only an admin can hand it over.</p>
      ) : open ? (
        <Offered {...open} />
      ) : (
        <Offer />
      )}
    </section>
  );
}

function Offer() {
  const { name } = Route.useParams();
  const send = useServerFn(offer);
  const { change, isBusy, problem } = useChange();
  return (
    <>
      <p className="mt-2">
        Somebody else gets the project, such as the owner of the website. They get a link by email,
        sign in and confirm it. Then:
      </p>
      <ul className="mt-4 list-disc space-y-2 pl-5">
        <li>They are its admin, and it counts as one of their projects.</li>
        <li>The website stays as it is, with its data, its domains and its Studio.</li>
        <li>
          You and everybody else who works on it can’t open or deploy it any more. They can keep you
          as a developer. Its deploy keys end.
        </li>
        <li>
          Its secrets stay, and nobody can read them. If one belongs to an account of yours, tell
          them to replace it.
        </li>
        <li>They get the source of the website, with everything in it.</li>
        <li>
          A backup that somebody has made stays where it is, and has all of the data. Agree with
          them whether you delete yours.
        </li>
      </ul>
      <form
        className="mt-8 max-w-md"
        onSubmit={(event) => {
          event.preventDefault();
          const { email = "" } = typedIn(event.currentTarget);
          change(() => send({ data: { name, email } }));
        }}
      >
        <Field
          id="email"
          label="Their email address"
          type="email"
          help="Only whoever signs in with this address can take the project."
        />
        <Problem>{problem}</Problem>
        <div className="mt-5">
          <Action isBusy={isBusy}>Send the offer</Action>
        </div>
      </form>
      <p className="text-muted mt-6">
        In a terminal, <Code>npx pakshi transfer</Code> with the address does the same.
      </p>
    </>
  );
}

function Offered({
  to,
  until,
  url,
}: {
  readonly to: string;
  readonly until: string;
  readonly url: string;
}) {
  const { name } = Route.useParams();
  const end = useServerFn(takeBack);
  const { change, isBusy, problem } = useChange();
  return (
    <>
      <p className="mt-4">
        <strong className="break-all">{to}</strong> can take it over until {until}. They have an
        email with this link, which works for nobody else:
      </p>
      <div className="mt-4">
        <Command>{url}</Command>
      </div>
      <p className="mt-4">Until they confirm it, nothing changes.</p>
      <Quiet disabled={isBusy} onClick={() => change(() => end({ data: { name } }))}>
        Take the offer back
      </Quiet>
      <Problem>{problem}</Problem>
    </>
  );
}
