import { type Fields, usualMostMb } from "@repo/definition";
import { acceptsOf, inside, problemAt, refuseProblems } from "@repo/fields";
import { checkFile } from "@repo/files";
import * as Effect from "effect/Effect";

import { readFields, showFields } from "../actions/fill-in.ts";
import type { DataInput } from "../contract/index.ts";

/** Checks what a page passes to a query or an action. The site has checked the simple ones itself. */
export const readInput = Effect.fn("data.read_input")(function* ({
  fields,
  values,
  files,
}: DataInput<"data.read_input">) {
  const isFile = ([, { kind }]: [string, Fields[string]]) => kind === "file" || kind === "image";
  const others = Object.fromEntries(Object.entries(fields).filter((one) => !isFile(one)));
  const { stored, problems } = yield* readFields(others, values);
  const ofFiles = yield* Effect.forEach(Object.entries(fields).filter(isFile), ([name, field]) => {
    const place = inside([], name, field);
    const file = files[name];
    const isOptional = "optional" in field && field.optional;
    if (!file) return Effect.succeed(isOptional ? [] : [problemAt(place, { is: "required" })]);
    const accepts = acceptsOf(field);
    return checkFile(file, accepts, accepts.maxMb ?? usualMostMb).pipe(
      Effect.as([]),
      Effect.catchTag("Refusal", ({ message, says = message, fix }) =>
        Effect.succeed([problemAt(place, { is: "refused file", why: says, fix })]),
      ),
    );
  });
  yield* refuseProblems("input", [...problems, ...ofFiles.flat()]);
  const [read = {}] = yield* showFields(others, [stored]);
  return read;
});
