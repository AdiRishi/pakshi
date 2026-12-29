import { createFileRoute, Link } from "@tanstack/react-router";

import { Entrance } from "../components/Entrance";

export const Route = createFileRoute("/thank-you")({
  head: () => ({ meta: [{ title: "Thank you | Asha’s Music Room" }] }),
  component: () => (
    <main>
      <Entrance title="See you in the hall!" picture="class">
        <p>
          Your tickets come by email as soon as the payment has arrived, one for each name. Some
          banks need a little longer.
        </p>
        <p>
          <Link to="/">Back to the music room</Link>
        </p>
      </Entrance>
    </main>
  ),
});
