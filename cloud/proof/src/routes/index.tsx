import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";

import { site } from "../site";

const openHome = createServerFn().handler(async () => {
  if (__EDITION__ === "broken") throw new Error("This edition is broken.");
  return { bookings: await site.system.data.bookings.count() };
});

export const Route = createFileRoute("/")({
  loader: () => openHome(),
  component: Home,
});

function Home() {
  const { bookings } = Route.useLoaderData();
  return <h1>{`Edition ${__EDITION__} with ${bookings} bookings`}</h1>;
}
