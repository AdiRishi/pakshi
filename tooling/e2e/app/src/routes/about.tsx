import { createFileRoute } from "@tanstack/react-router";

/** A page that knows nothing of Pakshi. */
export const Route = createFileRoute("/about")({ component: () => <h1>Our studio</h1> });
