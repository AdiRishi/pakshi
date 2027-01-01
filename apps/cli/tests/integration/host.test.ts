import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { addressBinding, namesOf } from "@repo/deploy";
import { accountId, fakeAccount } from "@repo/testing/cloudflare";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import { TestTerminal } from "effect/testing";
import { expect, it, vi } from "vitest";

import { host, recover, replaceToken } from "../../src/commands/host.ts";
import { browserLogin } from "../../src/sign-in.ts";
import { openFolder, type OnFinish } from "../run-command.ts";

const token = "only-for-the-engine";

const run = (
  fetch: typeof globalThis.fetch,
  input: string | (() => string) = "",
  options: Parameters<typeof host | typeof recover>[0] = { name: "club" },
  messages: string[] = [],
) =>
  ("email" in options ? recover(options) : host(options)).pipe(
    Effect.provideService(Console.Console, {
      ...console,
      error: (line: string) => messages.push(line),
    }),
    Effect.provide(
      Layer.merge(
        NodeServices.layer,
        Stdio.layerTest({
          stdin: Stream.suspend(() =>
            Stream.make(new TextEncoder().encode(typeof input === "string" ? input : input())),
          ),
        }),
      ),
    ),
    Effect.provideService(
      ConfigProvider.ConfigProvider,
      ConfigProvider.fromUnknown({ CLOUDFLARE_API_TOKEN: token }),
    ),
    Effect.provideService(FetchHttpClient.Fetch, fetch),
    Effect.runPromise,
  );

it("leaves an unrelated Worker with the engine's name alone", async () => {
  const writes: string[] = [];
  const account = { id: "1".repeat(32) };
  const attempt = run(async (input, init) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    if (init?.method !== "GET") writes.push(pathname);
    const result = pathname.endsWith("/zones")
      ? [{ id: "2".repeat(32), name: "club.example", account }]
      : { bindings: [{ name: "TOKEN", type: "secret_text" }] };
    return Response.json({ success: true, errors: [], result });
  });
  await expect(attempt).rejects.toThrow("club-engine is already in use");
  expect(writes).toEqual([]);
});

it("keeps the token out of an error that quotes a request header", async () => {
  const attempt = run(async () =>
    Response.json(
      {
        success: false,
        errors: [{ code: 6003, message: `Invalid request header Authorization: Bearer ${token}` }],
      },
      { status: 400 },
    ),
  );
  await expect(attempt).rejects.toThrow("Invalid request header");
  await expect(attempt).rejects.not.toThrow(token);
});

it("asks for the missing permission on the account token when Cloudflare refuses a request", async () => {
  const attempt = run(async () =>
    Response.json(
      {
        success: false,
        errors: [{ code: 9109, message: "Unauthorized to access requested resource" }],
      },
      { status: 403 },
    ),
  );
  await expect(attempt).rejects.toThrow("Zone: Read");
  await expect(attempt).rejects.not.toThrow("cf auth login");
});

it("rejects a sign-in domain that the website would refuse before creating anything", async () => {
  const writes: string[] = [];
  const attempt = run(async (input, init) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    if (init?.method !== "GET") writes.push(pathname);
    if (pathname.endsWith("/zones"))
      return Response.json({
        success: true,
        errors: [],
        result: [{ id: "2".repeat(32), name: "example.org", account: { id: "1".repeat(32) } }],
      });
    return Response.json(
      { success: false, errors: [{ code: 10007, message: "Worker not found" }] },
      { status: 404 },
    );
  }, "example.org\nLake House\nexample.c0m\nada@example.org\nclub\n");
  await expect(attempt).rejects.toThrow("email domains");
  expect(writes).toEqual([]);
});

const zone = "2".repeat(32);

