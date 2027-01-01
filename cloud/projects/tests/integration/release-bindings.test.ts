import { versionHeaderName } from "@repo/definition/hosting";
import { assert, expect, it } from "vitest";

import { scriptOf } from "../fake-cloud.ts";
import { buildOf, foundBy, openWalks, runtimeOf, sha256 } from "../project.ts";
import { stopAt } from "../stopping.ts";

type Walks = Awaited<ReturnType<typeof openWalks>>;

const domain = "www.walks.example";

const hasFailedDomain = (walks: Walks) =>
  walks.boundTo("SITE_ADDRESS")?.text === "https://www.walks.example";
const isRestore = (walks: Walks, request: Request) =>
  request.method === "PUT" && request.url.endsWith("--pakshi") && hasFailedDomain(walks);

function failReadiness(walks: Walks, fetch = walks.account.fetch) {
  const cloud = walks.cloudWith(async (input, init) => {
    const request = new Request(input, init);
    if (
      request.url.endsWith("/deploy/status") &&
      request.headers.has(versionHeaderName) &&
      hasFailedDomain(walks)
    )
      return new Response("Unavailable", { status: 503 });
    return fetch(request);
  });
  return cloud.converge(walks.project, walks.record);
}

it.each([
  { kind: "upload ID", settings: "149722ef4b4a4595a456390439dc6973", identified: false },
  { kind: "search identity", settings: "bad9fee33923db5624303c14c42b0e09", identified: true },
])(
  "restores an indexed Runtime with only its $kind and upgrades it on the next deployment",
  async ({ settings, identified }) => {
    const walks = await openWalks();
    const original = await walks.wantBuild(buildOf("one", { search: { articles: ["title"] } }));
    foundBy(await walks.converge());
    const scripts = walks.account.scripts;
    const key = scriptOf.runtime("walks");
    const runtime = scripts.get(key);
    assert.isDefined(runtime);
    const id = `${runtimeOf("first").version}-${settings}`;
    const version = identified
      ? { id, search: { installation: "try", projectId: "walks-id", previewId: null } }
      : { id };
    scripts.set(key, {
      ...runtime,
      tags: runtime.tags.map((tag) => (tag.startsWith("settings=") ? `settings=${settings}` : tag)),
      bindings: runtime.bindings
        .filter(({ name }) => name !== "HOSTED_SEARCH")
        .map((binding) => (binding.name === "VERSION" ? { ...binding, json: version } : binding)),
    });
    const siteKey = scriptOf.site("sites", "walks");
    const site = scripts.get(siteKey);
    assert.isDefined(site);
    scripts.set(siteKey, {
      ...site,
      tags: site.tags.map((tag) => (tag.startsWith("worker=") ? `worker=${id}` : tag)),
    });

    await walks.connect(domain);
    walks.wantDomain(domain);
    expect(await failReadiness(walks)).toMatchObject({ status: "later", isTried: true });
    expect(walks.boundTo("VERSION")?.json).toEqual(version);
    expect(walks.boundTo("HOSTED_SEARCH")).toBeUndefined();
    expect(walks.boundTo("AI_SEARCH")?.instance_name).toBe("try-walks-id-search-1");
    expect(await walks.page()).toMatchObject({ page: "one", release: 1 });

    walks.want(original);
    expect(await walks.converge()).toMatchObject({ status: "done", release: 2 });
    expect(walks.boundTo("HOSTED_SEARCH")?.entrypoint).toBe("HostedSearch");
    expect(walks.boundTo("VERSION")?.json?.search).toEqual({
      installation: "try",
      projectId: "walks-id",
      previewId: null,
    });
    expect(await walks.converge()).toMatchObject({ status: "done", release: 2 });
  },
);

it("restores the working address and Runtime when a new main domain fails readiness", async () => {
  const walks = await openWalks();
  const original = await walks.wantBuild(buildOf("walks", { search: { articles: ["title"] } }));
  expect(await walks.converge()).toMatchObject({ status: "done", release: 1 });
  const version = walks.boundTo("VERSION")?.json;
  expect(version?.search).toEqual({ installation: "try", projectId: "walks-id", previewId: null });

  await walks.connect(domain);
  walks.wantDomain(domain);
  expect(await failReadiness(walks)).toMatchObject({ status: "later", isTried: true });

  const expectOriginal = () => {
    expect(walks.boundTo("SITE_ADDRESS")?.text).toBe("https://walks.sites.example");
    expect(walks.boundTo("VERSION")?.json).toEqual(version);
  };
  expectOriginal();
  walks.want(original);
  expect(await walks.converge()).toMatchObject({ status: "done", release: 1 });
  expect(await walks.page()).toMatchObject({ page: "walks", release: 1 });
  expectOriginal();
});

