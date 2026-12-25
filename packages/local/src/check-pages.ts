import { setTimeout as delay } from "node:timers/promises";

import type { DevEnvironment, Plugin, ViteDevServer } from "vite";

/** TanStack Start starts here in a browser, and every route follows from it. */
const start = "/src/router.tsx";

/** Asks for the site's own files as a browser would, and returns the first one that has a mistake. */
async function loadPages(client: DevEnvironment, src: string) {
  const seen = new Set<string>();
  const load = async (url: string): Promise<void> => {
    if (seen.has(url)) return;
    seen.add(url);
    await client.transformRequest(url);
    const module = await client.moduleGraph.getModuleByUrl(url);
    const imported = [...(module?.importedModules ?? [])];
    await Promise.all(
      imported.filter(({ file }) => file?.startsWith(src)).map((next) => load(next.url)),
    );
  };
  try {
    await load(start);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}

/**
 * A page with `<NoScripts />` never asks for its code, so nothing would say before `vite build` that
 * the code can't go to a browser. In such a site, this loads it instead, beside the page. A page
 * that is opened after that shows the mistake as Vite shows its own.
 */
export function checkPagesWithoutScripts(): Plugin {
  let server: ViteDevServer;
  let isNeeded = false;
  let changes = 0;
  let problem = Promise.resolve<Error | undefined>(undefined);

  async function check(before: typeof problem) {
    changes += 1;
    const change = changes;
    // Files that are saved together are read together.
    await delay(100);
    const known = await before;
    if (change !== changes) return known;
    const { client } = server.environments;
    const found = await loadPages(client, `${server.config.root}/src/`);
    if (found && found.message !== known?.message)
      server.config.logger.error(`Pakshi: ${found.message}`, { timestamp: true });
    return found;
  }
  const checkAgain = () => {
    problem = check(problem);
  };

  return {
    name: "pakshi:check-pages",
    apply: "serve",
    applyToEnvironment: ({ name }) => name === "ssr",
    configureServer(started) {
      server = started;
      return () => {
        server.middlewares.use(({ headers }, _, goOn) => {
          if (!headers.accept?.includes("text/html")) goOn();
          else problem.then(goOn, goOn);
        });
      };
    },
    transform: {
      filter: { id: { include: /\/src\//u, exclude: /\/node_modules\// }, code: /\bNoScripts\b/u },
      handler() {
        if (!isNeeded) checkAgain();
        isNeeded = true;
      },
    },
    hotUpdate() {
      if (isNeeded) checkAgain();
    },
  };
}
