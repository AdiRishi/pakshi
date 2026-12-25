import { createFileRoute } from "@tanstack/react-router";

import { openHome } from "../pages";

export const Route = createFileRoute("/")({ loader: () => openHome(), component: Home });

function Home() {
  const { today, address } = Route.useLoaderData();
  return (
    <main>
      <h1>Your new site</h1>
      <p>
        It is {today} at {address}
      </p>
    </main>
  );
}
