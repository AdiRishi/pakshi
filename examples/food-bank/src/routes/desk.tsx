import { createFileRoute } from "@tanstack/react-router";

import { DeskFrame } from "../components/desk-frame";
import { openDesk } from "../functions/partners";

export const Route = createFileRoute("/desk")({ loader: () => openDesk(), component: Desk });

function Desk() {
  const { phone } = Route.useLoaderData();
  return (
    <DeskFrame title="Tamar Valley Food Bank">
      <h1 className="text-5xl">There is nothing here for you yet</h1>
      <p className="mt-4">
        You are signed in, but you can’t open the warehouse or send families. Call us on {phone},
        and we change that.
      </p>
    </DeskFrame>
  );
}
