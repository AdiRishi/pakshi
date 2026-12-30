import { ProviderLive, WorkflowResource } from "@alchemy.run/cloudflare/Workflows/Workflow";
import { getWorkflow } from "@distilled.cloud/cloudflare/workflows";
import { stripUnowned } from "alchemy/AdoptPolicy";
import * as Provider from "alchemy/Provider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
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

export const findWorkflow = Effect.fn("findWorkflow")(function* (expected: string | Workflow) {
  const name = typeof expected === "string" ? expected : expected.workflowName;
  const { id } = yield* Account;
  const found = yield* orNull(
    call({
      doing: `look for the workflow ${name}`,
      permission,
      operation: getWorkflow({ accountId: id, workflowName: name }),
      answer: Target,
    }),
  );
  if (found && typeof expected !== "string") yield* checkTarget(name, found, expected);
  return found !== null;
});

const provider = (expected: Workflow) =>
  Provider.effect(
    WorkflowResource,
    Effect.gen(function* () {
      const live = yield* WorkflowResource.Provider;
      return {
        ...live,
        // Explicit workflow names have no Alchemy tag. Only claim the class of the checked Worker.
        read: Effect.fnUntraced(function* (input) {
          const found = yield* live.read!(input);
          if (!found) return;
          yield* checkTarget(expected.workflowName, found, expected);
          return stripUnowned(found);
        }),
      };
    }),
  ).pipe(Layer.provide(ProviderLive()));

/**
 * Lets Cloudflare Workflows run a class of a Worker. A version with the class must be deployed by
 * then, and 0% of the visitors are enough.
 */
export const createWorkflow = (workflow: Workflow) =>
  Effect.asVoid(
    provision({
      doing: `create the workflow ${workflow.workflowName}`,
      permission,
      resource: Effect.flatMap(WorkflowResource, (make) => make("Workflow", workflow)),
      provider: provider(workflow),
    }),
  );

/** Also ends its runs. */
export const deleteWorkflow = (workflow: Workflow) =>
  removeResource({
    doing: `delete the workflow ${workflow.workflowName}`,
    permission,
    resource: Effect.flatMap(WorkflowResource, (make) => make("Workflow", workflow)),
    provider: provider(workflow),
  });
