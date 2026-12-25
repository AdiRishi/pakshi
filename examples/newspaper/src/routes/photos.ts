import { createFileRoute } from "@tanstack/react-router";
import { setCookie } from "@tanstack/react-start/server";

export const Route = createFileRoute("/photos")({
  server: {
    handlers: {
      async POST({ request }) {
        const { origin } = new URL(request.url);
        const photos = (await request.formData()).get("photos") === "off" ? "off" : "on";
        setCookie("photos", photos, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
        const from = URL.parse(request.headers.get("Referer") ?? "");
        const back = from?.origin === origin ? from.pathname + from.search : "/";
        return new Response(null, { status: 303, headers: { Location: back } });
      },
    },
  },
});
