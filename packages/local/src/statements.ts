import { type ESTree, Visitor } from "vite";

type Statement = ESTree.Program["body"][number];
/** Where some code is in its file. */
export interface Code {
  readonly start: number;
  readonly end: number;
}

export const nameOf = (name: ESTree.ModuleExportName) =>
  name.type === "Identifier" ? name.name : name.value;

/** What a statement declares at the top of a file, with the code of each name. */
export function declaredBy(statement: Statement): { readonly id: Code; readonly code: Code }[] {
  if (statement.type === "ExportNamedDeclaration" && statement.declaration)
    return declaredBy(statement.declaration);
  if (statement.type === "VariableDeclaration")
    return statement.declarations.map((one) => ({ id: one.id, code: one }));
  if (statement.type === "FunctionDeclaration" || statement.type === "ClassDeclaration")
    return statement.id ? [{ id: statement.id, code: statement }] : [];
  return [];
}

/** Every name in some code, such as in the parameters of a function. */
export function namesOf({ start, end }: Code, program: ESTree.Program) {
  const names: { readonly name: string; readonly start: number }[] = [];
  new Visitor({
    Identifier: (one) => {
      if (one.start >= start && one.end <= end) names.push(one);
    },
  }).visit(program);
  return names;
}

/** What a file exports that is there when it runs, so no types. */
export const valuesOf = (program: ESTree.Program): readonly string[] =>
  program.body.flatMap((statement) => {
    if (statement.type === "ExportDefaultDeclaration") return ["default"];
    if (statement.type !== "ExportNamedDeclaration" || statement.exportKind === "type") return [];
    const listed = statement.specifiers.flatMap(({ exported, exportKind }) =>
      exportKind === "type" ? [] : [nameOf(exported)],
    );
    const { declaration } = statement;
    if (declaration?.type === "TSEnumDeclaration") return [...listed, declaration.id.name];
    const declared = declaredBy(statement).flatMap(({ id }) => namesOf(id, program));
    return [...listed, ...declared.map(({ name }) => name)];
  });

interface Import {
  readonly from: string;
  /** "all" for `import * as pages` and `import("./pages")`. */
  readonly names: "all" | readonly string[];
}

/** What a file takes from others, without what is only a type. */
export function importsOf(program: ESTree.Program): readonly Import[] {
  const imports = program.body.flatMap((statement): Import[] => {
    if (statement.type === "ExportNamedDeclaration" && statement.source)
      return [
        {
          from: statement.source.value,
          names: statement.specifiers.map(({ local }) => nameOf(local)),
        },
      ];
    if (statement.type !== "ImportDeclaration" || statement.importKind === "type") return [];
    const { specifiers, source } = statement;
    if (specifiers.some(({ type }) => type === "ImportNamespaceSpecifier"))
      return [{ from: source.value, names: "all" }];
    const names = specifiers.flatMap((one) => {
      if (one.type === "ImportSpecifier")
        return one.importKind === "type" ? [] : [nameOf(one.imported)];
      return ["default"];
    });
    return [{ from: source.value, names }];
  });
  const later: Import[] = [];
  new Visitor({
    ImportExpression({ source }) {
      if (source.type === "Literal" && typeof source.value === "string")
        later.push({ from: source.value, names: "all" });
    },
  }).visit(program);
  return [...imports, ...later];
}
