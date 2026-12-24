import { fileTypes } from "@pakshi/forms";
import start from "@tanstack/react-start/server-entry";
import { WorkerEntrypoint } from "cloudflare:workers";
import type { Client } from "pakshi";
import {
  createClient,
  issueGuest,
  runSiteCall,
  serveFile,
  type AssetsBinding,
  type RuntimeBinding,
  type SiteCall,
} from "pakshi/server";
import { z } from "zod";

import config from "../pakshi.config";
import { recording } from "./audio.server";
import { bookingRequest } from "./bookings.server";
import { photoPath } from "./photo";
import { previewDraft } from "./preview";

declare module "@tanstack/react-start" {
  interface Register {
    server: {
      requestContext: {
        site: Client<typeof config>;
        /** Reads what the visitor started before they signed in. */
        guestSite: Client<typeof config>;
      };
    };
  }
}

interface Bindings {
  PAKSHI_BUILD_ID?: string;
  PAKSHI_RELEASE?: string;
  ASSETS: AssetsBinding;
  PAKSHI: RuntimeBinding & { fetch(url: string): Promise<Response> };
}

// A guest follows an order from the browser that placed it, long after they close it.
const guestLifetime = 365 * 24 * 60 * 60;

const photoAddress = z.tuple([z.uuidv4(), z.enum(["small", "large"])]);

const decimal = z
  .string()
  .regex(/^[1-9]\d*$/u)
  .transform(Number)
  .pipe(z.int());
const encoded = z
  .string()
  .min(1)
  .transform((value, context) => {
    try {
      return decodeURIComponent(value);
    } catch {
      context.addIssue({ code: "custom", message: "Invalid URL encoding." });
      return z.NEVER;
    }
  });
const upload = z.object({
  revision: decimal,
  size: decimal,
  question: encoded,
  filename: encoded,
  type: z.enum(fileTypes),
});

const enquiry = z.object({
  revision: z.int().positive(),
  idempotencyKey: z.string().min(1),
  locale: z.string().min(1).optional(),
  answers: z
    .object({ email: z.string(), places: z.number() })
    .catchall(z.union([z.string(), z.number(), z.boolean(), z.array(z.string())])),
});

export default class WeekendWalks extends WorkerEntrypoint<Bindings> {
  /** The Runtime calls this privately for the jobs, discounts and actions in pakshi.config.ts. */
  pakshi(call: SiteCall) {
    return runSiteCall(config, this.env, call);
  }

  override async fetch(request: Request) {
    const env = this.env;
    const url = new URL(request.url);
    if (url.pathname === "/api/ready" && request.method === "GET") {
      const ready = await env.PAKSHI.fetch("https://runtime/ready");
      if (!ready.ok || !env.PAKSHI_BUILD_ID) return ready;
      return new Response(env.PAKSHI_BUILD_ID + ":" + (await ready.text()), {
        headers: { "Cache-Control": "no-store" },
      });
    }

    const file = await serveFile(request, env.ASSETS);
    if (file) return file;

    if (url.pathname === "/__pakshi/preview") {
      return previewDraft(request, createClient(config, env).content);
    }

    if (url.pathname.startsWith(photoPath)) {
      if (request.method !== "GET") {
        return new Response(null, { status: 405, headers: { Allow: "GET" } });
      }
      const address = photoAddress.safeParse(url.pathname.slice(photoPath.length).split("/"));
      if (!address.success) return new Response(null, { status: 404 });
      return createClient(config, env).media.read(...address.data, request);
    }

    // Local sites share a hostname, and browser cookies ignore ports.
    const cookie = `__Host-pakshi-guest${url.port ? "-" + url.port : ""}`;
    const guest = request.headers
      .get("Cookie")
      ?.split(/;\s*/u)
      .find((entry) => entry.startsWith(cookie + "="))
      ?.slice(cookie.length + 1);
    const address = request.headers.get("CF-Connecting-IP") ?? undefined;
    const site = createClient(config, env, {
      guest,
      address,
      cookie: request.headers.get("Cookie") ?? undefined,
    });
    if (url.pathname.startsWith("/api/audio/")) return recording(request, site.access);
    if (url.pathname === "/api/bookings") return bookingRequest(request, site);
    if (url.pathname.startsWith("/__pakshi/auth/")) return site.auth.handle(request);
    if (!["/api/guest", "/api/group-enquiry", "/api/group-enquiry/upload"].includes(url.pathname)) {
      return start.fetch(request, {
        context: { site, guestSite: createClient(config, env, { guest }) },
      });
    }
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) return new Response(null, { status: 403 });

    const headers = new Headers({ "Cache-Control": "no-store" });
    if (url.pathname === "/api/guest") {
      const credential = await issueGuest(env.PAKSHI, guest);
      headers.set(
        "Set-Cookie",
        `${cookie}=${credential}; Path=/; Max-Age=${guestLifetime}; Secure; HttpOnly; SameSite=Strict`,
      );
      return new Response(null, { status: 204, headers });
    }
    if (url.pathname === "/api/group-enquiry/upload") {
      const input = upload.safeParse({
        revision: request.headers.get("X-Pakshi-Revision"),
        size: request.headers.get("X-Pakshi-Size"),
        question: request.headers.get("X-Pakshi-Question"),
        filename: request.headers.get("X-Pakshi-Filename"),
        type: request.headers.get("Content-Type"),
      });
      if (!input.success)
        return Response.json({ status: "invalid", errors: { form: "file" } }, { headers });
      const result = await site.forms.upload("group-enquiry", input.data, request);
      return Response.json(result, { headers });
    }
    if (request.headers.get("Content-Type")?.split(";")[0] !== "application/json") {
      return new Response(null, { status: 415 });
    }
    const input = enquiry.safeParse(await request.json().catch(() => null));
    if (!input.success) return new Response(null, { status: 400 });

    const result = await site.forms.submit("group-enquiry", input.data);
    return Response.json(result, { headers });
  }
}
