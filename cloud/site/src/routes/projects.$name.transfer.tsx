import { createFileRoute, getRouteApi } from "@tanstack/react-router";
import { ActionForm, useAction } from "pakshi/react";

import { Action, Command, Problem, Quiet, whyNot } from "../components";
import { takeBack, transfer } from "../projects/transfer-pages";

export const Route = createFileRoute("/projects/$name/transfer")({
  head: ({ params }) => ({ meta: [{ title: `Move ${params.name} | Pakshi Cloud` }] }),
  component: Transfer,
});

const project = getRouteApi("/projects/$name");

function Transfer() {
  const { name } = Route.useParams();
  const { isLead, offer, otherTeams } = project.useLoaderData();
  return (
    <section className="mt-8 max-w-xl">
      <h2>Move {name} to another team</h2>
      {!isLead ? (
        <p className="mt-4">Only a lead of the team can move it.</p>
      ) : offer ? (
        <Offered {...offer} />
      ) : (
        <>
          <p className="mt-2">
            The website stays as it is, with its data, its domains, its secrets and its Studio. Its
            deploy keys and its preview end, and only the other team can open and deploy it then.
          </p>
          <ActionForm action={transfer} values={{ name }} className="mt-6 max-w-md">
            {(form) => (
              <>
                <label htmlFor={form.field("team").id} className="block font-semibold">
                  Team
                </label>
                <select {...form.field("team")} className="input mt-1.5">
                  {otherTeams.map((team) => (
                    <option key={team}>{team}</option>
                  ))}
                </select>
                <p className="text-muted mt-1.5">
                  If you don’t lead that team, one of its leads has to accept it first.
                </p>
                <Problem>{form.refused?.message}</Problem>
                <div className="mt-5">
                  <Action isBusy={form.pending}>Move it</Action>
                </div>
              </>
            )}
          </ActionForm>
        </>
      )}
    </section>
  );
}

function Offered({ to, url }: { readonly to: string; readonly url: string }) {
  const { name } = Route.useParams();
  const { run, pending, refused } = useAction(takeBack);
  return (
    <>
      <p className="mt-4">
        A lead of <strong className="break-words">{to}</strong> can take it over here. Until then,
        nothing changes.
      </p>
      <div className="mt-4">
        <Command>{url}</Command>
      </div>
      <Quiet disabled={pending} onClick={() => run({ name })}>
        Keep it
      </Quiet>
      <Problem>{whyNot(refused)}</Problem>
    </>
  );
}
