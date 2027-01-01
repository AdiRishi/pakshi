import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";

import { textOfCommit } from "@repo/cloud-contract";
import { packedBuild, serveFakeCloud } from "@repo/cloud-projects/testing";
import { listen } from "@repo/cloud-projects/testing/listen";
import { onComputer, shopBackup } from "@repo/cloud-projects/testing/own-site";
import { backupCalls, databaseCalls, fillSite } from "@repo/deploy";
import * as Effect from "effect/Effect";
import type { TestProject } from "vitest/node";
import { z } from "zod";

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

/** Git packs the objects that the command sends after its update to main. */
function sourcePack() {
  const cwd = mkdtempSync(join(tmpdir(), "pakshi-push-"));
  try {
    const git = (input: string, ...args: string[]) => execFileSync("git", args, { cwd, input });
    git("", "init", "--bare", "-q", "--object-format=sha1");
    const tree = git("", "mktree").toString().trim();
    const save = (parent: string | null, message: string) => {
      const text = textOfCommit({ tree, parent, seconds: 1_800_000_000, message });
      return git(text, "hash-object", "-w", "-t", "commit", "--stdin").toString().trim();
    };
    const first = save(null, "First site");
    const next = save(first, "New site");
    const pack = git(next + "\n", "pack-objects", "--stdout", "--revs");
    return new Response(new Uint8Array(pack), { headers: { "X-First": first, "X-Next": next } });
  } finally {
    rmSync(cwd, { recursive: true });
  }
}

const Restore = z.object({
  url: z.string(),
  headers: z.record(z.string(), z.string()),
  interrupt: z.boolean(),
});

/** The fake account needs Node, and the tests of a site run in a Worker. */
export default async function start(project: TestProject) {
  const accounts = new Map<string, Awaited<ReturnType<typeof serveFakeCloud>>>();
  const folder = mkdtempSync(join(tmpdir(), "pakshi-copy-"));
  let copy: ReturnType<typeof shopBackup> | undefined;
  const backup = () => (copy ??= shopBackup(join(folder, "shop")));
  const server = await listen(async (request) => {
    const { method, url } = request;
    if (url === "/backup") return new Response((await backup()).about.id);
    if (url === "/push") return sourcePack();
    if (!url) return new Response(null, { status: 400 });
    const { pathname, searchParams } = new URL(url, "http://localhost");
    const hosted = accounts.get(pathname);
    if (hosted && method === "GET")
      return Response.json(hosted.bookings(searchParams.get("project")!));
    if (hosted && method === "PUT") {
      const { url, headers, interrupt } = Restore.parse(JSON.parse(await text(request)));
      const door = { who: "The Runtime", url, headers: Effect.succeed(headers) };
      const runtime = { ...backupCalls(door), ...databaseCalls(door) };
      let stopped = false;
      const transfer = fillSite(runtime, await backup(), { accounts: [], files: [] });
      try {
        await onComputer(transfer, (input, init) => {
          const request = new Request(input, init);
          if (
            interrupt &&
            request.method === "PUT" &&
            new URL(request.url).pathname === "/deploy/file"
          ) {
            stopped = true;
            return Promise.resolve(new Response("Upload interrupted", { status: 500 }));
          }
          return hosted.account.fetch(request);
        });
      } catch (error) {
        if (!stopped) throw error;
        return new Response(null, { status: 503 });
      }
      return new Response(null, { status: 204 });
    }
    if (method === "DELETE") {
      hosted?.stop();
      accounts.delete(url);
      return new Response(null, { status: 204 });
    }
    if (method !== "POST") return new Response(null, { status: 405 });
    const cloud = await serveFakeCloud();
    accounts.set(url, cloud);
    const { address, domains, engine, secrets } = cloud;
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
    for (const cloud of accounts.values()) cloud.stop();
    rmSync(folder, { recursive: true });
  };
}
