import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";

import { cancelMembership, openAccount } from "../buying";

export const Route = createFileRoute("/account")({
  loader: () => openAccount(),
  component: AccountPage,
});

function AccountPage() {
  const { name, membership } = Route.useLoaderData();
  const router = useRouter();
  const cancel = useServerFn(cancelMembership);
  if (!membership) return <p>Hello {name}. You aren’t a member yet.</p>;
  const until = membership.paidUntil.toLocaleDateString("en-IN", { dateStyle: "long" });
  return (
    <main>
      <h1>Hello {name}</h1>
      {membership.lastPaymentFailed && (
        <p>
          Your last payment failed. <a href={membership.manageUrl}>Change your card</a>
        </p>
      )}
      {membership.renewal === "off" ? (
        <p>Your membership ends on {until}.</p>
      ) : (
        <>
          <p>Your membership renews on {until}.</p>
          <form action={() => cancel().then(() => router.invalidate())}>
            <button>Cancel</button>
          </form>
        </>
      )}
    </main>
  );
}
