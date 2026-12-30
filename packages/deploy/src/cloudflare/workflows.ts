import {
  deleteWorkflow as removeWorkflow,
  getWorkflow,
  updateWorkflow,
} from "@distilled.cloud/cloudflare/workflows";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Account } from "./account.ts";
import { call, orNull } from "./client.ts";

const permission = "Workers Scripts: Edit";

export const findWorkflow = Effect.fn("findWorkflow")(function* (name: string) {
  const { id } = yield* Account;
  const found = yield* orNull(
    call({
      doing: `look for the workflow ${name}`,
      permission,
      operation: getWorkflow({ accountId: id, workflowName: name }),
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
    operation: updateWorkflow({ accountId: id, workflowName: name, scriptName: worker, className }),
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
      operation: removeWorkflow({ accountId: id, workflowName: name }),
      answer: Schema.Unknown,
    }),
  );
});
