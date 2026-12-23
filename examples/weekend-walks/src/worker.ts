import start from "@tanstack/react-start/server-entry";
import type { Client } from "pakshi";
import { createClient, type RuntimeBinding } from "pakshi/server";
import { z } from "zod";

import config from "../pakshi.config";
import { photoPath } from "./photo";
import { previewDraft } from "./preview";

declare module "@tanstack/react-start" {
  interface Register {
    server: { requestContext: { site: Client<typeof config> } };
  }
}

interface Bindings {
  PAKSHI_BUILD_ID?: string;
  PAKSHI: RuntimeBinding<typeof config> & { fetch(url: string): Promise<Response> };
}

const photoAddress = z.tuple([z.uuidv4(), z.enum(["small", "large"])]);

const enquiry = z.object({
  revision: z.int().positive(),
  idempotencyKey: z.string().min(1),
  locale: z.string().min(1).optional(),
  answers: z
    .object({ email: z.string(), places: z.number() })
    .catchall(z.union([z.string(), z.number(), z.boolean(), z.array(z.string())])),
});

export default {
  async fetch(request: Request, env: Bindings) {
    const url = new URL(request.url);
    if (url.pathname === "/api/ready" && request.method === "GET") {
      const ready = await env.PAKSHI.fetch("https://runtime/ready");
      if (!ready.ok || !env.PAKSHI_BUILD_ID) return ready;
      return new Response(env.PAKSHI_BUILD_ID + ":" + (await ready.text()), {
        headers: { "Cache-Control": "no-store" },
      });
    }

    if (url.pathname === "/__pakshi/preview") {
      return previewDraft(request, createClient(config, env.PAKSHI).content);
    }

    if (url.pathname.startsWith(photoPath)) {
      if (request.method !== "GET") {
        return new Response(null, { status: 405, headers: { Allow: "GET" } });
      }
      const address = photoAddress.safeParse(url.pathname.slice(photoPath.length).split("/"));
      if (!address.success) return new Response(null, { status: 404 });
      return createClient(config, env.PAKSHI).media.read(...address.data);
    }

    // Local sites share a hostname, and browser cookies ignore ports.
    const cookie = `__Host-pakshi-guest${url.port ? "-" + url.port : ""}`;
    const guest = request.headers
      .get("Cookie")
      ?.split(/;\s*/u)
      .find((entry) => entry.startsWith(cookie + "="))
      ?.slice(cookie.length + 1);
    const site = createClient(config, env.PAKSHI, {
      guest,
      cookie: request.headers.get("Cookie") ?? undefined,
    });
    if (url.pathname.startsWith("/__pakshi/auth/")) return site.auth.handle(request);
    if (url.pathname !== "/api/guest" && url.pathname !== "/api/group-enquiry") {
      return start.fetch(request, { context: { site } });
    }
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) return new Response(null, { status: 403 });

    const headers = new Headers({ "Cache-Control": "no-store" });
    if (url.pathname === "/api/guest") {
      const credential = await env.PAKSHI.guest(guest);
      headers.set(
        "Set-Cookie",
        `${cookie}=${credential}; Path=/; Secure; HttpOnly; SameSite=Strict`,
      );
      return new Response(null, { status: 204, headers });
    }
    if (request.headers.get("Content-Type")?.split(";")[0] !== "application/json") {
      return new Response(null, { status: 415 });
    }
    const input = enquiry.safeParse(await request.json().catch(() => null));
    if (!input.success) return new Response(null, { status: 400 });

    const result = await site.forms.submit("group-enquiry", input.data);
    return Response.json(result, { headers });
  },
};