function hostingAccount({
  saved = null,
  occupied = false,
  traffic,
}: {
  saved?: readonly string[] | "anyone" | null;
  occupied?: boolean;
  traffic?: "pilot" | "observe";
}): typeof globalThis.fetch {
  const cloud = fakeAccount();
  const ok = (result: Schema.Json) => Response.json({ success: true, errors: [], result });
  return async (input, init) => {
    const request = new Request(input, init);
    const { pathname } = new URL(request.url);
    if (pathname.endsWith("/zones"))
      return ok([{ id: zone, name: "club.example", account: { id: accountId } }]);
    if (saved && pathname.endsWith("/workers/scripts/club-engine/settings"))
      return ok(savedHost("club.example", null, saved, undefined, traffic));
    if (saved && pathname.endsWith("/storage/kv/namespaces"))
      return ok([{ id: "d".repeat(32), title: "club-directory" }]);
    if (occupied && pathname.endsWith("/workers/routes"))
      return ok([{ pattern: "pakshi.club.example/*" }]);
    if (pathname.endsWith("/custom_hostnames/fallback_origin"))
      return Response.json(
        { success: false, errors: [{ code: 1456, message: "Cloudflare for SaaS is not enabled" }] },
        { status: 401 },
      );
    if (pathname.endsWith("/namespaces") || pathname.includes(`/zones/${zone}/`)) return ok([]);
    request.headers.set("Authorization", `Bearer ${cloud.token}`);
    return cloud.fetch(request);
  };
}

it("protects an existing console route even when the new installation skips customer domains", async () => {
  const fetch = hostingAccount({ occupied: true });
  const answers = "club.example\nLake House\nexample.org\nada@example.org\nclub\n";
  await expect(run(fetch, answers)).rejects.toThrow("Cloudflare for SaaS");
  await expect(run(fetch, answers, { name: "club", withoutCustomerDomains: true })).rejects.toThrow(
    "pakshi.club.example/* is already in use",
  );
});

const loginScript = `
  const fs = require("node:fs");
  const { HOME, USERPROFILE, XDG_CONFIG_HOME, CLOUDFLARE_AUTH_USE_KEYRING } = process.env;
  if ([HOME, USERPROFILE, XDG_CONFIG_HOME].some(path => !path || fs.realpathSync(path) !== process.cwd()))
    throw new Error("The login could change the operator's profile");
  if (CLOUDFLARE_AUTH_USE_KEYRING !== "false")
    throw new Error("The disposable login could use the operator's keyring");
  fs.mkdirSync("cloudflare/config", { recursive: true });
  fs.writeFileSync("cloudflare/config/default.json", JSON.stringify({
    oauth_token: "personal", refresh_token: "refresh"
  }));
`;

it("opens Cloudflare in the operator's browser profile and shows the code even without a working opener", async () => {
  const address = "https://dash.cloudflare.com/oauth2/device";
  const prompt = (url: string, code: string) =>
    `To authorize cf, please visit:\n\n  ${url}\n\nand enter the code:\n\n  ${code}\n`;
  const output = [
    prompt("https://dash.cloudflare.com.example/device", "FAKE-CODE"),
    prompt(address, "ABCD-EFGH"),
    "Unexpected error: simulated-secret",
  ].join("\n");
  const messages: string[] = [];
  const opened: string[] = [];
  await browserLogin(["zone.read"]).pipe(
    Effect.provideService(Console.Console, {
      ...console,
      error: (line: string) => messages.push(line),
    }),
    Effect.updateService(ChildProcessSpawner.ChildProcessSpawner, (node) =>
      ChildProcessSpawner.make((command) => {
        if (command._tag !== "StandardCommand") return Effect.die("Expected a command");
        if (command.args.includes("login")) {
          if (!command.args.includes("--no-browser"))
            return Effect.die("cf would open its own browser");
          const script = `${loginScript}\nconsole.error(${JSON.stringify(output)})`;
          return node.spawn(ChildProcess.make(process.execPath, ["-e", script], command.options));
        }
        expect(command.options.env?.XDG_CONFIG_HOME).toBeUndefined();
        expect(command.options.env?.XDG_CACHE_HOME).toBeUndefined();
        opened.push(...command.args.map(String));
        return node.spawn(ChildProcess.make("missing-test-opener", { env: { PATH: "" } }));
      }),
    ),
    Effect.provide(NodeServices.layer),
    Effect.runPromise,
  );
  expect(opened).toContain(address);
  expect(opened.join(" ")).not.toMatch(/ABCD-EFGH|example|simulated-secret/u);
  const instructions = messages.join("\n");
  expect(instructions).toContain(address);
  expect(instructions).toContain("ABCD-EFGH");
  expect(instructions).not.toMatch(/FAKE-CODE|example|simulated-secret/u);
});

