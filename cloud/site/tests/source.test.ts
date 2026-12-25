import { contractVersion, DeployKeyRefused, versionHeader } from "@repo/cloud-contract";
import { expect, it } from "vitest";

import { addKey } from "../src/keys";
import { commandOf, invite, local } from "./cloud";

it("lets a deploy key save the source and never read it", async () => {
  const nora = await invite("nora");
  const { params, projectId, organizationId, accountId, visitor } = nora;
  const project = { id: projectId, name: params.project, organizationId };
  const key = await visitor.run(() => addKey(project, "CI", accountId));
  const ci = commandOf(await local.visitor(), key);
  const stranger = await invite("omar");

  /** What `git` asks first, with the token of a login or a key. */
  const start = async (token: string, use: "save" | "read") => {
    const response = await visitor.fetch(
      `/api/projects/${params.project}/source/${use}/info/refs`,
      {
        headers: { Authorization: `Bearer ${token}`, [versionHeader]: String(contractVersion) },
      },
    );
    return { status: response.status, text: await response.text() };
  };

  expect(await ci((cloud) => cloud.source.open({ params }))).toEqual({ commit: null });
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
  await expect(find(7)).rejects.toThrow("has no release 7");
});
