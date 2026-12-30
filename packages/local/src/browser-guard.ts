import { relative } from "node:path";

import type { Plugin } from "vite";

import { isCode, pathOf } from "./page-files.ts";
import { siteFile } from "./site-files.ts";
import { exportsThatUse, nameOf } from "./statements.ts";

/** Their code needs the server. A browser that gets it stops, and the page looks right but is dead. */
const serverPackages = new Set(["pakshi", "@pakshi/module"]);

const adviceFor = (names: readonly string[], file: string, from: string) =>
  `${names.length ? names.map((name) => `"${name}"`).join(" and ") : "Code"} in ${file} uses "${from}", which only works on the server, and a page takes this file to the browser. Move it to another file, which only queries, actions and src/handlers use. In a loader or a component, call a query or an action instead.`;

/**
 * Stops the site when a file takes Pakshi's server code to the browser. TanStack Start has already
 * taken the bodies of server functions out of the file, with the imports that only they needed, and
 * the types are gone too. So an import that is left is one that the browser would load.
 */
export function guardBrowser(): Plugin {
  let root: string;
  return {
    name: "pakshi:browser-guard",
    enforce: "post",
    applyToEnvironment: ({ name }) => name === "client",
    configResolved(config) {
      ({ root } = config);
    },
    transform: {
      // TanStack Start also reads files as they were before, to find the server functions in them.
      filter: {
        id: { include: isCode, exclude: /server-fn-module-lookup/u },
        code: /["'/](?:pakshi|module|site(?:\.\w+)?)["']/u,
      },
      async handler(code, id) {
        const site = `${root}/${siteFile}`;
        const isServerOnly = async (from: string) =>
          serverPackages.has(from) || (await this.resolve(from, id))?.id === site;

        const program = this.parse(code);
        let rest = code;
        for (const statement of program.body) {
          if (!("source" in statement) || !statement.source) continue;
          const { value: from } = statement.source;
          if (!(await isServerOnly(from))) continue;
          if (statement.type === "ImportDeclaration" && !statement.specifiers.length) {
            // What `verbatimModuleSyntax` leaves of `import { type Site }`.
            const { start, end } = statement;
            rest = rest.slice(0, start) + " ".repeat(end - start) + rest.slice(end);
            continue;
          }
          let names: string[] = [];
          if (statement.type === "ImportDeclaration") {
            const imported = new Set(statement.specifiers.map(({ local }) => local.name));
            names = exportsThatUse(program, ({ name }) => imported.has(name));
          } else if ("specifiers" in statement) {
            names = statement.specifiers.map(({ exported }) => nameOf(exported));
          }
          this.error(adviceFor(names, relative(root, pathOf(id)), from));
        }
        return rest === code ? undefined : { code: rest, map: null };
      },
    },
  };
}