it("keeps the prior domain, placement and modules with the current secret until retry succeeds", async () => {
  const walks = await openWalks();
  walks.approveRuntimeAdditions(sha256("route planner"), sha256("guide"));
  const setKey = (value: string) =>
    walks.cloud.setSecret(walks.project, { name: "CRM_KEY", value, reader: "runtime" });
  await setKey("first");
  await walks.deploy(buildOf("walks", {}, { added: "route planner" }));
  await walks.connect("old.walks.example");
  walks.wantDomain("old.walks.example");
  expect(await walks.converge()).toMatchObject({ status: "done", release: 2 });
  const version = walks.boundTo("VERSION")?.json?.id;
  await setKey("second");

  await walks.connect(domain);
  const build = buildOf("trails", { search: { articles: ["title"] } }, { added: "guide" });
  const candidate = await walks.wantBuild(build, "second");
  walks.want({ ...candidate, domain, visitors: "asia" });
  expect(await failReadiness(walks)).toMatchObject({ status: "later", isTried: true });
  expect(walks.boundTo("SITE_ADDRESS")?.text).toBe("https://old.walks.example");
  expect(walks.boundTo("LOCATION_HINT")?.text).toBe("oc");
  expect(walks.boundTo("AI_SEARCH")).toBeUndefined();
  expect(walks.boundTo("VERSION")?.json?.search).toBeUndefined();
  expect(walks.boundTo("VERSION")?.json?.id).toBe(version);
  expect(walks.boundTo("CRM_KEY")?.text).toBe("second");
  expect(walks.addedModules()).toBe("route planner");

  expect(await walks.converge()).toMatchObject({ status: "done", release: 3 });
  expect(await walks.page()).toMatchObject({ page: "trails", release: 3 });
  expect(walks.boundTo("SITE_ADDRESS")?.text).toBe("https://www.walks.example");
  expect(walks.boundTo("LOCATION_HINT")?.text).toBe("apac-se");
  expect(walks.boundTo("AI_SEARCH")?.instance_name).toBe("try-walks-id-search-1");
  expect(walks.addedModules()).toBe("guide");
});

const busy = () =>
  Response.json(
    { success: false, errors: [{ code: 11024, message: "Another upload is in progress." }] },
    { status: 409 },
  );

it.each(["busy", "bad gateway"])(
  "restores the working Runtime after a transient upload failure (%s)",
  async (failure) => {
    const walks = await openWalks();
    await walks.deploy(buildOf("walks"));
    const version = walks.boundTo("VERSION")?.json?.id;
    await walks.connect(domain);
    walks.wantDomain(domain);
    let refused = false;
    const failed = await failReadiness(walks, async (input, init) => {
      const request = new Request(input, init);
      if (!refused && isRestore(walks, request)) {
        refused = true;
        return failure === "busy" ? busy() : new Response("Bad gateway", { status: 502 });
      }
      return walks.account.fetch(request);
    });
    expect(failed).toMatchObject({ status: "later", isTried: true });
    expect(walks.boundTo("SITE_ADDRESS")?.text).toBe("https://walks.sites.example");
    expect(walks.boundTo("VERSION")?.json?.id).toBe(version);
    expect(await walks.page()).toMatchObject({ page: "walks", release: 1 });
  },
);

it.each(["before upload", "after refusal"])(
  "leaves a replacement Runtime alone during recovery (%s)",
  async (when) => {
    const walks = await openWalks();
    await walks.deploy(buildOf("walks"), "second");
    const key = scriptOf.runtime("walks");
    const newer = walks.account.scripts.get(key);
    if (!newer) throw new Error("The Runtime is missing.");
    const version = walks.boundTo("VERSION")?.json?.id;

    await walks.deploy(buildOf("walks"));
    await walks.connect(domain);
    walks.wantDomain(domain);
    const result = await failReadiness(walks, async (input, init) => {
      const request = new Request(input, init);
      if (
        when === "before upload" &&
        hasFailedDomain(walks) &&
        request.url.endsWith("--pakshi/assets-upload-session")
      )
        walks.account.scripts.set(key, newer);
      if (when === "after refusal" && isRestore(walks, request)) {
        walks.account.scripts.set(key, newer);
        return busy();
      }
      return walks.account.fetch(request);
    });
    expect(result.status).toBe("later");
    expect(walks.boundTo("VERSION")?.json?.id).toBe(version);
  },
);

