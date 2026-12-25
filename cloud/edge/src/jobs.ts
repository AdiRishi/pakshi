import { deadQueueEnding } from "@repo/definition/hosting";
import { type JobDelivery, type JobOutcome, type Json } from "@repo/definition/wire";
import { WorkerEntrypoint } from "cloudflare:workers";

import type { Bindings } from "./bindings.ts";
import { jobsAMinute, jobSeconds } from "./limits.ts";
import { directory, type ProjectProps } from "./names.ts";
import { isMissing, runtimeOf } from "./project-workers.ts";
import { type Counting, usageOf } from "./usage.ts";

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
    const limit = { most: jobsAMinute, seconds: 60 };
    if (!(await usageOf(this.env, project).take("jobs", messages.length, limit)))
      throw new Error(`${project} has sent its ${jobsAMinute} jobs for this minute.`);
    await this.env.JOBS.sendBatch(messages.map(({ body: job }) => ({ body: { project, job } })));
  }
}

type Delivery = Pick<Bindings, "RUNTIMES" | "DIRECTORY"> & {
  readonly JOBS: Pick<Bindings["JOBS"], "send">;
} & Counting;

async function ask(env: Delivery, project: string, path: string, body?: JobDelivery) {
  const response = await runtimeOf(env.RUNTIMES, project, { door: "platform" }).fetch(
    `https://runtime${path}`,
    { method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(jobSeconds * 1000) },
  );
  if (!response.ok) throw new Error(`The Runtime answered ${response.status}.`);
  return response;
}

/** A script can also be missing because it isn't there everywhere yet. */
async function isDeleted({ DIRECTORY }: Delivery, project: string) {
  try {
    return (await DIRECTORY.get(directory.gone(project))) !== null;
  } catch {
    return false;
  }
}

async function deliver(message: Message<ProjectMessage>, dead: boolean, env: Delivery) {
  const { id, body, attempts } = message;
  const { project, job } = body;
  const usage = usageOf(env, project);
  // The clock and a job that the queue has given up only write into the project's database.
  const isWork = job !== null && !dead;
  try {
    if (isWork && !(await usage.startJob(id))) {
      // As a new message, because the queue gives up after some attempts, and this wasn't one.
      await env.JOBS.send(body, { delaySeconds: 60 });
      return message.ack();
    }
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
    if (error instanceof Error && isMissing(error) && (await isDeleted(env, project)))
      return message.ack();
    console.error(`A message for ${project} failed.`, error);
    // The clock comes again in a minute by itself.
    if (job === null) message.ack();
    else message.retry();
  } finally {
    // Without it, the job counts until its time is over.
    if (isWork) await usage.endJob(id).catch(console.error);
  }
}

/** Each message succeeds or fails alone, so no project can make the queue repeat another's work. */
export async function deliverAll({ queue, messages }: MessageBatch<ProjectMessage>, env: Delivery) {
  const dead = queue.endsWith(deadQueueEnding);
  await Promise.all(messages.map((message) => deliver(message, dead, env)));
}
