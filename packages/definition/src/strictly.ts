import * as SchemaAST from "effect/SchemaAST";
import * as SchemaIssue from "effect/SchemaIssue";

/**
 * Refuses a property that a schema doesn't have, and lists every mistake at once. Whoever drops one
 * instead does something else than what was asked for, and says nothing about it.
 */
export const strictly = { onExcessProperty: "error", errors: "all" } as const;

const accepted = (ast: SchemaAST.AST) => {
  const names = SchemaAST.isObjects(ast) ? ast.propertySignatures.map(({ name }) => name) : [];
  return names.length ? `Accepted: ${names.join(", ")}.` : "None are accepted here.";
};
const listProblems = SchemaIssue.makeFormatterStandardSchemaV1({
  leafHook: (issue) =>
    issue._tag === "UnexpectedKey"
      ? `Unknown property. ${accepted(issue.ast)}`
      : SchemaIssue.defaultLeafHook(issue),
});

/** One line for each problem, with the path of the property. */
export const describeIssue = (issue: SchemaIssue.Issue) =>
  listProblems(issue)
    .issues.map(({ path = [], message }) => {
      const place = path.map((key) => String(key instanceof Object ? key.key : key)).join(".");
      return place ? `${place}: ${message}` : message;
    })
    .join("\n");
