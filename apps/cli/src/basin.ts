import { createHash } from "node:crypto";

import * as Schema from "effect/Schema";

export const operations = ["plan", "apply", "upgrade", "destroy"] as const;

export const Installation = Schema.Struct({
  account: Schema.NonEmptyString,
  kind: Schema.Literals(["host", "site"]),
  name: Schema.NonEmptyString,
  action: Schema.Literals([...operations, "install", "preview-destroy"]),
});
export type Installation = typeof Installation.Type;

export function basinNames(kind: Installation["kind"], name: string) {
  // Cloudflare limits Worker names with previews to 54 characters.
  const prefix =
    name.length <= 36
      ? `pakshi-${kind}-${name}`
      : `pakshi-long-${createHash("sha256").update(name).digest("hex").slice(0, 32)}`;
  const bucket = `${prefix}-visits`;
  return { worker: `${prefix}-state`, bucket, stream: bucket.replaceAll("-", "_") };
}

const Change = Schema.Literals(["create", "noop", "update", "delete"]);
export type Change = typeof Change.Type;
export const Outcome = Schema.Union([
  Schema.Struct({ bucket: Change, stream: Change }),
  Schema.Struct({ error: Schema.Literals(["occupied", "unsafe", "notEmpty", "failed"]) }),
]);
export type Outcome = typeof Outcome.Type;
