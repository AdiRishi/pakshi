import { packedBuild, serveFakeCloud } from "@repo/cloud-projects/testing";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  interface ProvidedContext {
    readonly cloud: Pick<
      Awaited<ReturnType<typeof serveFakeCloud>>,
      "address" | "domains" | "runtime" | "secrets"
    >;
    readonly builds: { readonly [page: string]: ReturnType<typeof packedBuild> };
  }
}

/** The fake account needs Node, and the tests of a site run in a Worker. */
export default async function start(project: TestProject) {
  const { address, domains, runtime, secrets, stop } = await serveFakeCloud();
  project.provide("cloud", { address, domains, runtime, secrets });
  project.provide("builds", {
    one: packedBuild("one"),
    two: packedBuild("two"),
    broken: packedBuild("broken page"),
    shop: packedBuild("shop", {
      secrets: ["WEATHER_KEY"],
      payments: { currencies: { GBP: "stripe" } },
    }),
  });
  return stop;
}
