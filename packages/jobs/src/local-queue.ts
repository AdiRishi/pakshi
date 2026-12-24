import type { JobMessage, JobQueue } from "./jobs.ts";

interface Row {
  readonly id: string;
  readonly module: string;
  readonly name: string;
  readonly payload: string;
}

/**
 * Wraps the queue of a local site, which lives in memory and is lost whenever the Runtime starts
 * again. It records each job among the failures, with no attempts, until the job has run.
 */
export function localQueue(db: D1Database, queue: JobQueue, environment: string) {
  const record = ({ id, module, name, payload }: JobMessage) =>
    db
      .prepare(`INSERT INTO jobs_failures VALUES (?, ?, ?, ?, 'retrying', 0, '', ?)
        ON CONFLICT (id) DO UPDATE SET payload = excluded.payload WHERE attempts = 0`)
      .bind(id, module, name, JSON.stringify(payload), new Date().toISOString());
  return {
    async send(message: JobMessage) {
      await record(message).run();
      return queue.send(message);
    },
    async sendBatch(messages: { body: JobMessage }[]) {
      if (messages.length) await db.batch(messages.map(({ body }) => record(body)));
      return queue.sendBatch(messages);
    },
    /** Sends what was still waiting when the Runtime stopped. One of them can have started. */
    async resume() {
      const { results } = await db
        .prepare("SELECT id, module, name, payload FROM jobs_failures WHERE attempts = 0")
        .all<Row>();
      for (const { payload, ...job } of results)
        await queue.send({ environment, ...job, payload: JSON.parse(payload) });
    },
  } satisfies JobQueue & { resume: () => Promise<void> };
}
