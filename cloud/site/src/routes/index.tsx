import { createFileRoute, redirect } from "@tanstack/react-router";

/** Whoever isn't signed in goes on from there to the sign-in page. */
export const Route = createFileRoute("/")({
  loader: () => {
    throw redirect({ to: "/sites" });
  },
});
