import { readFile } from "node:fs/promises";
import { relative } from "node:path";

import { parseSync, Visitor, type ESTree, type Plugin } from "vite";

import { registerSite } from "./register.ts";
import { importsOf, nameOf } from "./statements.ts";

type Kind = "query" | "action";
interface PageFunction {
  readonly name: string;
  readonly kind: Kind;
}

/** Every file of a site can have some, and most have none. */
const mayHaveSome = /\b(?:query|action)\b[\s\S]*["']pakshi["']/u;
const isCode = /\.[cm]?[jt]sx?(?:$|\?)/u;
const isInstalled = /\/node_modules\//u;

/** What the file calls `query` and `action`, from `import { query as read } from "pakshi"`. */
function importedAs({ body }: ESTree.Program) {
  const names = new Map<string, Kind>();
  for (const statement of body) {
    if (statement.type !== "ImportDeclaration" || statement.source.value !== "pakshi") continue;
    for (const one of statement.specifiers) {
      if (one.type !== "ImportSpecifier" || one.imported.type !== "Identifier") continue;
      const { name } = one.imported;
      if (name === "query" || name === "action") names.set(one.local.name, name);
    }
  }
  return names;
}

/** Names that stand in `export { one, two }`. */
const listedIn = ({ body }: ESTree.Program) =>
  new Set(
    body.flatMap((statement) =>
      statement.type === "ExportNamedDeclaration" && !statement.source
        ? statement.specifiers.flatMap(({ local, exported }) =>
            nameOf(local) === nameOf(exported) ? [nameOf(local)] : [],
          )
        : [],
    ),
  );

const writeIt = (kind: Kind, name = "name") =>
  `Write: export const ${name} = ${kind}(...), in a file that has only queries and actions, such as ${fileFor([kind])}.`;
const fileFor = (kinds: readonly Kind[]) =>
  kinds.includes("query") ? "src/queries.ts" : "src/actions.ts";

/**
 * The queries and actions of a file. Each one has to be there as `export const name = query(...)`,
 * because its name is all that the browser gets of it.
 */
function pageFunctionsIn(program: ESTree.Program, file: string): readonly PageFunction[] {
  const names = importedAs(program);
  if (!names.size) return [];
  const all: { readonly kind: Kind; readonly start: number }[] = [];
  new Visitor({
    CallExpression({ callee, start }) {
      const kind = callee.type === "Identifier" ? names.get(callee.name) : undefined;
      if (kind) all.push({ kind, start });
    },
  }).visit(program);

  const listed = listedIn(program);
  const written = program.body.flatMap((statement) => {
    const isExported = statement.type === "ExportNamedDeclaration";
    const declaration = isExported ? statement.declaration : statement;
    if (declaration?.type !== "VariableDeclaration") return [];
    return declaration.declarations.flatMap(({ id, init }) => {
      const call = all.find(({ start }) => start === init?.start);
      if (!call || id.type !== "Identifier") return [];
      if (!isExported && !listed.has(id.name))
        throw new Error(
          `"${id.name}" in ${file} is a ${call.kind} that isn't exported, so no page can call it. ${writeIt(call.kind, id.name)}`,
        );
      return [{ name: id.name, ...call }];
    });
  });
  const lost = all.find(({ start }) => !written.some((one) => one.start === start));
  if (lost)
    throw new Error(
      `${file} has ${lost.kind}(...) inside of something else, so it has no name that a page can call. ${writeIt(lost.kind)}`,
    );
  return written;
}

/** On the server the file stays as it is, and TanStack Start gets a server function for each one. */
const forServer = (all: readonly PageFunction[], file: string) => `
import { createServerFn as pakshiServerFn } from "@tanstack/react-start";
import { connect as pakshiConnect, serve as pakshiServe } from "pakshi/worker";
${all
  .map(
    ({
      name,
      kind,
    }) => `const ${name}__page = pakshiServerFn({ method: "${methods[kind]}" }).handler(({ data }) => pakshiServe(${name}, data));
pakshiConnect(${name}, ${name}__page, ${JSON.stringify({ file, name })});`,
  )
  .join("\n")}
`;
const methods = { query: "GET", action: "POST" } as const;

/** All that the browser gets of the file. TanStack finds the server functions by the same names. */
const forBrowser = (all: readonly PageFunction[]) => `
import { createServerFn, getRouterInstance } from "@tanstack/react-start";
import { action, query } from "pakshi/browser";
${all
  .map(
    ({
      name,
      kind,
    }) => `const ${name}__page = createServerFn({ method: "${methods[kind]}" }).handler(() => {});
export const ${name} = ${kind}(${name}__page, getRouterInstance);`,
  )
  .join("\n")}
`;

const isComponent = (name: string) => name === "Route" || /^[A-Z][a-z]/u.test(name);
/** Something else that a page wants from a file with queries. It isn't there in the browser. */
function adviceFor(names: readonly string[], all: readonly PageFunction[], file: string) {
  const wanted = names.map((name) => `"${name}"`).join(" and ");
  const own = all.map(({ name }) => `"${name}"`).join(", ");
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
export function pageFunctions(): Plugin[] {
  let root = process.cwd();
  const shortName = (id: string) => relative(root, id.split("?")[0] ?? id).replaceAll("\\", "/");
  const read = (code: string, id: string) => {
    if (!mayHaveSome.test(code)) return [];
    const file = shortName(id);
    return pageFunctionsIn(parseSync(file, code, { lang: "tsx" }).program, file);
  };

  return [
    {
      name: "pakshi:page-functions",
      enforce: "pre",
      configResolved(config) {
        ({ root } = config);
        registerSite(root);
      },
      transform: {
        filter: { id: { include: isCode, exclude: isInstalled }, code: mayHaveSome },
        handler(code, id) {
          const all = read(code, id);
          if (!all.length) return undefined;
          return this.environment.name === "client"
            ? { code: forBrowser(all), map: { mappings: "" } }
            : { code: code + forServer(all, shortName(id)), map: null };
        },
      },
    },
    {
      name: "pakshi:page-functions-only",
      // After TanStack Start, which has taken out what only the server needs.
      enforce: "post",
      applyToEnvironment: ({ name }) => name === "client",
      transform: {
        filter: { id: { include: isCode, exclude: [isInstalled, /server-fn-module-lookup/u] } },
        async handler(code, id) {
          for (const { from, names } of importsOf(this.parse(code))) {
            const path = (await this.resolve(from, id))?.id.split("?")[0];
            if (!path?.startsWith(`${root}/`) || !isCode.test(path) || isInstalled.test(path))
              continue;
            const all = read(await readFile(path, "utf8"), path);
            const lost = names.filter((name) => !all.some((one) => one.name === name));
            if (all.length && lost.length) this.error(adviceFor(lost, all, shortName(path)));
          }
        },
      },
    },
  ];
}
