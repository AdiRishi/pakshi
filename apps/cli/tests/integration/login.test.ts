import { join } from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { loginRequest, type ProjectGrant } from "@repo/cloud-contract";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import { login, logout } from "../../src/commands/login.ts";
import { AsJson } from "../../src/output.ts";
import { openFolder, type OnFinish } from "../run-command.ts";

const site = "https://console.example";
const link = site + "/sites/tea-shop";
const preview = { project: "tea-shop", access: "preview" } as const;
const email = "owner@example.com";
const code = "WXYZ-BCDF";

const Finish = Schema.Struct({
  code: Schema.String,
  secret: Schema.String,
  project: Schema.optionalKey(Schema.String),
});

async function computer(onTestFinished: OnFinish) {
  const env: NodeJS.ProcessEnv = {};
  const folder = await openFolder(onTestFinished, env);
  env.XDG_CONFIG_HOME = join(folder.path, ".config");
  let approved: URL;
  let grant: ProjectGrant | null;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url === site + "/api/login") {
      if (request.method === "DELETE" && request.headers.get("authorization") === "Bearer issued")
        return new Response(null, { status: 204 });
      if (request.method === "POST") {
        const payload = Schema.decodeUnknownSync(Finish)(await request.json());
        if (
          payload.code === code &&
          payload.project === (approved.searchParams.get("project") ?? undefined) &&
          loginRequest(payload.secret, payload.project) === approved.searchParams.get("request")
        )
          return Response.json({ email, token: "issued", grant });
      }
    }
    return Response.json({ _tag: "Refused", reason: "No matching approval." }, { status: 409 });
  };
  const run = <A, E>(work: Effect.Effect<A, E, Effect.Services<ReturnType<typeof login>>>) =>
    work.pipe(
      Effect.provide(NodeServices.layer),
      Effect.provideService(AsJson, true),
      Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown(env)),
      Effect.provideService(FetchHttpClient.Fetch, fetch),
      Effect.runPromise,
    );
  return {
    ...folder,
    env,
    start: async (project: string | null) => {
      const { data } = await run(login({ project, code: null }));
      if (!("url" in data)) throw new Error("Missing approval link");
      return data.url;
    },
    approve: (url: string, choice: ProjectGrant | null) => {
      approved = new URL(url);
      grant = choice;
    },
    finish: (project: string | null = null) => run(login({ project, code })),
    disconnect: () => run(logout),
  };
}

it("binds the browser's choice to the project link across separate CLI invocations", async ({
  onTestFinished,
}) => {
  const { pakshi, approve, finish, disconnect } = await computer(onTestFinished);
  const start = await pakshi("login", "--project", link, "--json");
  expect(start.code).toBe(0);
  const Link = Schema.fromJsonString(Schema.Struct({ url: Schema.String }));
  const url = new URL(Schema.decodeSync(Link)(start.stdout).url);
  expect(url.origin + url.pathname).toBe(site + "/connect");
  expect(url.searchParams.get("project")).toBe("tea-shop");
  expect(url.searchParams.has("access")).toBe(false);
  approve(url.href, preview);
  const result = await finish();
  expect(result.data).toEqual({ email, origin: site, grant: preview });
  expect(result.text).toContain("tea-shop");
  expect(result.text).toContain("npx pakshi preview");
  expect(result.text).not.toContain("issued");
  await expect(disconnect()).resolves.toMatchObject({ data: { hasEnded: true } });
});

it.for([
  { scope: "an operator", grant: null },
  { scope: "another project", grant: { project: "bakery", access: "production" } as const },
])(
  "refuses approval for $scope when signing in to the tea shop",
  async ({ grant }, { onTestFinished }) => {
    const { start, approve, finish } = await computer(onTestFinished);
    const url = await start(link);
    approve(url, grant);
    await expect(finish()).rejects.toMatchObject({ _tag: "Refused" });
    await expect(start(link)).resolves.toContain("project=tea-shop");
  },
);

it("refuses to switch consoles or sites while completing the code", async ({ onTestFinished }) => {
  const { start, approve, finish, env } = await computer(onTestFinished);
  env.PAKSHI_CLOUD = site;
  const url = await start(link);
  approve(url, { ...preview, access: "production" });
  await expect(finish("https://other.example/sites/tea-shop")).rejects.toMatchObject({
    _tag: "Refused",
  });
  await expect(finish(site + "/sites/bakery")).rejects.toMatchObject({ _tag: "Refused" });
  const result = await finish(link + "/");
  expect(result.data).toEqual({
    email,
    origin: site,
    grant: { project: "tea-shop", access: "production" },
  });
  expect(result.text).toContain("production");
  expect(result.text).not.toContain("preview");
  await expect(start(null)).rejects.toMatchObject({ _tag: "Refused" });
});

it("leaves an operator login separate from project approval", async ({ onTestFinished }) => {
  const { start, approve, finish, disconnect, env } = await computer(onTestFinished);
  env.PAKSHI_CLOUD = site;
  const url = await start(null);
  expect(new URL(url).searchParams.has("project")).toBe(false);
  approve(url, null);
  await expect(finish()).resolves.toMatchObject({ data: { email, grant: null } });
  await expect(start(link)).rejects.toMatchObject({ _tag: "Refused" });
  await expect(disconnect()).resolves.toMatchObject({ data: { hasEnded: true } });
});

