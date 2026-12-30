import {
  getWorkflow,
  updateWorkflow,
  deleteWorkflow as removeWorkflow,
} from "@distilled.cloud/cloudflare/workflows";
import * as Provider from "alchemy/Provider";
import { Resource } from "alchemy/Resource";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { Account } from "./account.ts";
import { call, orNull } from "./client.ts";
import { CloudflareError } from "./errors.ts";
import { provision, removeResource } from "./provision.ts";

const permission = "Workers Scripts: Edit";

const Target = Schema.Struct({ scriptName: Schema.String, className: Schema.String });
type Target = typeof Target.Type;
type Workflow = Target & { readonly workflowName: string };

const checkTarget = (name: string, found: Target, expected: Target) =>
  found.scriptName === expected.scriptName && found.className === expected.className
    ? Effect.void
    : Effect.fail(
        new CloudflareError({
          doing: `check the workflow ${name}`,
          status: 409,
          codes: [],
          detail: "The workflow runs another Worker or class.",
        }),
      );

export const findWorkflow = Effect.fn("findWorkflow")(function* (expected: Workflow) {
  const name = expected.workflowName;
  const { id } = yield* Account;
  const found = yield* orNull(
    call({
      doing: `look for the workflow ${name}`,
      permission,
      operation: getWorkflow({ accountId: id, workflowName: name }),
      answer: Target,
    }),
  );
  if (found) yield* checkTarget(name, found, expected);
  return found !== null;
});

type Registration = Resource<"Pakshi.Workflow", Workflow, Workflow>;
const Registration = Resource<Registration>("Pakshi.Workflow");
const provider = Provider.succeed(Registration, {
  read: Effect.fnUntraced(function* ({ olds }) {
    return (yield* findWorkflow(olds)) ? olds : undefined;
  }),
  reconcile: Effect.fnUntraced(function* ({ news }) {
    const { id } = yield* Account;
    yield* call({
      doing: `create the workflow ${news.workflowName}`,
      permission,
      operation: updateWorkflow({ accountId: id, ...news }),
      answer: Schema.Unknown,
    });
    return news;
  }),
  delete: Effect.fnUntraced(function* ({ output: { workflowName } }) {
    const { id } = yield* Account;
    yield* orNull(
      call({
        doing: `delete the workflow ${workflowName}`,
        permission,
        operation: removeWorkflow({ accountId: id, workflowName }),
        answer: Schema.Unknown,
      }),
    );
  }),
});

/**
 * Lets Cloudflare Workflows run a class of a Worker. A version with the class must be deployed by
 * then, and 0% of the visitors are enough.
 */
export const createWorkflow = (workflow: Workflow) =>
  Effect.asVoid(
    provision({
      doing: `create the workflow ${workflow.workflowName}`,
      resource: Registration("Workflow", workflow),
      provider,
    }),
  );

/** Also ends its runs. */
export const deleteWorkflow = (workflow: Workflow) =>
  removeResource({
    doing: `delete the workflow ${workflow.workflowName}`,
    resource: Registration("Workflow", workflow),
    provider,
  });
