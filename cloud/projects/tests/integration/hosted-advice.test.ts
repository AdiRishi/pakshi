import { expect, it } from "vitest";

import { buildOf, foundBy, openWalks } from "../project.ts";

/** Advice for somebody who runs `pakshi` with their own Cloudflare account. */
const standalone = /run the command|dashboard|check the connection|CLOUDFLARE_API_TOKEN/iu;
/** Without the name, the command would replace the token of the installation called "pakshi". */
const replaceToken = "`npx @pakshi/cli host token --name try`";

it("asks a console user to wait for a silent Runtime without naming the host's Cloudflare account", async () => {
  const walks = await openWalks();
  foundBy(await walks.deploy(buildOf("one")));
  walks.account.silenceRuntimes();
  expect(await walks.cloud.linkForAccount(walks.project, "asha@home.example")).toEqual({
    status: "later",
    isTried: true,
    reason: expect.not.stringMatching(standalone),
  });
});

it("gives no terminal advice when Cloudflare cuts off its answer", async () => {
  const walks = await openWalks();
  const cloud = walks.cloudWith(async (input, init) => {
    const request = new Request(input, init);
    if (!request.url.includes("/namespaces/")) return walks.account.fetch(request);
    const broken = new ReadableStream({
      pull: (controller) => controller.error(new TypeError("Connection reset")),
    });
    return new Response(broken);
  });
  expect(await cloud.isNameTaken("walks")).toEqual({
    status: "later",
    reason: expect.not.stringMatching(standalone),
  });
});

it("gives no terminal advice when other projects need Cloudflare's last requests", async () => {
  const { account, cloud } = await openWalks();
  account.allowRequests(50);
  await cloud.isNameTaken("songs");
  expect(await cloud.isNameTaken("walks")).toEqual({
    status: "later",
    reason: expect.not.stringMatching(standalone),
  });
});

it("tells the host's administrator which permission the installation's token needs", async () => {
  const walks = await openWalks();
  foundBy(await walks.deploy(buildOf("one")));
  walks.account.forbidArtifacts();
  const { cloud, project } = walks;
  const { problems } = foundBy(await cloud.reconcile([{ ...project, wanted: walks.wanted() }]));
  const failure = await cloud.openSource(project).catch((error: Error) => error.message);
  for (const words of [...problems, failure]) {
    expect(words).toContain('"Artifacts: Edit"');
    expect(words).toContain(replaceToken);
    expect(words).not.toMatch(standalone);
  }
  expect(problems).toHaveLength(1);
});

it("tells the host's administrator to replace a token that Cloudflare no longer accepts", async () => {
  const walks = await openWalks();
  const cloud = walks.cloudWith(async (input, init) => {
    const request = new Request(input, init);
    return request.url.includes("/artifacts/")
      ? Response.json(
          { success: false, errors: [{ code: 10000, message: "Authentication error" }] },
          { status: 401 },
        )
      : walks.account.fetch(request);
  });
  const failure = await cloud.openSource(walks.project).catch((error: Error) => error.message);
  expect(failure).toContain(replaceToken);
  expect(failure).not.toMatch(standalone);
});

it("says which permission keeps somebody from the stopped jobs, and still reads the log", async () => {
  const walks = await openWalks();
  const { account, project, record } = walks;
  foundBy(await walks.deploy(buildOf("one")));
  const cloud = walks.cloudWith(async (input, init) => {
    const request = new Request(input, init);
    return request.url.includes("/scripts/")
      ? Response.json(
          { success: false, errors: [{ code: 10000, message: "Authentication error" }] },
          { status: 403 },
        )
      : account.fetch(request);
  });
  expect(await cloud.findGivenUp(project)).toEqual({
    status: "refused",
    reason: expect.stringMatching(
      /has no permission "Workers Scripts: Edit".*host token --name try/u,
    ),
  });
  expect(await cloud.findFailures(project, 20)).toMatchObject({ status: "done", failures: [] });
  await expect(cloud.converge(project, record)).rejects.toThrow(replaceToken);
});

it("explains a rejected token to whoever opens a site's problems, and fails a deployment as before", async () => {
  const walks = await openWalks();
  const { account, project, record } = walks;
  foundBy(await walks.deploy(buildOf("one")));
  const cloud = walks.cloudWith(async (input, init) => {
    const request = new Request(input, init);
    return new URL(request.url).hostname === "api.cloudflare.com"
      ? Response.json(
          { success: false, errors: [{ code: 10000, message: "Authentication error" }] },
          { status: 401 },
        )
      : account.fetch(request);
  });
  const refused = { status: "refused", reason: expect.stringContaining(replaceToken) };
  expect(await cloud.findFailures(project, 20)).toEqual(refused);
  expect(await cloud.findRequest(project, "77aa")).toEqual(refused);
  expect(await cloud.findGivenUp(project)).toEqual(refused);
  await expect(cloud.converge(project, record)).rejects.toThrow(replaceToken);
});