it("detects and repairs a late recovery upload after a successful retry", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("walks"));
  await walks.connect(domain);
  walks.wantDomain(domain);
  const pending: Request[] = [];
  const failed = await failReadiness(walks, async (input, init) => {
    const request = new Request(input, init);
    if (isRestore(walks, request)) {
      pending.push(request);
      return new Response("Gateway timeout", { status: 504, headers: { "Retry-After": "120" } });
    }
    return walks.account.fetch(request);
  });
  expect(failed).toMatchObject({ status: "later", isTried: true });
  expect(await walks.converge()).toMatchObject({ status: "done", release: 2 });
  const version = walks.boundTo("VERSION")?.json?.id;

  for (const request of pending) await walks.account.fetch(request);
  expect(walks.boundTo("SITE_ADDRESS")?.text).toBe("https://walks.sites.example");
  const compare = async () =>
    foundBy(await walks.cloud.reconcile([{ ...walks.project, wanted: walks.wanted() }])).mismatched;
  expect(await compare()).toMatchObject([{ name: "walks" }]);
  expect(await walks.converge()).toMatchObject({ status: "done", release: 2 });
  expect(walks.boundTo("SITE_ADDRESS")?.text).toBe("https://www.walks.example");
  expect(walks.boundTo("VERSION")?.json?.id).toBe(version);
  expect(await compare()).toEqual([]);
});

it("does not report success while a different Worker answers for the live release", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("walks"));
  const stale = walks.cloudWith(async (input, init) => {
    const request = new Request(input, init);
    const response = await walks.account.fetch(request);
    if (!request.url.endsWith("/deploy/status")) return response;
    const status: unknown = await response.json();
    if (typeof status !== "object" || !status) throw new Error("Missing Runtime status.");
    return Response.json({ ...status, worker: "another-upload" });
  });
  expect(await stale.converge(walks.project, walks.record)).toMatchObject({ status: "later" });
  expect(await walks.converge()).toMatchObject({ status: "done", release: 1 });
});

async function leaveUnfinished(walks: Walks) {
  await stopAt(walks, { method: "POST", path: "/deploy/activate", when: "before" });
  await walks.forgetTheDead();
}

function refuseActivation(walks: Walks) {
  const cloud = walks.cloudWith(async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/deploy/activate"))
      return Response.json({ refused: "Duplicate ticket code" }, { status: 422 });
    return walks.account.fetch(request);
  });
  return cloud.converge(walks.project, walks.record);
}

it.each(["deployment", "retry"])(
  "returns visitors to the live release after a refused activation during %s",
  async (when) => {
    const walks = await openWalks();
    await walks.deploy(buildOf("original"));
    await walks.wantBuild(buildOf("tickets"), "second");
    if (when === "retry") {
      await leaveUnfinished(walks);
      for (let i = 0; i < 11; i++) await walks.upload(buildOf(`offer-${i}`));
    }

    expect(await refuseActivation(walks)).toMatchObject({
      status: "refused",
      isTried: true,
      reason: expect.stringContaining("Duplicate ticket code"),
    });
    expect(await walks.page()).toMatchObject({ page: "original", release: 1 });
    expect(walks.account.visit("walks", "/assets/original.js").status).toBe(200);
    expect(walks.activated()).toBe(1);
    expect(await walks.cloud.findLive(walks.project)).toMatchObject({
      known: 2,
      live: { release: 1 },
    });

    expect(await walks.converge()).toMatchObject({ status: "done", release: 3 });
    expect(await walks.page()).toMatchObject({ page: "tickets", release: 3 });
    expect(walks.activated()).toBe(3);
  },
);

it("reports the previous release separately when a switch has yet to propagate", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("original"));
  await walks.wantBuild(buildOf("tickets"));
  let previous: Response | undefined;
  let refused = false;
  const cloud = walks.cloudWith(async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/deploy/activate")) {
      refused = true;
      return Response.json({ refused: "Duplicate ticket code" }, { status: 422 });
    }
    if (request.method === "GET" && request.url.includes("/namespaces/sites/scripts/")) {
      if (refused && previous) return previous.clone();
      const response = await walks.account.fetch(request);
      previous ??= response.clone();
      return response;
    }
    return walks.account.fetch(request);
  });
  expect(await cloud.converge(walks.project, walks.record)).toMatchObject({
    status: "later",
    reason: expect.stringContaining("previous release"),
  });
  expect(await walks.page()).toMatchObject({ page: "tickets", release: 2 });
  expect(walks.activated()).toBe(1);
});

