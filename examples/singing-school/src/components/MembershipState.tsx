import type { openMembership } from "../pages";

type Membership = NonNullable<Awaited<ReturnType<typeof openMembership>>["membership"]>;

export function MembershipState({ membership: { plan } }: { membership: Membership }) {
  if (!plan) return <p>Your membership is a gift from me. Sing!</p>;
  const { every, price, paidUntil, renewal, lastPaymentFailed, manageUrl } = plan;
  const held = renewal === "held";
  const stopped = renewal === "off";
  return (
    <>
      <p>
        You are a member, and paid until {paidUntil}.{" "}
        {held
          ? "Automatic renewal is on hold until you approve it again."
          : stopped
            ? "After that the door closes, softly."
            : `After that it goes on for ${price} a ${every}.`}
      </p>
      {!held && lastPaymentFailed && (
        <p role="alert" className="mt-2 font-semibold">
          Your last payment didn’t arrive. Please check your card.
        </p>
      )}
      <p className="mt-2">
        <a href={manageUrl}>
          {held ? "Review renewal" : stopped ? "Stay after all" : "Stop, or change the card"}
        </a>
      </p>
    </>
  );
}
