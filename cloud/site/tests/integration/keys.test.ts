import { DeployKeyRefused, NoProject } from "@repo/cloud-contract";
import { commandVersion, commandVersionHeader } from "@repo/definition/hosting";
import { expect, inject, it } from "vitest";

import { endKey, listKeys, addKey } from "../../src/command/keys";
import { openOrganization, setRole } from "../../src/pages/people";
import { commandOf, invite, join, local, upload } from "../cloud";

it("lets a deploy key deploy its own project and read the status, and nothing else", async () => {
  const [kim, lou] = [await invite("kim"), await invite("lou")];
  const { params, projectId, visitor } = kim;
  const project = await kim.opened("deployKeys.manage");
  const key = await visitor.run(() => addKey(project, "GitHub Actions"));
  const ci = commandOf(await local.visitor(), key);

  const build = await upload(ci, params, "one");
  await ci((cloud) => cloud.project.deploy({ params, payload: kim.saved(build) }));
  await local.advance("0 minutes");
  expect(await kim.page()).toBe("one");
  await kim.deploy("two");
  expect((await ci((cloud) => cloud.project.status({ params }))).earlier).toEqual([
    expect.objectContaining({ release: 1, by: "deploy key GitHub Actions" }),
  ]);

  await expect(ci((cloud) => cloud.secrets.list({ params }))).rejects.toThrow(DeployKeyRefused);
  await expect(ci((cloud) => cloud.deletion.start({ params }))).rejects.toThrow(DeployKeyRefused);
  await expect(ci((cloud) => cloud.data.openImportDoor({ params }))).rejects.toThrow(
    DeployKeyRefused,
  );
  await expect(ci((cloud) => cloud.data.planBackup({ params }))).rejects.toThrow(DeployKeyRefused);
  await expect(ci((cloud) => cloud.data.openRestoreDoor({ params }))).rejects.toThrow(
    DeployKeyRefused,
  );
  await expect(ci((cloud) => cloud.account.projects())).rejects.toThrow(DeployKeyRefused);
  await expect(ci((cloud) => cloud.project.status({ params: lou.params }))).rejects.toThrow(
    NoProject,
  );

  const [kept] = await visitor.run(() => listKeys(projectId));
  expect(kept).toMatchObject({ name: "GitHub Actions", usedAt: expect.any(Date) });
  expect(JSON.stringify(kept)).not.toContain(key);
  await visitor.run(() => endKey(project, kept?.id ?? ""));
  await expect(ci((cloud) => cloud.project.status({ params }))).rejects.toThrow(DeployKeyRefused);
});

it("keeps a deploy key while its maker retains the grants across role changes", async () => {
  const pia = await invite("pia");
  const boss = await join(pia, "boss@example.com", "owner");
  const { params, organizationId, accountId, visitor } = pia;
  const project = await pia.opened("deployKeys.manage");
  const key = await visitor.run(() => addKey(project, "CI"));
  const ci = commandOf(await local.visitor(), key);
  expect(await ci((cloud) => cloud.project.status({ params }))).toMatchObject({ name: "pia-site" });

  const { members } = await boss.visitor.run(() => openOrganization({ id: organizationId }));
  const own = members.find((member) => member.accountId === accountId);
  expect.assert(own);
  const change = (role: "member" | "owner") =>
    boss.visitor.run(() => setRole({ organization: organizationId, id: own.id, role }));
  expect(await change("member")).toMatchObject({ ok: true });
  expect(await ci((cloud) => cloud.project.status({ params }))).toMatchObject({
    name: params.project,
  });
  expect(await change("owner")).toMatchObject({ ok: true });
  expect(await ci((cloud) => cloud.project.status({ params }))).toMatchObject({
    name: params.project,
  });
});

it("lets a deploy key save the source and never read it", async () => {
  const nora = await invite("nora");
  const { params, visitor } = nora;
  const project = await nora.opened("deployKeys.manage");
  const key = await visitor.run(() => addKey(project, "CI"));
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
  const source = () => ask((cloud) => cloud.source.open({ params }));
  expect(await source()).toEqual({ newest: null });
  const objects = await fetch(new URL("/push", inject("accounts")));
  const first = objects.headers.get("X-First");
  const commit = objects.headers.get("X-Next");
  expect.assert(first && commit);
  const pack = await objects.arrayBuffer();
  const none = "0".repeat(40);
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
        body: new Blob([`${lines.map(line).join("")}0000`, pack]),
      },
    );
    return response.status;
  };
  expect(await push(`${none} ${first} refs/heads/main\0 report-status`)).toBe(200);
  expect((await source()).newest?.commit).toBe(first);
  const main = `${first} ${commit} refs/heads/main\0 report-status`;
  expect(await push(`shallow ${first}`, main)).toBe(200);
  expect((await source()).newest).toMatchObject({
    commit,
    text: expect.stringContaining("New site"),
  });
  expect(await push(`${none} ${commit} refs/heads/other\0 report-status`)).toBe(409);
  expect(await push(`${none} ${commit} refs/tags/v1\0 report-status`)).toBe(409);
  expect(await push(`${commit} ${none} refs/heads/main\0 report-status`)).toBe(409);
  expect(await push(main, `${none} ${commit} refs/heads/other`)).toBe(409);
  expect(await push()).toBe(409);
});
