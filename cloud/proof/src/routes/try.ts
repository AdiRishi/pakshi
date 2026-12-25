import { createFileRoute } from "@tanstack/react-router";

import { twoSteps } from "../handlers/work";
import { site } from "../site";

/** What the proof asks for. The installation is gone some minutes later. */
export const Route = createFileRoute("/try")({
  server: {
    handlers: {
      async GET() {
        const names: string[] = [];
        for await (const { name } of site.data.bookings.all()) names.push(name);
        return Response.json(names);
      },
      async POST({ request }) {
        const url = new URL(request.url);
        const name = url.searchParams.get("name") ?? "";
        switch (url.searchParams.get("do")) {
          case "book":
            await site.data.bookings.create({ name });
            break;
          case "workflow":
            await twoSteps.start({ name }, { id: name });
            break;
          case "email":
            await site.email.send({
              to: "delivered@resend.dev",
              subject: `Proof ${name}`,
              text: "Pakshi Cloud sends this from the platform's address.",
            });
            break;
        }
        return new Response(null, { status: 204 });
      },
    },
  },
});
