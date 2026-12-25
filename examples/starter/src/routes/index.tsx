import { createFileRoute } from "@tanstack/react-router";
import { seoHead } from "pakshi/react";

import { openHome } from "../pages";

export const Route = createFileRoute("/")({
  loader: () => openHome(),
  head: ({ loaderData }) => seoHead(loaderData?.seo),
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
