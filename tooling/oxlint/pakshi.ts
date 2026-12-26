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

/** `sql` or `sql.unsafe` of any database. */
const isSql = (node: ESTree.Node) =>
  (node.type === "Identifier" && node.name === "sql") ||
  (node.type === "MemberExpression" &&
    node.object.type === "Identifier" &&
    node.object.name === "sql" &&
    node.property.type === "Identifier" &&
    node.property.name === "unsafe");

/** A type for rows is only a claim. If a column gets another name, it says nothing. */
const noUncheckedRows = defineRule({
  meta: {
    type: "problem",
    messages: {
      claimed:
        "Nothing checks that the rows look like this. Read them with `rowsOf` of `@repo/module/runtime`.",
    },
  },
  create: (context) => {
    const check = (
      node: ESTree.Node,
      asked: ESTree.Node,
      types: ESTree.TSTypeParameterInstantiation | null | undefined,
    ) => {
      const [type] = types?.params ?? [];
      if (type && type.type !== "TSObjectKeyword" && isSql(asked))
        context.report({ node, messageId: "claimed" });
    };
    return {
      TaggedTemplateExpression: (node) => check(node, node.tag, node.typeArguments),
      CallExpression: (node) => check(node, node.callee, node.typeArguments),
    };
  },
});

export default eslintCompatPlugin({
  meta: { name: "pakshi" },
  rules: { "no-sql-in-insert": noSqlInInsert, "no-unchecked-rows": noUncheckedRows },
});
