import type { ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as delay } from "node:timers/promises";

import type { Connect, EnvironmentModuleNode, HotPayload, ViteDevServer } from "vite";

import { runBeside } from "./beside.ts";

interface Options {
  /** The folder of the site. */
  readonly root: string;
  /** What the site's binding calls the Runtime. */
  readonly name: string;
  /** Values from .dev.vars, or `null` when the app manages its own secrets. */
  readonly secrets: ReadonlyMap<string, string> | null;
  /** The app was there before Pakshi. It has a Worker of its own, and prints its addresses itself. */
  readonly isApp: boolean;
  /** Whether the pages are in `src/routes`, as TanStack Start has them. */
  readonly hasRoutes: boolean;
}

/**
 * A request can load files. If it did that during a reload, a file of the old load would register its
 * handlers with the site of the new one. After a second it's only a stream that stays open.
 */
const longestWait = () => delay(1000);

/** Older ones keep the list of the Workers on this computer in another form, and don't find the Runtime. */
const oldestPlugin = "1.67";
const notJoined = (runtime: string) =>
  `The app doesn't answer for Pakshi yet. Three things have to be there. The file of its Worker exports withPakshi({ fetch }), with withPakshi of "./pakshi.gen". The Worker has the binding PAKSHI to the service "${runtime}". And @cloudflare/vite-plugin is ${oldestPlugin} or newer.`;

const notHere = `NODE_ENV is "${process.env.NODE_ENV}" here. The app then takes itself for one online, and lets no local Runtime in. Start it without NODE_ENV, or with "development".`;

/** Runs Pakshi beside Vite's server. The site's definition is read again after every change. */
export async function develop(server: ViteDevServer, { isApp, ...options }: Options) {
  if (isApp && process.env.NODE_ENV !== "development") throw new Error(notHere);
  /** Where the site's code runs. An app can call it as it likes. */
  const workers = Object.values(server.environments).filter(
    ({ config }) => config.consumer === "server",
  );
  const { host } = server.config.server;
  const siteAddress = (port: number) =>
    `http://${host === "127.0.0.1" ? host : "localhost"}:${port}`;
  const pakshi = await runBeside({
    ...options,
    alias: server.config.resolve.alias,
    address: siteAddress(server.config.server.port),
    notJoined: isApp ? notJoined(options.name) : null,
    terminal: server.config.logger,
    async site(request, proof) {
      return fetch(request.url, {
        method: request.method,
        headers: [...request.headers, ...Object.entries(proof)],
        ...(request.body && { body: await request.arrayBuffer() }),
      });
    },
  });

  const useDefinition = watchDefinition(server, pakshi, () => siteChanged([]));

  /** Requests that the site is working on, until the browser has the whole answer. */
  const answering = new Set<Promise<void>>();

  const changedModules = new Set<EnvironmentModuleNode>();
  let changes = 0;
  /** Until the last change of the site has loaded, and the Runtime knows its definition. */
  let loaded = Promise.resolve();
  async function load(before: Promise<void>) {
    changes += 1;
    const change = changes;
    await delay(100);
    await before;
    if (change !== changes) return;
    await Promise.race([Promise.all(answering), longestWait()]);
    // Vite doesn't hear of a file that is saved twice within 50 milliseconds, and may have read the first.
    for (const module of changedModules)
      for (const { moduleGraph } of workers) moduleGraph.invalidateModule(module);
    changedModules.clear();
    // Every file of the site runs again, because a handler registers with the site when it runs.
    for (const reload of reloads) reload();
    await useDefinition("change");
  }
  const siteChanged = (modules: readonly EnvironmentModuleNode[]) => {
    for (const module of modules) changedModules.add(module);
    loaded = load(loaded);
  };

  const reloads = workers.map(({ hot }) => {
    const send = hot.send.bind(hot);
    /** Vite asks for a reload itself when it finds a new package, and that has to wait as well. */
    hot.send = (message: HotPayload | string, data?: Parameters<typeof send>[1]) => {
      if (!(message instanceof Object)) send(message, data);
      else if (message.type === "full-reload") siteChanged([]);
      else send(message);
    };
    return () => send({ type: "full-reload" });
  });

  async function waitForChanges() {
    let seen;
    while (seen !== loaded) {
      seen = loaded;
      await seen;
    }
  }
  /** While files are being saved, some of them are new and some are old, and the site can't run. */
  async function waitForSite({ url }: Connect.IncomingMessage, response: ServerResponse) {
    if (url !== "/pakshi/definition") await waitForChanges();
    // A browser can give up while it waits.
    if (response.destroyed) return;
    const { promise, resolve } = Promise.withResolvers<void>();
    answering.add(promise);
    response.once("close", () => {
      answering.delete(promise);
      resolve();
    });
  }

  const { httpServer } = server;

  const listen = server.listen.bind(server);
  server.listen = async (requestedPort, isRestart = false) => {
    // Suppress Vite's automatic browser launch until the site has its Runtime.
    await listen(requestedPort, true);
    if (!httpServer) return server;
    // SAFETY: Vite listens on a port, and only a socket file gives a string here.
    const { port } = httpServer.address() as AddressInfo;
    if (await pakshi.moveTo(siteAddress(port))) {
      await reconnectSite(server, isRestart);
    } else {
      loaded = useDefinition(isRestart ? "restart" : "start");
      await waitForChanges();
      if (httpServer.listening) {
        if (isApp) {
          await pakshi.checkVisits();
          pakshi.sayWhereStudioIs();
        }
        httpServer.once("close", pakshi.keepClock());
      }
    }
    if (!isRestart && server.config.server.open) server.openBrowser();
    return server;
  };

  const printUrls = server.printUrls.bind(server);
  server.printUrls = () => {
    printUrls();
    if (!isApp) pakshi.sayWhereStudioIs();
  };

  return { siteChanged, waitForSite, stop: pakshi.stop };
}

