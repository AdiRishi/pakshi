import { readFile } from "node:fs/promises";
import { extname, relative } from "node:path";

import { parseSync, Visitor, type ESTree, type Plugin } from "vite";

import { registerSite } from "./register.ts";
import { type Code, importsOf, namesOf, nameOf, valuesOf } from "./statements.ts";

type Kind = "query" | "action";
interface PageFunction {
  readonly name: string;
  readonly kind: Kind;
}
/** A file with queries or actions, as far as a page needs to know it. */
interface PageFile {
  readonly functions: readonly PageFunction[];
  /** What else it exports, and no browser gets. */
  readonly others: readonly string[];
}

/** Every file of a site can have some, and most have none. */
const mayHaveSome = /\b(?:query|action)\b[\s\S]*["']pakshi["']/u;
const isCode = /\.[cm]?[jt]sx?(?:$|\?)/u;
const isInstalled = /\/node_modules\//u;

/** In a `.ts` file, `<T>(x: T) => x` is a function. In a `.tsx` file it is a mistake. */
const languageOf = (path: string) => {
  const extension = extname(path);
  if (extension === ".tsx") return "tsx";
  return /^\.[cm]?ts$/u.test(extension) ? "ts" : "jsx";
};
function parse(path: string, code: string, file: string) {
  const { program, errors } = parseSync(path, code, { lang: languageOf(path) });
  const [error] = errors;
  if (error) throw new Error(`${file} can't be read. ${error.message}`);
  return program;
}

/** What the file calls `query` and `action`, from `import { query as read } from "pakshi"`. */
function importedAs({ body }: ESTree.Program) {
  const names = new Map<string, Kind>();
  for (const statement of body) {
    if (statement.type !== "ImportDeclaration" || statement.source.value !== "pakshi") continue;
    for (const one of statement.specifiers) {
      if (one.type !== "ImportSpecifier") continue;
      const name = nameOf(one.imported);
      if (name === "query" || name === "action") names.set(one.local.name, name);
    }
  }
  return names;
}

/** Functions with something of their own under one of these names, which then isn't Pakshi's. */
function shadowsOf(program: ESTree.Program, names: ReadonlyMap<string, Kind>) {
  const functions: Code[] = [];
  const own: Code[] = [];
  const add = (pattern: Code) => {
    for (const { name, start } of namesOf(pattern, program))
      if (names.has(name)) own.push({ start, end: start });
  };
  const enter = (one: Code & { readonly params: readonly Code[] }) => {
    functions.push(one);
    for (const parameter of one.params) add(parameter);
  };
  new Visitor({
    ArrowFunctionExpression: enter,
    FunctionDeclaration: enter,
    FunctionExpression: enter,
    VariableDeclarator: ({ id }) => add(id),
  }).visit(program);
  const isIn = (inner: Code, outer: Code) => inner.start >= outer.start && inner.end <= outer.end;
  return functions.filter((one) => own.some((name) => isIn(name, one)));
}

/** Every place where the file calls `query` or `action` of Pakshi. */
function callsIn(program: ESTree.Program) {
  const names = importedAs(program);
  const calls: { readonly kind: Kind; readonly start: number }[] = [];
  if (!names.size) return calls;
  const shadows = shadowsOf(program, names);
  new Visitor({
    CallExpression({ callee, start, end }) {
      const kind = callee.type === "Identifier" ? names.get(callee.name) : undefined;
      if (kind && !shadows.some((one) => start >= one.start && end <= one.end))
        calls.push({ kind, start });
    },
  }).visit(program);
  return calls;
}

const fileFor = (kinds: readonly Kind[]) =>
  kinds.includes("query") ? "src/queries.ts" : "src/actions.ts";
const writeIt = (kind: Kind, name = "name") =>
  `Write: export const ${name} = ${kind}(...), in a file that has only queries and actions, such as ${fileFor([kind])}.`;

/**
 * The queries and actions of a file. Each one has to be there as `export const name = query(...)`,
 * because its name is all that the browser gets of it.
 */
function functionsIn(program: ESTree.Program, file: string): readonly PageFunction[] {
  const calls = callsIn(program);
  if (!calls.length) return [];
  const exported = new Set(valuesOf(program));
  const written = program.body.flatMap((statement) => {
    const declaration =
      statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (declaration?.type !== "VariableDeclaration") return [];
    return declaration.declarations.flatMap(({ id, init }) => {
      const call = calls.find(({ start }) => start === init?.start);
      if (!call || id.type !== "Identifier") return [];
      if (!exported.has(id.name))
        throw new Error(
          `"${id.name}" in ${file} is a ${call.kind} that isn't exported, so no page can call it. ${writeIt(call.kind, id.name)}`,
        );
      return [{ name: id.name, ...call }];
    });
  });
  const lost = calls.find(({ start }) => !written.some((one) => one.start === start));
  if (lost)
    throw new Error(
      `${file} has ${lost.kind}(...) inside of something else, so it has no name that a page can call. ${writeIt(lost.kind)}`,
    );
  return written;
}

const methods = { query: "GET", action: "POST" } as const;
/** TanStack Start makes the address of a server function from its file and from this name. */
const serverName = (name: string) => `${name}__page`;

/** On the server the file stays as it is, and TanStack Start gets a server function for each one. */
const forServer = (all: readonly PageFunction[], file: string) => `
import { createServerFn as pakshiServerFn } from "@tanstack/react-start";
import { connect as pakshiConnect, serve as pakshiServe } from "pakshi/worker";
${all
  .map(({ name, kind }) => {
    const server = serverName(name);
    return `const ${server} = pakshiServerFn({ method: "${methods[kind]}" }).handler(({ data }) => pakshiServe(${name}, data));
pakshiConnect(${name}, ${server}, ${JSON.stringify({ file, name })});`;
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
export function pageFunctions(): Plugin[] {
  let root = process.cwd();
  let isBuild = false;
  /** The functions that some page really uses, by the path of their file. A build of the browser says so. */
  let used: Map<string, Set<string>> | undefined;
  /** What `vite dev` gave to the browser so far, to notice the first query of a file. */
  const seen = new Map<string, boolean>();

  const pathOf = (id: string) => id.split("?")[0] ?? id;
  const shortName = (id: string) => relative(root, pathOf(id)).replaceAll("\\", "/");
  const read = (code: string, id: string): PageFile => {
    if (!mayHaveSome.test(code)) return { functions: [], others: [] };
    const file = shortName(id);
    const program = parse(pathOf(id), code, file);
    const functions = functionsIn(program, file);
    const names = new Set(functions.map(({ name }) => name));
    return { functions, others: valuesOf(program).filter((name) => !names.has(name)) };
  };

  return [
    {
      name: "pakshi:page-functions",
      enforce: "pre",
      configResolved(config) {
        ({ root } = config);
        isBuild = config.command === "build";
        registerSite(root);
      },
      transform: {
        filter: { id: { include: isCode, exclude: isInstalled }, code: mayHaveSome },
        handler(code, id) {
          const { functions } = read(code, id);
          const isBrowser = this.environment.name === "client";
          if (isBrowser) seen.set(pathOf(id), functions.length > 0);
          if (!functions.length) return undefined;
          if (isBrowser) return { code: forBrowser(functions), map: { mappings: "" } };
          // Anybody can call what has an address, so what no page uses gets none.
          const names = used?.get(pathOf(id));
          const reached = used ? functions.filter(({ name }) => names?.has(name)) : functions;
          return { code: code + forServer(reached, shortName(id)), map: null };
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
            const path = (await this.resolve(from, id))?.id.split("?")[0];
            if (!path?.startsWith(`${root}/`) || !isCode.test(path) || isInstalled.test(path))
              continue;
            const { functions, others } = read(await readFile(path, "utf8"), path);
            if (!functions.length) continue;
            // Whoever takes all of a file by one name can ask for anything in it later.
            const lost = names === "all" ? others : others.filter((name) => names.includes(name));
            if (lost.length) this.error(adviceFor(lost, functions, shortName(path)));
          }
        },
      },
    },
  ];
}

/** A web worker has no page around it, so a query there would have nobody to call the server for it. */
export function noPageFunctionsInWorkers(): Plugin {
  let root = process.cwd();
  return {
    name: "pakshi:page-functions-in-workers",
    enforce: "pre",
    configResolved(config) {
      ({ root } = config);
    },
    transform: {
      filter: { id: { include: isCode, exclude: isInstalled }, code: mayHaveSome },
      handler(code, id) {
        const path = id.split("?")[0] ?? id;
        const file = relative(root, path).replaceAll("\\", "/");
        if (functionsIn(parse(path, code, file), file).length)
          this.error(
            `A web worker takes ${file} to the browser, and that file has queries or actions. Call them in the page, and send the worker what they return. Move what else the worker needs to another file, such as src/shared.ts.`,
          );
      },
    },
  };
}
