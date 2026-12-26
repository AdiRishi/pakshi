import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Account } from "./account.ts";
import { at, call, orNull } from "./client.ts";

const permission = "Workers Scripts: Edit";

export const findWorkflow = Effect.fn("findWorkflow")(function* (name: string) {
  const { id } = yield* Account;
  const found = yield* orNull(
    call({
      doing: `look for the workflow ${name}`,
      permission,
      method: "GET",
      path: at`/accounts/${id}/workflows/${name}`,
      answer: Schema.Struct({ name: Schema.String }),
    }),
  );
  return found !== null;
});

/**
 * Lets Cloudflare Workflows run a class of a Worker. A version with the class must be deployed by
 * then, and 0% of the visitors are enough.
 */
export const createWorkflow = Effect.fn("createWorkflow")(function* (
  name: string,
  worker: string,
  className: string,
) {
  const { id } = yield* Account;
  yield* call({
    doing: `create the workflow ${name}`,
    permission,
    method: "PUT",
    path: at`/accounts/${id}/workflows/${name}`,
    body: { script_name: worker, class_name: className },
    answer: Schema.Unknown,
  });
});

/** Also ends its runs. */
export const deleteWorkflow = Effect.fn("deleteWorkflow")(function* (name: string) {
  const { id } = yield* Account;
  yield* orNull(
    call({
      doing: `delete the workflow ${name}`,
      permission,
      method: "DELETE",
      path: at`/accounts/${id}/workflows/${name}`,
      answer: Schema.Unknown,
    }),
  );
});
