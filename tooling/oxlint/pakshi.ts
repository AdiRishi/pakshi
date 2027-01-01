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

const noImplicitClock = defineRule({
  meta: {
    type: "problem",
    messages: {
      clock: "Read Clock.currentTimeMillis in Effect or pass the current instant into pure code.",
    },
  },
  create: (context) => ({
    MemberExpression(node) {
      const owner = nameIn(node.object);
      const field = nameIn(node);
      if ((owner === "Date" && field === "now") || (owner === "Temporal" && field === "Now"))
        context.report({ node, messageId: "clock" });
    },
    NewExpression(node) {
      if (nameIn(node.callee) === "Date" && !node.arguments.length)
        context.report({ node, messageId: "clock" });
    },
  }),
});

const calendarMath = defineRule({
  meta: {
    type: "problem",
    messages: {
      parse:
        "Use parseInstant for an offset timestamp, momentOf for local input or isDay for a date from @repo/definition/time.",
      zone: "Use zoned or dayOf from @repo/definition/time. Locale output is only for display.",
      calendar:
        "Use calendar arithmetic from @repo/definition/time. A calendar day need not last 24 hours.",
    },
  },
  create: (context) => ({
    CallExpression(node) {
      const name = nameIn(node.callee);
      const [value] = node.arguments;
      if (
        name === "dayOf" &&
        value?.type === "BinaryExpression" &&
        ["+", "-"].includes(value.operator) &&
        /\b(?:days?|86_?400_?000)\b/u.test(context.sourceCode.getText(value))
      )
        context.report({ node, messageId: "calendar" });
      if (node.callee.type !== "MemberExpression") return;
      if (nameIn(node.callee.object) === "Date" && name === "parse")
        context.report({ node, messageId: "parse" });
      if (name?.startsWith("setUTC")) context.report({ node, messageId: "calendar" });
      if (
        name === "toZonedDateTimeISO" ||
        (name === "replace" &&
          /toLocale(?:Date|Time)?String\(/u.test(context.sourceCode.getText(node.callee.object)))
      )
        context.report({ node, messageId: "zone" });
    },
    NewExpression(node) {
      const [value] = node.arguments;
      if (
        nameIn(node.callee) === "Date" &&
        value?.type === "Literal" &&
        typeof value.value === "string" &&
        /T\d\d:\d\d/u.test(value.value) &&
        !/(Z|[+-]\d\d:\d\d)$/u.test(value.value)
      )
        context.report({ node, messageId: "parse" });
      if (
        nameIn(node.callee) === "DateTimeFormat" &&
        value?.type === "Literal" &&
        (value.value === "sv-SE" || value.value === "en-CA")
      )
        context.report({ node, messageId: "zone" });
    },
  }),
});

const callsDecimalsOf = (node: ESTree.Node) =>
  node.type === "CallExpression" && nameIn(node.callee) === "decimalsOf";

/** `price.minorUnits` and `price.$money[0]`, which carry a currency that a plain sum would forget. */
const isAmount = (node: ESTree.Node) =>
  node.type === "MemberExpression" &&
  (nameIn(node) === "minorUnits" ||
    (node.property.type === "Literal" &&
      node.property.value === 0 &&
      nameIn(node.object) === "$money"));

/** A sort only looks at the sign of the difference. */
const isInSort = ({ parent }: ESTree.BinaryExpression) =>
  parent.type === "ArrowFunctionExpression" &&
  parent.parent.type === "CallExpression" &&
  ["sort", "toSorted"].includes(nameIn(parent.parent.callee) ?? "");

const numberMath = defineRule({
  meta: {
    type: "problem",
    messages: {
      precision:
        "Fewer digits hide an error of binary fractions, and change large amounts. Use exact or proportion from @repo/definition/numbers/server, or from numbers/site in a browser or a site.",
      scale:
        "Use decimalText, unitsIn, wholeOf or moneyFormat from @repo/definition/numbers. They never go through a binary fraction.",
      amount:
        "Math with an amount loses its currency, and digits once it is large. Use moneyOf or fromWire from @repo/definition/numbers/server, or from numbers/site in a browser or a site.",
      marks:
        "A comma can stand between thousands. Use readDecimal or readAmount from @repo/definition/numbers and say who wrote the text.",
    },
  },
  create: (context) => ({
    BinaryExpression(node) {
      if (
        ["+", "-", "*", "/", "%"].includes(node.operator) &&
        (isAmount(node.left) || isAmount(node.right)) &&
        !isInSort(node)
      )
        context.report({ node, messageId: "amount" });
      if (
        node.operator === "**" &&
        node.left.type === "Literal" &&
        node.left.value === 10 &&
        callsDecimalsOf(node.right)
      )
        context.report({ node, messageId: "scale" });
    },
    CallExpression(node) {
      const name = nameIn(node.callee);
      const [value] = node.arguments;
      if (name === "toPrecision") context.report({ node, messageId: "precision" });
      if (name === "toFixed" && value && callsDecimalsOf(value))
        context.report({ node, messageId: "scale" });
      if ((name !== "Number" && name !== "parseFloat") || value?.type !== "CallExpression") return;
      const [mark] = value.arguments;
      if (
        ["replace", "replaceAll"].includes(nameIn(value.callee) ?? "") &&
        mark?.type === "Literal" &&
        mark.value === ","
      )
        context.report({ node, messageId: "marks" });
    },
  }),
});

export default eslintCompatPlugin({
  meta: { name: "pakshi" },
  rules: {
    "no-implicit-clock": noImplicitClock,
    "calendar-math": calendarMath,
    "number-math": numberMath,
    "no-sql-in-insert": noSqlInInsert,
    "no-unchecked-rows": noUncheckedRows,
    "no-never-assertion": noNeverAssertion,
  },
});
