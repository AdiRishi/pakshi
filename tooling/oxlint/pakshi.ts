import { defineRule, eslintCompatPlugin, type ESTree } from "@oxlint/plugins";

const isInsert = (node: ESTree.Node) =>
  node.type === "CallExpression" &&
  node.callee.type === "MemberExpression" &&
  node.callee.object.type === "Identifier" &&
  node.callee.object.name === "sql" &&
  node.callee.property.type === "Identifier" &&
  node.callee.property.name === "insert";

/** `sql.insert` of Effect binds each value, so the database gets NULL where an expression was meant. */
const noSqlInInsert = defineRule({
  meta: {
    type: "problem",
    messages: {
      expression:
        "`sql.insert` only takes values, and stores NULL for an expression. Write the columns and VALUES yourself, or read the value first.",
    },
  },
  create: (context) => ({
    TaggedTemplateExpression(node) {
      if (node.tag.type !== "Identifier" || node.tag.name !== "sql") return;
      if (context.sourceCode.getAncestors(node).some(isInsert))
        context.report({ node, messageId: "expression" });
    },
  }),
});

const nameIn = (node: ESTree.Node) =>
  node.type === "Identifier"
    ? node.name
    : node.type === "MemberExpression" && node.property.type === "Identifier"
      ? node.property.name
      : undefined;

/** `sql` and `sql.unsafe`, also of a database, as in `database.sql`. */
const isSql = (node: ESTree.Node) =>
  nameIn(node) === "sql" ||
  (node.type === "MemberExpression" && nameIn(node) === "unsafe" && nameIn(node.object) === "sql");

const claims = (types: ESTree.TSTypeParameterInstantiation | null | undefined) => {
  const [type] = types?.params ?? [];
  return type !== undefined && type.type !== "TSObjectKeyword";
};

/** A type for rows is only a claim. If a column gets another name, it says nothing. */
const noUncheckedRows = defineRule({
  meta: {
    type: "problem",
    messages: {
      claimed:
        "Nothing checks that the rows look like this. Read them with `rowsOf` of `@repo/module/runtime`.",
      renamed: "Keep the name `sql`, so that others and this rule know what it is.",
    },
  },
  create: (context) => ({
    TaggedTemplateExpression(node) {
      if (isSql(node.tag) && claims(node.typeArguments))
        context.report({ node, messageId: "claimed" });
    },
    CallExpression(node) {
      if (isSql(node.callee) && claims(node.typeArguments))
        context.report({ node, messageId: "claimed" });
    },
    TSTypeReference(node) {
      if (nameIn(node.typeName) === "Statement" && claims(node.typeArguments))
        context.report({ node, messageId: "claimed" });
    },
    Property(node) {
      if (
        node.parent.type === "ObjectPattern" &&
        nameIn(node.key) === "sql" &&
        nameIn(node.value) !== "sql"
      )
        context.report({ node, messageId: "renamed" });
    },
  }),
});

const noNeverAssertion = defineRule({
  meta: {
    type: "problem",
    messages: {
      unchecked:
        "Casting to never makes a value fit every type. Check the value or fix the signature.",
    },
  },
  create: (context) => ({
    TSNeverKeyword(node) {
      if (node.parent.type === "TSAsExpression" || node.parent.type === "TSTypeAssertion")
        context.report({ node, messageId: "unchecked" });
    },
  }),
});

export default eslintCompatPlugin({
  meta: { name: "pakshi" },
  rules: {
    "no-sql-in-insert": noSqlInInsert,
    "no-unchecked-rows": noUncheckedRows,
    "no-never-assertion": noNeverAssertion,
  },
});
