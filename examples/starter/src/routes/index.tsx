import { createFileRoute } from "@tanstack/react-router";

import { openHome } from "../pages";

export const Route = createFileRoute("/")({ loader: () => openHome(), component: Home });

function Home() {
  const { today, url } = Route.useLoaderData();
  return (
    <h1>
      Version two: {today} {url}
    </h1>
  );
}
