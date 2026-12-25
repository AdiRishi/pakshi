import { createFileRoute } from "@tanstack/react-router";

import { openHome } from "../pages";

export const Route = createFileRoute("/")({ loader: () => openHome(), component: Home });

function Home() {
  const { today, url } = Route.useLoaderData();
  return (
    <h1>
      {today} {url}
    </h1>
  );
}
