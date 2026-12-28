import { expect } from "vitest";

import { buildOf, openWalks } from "./project.ts";

/** A search adds steps to a deployment. */
export const search = { articles: ["title"] };

/** Runs something for a process that dies at the first request, at the second, and so on. Gives how often it died. */
export async function dieEverywhere(dieAt: (at: number) => Promise<boolean>) {
  let at = 1;
  while (await dieAt(at)) at += 1;
  return at - 1;
}

/** Stops the deployment of a new build at each request, and lets the next run finish it. */
export const stopDeploymentEverywhere = (when: {
  readonly first: boolean;
  /** Whether the last request still did something. */
  readonly applied: boolean;
}) =>
  dieEverywhere(async (at) => {
    const walks = await openWalks();
    if (!when.first) await walks.deploy(buildOf("old"));
    await walks.wantBuild(buildOf("new", { search }), "second");
    const died = await walks.dieAt(at, when.applied);
    // Before a first deployment there is nothing to show.
    const nothing = when.first ? "new" : "nothing";
    expect((await walks.page())?.page ?? nothing).toMatch(/^(?:old|new)$/u);
    await walks.forgetTheDead();

    expect(await walks.converge(), `stopped at request ${at}`).toMatchObject({ status: "done" });
    expect(await walks.page()).toMatchObject({ page: "new", trusted: true });
    expect((await walks.page())?.release).toBe(walks.activated());
    expect([walks.account.databases.size, walks.account.buckets.size]).toEqual([1, 2]);
    expect([...walks.account.indexes]).toEqual([
      [
        "try-walks-id-search-1",
        {
          mark: "pakshi-cloud:try-walks-id",
          filters: new Set(["collection", "entry", "language"]),
        },
      ],
    ]);
    expect(walks.boundTo("AI_SEARCH")?.instance_name).toBe("try-walks-id-search-1");
    return died;
  });
