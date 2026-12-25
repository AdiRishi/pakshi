import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/thank-you")({
  component: () => <h1>Thank you. We emailed you a receipt.</h1>,
});
