import type { ESTree } from "vite";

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

/** The names that a file imports from others, without those that are only types. */
export const importsOf = ({ body }: ESTree.Program) =>
  body.flatMap((statement) => {
    if (statement.type !== "ImportDeclaration" || statement.importKind === "type") return [];
    const names = statement.specifiers.flatMap((one) => {
      if (one.type === "ImportNamespaceSpecifier") return [];
      if (one.type === "ImportDefaultSpecifier") return ["default"];
      return one.importKind === "type" ? [] : [nameOf(one.imported)];
    });
    return [{ from: statement.source.value, names }];
  });
