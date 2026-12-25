import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import { useTask } from "../components";
import { disconnectComputer, openAccount } from "../pages";

export const Route = createFileRoute("/account")({
  loader: () => openAccount(),
  head: () => ({ meta: [{ title: "Account | Pakshi Cloud" }] }),
  component: AccountPage,
});

function AccountPage() {
  const { computers, loginDays } = Route.useLoaderData();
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
                <button
                  className="link text-danger min-h-11 shrink-0"
                  disabled={isBusy}
                  onClick={() =>
                    run(async () => {
                      await disconnect({ data: { id } });
                      await router.invalidate({ sync: true });
                    })
                  }
                >
                  Disconnect
                </button>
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
      <section className="mt-12 max-w-xl">
        <h2>Your details</h2>
        <p className="mt-2">
          <a href="/pakshi/account" className="link">
            Change your name, sign out, or delete your account
          </a>
        </p>
      </section>
    </main>
  );
}
