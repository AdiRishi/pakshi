import type { Installation, Outcome, Wish } from "@repo/cloud-projects";

import type { buildRuntime, buildSite } from "../builds.ts";
import type { OpenProject } from "../project.ts";

export interface Tools {
  readonly installation: Installation;
  readonly masterSecret: string;
  readonly editions: Record<
    "one" | "two" | "broken" | "selling" | "can't start",
    Awaited<ReturnType<typeof buildSite>>
  >;
  readonly runtimes: Record<"first" | "second", Awaited<ReturnType<typeof buildRuntime>>>;
  /** A project of this scenario, which is deleted at the end. */
  readonly open: (name: string) => OpenProject;
  readonly say: (what: string, ...details: readonly unknown[]) => void;
}

/** What a method found, if nothing kept it from that. */
export function foundBy<Found>(outcome: Outcome<Found>) {
  if (outcome.status !== "done") throw new Error(outcome.reason);
  return outcome;
}

export const online = (
  build: string,
  { version }: { readonly version: string },
  domain: string | null = null,
): Wish => ({ state: "online", build, runtime: version, domain, visitors: "asia" });

const patience = 240_000;
/** Asks again until the answer is right, and gives up after four minutes. */
export async function until<A>(ask: () => Promise<A>, isRight: (answer: A) => boolean) {
  const start = Date.now();
  for (;;) {
    const answer = await ask();
    const seconds = Math.round((Date.now() - start) / 1000);
    if (isRight(answer) || Date.now() > start + patience)
      return { isRight: isRight(answer), seconds, answer };
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}
