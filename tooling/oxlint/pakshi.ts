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

export default eslintCompatPlugin({
  meta: { name: "pakshi" },
  rules: { "no-sql-in-insert": noSqlInInsert },
});
