import { createFileRoute } from "@tanstack/react-router";

import { openHome } from "../pages";

export const Route = createFileRoute("/")({
  loader: () => openHome(),
  component: Home,
});

function Home() {
  const { headline } = Route.useLoaderData();
  return (
    <main
      style={{
        maxWidth: "42ch",
        padding: "18vh 7vw 3rem",
        font: "clamp(1.125rem, 0.75rem + 2vw, 2.5rem) / 1.1 system-ui, sans-serif",
        letterSpacing: "-0.04em",
        overflowWrap: "anywhere",
        textWrap: "balance",
      }}
    >
      <h1>{headline}</h1>
    </main>
  );
}
