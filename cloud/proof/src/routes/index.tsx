import { createFileRoute } from "@tanstack/react-router";

import { openHome } from "../queries";

export const Route = createFileRoute("/")({
  loader: () => openHome(),
  component: Home,
});

function Home() {
  const { bookings } = Route.useLoaderData();
  return <h1>{`Edition ${__EDITION__} with ${bookings} bookings`}</h1>;
}
