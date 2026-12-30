import { staffSignInPath, whichReleasePath } from "@repo/definition/hosting";
import { expect, it, vi } from "vitest";

import { openDeployer } from "../integration/deployer.ts";
import { activateRelease, onSite, openAsOwner, openSite, siteOf } from "../support/studio.ts";

it("lets deployers select a Runtime for one request and switch the default both ways", async () => {
  const { get, post } = await openDeployer();
  const answering = async (headers = {}) => {
    const about = await get("/deploy/backup", headers);
    expect(about.status).toBe(200);
    return (await about.json<{ version: string }>()).version;
  };
  const switchTo = (to: string) => post("/deploy/runtime", JSON.stringify({ to }));

  expect(await answering({ "Pakshi-Version": "next" })).toBe("next");
  expect((await get("/deploy/backup", { "Pakshi-Version": "other" })).status).toBe(404);
  expect(await answering()).toBe("before");

  expect((await switchTo("next")).status).toBe(200);
  expect(await answering({ "Pakshi-Version": "before" })).toBe("before");
  expect(await answering()).toBe("next");
  expect((await switchTo("before")).status).toBe(200);
  expect(await answering()).toBe("before");
  expect((await switchTo("other")).status).toBe(422);
  expect(await answering()).toBe("before");
});

it("switches visitors and Studio back in the same millisecond without moving pinned releases", async ({
  onTestFinished,
}) => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2030-01-07T08:00:00Z") });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const site = async (release?: number) => {
    const answer = await onSite(whichReleasePath, undefined, release);
    expect(answer.status).toBe(200);
    return { version: answer.headers.get("Answered-By"), body: await answer.json() };
  };
  const first = await openSite(
    siteOf({
      name: "Newsroom",
      collections: { articles: { made: "content", fields: { title: { kind: "text" } } } },
    }),
  );
  const owner = await openAsOwner();
  const studio = async () => {
    const answer = await owner.send(staffSignInPath, {
      method: "POST",
      body: JSON.stringify({ call: "sign_in.read_site", input: {} }),
    });
    expect(answer.status).toBe(200);
    return { version: answer.headers.get("Answered-By"), body: await answer.json() };
  };
  const { post } = await openDeployer();
  const prepared = await post("/deploy/prepare", JSON.stringify(siteOf({ name: "Archive" })), {
    "Pakshi-Version": "next",
  });
  expect(prepared.status).toBe(200);
  const { release: second } = await prepared.json<{ release: number }>();
  const before = { version: "before", body: { release: first } };
  const next = { version: "next", body: { release: second } };
  expect(await site()).toEqual(before);
  expect(await site(second)).toEqual(next);
  expect(await studio()).toEqual({ version: "before", body: { ok: { name: "Newsroom" } } });

  await activateRelease(second);
  expect(await site()).toEqual(next);
  expect(await site(first)).toEqual(before);
  expect(await studio()).toEqual({ version: "next", body: { ok: { name: "Archive" } } });

  await activateRelease(first);
  expect(await site()).toEqual(before);
  expect(await site(second)).toEqual(next);
  expect(await studio()).toEqual({ version: "before", body: { ok: { name: "Newsroom" } } });
  const article = { collection: "articles", id: "opening" };
  await owner.call("content.save_draft", {
    ...article,
    language: "en",
    values: { title: "Doors open" },
    seo: null,
    revision: null,
  });
  const saved = await owner.call("content.open", article);
  expect(saved.languages[0]?.values).toMatchObject({ title: "Doors open" });
});