async function reconnectSite(server: ViteDevServer, isRestart: boolean) {
  // During a restart Vite queues the next one and returns the promise waiting for this listener.
  const restart = server.restart();
  if (isRestart) restart.catch((error: Error) => server.config.logger.error(error.message));
  else await restart;
}

function watchDefinition(
  server: ViteDevServer,
  pakshi: Awaited<ReturnType<typeof runBeside>>,
  changed: () => void,
) {
  const { client } = server.environments;
  /** Why the Runtime refuses the site as it is now. */
  let refusal: string | undefined;
  const showRefusal = () => {
    if (refusal !== undefined)
      client.hot.send({ type: "error", err: { message: refusal, stack: "", plugin: "pakshi" } });
  };
  client.hot.on("vite:client:connect", showRefusal);

  /** The files of the modules that the site added. Vite doesn't know them, because the site has no part in them. */
  let sourcesOfModules: ReadonlySet<string> = new Set();
  server.watcher.on("change", (file) => {
    if (sourcesOfModules.has(file)) changed();
  });

  return async function useDefinition(when: "start" | "restart" | "change") {
    const reason = await pakshi.attempt(async () => {
      // Cloudflare can load the app before it sees the Runtime in its registry. A restart reads it afresh.
      const read = await pakshi.readDefinition({ reconnectIfUnavailable: when === "start" });
      // Vite shows the error itself while the site can't start.
      if (!read) return;
      if (read === "reconnect") return reconnectSite(server, when === "restart");
      server.watcher.add([...read.sources]);
      sourcesOfModules = new Set(read.sources);
      if (read.problem) throw read.problem;
      if (refusal !== undefined) client.hot.send({ type: "full-reload" });
      refusal = undefined;
    });
    if (reason === undefined) return;
    refusal = `${reason}\nUntil this is fixed, Pakshi and Studio go on with src/site.ts as it was before.`;
    showRefusal();
  };
}