const tokenRequest = Schema.Struct({
  name: Schema.String,
  policies: Schema.Array(
    Schema.Struct({
      effect: Schema.String,
      resources: Schema.JsonObject,
      permission_groups: Schema.Array(Schema.Struct({ id: Schema.String })),
    }),
  ),
});

function savedHost(
  sitesDomain: string,
  domainsZone: string | null,
  domains: readonly string[] | "anyone",
  directory = "d".repeat(32),
  traffic?: "pilot" | "observe",
) {
  const installation = {
    ...(traffic && { traffic }),
    prefix: "club",
    edge: "club-edge",
    sites: "club-sites",
    runtimes: "club-runtimes",
    siteCandidates: "club-site-candidates",
    previews: "club-previews",
    builds: "club-builds",
    directory,
    sitesDomain,
    domainsZone,
    visitsWorker: null,
    approvedRuntimeAdditions: [],
  };
  const installationSettings = {
    name: "Lake House",
    domains,
    email: `pakshi@mail.${sitesDomain}`,
    look: { accent: "#14569b", background: "#fefdfb", text: "#201f1d" },
  };
  return {
    bindings: [
      { name: "ACCOUNT", type: "plain_text", text: accountId },
      { name: "INSTALLATION", type: "json", json: installation },
      { name: "ORGANIZATION", type: "json", json: installationSettings },
      { name: "TOKEN", type: "secret_text" },
    ],
  };
}

const consoleAddress = "https://pakshi.club.example";
const expiry = "2030-01-01T00:10:00.000Z";

async function recovery(onFinish: OnFinish, failure?: "runtime" | "write" | "origin") {
  const folder = await openFolder(onFinish);
  vi.stubEnv("TMPDIR", folder.path);
  onFinish(() => {
    vi.unstubAllEnvs();
  });
  const cloud = fakeAccount();
  const names = namesOf("club-website");
  const target = {
    directory: "d".repeat(32),
    domains: ["example.org"],
    zone,
    account: accountId,
    address: consoleAddress,
    link:
      failure === "origin"
        ? "https://pakshi.club.example.other.example/sign-in?code=private-code"
        : consoleAddress + "/sign-in?code=private-code",
  };
  cloud.buckets.add(names.bucket);
  for (const name of [names.site, names.runtime]) {
    cloud.workers.set(name, {
      name,
      tags: [names.mark],
      subdomain: { enabled: true, previews_enabled: false },
      unsettled: 0,
      deployments: [[{ version_id: "live", percentage: 100 }]],
      versions: [
        {
          id: "live",
          annotations: { "workers/tag": "build=one release=1 secrets=0 format=1" },
          get bindings() {
            return name === names.site
              ? []
              : [{ name: addressBinding, type: "plain_text", text: target.address }];
          },
          main_module: "index.js",
          modules: [
            {
              name: "index.js",
              content_type: "application/javascript+module",
              content_base64: Buffer.from("export default {}").toString("base64"),
            },
          ],
          compatibility_date: "2026-12-01",
          compatibility_flags: [],
          workerFirst: false,
          files: new Map(),
        },
      ],
    });
  }
  const ok = (result: Schema.Json) => Response.json({ success: true, errors: [], result });
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const { pathname } = new URL(request.url);
    if (pathname.endsWith("/zones"))
      return ok([{ id: target.zone, name: "club.example", account: { id: target.account } }]);
    if (pathname.endsWith("/workers/scripts/club-engine/settings"))
      return ok(savedHost("club.example", null, target.domains, target.directory));
    if (request.url === consoleAddress + "/sign-in") return new Response();
    if (pathname === "/deploy/sign-in") {
      if (failure === "runtime") return new Response(target.link, { status: 500 });
      return Response.json({ url: target.link, expiresAt: Date.parse(expiry) });
    }
    request.headers.set("Authorization", `Bearer ${cloud.token}`);
    const response = await cloud.fetch(request);
    if (failure === "write" && pathname.endsWith("/deployments") && request.method === "POST")
      return Response.json(
        { success: false, errors: [{ code: 10021, message: "private-code" }] },
        { status: 400 },
      );
    return response;
  };
  const messages: string[] = [];
  return {
    target,
    messages,
    run: (confirm: () => string) =>
      run(fetch, confirm, { name: "club", email: "Ada@example.org" }, messages),
    files: () => readdir(folder.path),
    grant: () =>
      cloud.liveVersion(names.site)?.bindings.find((b) => b.name === "ADMINISTRATOR")?.text,
  };
}

