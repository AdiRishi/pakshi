import { createFileRoute } from "@tanstack/react-router";

import { answerCall } from "../command/api";

export const Route = createFileRoute("/api/$")({
  server: { handlers: { ANY: ({ request }) => answerCall(request) } },
});
