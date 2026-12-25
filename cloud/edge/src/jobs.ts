import { deadQueueEnding, type JobDelivery, type JobOutcome, type Json } from "@repo/definition";
import { WorkerEntrypoint } from "cloudflare:workers";

import type { Bindings } from "./bindings.ts";
import type { ProjectProps } from "./contract.ts";
import { checkRate, isMissing, runtimeOf } from "./projects.ts";

/** One queue serves all projects. */
export interface ProjectMessage {
  readonly project: string;
  /** What the project's Runtime wants back, or `null` for the clock. */
  readonly job: Json;
}

/** A queue as a project's Runtime knows it. It keeps in its database what it can't send now. */
export class JobQueue extends WorkerEntrypoint<Bindings, ProjectProps> {
  async sendBatch(messages: readonly { readonly body: Json }[]) {
    const { project } = this.ctx.props;
    await checkRate(this.env, project, "jobs");
    await this.env.JOBS.sendBatch(messages.map(({ body: job }) => ({ body: { project, job } })));
  }
}

/** A job that takes longer comes again, so that a project can't hold up the others for 15 minutes. */
const deadline = 5 * 60_000;

type Runtimes = Pick<Bindings, "RUNTIMES">;

async function ask(env: Runtimes, project: string, path: string, body?: JobDelivery) {
  const response = await runtimeOf(env.RUNTIMES, project, { door: "platform" }).fetch(
    `https://runtime${path}`,
    { method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(deadline) },
  );
  if (!response.ok) throw new Error(`The Runtime answered ${response.status}.`);
  return response;
}

async function deliver(message: Message<ProjectMessage>, dead: boolean, env: Runtimes) {
  const { body, attempts } = message;
  const { project, job } = body;
  try {
    if (job === null) {
      await ask(env, project, "/clock");
      return message.ack();
    }
    const response = await ask(env, project, "/job", { job, attempts, dead });
    // SAFETY: Pakshi's own Runtime answers.
    const { again } = (await response.json()) as JobOutcome;
    if (again === null) message.ack();
    else message.retry({ delaySeconds: again });
  } catch (error) {
    // The project was deleted.
    if (error instanceof Error && isMissing(error)) return message.ack();
    console.error(`A message for ${project} failed.`, error);
    // The clock comes again in a minute by itself.
    if (job === null) message.ack();
    else message.retry();
  }
}

/** Each message succeeds or fails alone, so no project can make the queue repeat another's work. */
export async function deliverAll({ queue, messages }: MessageBatch<ProjectMessage>, env: Runtimes) {
  const dead = queue.endsWith(deadQueueEnding);
  await Promise.all(messages.map((message) => deliver(message, dead, env)));
}
