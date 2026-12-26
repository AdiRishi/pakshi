import { createFileRoute } from "@tanstack/react-router";

import { openHome } from "../pages";

export const Route = createFileRoute("/")({
  loader: () => openHome(),
  component: Home,
});

function Home() {
  const { heading, letters } = Route.useLoaderData();
  return (
    <main>
      <h1>{heading}</h1>
      <ul>
        {letters.map((letter) => (
          <li key={letter}>{letter}</li>
        ))}
      </ul>
    </main>
  );
}
