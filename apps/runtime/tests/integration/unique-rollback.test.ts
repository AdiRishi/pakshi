import { whichReleasePath } from "@repo/definition/hosting";
import type { Json } from "@repo/definition/wire";
import { expect, it } from "vitest";

import {
  activateRelease,
  askAsSite,
  onSite,
  openAsOwner,
  openSite,
  siteOf,
} from "../support/studio.ts";
import { openDeployer } from "./deployer.ts";

it("checks a rollback before switching traffic and again when it goes live", async () => {
  const tickets = {
    made: "records",
    fields: { code: { kind: "text" }, receiver: { kind: "text" } },
  } as const;
  const first = await openSite(
    siteOf({ collections: { tickets: { ...tickets, unique: [["code"]] } } }),
  );
  const current = await openSite(siteOf({ collections: { tickets } }));
  const write = async (change: Json) => {
    const response = await askAsSite("data.write", { changes: [change] }, null, null, current);
    expect(await response.json()).toMatchObject({
      ok: [expect.objectContaining({ id: expect.any(String) })],
    });
  };
  const ready = () => onSite(whichReleasePath, undefined, first);
  const add = (id: string, receiver: string) =>
    write({
      change: "create",
      collection: "tickets",
      id,
      values: { code: "G7", receiver },
    });
  const move = (id: string, code: string) =>
    write({
      change: "update",
      collection: "tickets",
      id,
      values: { code },
      if: null,
    });
  await add("a", "Asha");
  await add("b", "Tom");
  const blocked = await ready();
  expect(blocked.status).toBe(422);
  const { refused, release } = await blocked.json<{ refused: string; release: number }>();
  expect(release).toBe(first);
  expect(refused).toMatch(/tickets.*code.*ID/u);
  expect(refused).not.toMatch(/Asha|Tom|G7/u);

  await move("b", "G8");
  expect(await (await ready()).json()).toEqual({ release: first });

  await add("c", "Uma");
  const { get, post } = await openDeployer();
  const result = await post("/deploy/activate", JSON.stringify({ release: first }));
  expect(result.status).toBe(422);
  expect(await result.json()).toMatchObject({ refused: expect.stringMatching(/tickets.*code/u) });
  expect(await (await get("/deploy/status")).json()).toMatchObject({ live: current });

  await move("c", "G9");
  await activateRelease(first);
  expect(await (await get("/deploy/status")).json()).toMatchObject({ live: first });
});

it("keeps the only published language of a new article visible across a rollback", async () => {
  const collections = {
    articles: { made: "content", fields: { title: { kind: "text", translated: true } } },
  } as const;
  const original = await openSite(siteOf({ collections }));
  const current = await openSite(siteOf({ collections, languages: ["en", "fr"] }));
  const owner = await openAsOwner();
  const page = { collection: "articles", id: "one" };
  const { revision } = await owner.call("content.save_draft", {
    ...page,
    language: "fr",
    values: { title: "Les cours" },
    seo: null,
    revision: null,
  });
  await owner.call("content.publish", { ...page, languages: ["fr"], revision });
  const ready = await onSite(whichReleasePath, undefined, original);
  expect(ready.status).toBe(422);
  expect(await ready.json()).toMatchObject({ refused: expect.stringContaining("articles") });
  await expect(activateRelease(original)).rejects.toThrow(/422.*articles/u);
  const { get } = await openDeployer();
  expect(await (await get("/deploy/status")).json()).toMatchObject({ live: current });
});
