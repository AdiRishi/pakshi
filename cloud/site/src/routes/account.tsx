import { createFileRoute } from "@tanstack/react-router";
import { Account, useAction } from "pakshi/react";

import { Problem, Quiet, whyNot } from "../components";
import { disconnectComputer, openAccount } from "../pages";

export const Route = createFileRoute("/account")({
  loader: () => openAccount(),
  head: () => ({ meta: [{ title: "Account | Pakshi Cloud" }] }),
  component: AccountPage,
});

function AccountPage() {
  const { computers, loginDays, isAdministrator } = Route.useLoaderData();
  const { run: disconnect, pending, refused } = useAction(disconnectComputer);
  return (
    <main className="page py-8 sm:py-12">
      <h1>Account</h1>
      <section className="mt-8 max-w-xl">
        <h2>Computers that can deploy</h2>
        {computers.length ? (
          <ul className="border-line divide-line mt-4 divide-y border-y">
            {computers.map(({ id, computer, used }) => (
              <li key={id} className="flex items-center justify-between gap-4 py-3">
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{computer}</span>
                  <span className="text-muted block">Last used {used}</span>
                </span>
                <Quiet isDanger disabled={pending} onClick={() => disconnect({ id })}>
                  Disconnect
                </Quiet>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted mt-2">
            None. <code className="font-mono text-[0.95em]">npx pakshi login</code> connects the
            computer that you run it on.
          </p>
        )}
        <Problem>{whyNot(refused)}</Problem>
        <p className="text-muted mt-3">
          A computer that nobody has used for {loginDays} days is disconnected by itself.
        </p>
      </section>
      {isAdministrator && (
        <p className="mt-12 max-w-xl">
          You are an administrator. Before you can delete your account, another one has to end that.
        </p>
      )}
      <div className="mt-12 max-w-xl">
        <Account />
      </div>
    </main>
  );
}
