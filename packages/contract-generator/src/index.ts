import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { Array, Codegen, SchemaAST, SchemaRepresentation, type Schema } from "effect";

export async function writeDeclarations(
  path: string,
  schemas: Readonly<Record<string, Schema.Top>>,
) {
  const entries = Object.entries(schemas);
  if (!Array.isArrayNonEmpty(entries)) throw new Error("Expected at least one public schema");

  const roots = Array.map(entries, ([, schema]) => SchemaAST.toType(schema.ast));
  const names = new Map(entries.map(([name, schema]) => [schema.ast, name]));
  const { representations, references } = SchemaRepresentation.toRepresentations(roots, {
    referencePolicy: ({ ast }) => names.get(ast),
  });
  const module = new Codegen.Module();
  module.addSchemas(Object.fromEntries(Array.zip(Object.keys(schemas), representations)), {
    references,
    typeOnly: true,
  });
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, module.print());
}
