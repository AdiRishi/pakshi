import { DeployKeyRefused } from "@repo/cloud-contract";
import { commandVersion, commandVersionHeader } from "@repo/definition/hosting";
import { expect, it } from "vitest";

import { addKey } from "../src/command/keys";
import { commandOf, invite, local } from "./cloud";

it("lets a deploy key save the source and never read it", async () => {
  const nora = await invite("nora");
  const { params, projectId, organizationId, accountId, visitor } = nora;
  const project = { id: projectId, name: params.project, organizationId };
  const key = await visitor.run(() => addKey(project, "CI", accountId));
  const ci = commandOf(await local.visitor(), key);
  const stranger = await invite("orla");

  /** What `git` asks first, with the token of a login or a key. */
  const start = async (token: string, use: "save" | "read") => {
    const response = await visitor.fetch(
      `/api/projects/${params.project}/source/${use}/info/refs`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          [commandVersionHeader]: String(commandVersion),
        },
      },
    );
    return { status: response.status, text: await response.text() };
  };

  expect(await ci((cloud) => cloud.source.open({ params }))).toEqual({ newest: null });
  expect(await start(key, "save")).toMatchObject({
    status: 200,
    text: expect.stringContaining("service=git-receive-pack"),
  });
  expect(await start(key, "read")).toMatchObject({ status: 403 });
  await expect(
    ci((cloud) => cloud.source.find({ params, payload: { release: null } })),
  ).rejects.toThrow(DeployKeyRefused);

  expect(await start(nora.token, "read")).toMatchObject({
    status: 200,
    text: expect.stringContaining("service=git-upload-pack"),
  });
  expect(await start(stranger.token, "read")).toMatchObject({ status: 404 });
  expect(await start(stranger.token, "save")).toMatchObject({ status: 404 });
});

it("takes one new commit for the branch from a push, and nothing else", async () => {
  const roman = await invite("roman");
  const { params, token, visitor, ask } = roman;
  await ask((cloud) => cloud.source.open({ params }));
  const [none, commit] = ["0".repeat(40), "a".repeat(40)];
  const line = (text: string) => (text.length + 4).toString(16).padStart(4, "0") + text;
  const push = async (...lines: readonly string[]) => {
    const response = await visitor.fetch(
      `/api/projects/${params.project}/source/save/git-receive-pack`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          [commandVersionHeader]: String(commandVersion),
        },
        body: `${lines.map(line).join("")}0000`,
      },
    );
    return response.status;
  };
  const main = `${none} ${commit} refs/heads/main\0 report-status`;
  expect(await push(`shallow ${commit}`, main)).toBe(200);
  expect(await push(`${none} ${commit} refs/heads/other\0 report-status`)).toBe(409);
  expect(await push(`${none} ${commit} refs/tags/v1\0 report-status`)).toBe(409);
  expect(await push(`${commit} ${none} refs/heads/main\0 report-status`)).toBe(409);
  expect(await push(main, `${none} ${commit} refs/heads/other`)).toBe(409);
  expect(await push()).toBe(409);
});

it("knows what each release was built from", async () => {
  const pete = await invite("pete");
  const { params, ask } = pete;
  const deploy = async (page: "one" | "two", commit?: string) => {
    const build = await pete.upload(page);
    const payload = { build, ...(commit !== undefined && { commit }) };
    await ask((cloud) => cloud.project.deploy({ params, payload }));
    await local.advance("0 minutes");
  };
  const find = (release: number | null) =>
    ask((cloud) => cloud.source.find({ params, payload: { release } }));

  await expect(find(null)).rejects.toThrow("isn't online yet");
  const first = "a".repeat(40);
  await deploy("one", first);
  await deploy("two");
  expect(await find(1)).toEqual({ release: 1, isLive: false, commit: first });
  await expect(find(null)).rejects.toThrow("The source of release 2 of pete-site wasn't saved");
  // It takes three deployments a minute.
  await local.advance("2 minutes");
  // A key could otherwise rename the source of what is live. Without one, a later one is welcome.
  await deploy("two", "b".repeat(40));
  await deploy("two", "c".repeat(40));
  expect(await find(null)).toMatchObject({ release: 2, commit: "b".repeat(40) });
  await expect(find(7)).rejects.toThrow("has no release 7");
});
