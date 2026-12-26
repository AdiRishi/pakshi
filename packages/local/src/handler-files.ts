import { join } from "node:path";

import { type ESTree, type Plugin, Visitor } from "vite";

import { isCode, isInstalled, parse, pathOf, shortName } from "./page-files.ts";
import { nameOf } from "./statements.ts";

/** Pakshi loads every file of code in this folder, whatever the ending. */
export const handlerFilesGlob = "/src/handlers/**/*.{js,jsx,mjs,mts,ts,tsx}";
/** The same files, and tests, which can add handlers to a site that they define themselves. */
const canHaveHandlers = /\/src\/handlers\/.+\.m?[jt]sx?$|\.(?:test|spec)\.m?[jt]sx?$/u;

const methods = ["on", "job", "check", "workflow", "studio.button", "studio.report", "studio.tile"];
const mayAddSome = /\.\s*(?:on|job|check|workflow|button|report|tile)\s*\(/u;

/** What the file calls the site: the import of it, or what `src/site.ts` itself exports. */
async function nameOfSite({ body }: ESTree.Program, isSite: (from: string) => Promise<boolean>) {
  for (const statement of body) {
    if (statement.type !== "ImportDeclaration" || statement.importKind === "type") continue;
    const site = statement.specifiers.find(
      (one) => one.type === "ImportSpecifier" && nameOf(one.imported) === "site",
    );
    if (site && (await isSite(statement.source.value))) return site.local.name;
  }
  return null;
}

/** What the code asks the site for, such as "studio.button" for `site.studio.button`. */
function memberOf(site: string, one: ESTree.Expression | ESTree.Super): string | undefined {
  if (one.type !== "MemberExpression" || one.computed || one.property.type !== "Identifier")
    return undefined;
  const { object, property } = one;
  if (object.type === "Identifier") return object.name === site ? property.name : undefined;
  const outer = memberOf(site, object);
  return outer === undefined ? undefined : `${outer}.${property.name}`;
}

/** The first call that adds a handler, such as `site.on(...)`. */
function findHandler(program: ESTree.Program, site: string) {
  const found: { readonly method: string; readonly start: number }[] = [];
  new Visitor({
    CallExpression({ callee, start }) {
      const method = memberOf(site, callee);
      if (method !== undefined && methods.includes(method)) found.push({ method, start });
    },
  }).visit(program);
  return found[0];
}

/**
 * Lets `site.on` and the others work in these files and nowhere else. Imports run before the code of
 * a file, so another file that this one imports still gets the sentence that says where handlers go.
 * A build stops at such a file, because otherwise the first visitor of a page that imports it would
 * find it.
 */
export function handlerFiles(): Plugin {
  let root = process.cwd();
  return {
    name: "pakshi:handler-files",
    enforce: "pre",
    configResolved(config) {
      ({ root } = config);
    },
    transform: {
      filter: { id: { include: isCode, exclude: isInstalled } },
      async handler(code, id) {
        if (this.environment.name === "client") return undefined;
        const file = shortName(root, id);
        if (canHaveHandlers.test(id)) {
          const name = JSON.stringify(file);
          const start = `import { endHandlers as pakshiEnd, startHandlers as pakshiStart } from "pakshi/worker"; pakshiStart(${name});`;
          return { code: `${start}${code}\npakshiEnd(${name});`, map: null };
        }
        if (!mayAddSome.test(code)) return undefined;
        const program = parse(pathOf(id), code, file);
        const path = join(root, "src/site.ts");
        const site = await nameOfSite(
          program,
          async (from) => (await this.resolve(from, id))?.id === path,
        );
        const handler = findHandler(program, site ?? (id === path ? "site" : ""));
        if (handler)
          this.error(
            `${file} calls site.${handler.method}, which only works at the top of a file in src/handlers. Pakshi loads every file there when the site starts, and no other. Move this handler into one.`,
            handler.start,
          );
        return undefined;
      },
    },
  };
}
