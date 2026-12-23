import start from "@tanstack/react-start/server-entry";
import { WorkerEntrypoint } from "cloudflare:workers";
import type { Client } from "pakshi";
import { createClient, type RuntimeBinding, type StaffInvocation } from "pakshi/server";

import config from "../pakshi.config";
import { previewDraft } from "./preview";
import { manageRepairs } from "./repairs.server";

declare module "@tanstack/react-start" {
  interface Register {
    server: { requestContext: { site: Client<typeof config> } };
  }
}

interface Bindings {
  PAKSHI_BUILD_ID?: string;
  PAKSHI: RuntimeBinding<typeof config> & { fetch(url: string): Promise<Response> };
}

export default class Site extends WorkerEntrypoint<Bindings> {
  async staffAction(input: StaffInvocation) {
    return manageRepairs(input, createClient(config, this.env.PAKSHI).content.services);
  }

  override async fetch(request: Request) {
    const { PAKSHI, PAKSHI_BUILD_ID } = this.env;
    const { pathname } = new URL(request.url);
    if (pathname === "/api/ready" && request.method === "GET") {
      const ready = await PAKSHI.fetch("https://runtime/ready");
      if (!ready.ok || !PAKSHI_BUILD_ID) return ready;
      return new Response(PAKSHI_BUILD_ID + ":" + (await ready.text()), {
        headers: { "Cache-Control": "no-store" },
      });
    }

    const site = createClient(config, PAKSHI, {
      cookie: request.headers.get("Cookie") ?? undefined,
    });
    if (pathname === "/__pakshi/preview") return previewDraft(request, site.content);
    if (pathname.startsWith("/__pakshi/auth/")) return site.auth.handle(request);
    return start.fetch(request, { context: { site } });
  }
}
