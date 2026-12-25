import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Account } from "pakshi/react";

import { Quiet, useTask } from "../components";
import { disconnectComputer, openAccount } from "../pages";

export const Route = createFileRoute("/account")({
  loader: () => openAccount(),
  head: () => ({ meta: [{ title: "Account | Pakshi Cloud" }] }),
  component: AccountPage,
});

const steps = {
  "delete projects":
    "still has projects. Delete them first. Your account can go once their data is gone, a week later.",
  "name an admin": "has other people in it. Make one of them an admin, and then leave it.",
  leave: "has other people in it. Leave it first, and another admin goes on with it.",
};

function AccountPage() {
  const { computers, loginDays, kept } = Route.useLoaderData();
  const router = useRouter();
  const disconnect = useServerFn(disconnectComputer);
  const { run, isBusy, problem } = useTask();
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
                <Quiet
                  isDanger
                  disabled={isBusy}
                  onClick={() =>
                    run(async () => {
                      await disconnect({ data: { id } });
                      await router.invalidate({ sync: true });
                    })
                  }
                >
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
        {problem && (
          <p role="alert" className="text-danger mt-3">
            {problem}
          </p>
        )}
        <p className="text-muted mt-3">
          A computer that nobody has used for {loginDays} days is disconnected by itself.
        </p>
      </section>
      {kept.length > 0 && (
        <section className="mt-12 max-w-xl">
          <h2>Before you delete your account</h2>
          <ul className="mt-2 space-y-2">
            {kept.map(({ id, name, first }) => (
              <li key={id}>
                <Link
                  to={first === "delete projects" ? "/projects" : "/organizations/$id"}
                  params={{ id }}
                  className="link font-semibold break-words"
                >
                  {name}
                </Link>{" "}
                {steps[first]}
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="mt-12 max-w-xl">
        <Account />
      </div>
    </main>
  );
}
