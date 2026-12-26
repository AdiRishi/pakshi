import { createFileRoute } from "@tanstack/react-router";

import { longWait, twoSteps } from "../handlers/work";
import { site } from "../site";

/** What the proof asks for. The installation is gone some minutes later. */
export const Route = createFileRoute("/try")({
  server: {
    handlers: {
      async GET({ request }) {
        const url = new URL(request.url);
        const name = url.searchParams.get("name") ?? "";
        switch (url.searchParams.get("do")) {
          case "search":
            return Response.json(
              (await site.search.find(name)).map(({ entry: { title } }) => title),
            );
          case "pretend":
            // Another project's Worker, which says that it asks for somebody else.
            return fetch(name, {
              headers: { "X-Real-IP": "203.0.113.9", "CF-Connecting-IP": "203.0.113.9" },
            });
          case "who":
            return Response.json({
              address: request.headers.get("CF-Connecting-IP"),
              country: request.headers.get("CF-IPCountry"),
              hasCf: "cf" in request && request.cf !== undefined,
            });
        }
        const names: string[] = [];
        for await (const { name } of site.system.data.bookings.all()) names.push(name);
        return Response.json(names);
      },
      async POST({ request }) {
        const url = new URL(request.url);
        const name = url.searchParams.get("name") ?? "";
        switch (url.searchParams.get("do")) {
          case "book":
            await site.system.data.bookings.create({ name });
            break;
          case "workflow":
            await twoSteps.start({ name }, { id: name });
            break;
          case "long workflow":
            await longWait.start({ name }, { id: name });
            break;
          case "email":
            await site.system.email.send({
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
