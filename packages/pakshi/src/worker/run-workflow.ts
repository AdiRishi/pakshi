import { jobRetries } from "@repo/definition/hosting";
import type { Facts } from "@repo/module/log";
import type { ValueObject } from "@repo/module/site";

import type { Ask } from "../calling/calls.ts";
import type { CloudflareStep, RunEvent, StepPlace } from "../calling/cloudflare-workflows.ts";
import { runIn, type Context } from "../calling/context.ts";
import { decode } from "../data/decode.ts";
import type { HandlerRegistry } from "../handlers/registry.ts";
import type { Step } from "../handlers/workflows.ts";
import { isRefusal, RefusalError } from "../refusal.ts";
import { now } from "../time.ts";
import { tellFailure } from "./log.ts";

/** As a job has them: what a step needs gets almost six hours to recover. */
const settings = {
  retries: { limit: jobRetries, delay: "20 seconds", backoff: "exponential" },
} as const;

/** A refusal is an answer: trying again gives the same one. Cloudflare would only keep its message. */
async function answerOf<T>(run: () => Promise<T>) {
  try {
    // Cloudflare ends the whole run, in silence, for an answer that it can't keep. This throws first.
    return { ok: structuredClone(await run()) };
  } catch (error) {
    if (isRefusal(error)) return { refused: error.cause };
    throw error;
  }
}

/** What staff read about a refusal that ended a run. */
const refusalOf = ({ code, message, cause }: RefusalError) => ({
  code,
  says: cause.says ?? message,
});

interface StartedStep extends StepPlace {
  isDone: boolean;
}

/** What the author's code gets, on top of Cloudflare's step. */
function stepOf(
  cloudflare: CloudflareStep,
  context: Context,
  started: StartedStep[],
  facts: Facts,
): Step {
  return {
    async do(name, run) {
      const count = 1 + started.filter((step) => step.name === name).length;
      const step = { name, count, isDone: false };
      started.push(step);
      const inStep = { ...context, run: `${context.run}/${name}/${count}` };
      const answer = await cloudflare.do(name, settings, () =>
        runIn(inStep, () =>
          answerOf(run).catch((error: Error) => {
            tellFailure("A step failed", context.work, { ...facts, step: name }, error);
            throw error;
          }),
        ),
      );
      if ("refused" in answer) throw new RefusalError(answer.refused);
      step.isDone = true;
      return answer.ok;
    },
    async sleep(name, until) {
      if (!(until instanceof Date)) return cloudflare.sleep(name, until);
      // Cloudflare refuses a time that has passed, and asking it takes a moment.
      if (until.getTime() - now().getTime() < 1000) return;
      await cloudflare.sleepUntil(name, until);
    },
  };
}

async function isPaused({ workflows }: Context, id: string) {
  if (!workflows) return false;
  try {
    const instance = await workflows.get(id);
    const { status } = await instance.status();
    return status === "paused" || status === "waitingForPause";
  } catch {
    // An unavailable status must not hide the original failure from staff.
    return false;
  }
}

/**
 * Runs a workflow of the site, from the beginning each time that Cloudflare wakes it up. The steps
 * that are done only give their answers again.
 */
export async function runWorkflow(
  { workflows }: HandlerRegistry,
  { payload, instanceId }: RunEvent,
  cloudflare: CloudflareStep,
  context: Context,
  ask: Ask,
) {
  const { workflow, input } = payload;
  const started: StartedStep[] = [];
  const facts = { handler: `workflow:${workflow}` };
  try {
    const current = workflows.get(workflow);
    if (!current || payload.inputVersion !== (await current.inputVersion()))
      throw new RefusalError({
        code: "condition",
        message: `This version of the site cannot read the saved input for "${workflow}". Ask the developer to restore a compatible workflow before trying again.`,
      });
    const step = stepOf(cloudflare, context, started, facts);
    // SAFETY: `start` wrote an object with the fields of the workflow.
    await runIn(context, () => current.run({ input: decode(input) as ValueObject, step }));
  } catch (error) {
    if (!isRefusal(error) && (await isPaused(context, instanceId))) throw error;
    tellFailure("A workflow failed", context.work, facts, error);
    const report = "Tell staff that it failed";
    // Restarting from the beginning would repeat steps completed before an upgrade.
    const from = started.find(({ isDone }) => !isDone) ?? { name: report, count: 1 };
    await cloudflare.do(report, settings, () =>
      runIn(context, () =>
        ask("workflows.failed", {
          workflow,
          id: instanceId,
          from: { name: from.name, count: from.count },
          error: error instanceof Error ? error.message : String(error),
          refusal: isRefusal(error) ? refusalOf(error) : null,
        }),
      ),
    );
    // Cloudflare writes the whole message of what comes out of here into the log.
    throw context.work.isOnline ? new Error("The workflow failed. Its own line says why.") : error;
  }
}