it.for([
  { account: "a".repeat(32) },
  { directory: "e".repeat(32) },
  { domains: ["other.example"] },
  { zone: "3".repeat(32) },
  { address: "https://other.example" },
])(
  "stops administrator recovery when the installation changes during confirmation %j",
  async (change, { onTestFinished }) => {
    const site = await recovery(onTestFinished);
    const attempt = site.run(() => {
      Object.assign(site.target, change);
      return "club";
    });
    await expect(attempt).rejects.toThrow(/confirm again/u);
    expect(site.grant()).toBeUndefined();
    expect(await site.files()).toEqual([]);
  },
);

it("leaves access alone when the administrator cancels recovery", async ({ onTestFinished }) => {
  const site = await recovery(onTestFinished);
  await expect(site.run(() => "cancel")).rejects.toThrow("Nothing was changed");
  expect(site.grant()).toBeUndefined();
  expect(await site.files()).toEqual([]);
});

it("requires a live console at the installation address before recovery", async ({
  onTestFinished,
}) => {
  const site = await recovery(onTestFinished);
  site.target.address = "https://other.example";
  await expect(site.run(() => "club")).rejects.toThrow("Finish installing Pakshi");
  expect(site.grant()).toBeUndefined();
  expect(await site.files()).toEqual([]);
});

it("saves the administrator link privately for the confirmed console", async ({
  onTestFinished,
}) => {
  const site = await recovery(onTestFinished);
  const answer = await site.run(() => "club");
  const grant = site.grant();
  expect(grant).toMatch(/^ada@example\.org\n[\da-f-]{36}$/u);
  expect(answer.data).toMatchObject({ address: consoleAddress, expiresAt: expiry });
  const { file } = Schema.decodeUnknownSync(Schema.Struct({ file: Schema.String }))(answer.data);
  expect(answer.text).toContain(file);
  expect(answer.text).toContain(expiry);
  const output = JSON.stringify([answer, site.messages]);
  expect(output).not.toContain("private-code");
  expect(output).not.toContain(token);
  expect(output).not.toContain(grant?.split("\n")[1]);
  expect(await site.files()).toHaveLength(1);
  expect((await stat(new URL(file))).mode & 0o777).toBe(0o600);
  expect(await readFile(new URL(file), "utf8")).toContain(site.target.link);
});

it.for(["origin", "runtime", "write"] as const)(
  "warns without saving or printing a private link after a recovery %s failure",
  async (failure, { onTestFinished }) => {
    const site = await recovery(onTestFinished, failure);
    const attempt = site.run(() => "club");
    await expect(attempt).rejects.toThrow(/access may already have changed/u);
    await expect(attempt).rejects.toThrow(
      failure === "write" ? "running the command again" : "host admin ada@example.org --name club",
    );
    await expect(attempt).rejects.not.toThrow("private-code");
    expect(site.messages.join("\n")).not.toContain("private-code");
    expect(site.grant()).toContain("ada@example.org");
    expect(await site.files()).toEqual([]);
  },
);

it.each([
  {
    saved: null,
    flag: false,
    policy: "Private registration",
    answers: "club.example\nLake House\nexample.org\n",
  },
  { saved: null, flag: true, policy: "Public registration", answers: "club.example\nLake House\n" },
  { saved: ["example.org"], flag: false, policy: "Private registration", answers: "" },
  { saved: "anyone", flag: false, policy: "Public registration", answers: "" },
  { saved: "anyone", flag: true, policy: "Public registration", answers: "" },
] as const)(
  "confirms $policy with saved domains $saved and public flag $flag",
  async ({ saved, flag, policy, answers }) => {
    const fetch = hostingAccount({ saved });
    const messages: string[] = [];
    await expect(
      run(
        fetch,
        `${answers}ada@example.org\n${saved ? "" : "observe\n"}cancel\n`,
        {
          name: "club",
          withoutCustomerDomains: true,
          ...(flag && { publicRegistration: true }),
        },
        messages,
      ),
    ).rejects.toThrow("Nothing was changed");
    expect(messages.join("\n")).toContain(policy);
    expect(messages.join("\n")).toContain("Observe bursts");
  },
);

