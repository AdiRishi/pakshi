import type { Bindings } from "./bindings.ts";
import { directory } from "./contract.ts";

/** Cloudflare takes so many messages at once. */
const batchSize = 100;

/** Every minute. It puts one message for each project into the queue, which spreads the work. */
export async function tick({ DIRECTORY, JOBS }: Bindings) {
  const prefix = directory.project("");
  let cursor: string | null = null;
  do {
    const page: KVNamespaceListResult<unknown> = await DIRECTORY.list({ prefix, cursor });
    const messages = page.keys.map(({ name }) => ({
      body: { project: name.slice(prefix.length), job: null },
    }));
    for (let at = 0; at < messages.length; at += batchSize)
      await JOBS.sendBatch(messages.slice(at, at + batchSize));
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor !== null);
}
