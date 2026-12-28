import { dyingConnection } from "@repo/testing/cloudflare";

import type { Engine, openWalks } from "./project.ts";

interface Write {
  readonly method: "POST" | "PUT" | "DELETE";
  readonly path: string;
  readonly key?: string;
  readonly body?: RegExp;
  readonly action?: string;
}

export const interruptions = (writes: readonly Write[]) =>
  writes.flatMap((write) => [
    { ...write, action: write.action ?? write.path, when: "before" as const },
    { ...write, action: write.action ?? write.path, when: "after" as const },
  ]);

/** Stop the process before a provider write or after acceptance but before the reply. */
export async function stopAt(
  walks: Awaited<ReturnType<typeof openWalks>>,
  { when, method, path, key, body }: Write & { when: "before" | "after" },
  work: (cloud: Engine, fetch: typeof globalThis.fetch) => Promise<object> = (cloud) =>
    cloud.converge(walks.project, walks.record),
) {
  const { account } = walks;
  const stopped = dyingConnection(account.fetch, 1, when === "after");
  let dead = false;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (
      request.method === method &&
      url.pathname.endsWith(path) &&
      (key === undefined || url.searchParams.get("key") === key) &&
      (!body || body.test(await request.clone().text()))
    )
      dead = true;
    return dead ? stopped.fetch(request) : account.fetch(request);
  };
  await Promise.race([
    stopped.died,
    work(walks.cloudWith(fetch), fetch).then(() => {
      throw new Error(`Finished without reaching ${method} ${path}`);
    }),
  ]);
}
