import { expect, it } from "vitest";

import { buildOf, foundBy, openWalks } from "../project.ts";

/** Advice for somebody who runs `pakshi` with their own Cloudflare account. */
const standalone = /run the command|dashboard|check the connection|CLOUDFLARE_API_TOKEN/iu;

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
    expect(words).toContain("npx @pakshi/cli host token");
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
  expect(failure).toContain("npx @pakshi/cli host token");
  expect(failure).not.toMatch(standalone);
});