it("leaves an intervening site upload alone when the Runtime refuses activation", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("delayed"));
  const key = scriptOf.site("sites", "walks");
  const delayed = walks.account.scripts.get(key);
  if (!delayed) throw new Error("The site is missing.");
  await walks.deploy(buildOf("original"));
  await walks.wantBuild(buildOf("tickets"));
  const cloud = walks.cloudWith(async (input, init) => {
    const request = new Request(input, init);
    if (!request.url.endsWith("/deploy/activate")) return walks.account.fetch(request);
    walks.account.scripts.set(key, delayed);
    return Response.json({ refused: "Duplicate ticket code" }, { status: 422 });
  });
  expect(await cloud.converge(walks.project, walks.record)).toMatchObject({
    status: "later",
    reason: expect.stringContaining("different release"),
  });
  expect(await walks.page()).toMatchObject({ page: "delayed", release: 1 });
  expect(walks.activated()).toBe(2);

  await walks.wantBuild(buildOf("repair"));
  expect(await walks.converge()).toMatchObject({ status: "done" });
  expect(await walks.page()).toMatchObject({ page: "repair", release: walks.activated() });
});

it("restores the live release if an unfinished deployment is refused and its replacement fails testing", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("original"));
  await walks.wantBuild(buildOf("tickets"));
  await leaveUnfinished(walks);
  await walks.wantBuild(buildOf("broken page"));
  expect(await refuseActivation(walks)).toMatchObject({ status: "refused" });
  expect(await walks.page()).toMatchObject({ page: "original", release: 1 });
  expect(walks.activated()).toBe(1);
});

async function leaveWithoutRecoveryLabel(walks: Walks) {
  await walks.deploy(buildOf("original"));
  await walks.wantBuild(buildOf("tickets"));
  await leaveUnfinished(walks);
  const key = scriptOf.site("sites", "walks");
  const site = walks.account.scripts.get(key);
  if (!site) throw new Error("The site is missing.");
  walks.account.scripts.set(key, {
    ...site,
    tags: site.tags.filter((tag) => !tag.startsWith("previous=")),
  });
}

it("keeps the refusal visible when the interrupted release has no safe switch back", async () => {
  const walks = await openWalks();
  await leaveWithoutRecoveryLabel(walks);
  expect(await refuseActivation(walks)).toMatchObject({
    status: "refused",
    reason: expect.stringContaining("Duplicate ticket code"),
  });
  expect(await walks.page()).toMatchObject({ page: "tickets", release: 2 });
  expect(walks.activated()).toBe(1);
});

it.each(["refused without a recovery label", "unresponsive"])(
  "allows a repair build when the unfinished release is %s",
  async (failure) => {
    const walks = await openWalks();
    if (failure === "unresponsive") {
      await walks.deploy(buildOf("original"));
      await walks.wantBuild(buildOf("tickets"));
      await leaveUnfinished(walks);
    } else await leaveWithoutRecoveryLabel(walks);

    await walks.wantBuild(buildOf("repair"));
    const cloud = walks.cloudWith(async (input, init) => {
      const request = new Request(input, init);
      if (request.url.endsWith("/deploy/activate") && (await walks.page())?.page === "tickets") {
        if (failure === "unresponsive") throw new TypeError("Connection reset");
        return Response.json({ refused: "Duplicate ticket code" }, { status: 422 });
      }
      return walks.account.fetch(request);
    });
    expect(await cloud.converge(walks.project, walks.record)).toMatchObject({
      status: "done",
      release: 3,
    });
    expect(await walks.page()).toMatchObject({ page: "repair", release: 3 });
    expect(walks.activated()).toBe(3);
  },
);

it("keeps a paused site offline if its relaunch is refused", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("original"));
  walks.want({ state: "offline", goesAt: null });
  await walks.converge();
  await walks.wantBuild(buildOf("tickets"));
  expect(await refuseActivation(walks)).toMatchObject({ status: "refused" });
  expect(walks.account.visit("walks").status).toBe(503);
  expect(walks.activated()).toBe(1);
});

it("can replace an interrupted release after a failed repair updated its Runtime", async () => {
  const walks = await openWalks();
  await walks.deploy(buildOf("original"));
  await walks.wantBuild(buildOf("tickets"));
  await leaveUnfinished(walks);
  await walks.wantBuild(buildOf("broken page"), "second");
  const silent = walks.cloudWith(async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/deploy/activate")) throw new TypeError("Connection reset");
    return walks.account.fetch(request);
  });
  expect(await silent.converge(walks.project, walks.record)).toMatchObject({ status: "refused" });
  await walks.wantBuild(buildOf("repair"), "second");
  const cloud = walks.cloudWith(async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/deploy/activate") && (await walks.page())?.page === "tickets")
      return Response.json({ refused: "Duplicate ticket code" }, { status: 422 });
    return walks.account.fetch(request);
  });
  expect(await cloud.converge(walks.project, walks.record)).toMatchObject({ status: "done" });
  expect(await walks.page()).toMatchObject({ page: "repair", release: walks.activated() });
});