it("rejects a non-project link or an access choice even with an operator address set", async ({
  onTestFinished,
}) => {
  const { start, env } = await computer(onTestFinished);
  env.PAKSHI_CLOUD = site;
  for (const url of [
    site,
    site + "/sites/Bad",
    link + "?access=production",
    "http://console.example/sites/tea-shop",
  ]) {
    await expect(start(url)).rejects.toMatchObject({ _tag: "Refused" });
  }
});

it("keeps a deploy key from taking over a preview login", async ({ onTestFinished }) => {
  const { start, approve, finish, pakshi, write, env } = await computer(onTestFinished);
  await write("package.json", JSON.stringify({ dependencies: { pakshi: "1.0.0" } }));
  await write("pakshi.json", JSON.stringify({ origin: site, cloud: "tea-shop" }));
  approve(await start(link), preview);
  env.PAKSHI_CLOUD = site;
  env.PAKSHI_DEPLOY_KEY = "ci";
  await expect(finish()).rejects.toMatchObject({ _tag: "Refused" });
  delete env.PAKSHI_DEPLOY_KEY;
  await finish();
  env.PAKSHI_DEPLOY_KEY = "ci";
  const conflict = await pakshi("deploy", "--json");
  expect(conflict.code).toBe(1);
  expect(JSON.parse(conflict.stdout)).toMatchObject({
    error: { code: "Refused", message: expect.stringContaining("PAKSHI_DEPLOY_KEY") },
  });
});

it("refuses production deployments and plans with preview access", async ({ onTestFinished }) => {
  const { start, approve, finish, write, pakshi } = await computer(onTestFinished);
  approve(await start(link), preview);
  await finish();
  await write("package.json", JSON.stringify({ dependencies: { pakshi: "1.0.0" } }));
  await write("pakshi.json", JSON.stringify({ origin: site, cloud: "tea-shop" }));
  expect(await pakshi("deploy")).toMatchObject({
    code: 1,
    stderr: expect.stringContaining("production"),
  });
  const plan = await pakshi("deploy", "--dry-run", "--json");
  expect(plan.code).toBe(1);
  expect(JSON.parse(plan.stdout)).toMatchObject({
    error: { code: "Refused", message: expect.stringContaining("production") },
  });
});

it("uses the approved project when guiding setup and refuses another site", async ({
  onTestFinished,
}) => {
  const { start, approve, finish, write, pakshi } = await computer(onTestFinished);
  approve(await start(link), { ...preview, access: "production" });
  await finish();
  await write("package.json", JSON.stringify({ dependencies: { pakshi: "1.0.0" } }));
  expect(await pakshi("deploy")).toMatchObject({
    code: 1,
    stderr: expect.stringContaining('{"origin":"https://console.example","cloud":"tea-shop"}'),
  });
  await write("pakshi.json", JSON.stringify({ origin: site, cloud: "bakery" }));
  expect(await pakshi("status")).toMatchObject({
    code: 1,
    stderr: expect.stringContaining("tea-shop"),
  });
});

it("cancels pending project approval on logout without opening an account login", async ({
  onTestFinished,
}) => {
  const { start, approve, finish, disconnect, env } = await computer(onTestFinished);
  env.PAKSHI_CLOUD = site;
  approve(await start(link), preview);
  await expect(start(null)).rejects.toMatchObject({ _tag: "Refused" });
  await disconnect();
  await expect(finish()).rejects.toMatchObject({ _tag: "Refused" });
  expect(new URL(await start(null)).searchParams.has("project")).toBe(false);
});

it("keeps a same-name project on its console across login, approval and CI", async ({
  onTestFinished,
}) => {
  const { pakshi, write, read, env } = await computer(onTestFinished);
  const other = "https://other.example";
  await write("package.json", JSON.stringify({ dependencies: { pakshi: "1.0.0" } }));
  await write("pakshi.json", JSON.stringify({ origin: site }));
  const request = await pakshi("login", "--json");
  expect(request.code).toBe(0);
  expect(new URL(JSON.parse(request.stdout).url).origin).toBe(site);
  await write("pakshi.json", JSON.stringify({ origin: other, cloud: "tea-shop" }));
  expect((await pakshi("login", code)).stderr).toContain(site);
  expect((await pakshi("login", "--project", link)).stderr).toContain(other);
  await write(".config/pakshi/login.json", JSON.stringify({ site, token: "approved" }));
  expect((await pakshi("deploy")).stderr).toContain(other);
  expect((await pakshi("pull", "tea-shop")).stderr).toContain(other);
  env.PAKSHI_DEPLOY_KEY = "ci";
  expect((await pakshi("deploy")).stderr).toContain("PAKSHI_CLOUD");
  env.PAKSHI_CLOUD = site;
  expect((await pakshi("deploy")).stderr).toContain(other);
  expect(JSON.parse(await read("pakshi.json"))).toEqual({ origin: other, cloud: "tea-shop" });
});

it("refuses invalid console origins before starting approval", async ({ onTestFinished }) => {
  const { pakshi, write, read, env } = await computer(onTestFinished);
  env.PAKSHI_CLOUD = "https://console.example/sites/tea-shop";
  expect((await pakshi("login")).stderr).toContain("PAKSHI_CLOUD");
  delete env.PAKSHI_CLOUD;
  await write("pakshi.json", JSON.stringify({ origin: "http://console.example" }));
  expect((await pakshi("login")).stderr).toContain("HTTPS origin");
  await expect(read(".config/pakshi/login-request.json")).rejects.toThrow("ENOENT");
});
