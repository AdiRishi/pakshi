import type { Json } from "@repo/protocol";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaAST from "effect/SchemaAST";
import * as SchemaIssue from "effect/SchemaIssue";

export class InvalidInput extends Schema.TaggedError<
  InvalidInput,
  { readonly brand: unique symbol }
>()("InvalidInput", {
  message: Schema.String,
}) {}

function accepted(ast: SchemaAST.AST) {
  const names = SchemaAST.isObjects(ast) ? ast.propertySignatures.map(({ name }) => name) : [];
  return names.length ? `Accepted: ${names.join(", ")}.` : "None are accepted here.";
}

const listProblems = SchemaIssue.makeFormatterStandardSchemaV1({
  leafHook: (issue) =>
    issue._tag === "UnexpectedKey"
      ? `Unknown property. ${accepted(issue.ast)}`
      : SchemaIssue.defaultLeafHook(issue),
});

const describe = (issue: SchemaIssue.Issue) =>
  listProblems(issue)
    .issues.map(({ path = [], message }) => {
      const place = path.map((key) => String(key instanceof Object ? key.key : key)).join(".");
      return place ? `${place}: ${message}` : message;
    })
    .join("\n");

/** The parts of a multipart form, by name. */
type Parts = Readonly<Record<string, string | File>>;

/**
 * Checks what a caller sent, and refuses properties that the schema does not have. The error has
 * one line for each problem, with the property's path.
 */
export function decodeInput<Input>(schema: Schema.Decoder<Input>) {
  const decode = Schema.decodeUnknownEffect(schema, { onExcessProperty: "error", errors: "all" });
  return (value: Json | Parts): Effect.Effect<Input, InvalidInput> =>
    Effect.mapError(decode(value), ({ issue }) => new InvalidInput({ message: describe(issue) }));
}

/** Reads the JSON in a download's `query` parameter, and checks it like any other input. */
export function decodeQuery<Input>(schema: Schema.Codec<Input, Json>) {
  const decode = decodeInput(Schema.fromJsonString(schema));
  return (request: Request) => decode(new URL(request.url).searchParams.get("query") ?? "");
}
