import { extname, relative } from "node:path";

import { parseSync, Visitor, type ESTree } from "vite";

import { type Code, namesOf, nameOf, valuesOf } from "./statements.ts";

export type Kind = "query" | "action";
export interface PageFunction {
  readonly name: string;
  readonly kind: Kind;
  readonly turnstile?: true;
}
/** A file with queries or actions, as far as a page needs to know it. */
interface PageFile {
  readonly functions: readonly PageFunction[];
  /** What else it exports, and no browser gets. */
  readonly others: readonly string[];
}

/** Every file of a site can have some, and most have none. */
export const mayHaveSome = /\b(?:query|action)\b[\s\S]*["']pakshi["']/u;
export const isCode = /\.[cm]?[jt]sx?(?:$|\?)/u;
export const isInstalled = /\/node_modules\//u;
export const isProjectCode = (root: string, path: string) =>
  path.startsWith(`${root}/`) && isCode.test(path) && !isInstalled.test(path);

/** In a `.ts` file, `<T>(x: T) => x` is a function. In a `.tsx` file it is a mistake. */
const languageOf = (path: string) => {
  const extension = extname(path);
  if (extension === ".tsx") return "tsx";
  return /^\.[cm]?ts$/u.test(extension) ? "ts" : "jsx";
};
export function parse(path: string, code: string, file: string) {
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
  const calls: { readonly kind: Kind; readonly start: number; readonly turnstile?: true }[] = [];
  if (!names.size) return calls;
  const shadows = shadowsOf(program, names);
  new Visitor({
    CallExpression({ callee, start, end, arguments: [options] }) {
      const kind = callee.type === "Identifier" ? names.get(callee.name) : undefined;
      if (!kind || shadows.some((one) => start >= one.start && end <= one.end)) return;
      const protectedAction =
        kind === "action" &&
        options?.type === "ObjectExpression" &&
        options.properties.some(
          (property) =>
            property.type === "Property" &&
            (property.key.type === "Identifier"
              ? property.key.name === "turnstile"
              : property.key.type === "Literal" && property.key.value === "turnstile") &&
            (property.value.type !== "Literal" || property.value.value === true),
        );
      calls.push({ kind, start, ...(protectedAction && { turnstile: true }) });
    },
  }).visit(program);
  return calls;
}

export const fileFor = (kinds: readonly Kind[]) =>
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

export const pathOf = (id: string) => id.split("?")[0] ?? id;
export const shortName = (root: string, id: string) =>
  relative(root, pathOf(id)).replaceAll("\\", "/");

/** Looks for queries and actions in a file. */
export function readPageFile(root: string, id: string, code: string): PageFile {
  if (!mayHaveSome.test(code)) return { functions: [], others: [] };
  const file = shortName(root, id);
  const program = parse(pathOf(id), code, file);
  const functions = functionsIn(program, file);
  const names = new Set(functions.map(({ name }) => name));
  return { functions, others: valuesOf(program).filter((name) => !names.has(name)) };
}
