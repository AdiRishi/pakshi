import { createFileRoute } from "@tanstack/react-router";

import { answerCall } from "../api";

export const Route = createFileRoute("/api/$")({
  server: { handlers: { ANY: ({ request }) => answerCall(request) } },
});
