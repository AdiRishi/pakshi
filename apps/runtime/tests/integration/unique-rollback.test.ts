import { whichReleasePath } from "@repo/definition/hosting";
import type { Json } from "@repo/definition/wire";
import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

import { activateRelease, askAsSite, openSite, siteOf } from "../support/studio.ts";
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
  const ready = () =>
    exports
      .default({ props: { door: "site", release: first } })
      .fetch(new Request("https://site.example" + whichReleasePath));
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
