import { existsSync } from "node:fs";

import * as NodeServices from "@effect/platform-node/NodeServices";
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
import { expect, it } from "vitest";

import { host, replaceToken } from "../../src/commands/host.ts";
import { browserLogin } from "../../src/sign-in.ts";

const token = "only-for-the-engine";

const run = (
  fetch: typeof globalThis.fetch,
  input = "",
  options: Parameters<typeof host>[0] = { name: "club" },
  messages: string[] = [],
) =>
  host(options).pipe(
    Effect.provideService(Console.Console, {
      ...console,
      error: (line: string) => messages.push(line),
    }),
    Effect.provide(
      Layer.merge(
        NodeServices.layer,
        Stdio.layerTest({ stdin: Stream.make(new TextEncoder().encode(input)) }),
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
}: {
  saved?: readonly string[] | "anyone" | null;
  occupied?: boolean;
}): typeof globalThis.fetch {
  const cloud = fakeAccount();
  const ok = (result: Schema.Json) => Response.json({ success: true, errors: [], result });
  return async (input, init) => {
    const request = new Request(input, init);
    const { pathname } = new URL(request.url);
    if (pathname.endsWith("/zones"))
      return ok([{ id: zone, name: "club.example", account: { id: accountId } }]);
    if (saved && pathname.endsWith("/workers/scripts/club-engine/settings"))
      return ok(savedHost("club.example", null, saved));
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
  policies: Schema.Array(Schema.JsonObject),
});

function savedHost(
  sitesDomain: string,
  domainsZone: string | null,
  domains: readonly string[] | "anyone",
) {
  const installation = {
    prefix: "club",
    edge: "club-edge",
    sites: "club-sites",
    runtimes: "club-runtimes",
    siteCandidates: "club-site-candidates",
    previews: "club-previews",
    builds: "club-builds",
    directory: "d".repeat(32),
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
        `${answers}ada@example.org\ncancel\n`,
        {
          name: "club",
          withoutCustomerDomains: true,
          ...(flag && { publicRegistration: true }),
        },
        messages,
      ),
    ).rejects.toThrow("Nothing was changed");
    expect(messages.join("\n")).toContain(policy);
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
        const body = Schema.decodeUnknownSync(tokenRequest)(await request.json());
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
  expect(cloud.issued[0]?.policies).toEqual([
    {
      effect: "allow",
      resources: { [`com.cloudflare.api.account.${accountId}`]: "*" },
      permission_groups: [
        { id: "e086da7e2179491d91ee5f35b3ca210a" },
        { id: "bf7481a1826f439697cb59a20b22293e" },
        { id: "384a77ea7c2e47d898715dc6a064f3f4" },
        { id: "f9e1ba803b8d4d52b4d4184825b07a28" },
        { id: "66c1ed49f4ed46098b75696a6d4ee3c9" },
      ],
    },
    {
      effect: "allow",
      resources: { [`com.cloudflare.api.account.zone.${zone}`]: "*" },
      permission_groups: [{ id: "c03055bc037c4ea9afb9a9f104b7b721" }],
    },
  ]);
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