it("takes a refused first launch offline until it can activate", async () => {
  const walks = await openWalks();
  await walks.wantBuild(buildOf("tickets"));
  expect(await refuseActivation(walks)).toMatchObject({
    status: "refused",
    reason: expect.stringContaining("offline"),
  });
  expect(walks.account.visit("walks").status).toBe(503);
  expect(walks.activated()).toBeNull();
  expect(await walks.converge()).toMatchObject({ status: "done", release: 2 });
  expect(await walks.page()).toMatchObject({ page: "tickets", release: 2 });
  expect(walks.activated()).toBe(2);
});

it.each([true, false])(
  "checks Runtime status after a lost activation reply (committed: %s)",
  async (committed) => {
    const walks = await openWalks();
    await walks.deploy(buildOf("original"));
    await walks.wantBuild(buildOf("tickets"));
    const interrupted = walks.cloudWith(async (input, init) => {
      const request = new Request(input, init);
      if (!request.url.endsWith("/deploy/activate")) return walks.account.fetch(request);
      if (committed) await walks.account.fetch(request);
      throw new TypeError("Connection reset");
    });
    expect(await interrupted.converge(walks.project, walks.record)).toMatchObject(
      committed
        ? { status: "done" }
        : { status: "later", reason: "Waiting to confirm activation of the live build." },
    );
    expect(await walks.page()).toMatchObject({ page: "tickets", release: 2 });
    expect(walks.activated()).toBe(committed ? 2 : 1);
  },
);

it.each([
  "refusal",
  "lost switch reply",
  "lost activation reply",
  "unfinished deployment",
  "delayed progress report",
])("preserves the new owner's activation after takeover (%s)", async (interruption) => {
  const walks = await openWalks();
  await walks.deploy(buildOf("original"));
  await walks.wantBuild(buildOf("repair"));
  if (interruption === "unfinished deployment") {
    await leaveUnfinished(walks);
    await walks.wantBuild(buildOf("compatible"));
  }

  let replaced = false;
  const takeOver = async () => {
    replaced = true;
    walks.account.putObject(
      "projects/walks-id/lease",
      new TextEncoder().encode(JSON.stringify({ holder: "expired", until: 0 })),
    );
    await walks.deploy(buildOf("winner"));
  };
  const earlier = walks.cloudWith(async (input, init) => {
    const request = new Request(input, init);
    if (interruption === "refusal" && request.url.endsWith("/deploy/activate")) {
      await takeOver();
      return Response.json({ refused: "Duplicate ticket code" }, { status: 422 });
    }
    const response = await walks.account.fetch(request);
    if (replaced) return response;
    if (interruption === "unfinished deployment" && request.url.endsWith("/deploy/status"))
      await takeOver();
    if (
      (interruption === "lost activation reply" && request.url.endsWith("/deploy/activate")) ||
      (interruption === "lost switch reply" &&
        request.method === "PUT" &&
        request.url.includes("/namespaces/sites/scripts/"))
    ) {
      await takeOver();
      throw new TypeError("Connection reset");
    }
    return response;
  });
  const result = await earlier.converge(walks.project, {
    ...walks.record,
    wanted: async () => (replaced ? null : walks.record.wanted()),
    report: async () => {
      if (interruption === "delayed progress report" && (await walks.page())?.page === "repair")
        await takeOver();
    },
  });
  expect(result.status).toBe("later");
  expect(await walks.page()).toMatchObject({ page: "winner", release: 3 });
  expect(walks.activated()).toBe(3);
});

it("adds the hosted index only when a release first searches by meaning", async () => {
  const walks = await openWalks();
  const collections = {
    articles: { made: "content", fields: { title: { kind: "text" } } },
  } as const;
  await walks.deploy(
    buildOf("local", { collections, search: { articles: { title: "fullText" } } }),
  );
  expect(walks.boundTo("AI_SEARCH")).toBeUndefined();
  expect(walks.boundTo("HOSTED_SEARCH")).toBeUndefined();
  await walks.deploy(
    buildOf("remote", { collections, search: { articles: { title: "semantic" } } }),
  );
  expect(walks.boundTo("AI_SEARCH")?.instance_name).toBe("try-walks-id-search-1");
  expect(walks.boundTo("HOSTED_SEARCH")?.entrypoint).toBe("HostedSearch");
});
