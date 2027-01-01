import { packedBuild, serveFakeCloud } from "@repo/cloud-projects/testing";
import { listen } from "@repo/cloud-projects/testing/listen";
import type { TestProject } from "vitest/node";

export type Cloud = Pick<
  Awaited<ReturnType<typeof serveFakeCloud>>,
  "address" | "domains" | "engine" | "secrets"
>;

declare module "vitest" {
  interface ProvidedContext {
    readonly accounts: string;
    readonly builds: { readonly [page: string]: ReturnType<typeof packedBuild> };
  }
}

/** The fake account needs Node, and the tests of a site run in a Worker. */
export default async function start(project: TestProject) {
  const accounts = new Map<string, () => void>();
  const server = await listen(async ({ method, url }) => {
    if (!url) return new Response(null, { status: 400 });
    if (method === "DELETE") {
      accounts.get(url)?.();
      accounts.delete(url);
      return new Response(null, { status: 204 });
    }
    if (method !== "POST") return new Response(null, { status: 405 });
    const { address, domains, engine, secrets, stop } = await serveFakeCloud();
    accounts.set(url, stop);
    return Response.json({ address, domains, engine, secrets } satisfies Cloud);
  });
  project.provide("accounts", server.address);
  project.provide("builds", {
    one: packedBuild("one"),
    mail: packedBuild("mail", { email: { from: "Walks <walks@example.org>" } }),
    two: packedBuild("two"),
    broken: packedBuild("broken page"),
    weather: packedBuild("weather", { secrets: ["WEATHER_KEY"] }),
    shop: packedBuild("shop", {
      secrets: ["WEATHER_KEY"],
      payments: { currencies: { GBP: "stripe" } },
    }),
  });
  return () => {
    server.stop();
    for (const stop of accounts.values()) stop();
  };
}
