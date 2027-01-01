import { readFile } from "node:fs/promises";

import type { Plugin } from "vite";

import { hasTanStack } from "./installed-plugins.ts";
import {
  fileFor,
  isCode,
  isInstalled,
  isProjectCode,
  mayHaveSome,
  type PageFunction,
  pathOf,
  readPageFile,
  shortName,
} from "./page-files.ts";
import { importsOf } from "./statements.ts";

const methods = { query: "GET", action: "POST" } as const;
/** TanStack Start makes the address of a server function from its file and from this name. */
const serverName = (name: string) => `${name}__page`;

/**
 * On the server the file stays as it is. Every query and action hears its name, and TanStack Start gets a
 * server function for each one that a page can `reach`.
 */
const forServer = (
  all: readonly PageFunction[],
  file: string,
  reach: (name: string) => boolean,
) => `
import { createServerFn as pakshiServerFn } from "@tanstack/react-start";
import { connect as pakshiConnect, serve as pakshiServe } from "pakshi/worker";
${all
  .map(({ name, kind }) => {
    const server = serverName(name);
    const place = JSON.stringify({ file, name });
    if (!reach(name)) return `pakshiConnect(${name}, ${place});`;
    return `const ${server} = pakshiServerFn({ method: "${methods[kind]}" }).handler(({ data }) => pakshiServe(${name}, data));
pakshiConnect(${name}, ${place}, ${server});`;
  })
  .join("\n")}
`;

/** All that the browser gets of the file. What no page uses leaves nothing behind there. */
const forBrowser = (all: readonly PageFunction[]) => `
import { createServerFn as pakshiServerFn, getRouterInstance as pakshiRouter } from "@tanstack/react-start";
import { action as pakshiAction, query as pakshiQuery } from "pakshi/browser";
${all
  .map(({ name, kind }) => {
    const server = serverName(name);
    const make = kind === "query" ? "pakshiQuery" : "pakshiAction";
    return `const ${server} = /* @__PURE__ */ pakshiServerFn({ method: "${methods[kind]}" }).handler(() => {});
export const ${name} = /* @__PURE__ */ ${make}(${server}, pakshiRouter);`;
  })
  .join("\n")}
`;

const quoted = (names: readonly string[]) => names.map((name) => `"${name}"`);
const isComponent = (name: string) => name === "Route" || /^[A-Z][a-z]/u.test(name);

/** Something else that a page wants from a file with queries. It isn't there in the browser. */
function adviceFor(names: readonly string[], all: readonly PageFunction[], file: string) {
  const wanted = quoted(names).join(" and ");
  const own = quoted(all.map(({ name }) => name)).join(", ");
  const [whose, them] =
    all.length > 1 ? ["a file of their own", "them"] : ["a file of its own", "it"];
  const why = `The browser gets only the queries and actions of ${file}, and a page also needs ${wanted} from it.`;
  return names.some(isComponent)
    ? `${why} Move ${own} to ${whose}, such as ${fileFor(all.map(({ kind }) => kind))}, and import ${them} here.`
    : `${why} Move ${wanted} to another file, such as src/shared.ts, and import it in both places.`;
}

/**
 * Makes `query` and `action` of `pakshi` work in a page. They must stand before TanStack Start, which
 * compiles the server functions that this adds. The network is TanStack's part. This only decides what
 * the browser gets: a new file with nothing in it but the queries and actions, whatever stood beside
 * them.
 */
export function pageFunctions(protectedActions = new Set<string>()): Plugin[] {
  const challenges = new Map<string, readonly string[]>();
  let root = process.cwd();
  let isBuild = false;
  let isStart = false;
  /** The functions that some page really uses, by the path of their file. A build of the browser says so. */
  let used: Map<string, Set<string>> | undefined;
  /** What `vite dev` gave to the browser so far, to notice the first query of a file. */
  const seen = new Map<string, boolean>();

  return [
    {
      name: "pakshi:page-functions",
      enforce: "pre",
      configResolved(config) {
        ({ root } = config);
        isBuild = config.command === "build";
        isStart = hasTanStack(config);
      },
      transform: {
        filter: { id: { include: isCode, exclude: isInstalled }, code: mayHaveSome },
        handler(code, id) {
          const { functions } = readPageFile(root, id, code);
          const isBrowser = this.environment.name === "client";
          if (isBrowser) {
            seen.set(pathOf(id), functions.length > 0);
            if (isBuild)
              challenges.set(
                pathOf(id),
                functions.filter((one) => one.turnstile).map((one) => one.name),
              );
          }
          if (!functions.length) return undefined;
          if (!isStart)
            this.error(
              `${shortName(root, id)} has ${functions[0]?.kind === "query" ? "a query" : "an action"}, and those only work with TanStack Start. Write a plain function that uses site, and call it on the server.`,
            );
          if (isBrowser) return { code: forBrowser(functions), map: { mappings: "" } };
          // Anybody can call what has an address, so what no page uses gets none.
          const reach = (name: string) => !used || used.get(pathOf(id))?.has(name) === true;
          return { code: code + forServer(functions, shortName(root, id), reach), map: null };
        },
      },
      generateBundle(_, bundle) {
        if (!isBuild || this.environment.name !== "client") return;
        used = new Map();
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== "chunk") continue;
          for (const [id, { renderedExports }] of Object.entries(chunk.modules)) {
            const names = used.get(pathOf(id)) ?? new Set();
            used.set(pathOf(id), names);
            for (const name of renderedExports) names.add(name);
            for (const name of challenges.get(pathOf(id)) ?? [])
              if (names.has(name)) protectedActions.add(name);
          }
        }
      },
      hotUpdate: {
        /** A page that took something else from this file has to hear that it isn't there any more. */
        async handler({ file, modules, read: readNow }) {
          if (this.environment.name !== "client" || !isCode.test(file) || !modules.length) return;
          const before = seen.get(file) ?? false;
          const now = mayHaveSome.test(await readNow());
          if (before === now) return;
          for (const { importers } of modules)
            for (const importer of importers)
              this.environment.moduleGraph.invalidateModule(importer);
          this.environment.hot.send({ type: "full-reload" });
          return [];
        },
      },
    },
    {
      name: "pakshi:page-functions-only",
      // After TanStack Start, which has taken out what only the server needs.
      enforce: "post",
      applyToEnvironment: ({ name }) => name === "client",
      transform: {
        filter: {
          id: { include: isCode, exclude: [isInstalled, /server-fn-module-lookup/u] },
        },
        async handler(code, id) {
          for (const { from, names } of importsOf(this.parse(code))) {
            const resolved = await this.resolve(from, id);
            if (!resolved) continue;
            const path = pathOf(resolved.id);
            if (!isProjectCode(root, path)) continue;
            const { functions, others } = readPageFile(root, path, await readFile(path, "utf8"));
            if (!functions.length) continue;
            // Whoever takes all of a file by one name can ask for anything in it later.
            const lost = names === "all" ? others : others.filter((name) => names.includes(name));
            if (lost.length) this.error(adviceFor(lost, functions, shortName(root, path)));
          }
        },
      },
    },
  ];
}
