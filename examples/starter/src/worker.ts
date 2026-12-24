import start from "@tanstack/react-start/server-entry";
import { WorkerEntrypoint } from "cloudflare:workers";
import type { Client } from "pakshi";
import {
  createClient,
  runSiteCall,
  serveFile,
  type AssetsBinding,
  type RuntimeBinding,
  type SiteCall,
} from "pakshi/server";

import config from "../pakshi.config";
import { recogniseBrowser } from "./guest";
import { previewDraft } from "./preview";

declare module "@tanstack/react-start" {
  interface Register {
    server: { requestContext: { site: Client<typeof config>; remember: () => Promise<void> } };
  }
}

interface Bindings {
  PAKSHI_BUILD_ID?: string;
  PAKSHI_RELEASE?: string;
  ASSETS: AssetsBinding;
  PAKSHI: RuntimeBinding & { fetch(url: string): Promise<Response> };
}

export default class Site extends WorkerEntrypoint<Bindings> {
  /** Pakshi calls this privately for the jobs and staff actions in pakshi.config.ts. */
  pakshi(call: SiteCall) {
    return runSiteCall(config, this.env, call);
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

    const file = await serveFile(request, this.env.ASSETS);
    if (file) return file;

    const { guest, remember } = recogniseBrowser(request, PAKSHI);
    const site = createClient(config, this.env, {
      guest,
      address: request.headers.get("CF-Connecting-IP") ?? undefined,
    });
    if (pathname === "/__pakshi/preview") return previewDraft(request, site.content);
    return start.fetch(request, { context: { site, remember } });
  }
}
