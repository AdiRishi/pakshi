import { relative } from "node:path";

import { Visitor, type ESTree, type Plugin } from "vite";

type Statement = ESTree.Program["body"][number];
interface Code {
  readonly start: number;
  readonly end: number;
}

/** Their code needs the server. A browser that gets it stops, and the page looks right but is dead. */
const serverPackages = new Set(["pakshi", "@pakshi/module"]);

const nameOf = (name: ESTree.ModuleExportName) =>
  name.type === "Identifier" ? name.name : name.value;

/** What a statement declares at the top of a file, with the code of each name. */
function declaredBy(statement: Statement): { readonly id: Code; readonly code: Code }[] {
  if (statement.type === "ExportNamedDeclaration" && statement.declaration)
    return declaredBy(statement.declaration);
  if (statement.type === "VariableDeclaration")
    return statement.declarations.map((one) => ({ id: one.id, code: one }));
  if (statement.type === "FunctionDeclaration" || statement.type === "ClassDeclaration")
    return statement.id ? [{ id: statement.id, code: statement }] : [];
  return [];
}

/** The exports of a file that need one of these imports, directly or through other code in the file. */
function exportsThatUse(imported: ReadonlySet<string>, program: ESTree.Program) {
  const mentioned: (Code & { readonly name: string })[] = [];
  new Visitor({ Identifier: (identifier) => void mentioned.push(identifier) }).visit(program);
  const namesIn = ({ start, end }: Code) =>
    mentioned.filter((one) => one.start >= start && one.end <= end).map(({ name }) => name);
  const named = (statement: Statement) =>
    declaredBy(statement).flatMap(({ id, code }) => namesIn(id).map((name) => ({ name, code })));

  const declared = new Map(program.body.flatMap(named).map(({ name, code }) => [name, code]));
  const uses = (code: Code, seen: Set<string>): boolean =>
    namesIn(code).some((name) => {
      if (imported.has(name)) return true;
      const inside = declared.get(name);
      if (!inside || seen.has(name)) return false;
      seen.add(name);
      return uses(inside, seen);
    });
  return program.body
    .flatMap((statement) => {
      if (statement.type === "ExportDefaultDeclaration")
        return [{ name: "default", code: statement.declaration }];
      if (statement.type !== "ExportNamedDeclaration") return [];
      const listed = statement.specifiers.map(({ local, exported }) => ({
        name: nameOf(exported),
        code: local,
      }));
      return [...named(statement), ...listed];
    })
    .filter(({ code }) => uses(code, new Set()))
    .map(({ name }) => name);
}

const adviceFor = (names: readonly string[], file: string, from: string) =>
  `${names.length ? names.map((name) => `"${name}"`).join(" and ") : "Code"} in ${file} uses "${from}", which only works on the server, and a page takes this file to the browser. Move it to another file, which only server functions and src/handlers use. In a loader or a component, call a server function instead.`;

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
        id: { include: /\.[cm]?[jt]sx?(?:$|\?)/u, exclude: /server-fn-module-lookup/u },
        code: /["'/](?:pakshi|module|site(?:\.\w+)?)["']/u,
      },
      async handler(code, id) {
        const site = `${root}/src/site.ts`;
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
          const names =
            statement.type === "ImportDeclaration"
              ? exportsThatUse(
                  new Set(statement.specifiers.map(({ local }) => local.name)),
                  program,
                )
              : "specifiers" in statement
                ? statement.specifiers.map(({ exported }) => nameOf(exported))
                : [];
          this.error(adviceFor(names, relative(root, id.split("?")[0] ?? id), from));
        }
        return rest === code ? undefined : { code: rest, map: null };
      },
    },
  };
}
