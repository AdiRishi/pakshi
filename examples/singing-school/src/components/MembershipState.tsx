import type { openMembership } from "../pages";

type Membership = NonNullable<Awaited<ReturnType<typeof openMembership>>["membership"]>;
type Plan = NonNullable<Membership["plan"]>;

function whatFollows({ renewal, price, every }: Plan) {
  switch (renewal) {
    case "held":
      return "Automatic renewal is on hold until you approve it again.";
    case "off":
    case "stopping":
      return "After that the door closes, softly.";
    case "by_link":
      return `Then I send you a link to pay ${price} for the next ${every}.`;
    default:
      return `After that it goes on for ${price} a ${every}.`;
  }
}

function whatToDo({ renewal }: Plan) {
  switch (renewal) {
    case "held":
      return "Review renewal";
    case "off":
      return "Stay after all";
    case "stopping":
      return "See your membership";
    case "automatic":
      return "Stop, or change how you pay";
    default:
      return "See your membership, or stop it";
  }
}

export function MembershipState({ membership: { plan } }: { membership: Membership }) {
  if (!plan) return <p>Your membership is a gift from me. Sing!</p>;
  const { paidUntil, renewal, lastPaymentFailed, manageUrl } = plan;
  return (
    <>
      <p>
        You are a member, and paid until {paidUntil}. {whatFollows(plan)}
      </p>
      {renewal !== "held" && lastPaymentFailed && (
        <p role="alert" className="mt-2 font-semibold">
          Your last payment didn’t arrive. Your membership page says what happens next.
        </p>
      )}
      <p className="mt-2">
        <a href={manageUrl}>{whatToDo(plan)}</a>
      </p>
    </>
  );
}
