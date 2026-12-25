import type { AddressInfo } from "node:net";

import type { SiteDefinition } from "@repo/definition";
import type { ViteDevServer } from "vite";

import { startLocalRuntime, type LocalRuntime } from "./runtime.ts";

interface Development {
  readonly runtime: LocalRuntime;
  /** Where Vite serves the site at the moment. */
  readonly site: { origin: string };
  /** The definition that is live, as the site sent it. */
  definition: string;
}

/** Vite makes a new server when its configuration changes, and the Runtime goes on. */
let current: Promise<Development> | undefined;

async function start(worker: string, secret: string): Promise<Development> {
  const site = { origin: "" };
  const runtime = await startLocalRuntime({
    worker,
    secret,
    storage: ".pakshi/data",
    shared: true,
    async site(request) {
      const { pathname, search } = new URL(request.url);
      return fetch(new URL(pathname + search, site.origin), {
        method: request.method,
        headers: request.headers,
        body: await request.arrayBuffer(),
      });
    },
  });
  return { runtime, site, definition: "" };
}

/**
 * Runs Pakshi beside Vite's server: the Runtime with its data in `.pakshi`, Studio, and the jobs
 * that are due. The site's definition is read again after every change.
 */
export async function develop(server: ViteDevServer, worker: string, secret: string) {
  current ??= start(worker, secret);
  const development = await current;
  const { runtime } = development;
  const { logger } = server.config;

  async function readDefinition() {
    const response = await fetch(new URL("/pakshi/definition", development.site.origin), {
      headers: { Authorization: `Bearer ${secret}` },
    });
    const text = await response.text();
    // Vite shows the error itself while the site can't start.
    if (!response.ok || text === development.definition) return;
    const definition: SiteDefinition = JSON.parse(text);
    await runtime.use(definition);
    development.definition = text;
  }

  let work = Promise.resolve();
  /** One thing after the other, so that an older definition can't replace a newer one. */
  const enqueue = (next: () => Promise<void>) => {
    const last = work;
    work = (async () => {
      await last;
      try {
        await next();
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        logger.error(`Pakshi: ${reason}`, { timestamp: true });
      }
    })();
  };

  let changed: NodeJS.Timeout | undefined;
  server.watcher.on("all", () => {
    clearTimeout(changed);
    changed = setTimeout(() => enqueue(readDefinition), 100);
  });

  const { httpServer } = server;
  let clock: NodeJS.Timeout | undefined;
  httpServer?.once("listening", () => {
    // SAFETY: Vite listens on a port, and only a socket file gives a string here.
    const { port } = httpServer.address() as AddressInfo;
    development.site.origin = `http://localhost:${port}`;
    enqueue(readDefinition);
    clock = setInterval(() => {
      if (development.definition) enqueue(runtime.settle);
    }, 1000);
  });
  httpServer?.once("close", () => clearInterval(clock));

  const printUrls = server.printUrls.bind(server);
  server.printUrls = () => {
    printUrls();
    logger.info(`  ➜  Studio:  ${new URL("/studio", runtime.url).href}`);
  };
}