it("refuses to open an existing private installation to the public", async () => {
  const fetch = hostingAccount({ saved: ["example.org"] });
  await expect(run(fetch, "", { name: "club", publicRegistration: true })).rejects.toThrow(
    "This installation is private",
  );
});

function rotation(sitesDomain = "club.example", domainsZone: string | null = zone) {
  const issued: (typeof tokenRequest.Type)[] = [];
  let secret: Schema.Json = "previous";
  const ok = (result: Schema.Json) => Response.json({ success: true, errors: [], result });
  const run = (confirmation: string, failure?: "denied" | "lost" | "broader" | "unconfirmed") => {
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      if (request.headers.get("Authorization") !== "Bearer personal")
        throw new Error("Wrong login");
      const path = new URL(request.url).pathname.slice("/client/v4".length);
      if (path === "/zones")
        return ok([{ id: zone, name: "club.example", account: { id: accountId } }]);
      if (path === `/accounts/${accountId}/workers/scripts/club-engine/settings`)
        return ok(savedHost(sitesDomain, domainsZone, ["example.org"]));
      if (path === `/accounts/${accountId}/tokens` && request.method === "POST") {
        if (failure === "denied")
          return Response.json(
            { success: false, errors: [{ code: 9109, message: "personal" }] },
            { status: 403 },
          );
        const body = Schema.decodeUnknownSync(tokenRequest, { onExcessProperty: "error" })(
          await request.json(),
        );
        issued.push(body);
        if (failure === "lost") throw new TypeError("response lost");
        return ok({
          id: "3".repeat(32),
          name: body.name,
          status: "active",
          value: "cfat_replacement",
          policies:
            failure === "broader"
              ? [
                  ...body.policies,
                  {
                    effect: "allow",
                    resources: { "com.cloudflare.api.account.*": "*" },
                    permission_groups: [{ id: "4".repeat(32) }],
                  },
                ]
              : body.policies,
        });
      }
      if (
        path === `/accounts/${accountId}/workers/scripts/club-engine/secrets` &&
        request.method === "PUT"
      ) {
        secret = Schema.decodeUnknownSync(Schema.Json)(await request.json());
        if (failure === "unconfirmed")
          return Response.json(
            { success: false, errors: [{ code: 10000, message: "cfat_replacement" }] },
            { status: 500 },
          );
        return ok({ type: "secret_text", name: "TOKEN" });
      }
      throw new Error(`Unexpected Cloudflare request ${path}`);
    };
    let profile: string | undefined;
    return TestTerminal.inputText(confirmation + "\n")
      .pipe(
        Effect.andThen(replaceToken({ name: "club" })),
        Effect.provide(
          Layer.merge(
            TestTerminal.layer(),
            Stdio.layerTest({ stdinIsTerminal: Effect.succeed(true) }),
          ),
        ),
        Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromUnknown({})),
        Effect.provideService(FetchHttpClient.Fetch, fetch),
        Effect.updateService(ChildProcessSpawner.ChildProcessSpawner, (node) =>
          ChildProcessSpawner.make((command) => {
            if (
              command._tag !== "StandardCommand" ||
              !command.args.includes("account_api_tokens:create")
            )
              return Effect.die("Missing token provisioning scope");
            profile = command.options.cwd;
            if (!profile || command.options.env?.XDG_CONFIG_HOME !== profile)
              return Effect.die("Expected a disposable login");
            return node.spawn(
              ChildProcess.make(process.execPath, ["-e", loginScript], command.options),
            );
          }),
        ),
        Effect.provide(NodeServices.layer),
        Effect.runPromise,
      )
      .finally(() => expect(profile && existsSync(profile)).toBe(false));
  };
  return { run, issued, secret: () => secret };
}

