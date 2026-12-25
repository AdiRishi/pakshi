import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/thank-you")({
  head: () => ({ meta: [{ title: "Thank you | Asha’s Music Room" }] }),
  component: () => (
    <main className="page py-16">
      <h1>See you in the hall!</h1>
      <p className="mt-5 text-xl">
        Your tickets come by email as soon as the payment has arrived, one for each name. Some banks
        need a little longer.
      </p>
      <p className="mt-4">
        <Link to="/">Back to the music room</Link>
      </p>
    </main>
  ),
});
