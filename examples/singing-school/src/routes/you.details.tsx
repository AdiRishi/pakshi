import { createFileRoute, Link } from "@tanstack/react-router";

import { Account } from "../blocks/account";
import { openAccount } from "../blocks/account-actions";

export const Route = createFileRoute("/you/details")({
  loader: () => openAccount(),
  head: () => ({ meta: [{ title: "Your details | Asha’s Music Room" }] }),
  component: () => (
    <main className="page py-12">
      <p>
        <Link to="/you">Back to your room</Link>
      </p>
      <h1 className="mt-3 mb-8">Your details</h1>
      <Account account={Route.useLoaderData()} />
    </main>
  ),
});