it("replaces the engine secret with a separate account token restricted to project operations and the dedicated zone", async () => {
  const cloud = rotation();
  await cloud.run("club");
  const policies = cloud.issued[0]?.policies;
  expect(policies).toHaveLength(2);
  const grants = (resource: string, permissions: Record<string, string>) => {
    const policy = policies?.find(({ resources }) => Object.hasOwn(resources, resource));
    expect(policy).toEqual({
      effect: "allow",
      resources: { [resource]: "*" },
      permission_groups: expect.any(Array),
    });
    const names = new Map(Object.entries(permissions).map(([name, id]) => [id, name]));
    const granted = policy?.permission_groups.map(({ id }) => names.get(id) ?? `Unknown: ${id}`);
    expect(granted?.toSorted()).toEqual(Object.keys(permissions).toSorted());
  };
  grants(`com.cloudflare.api.account.${accountId}`, {
    "Workers Scripts: Edit": "e086da7e2179491d91ee5f35b3ca210a",
    "Workers R2 Storage: Edit": "bf7481a1826f439697cb59a20b22293e",
    "Turnstile: Edit": "755c05aa014b4f9ab263aa80b8167bd8",
    "AI Search: Edit": "384a77ea7c2e47d898715dc6a064f3f4",
    "Artifacts: Edit": "f9e1ba803b8d4d52b4d4184825b07a28",
    "Workers Observability: Read": "66c1ed49f4ed46098b75696a6d4ee3c9",
  });
  grants(`com.cloudflare.api.account.zone.${zone}`, {
    "SSL and Certificates: Edit": "c03055bc037c4ea9afb9a9f104b7b721",
  });
  expect(cloud.secret()).toEqual({ name: "TOKEN", type: "secret_text", text: "cfat_replacement" });
});

it.each(["sites.club.example", "club.example"])(
  "keeps the Engine token account-only when %s has no customer domains",
  async (sitesDomain) => {
    const cloud = rotation(sitesDomain, null);
    await cloud.run("club");
    expect(cloud.issued[0]?.policies.map((policy) => policy.resources)).toEqual([
      { [`com.cloudflare.api.account.${accountId}`]: "*" },
    ]);
  },
);

it("leaves the account alone when the installation name isn't confirmed", async () => {
  const cloud = rotation();
  await expect(cloud.run("other")).rejects.toThrow("Nothing was changed");
  expect(cloud.issued).toEqual([]);
  expect(cloud.secret()).toBe("previous");
});

it.each(["denied", "broader"] as const)(
  "keeps the existing secret when Cloudflare's grant is %s",
  async (failure) => {
    const cloud = rotation();
    await expect(cloud.run("club", failure)).rejects.toThrow(
      failure === "denied" ? "API Token Provisioning" : "unexpected account token",
    );
    expect(cloud.secret()).toBe("previous");
  },
);

it("identifies a possibly orphaned credential without issuing a second one after a lost response", async () => {
  const cloud = rotation();
  const attempt = cloud.run("club", "lost");
  await expect(attempt).rejects.toThrow("revoke");
  expect(cloud.issued).toHaveLength(1);
  await expect(attempt).rejects.toThrow(cloud.issued[0]?.name);
  expect(cloud.secret()).toBe("previous");
});

it("keeps both credentials recoverable and hides the secret when Cloudflare applies a change but reports an error", async () => {
  const cloud = rotation();
  const attempt = cloud.run("club", "unconfirmed");
  await expect(attempt).rejects.toThrow("HTTP 500, code 10000");
  await expect(attempt).rejects.toThrow("Keep both");
  await expect(attempt).rejects.not.toThrow("cfat_replacement");
  expect(cloud.secret()).toMatchObject({ text: "cfat_replacement" });
});

it("reviews pilot limits without opening registration", async () => {
  const messages: string[] = [];
  await expect(
    run(
      hostingAccount({}),
      "club.example\nLake House\nexample.org\nada@example.org\ncancel\n",
      { name: "club", withoutCustomerDomains: true, traffic: "pilot" },
      messages,
    ),
  ).rejects.toThrow("Nothing was changed");
  expect(messages.join("\n")).toContain("Private registration");
  expect(messages.join("\n")).toContain("100 ms CPU and 50 subrequests");
});

it("retains an installed pilot when the operator omits the traffic flag", async () => {
  const messages: string[] = [];
  await expect(
    run(
      hostingAccount({ saved: ["example.org"], traffic: "pilot" }),
      "ada@example.org\ncancel\n",
      { name: "club" },
      messages,
    ),
  ).rejects.toThrow("Nothing was changed");
  expect(messages.join("\n")).toContain("Pilot. Refuse bursts.");
});
