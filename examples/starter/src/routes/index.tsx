import { createFileRoute } from "@tanstack/react-router";

import { openHome } from "../pages";

export const Route = createFileRoute("/")({
  loader: () => openHome(),
  component: Home,
});

function Home() {
  const { headline } = Route.useLoaderData();
  return (
    <main>
      <h1>{headline}</h1>
    </main>
  );
}
