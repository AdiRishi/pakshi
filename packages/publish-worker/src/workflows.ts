import * as Schema from "effect/Schema";

import { cloudflare, CloudflareError, json, type CloudflareAuth } from "./api.ts";

const registration = Schema.is(
  Schema.Struct({
    name: Schema.String,
    class_name: Schema.String,
    script_name: Schema.String,
    script_deleted: Schema.optionalKey(Schema.Boolean),
  }),
);

const className = "DynamicWorkflow";

export async function registerWorkflow(auth: CloudflareAuth, name: string) {
  const path = "/workflows/" + encodeURIComponent(name);
  async function registered() {
    const result = await cloudflare(auth, path);
    if (
      !registration(result) ||
      result.name !== name ||
      result.class_name !== className ||
      result.script_name !== name ||
      result.script_deleted
    )
      throw new Error(`Workflow ${name} does not belong to the expected Worker and class.`);
  }
  try {
    await registered();
  } catch (error) {
    if (!(error instanceof CloudflareError && error.status === 404 && error.codes.includes(10200)))
      throw error;
  }
  await cloudflare(auth, path, json("PUT", { script_name: name, class_name: className }));
  await registered();
}
