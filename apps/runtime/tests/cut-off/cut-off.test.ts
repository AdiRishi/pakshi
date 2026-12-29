import type { Json } from "@repo/definition/wire";
import { expect, it } from "vitest";

import { publishGuide } from "../support/guide.ts";
import { listing, onSite, openAsOwner, openSite, siteOf } from "../support/studio.ts";

const questions = { made: "form", fields: { question: { kind: "text" } } } as const;
const school = siteOf({ collections: { questions } });
const send = (question: string) =>
  onSite("/pakshi/forms/questions", {
    method: "POST",
    headers: { "Lose-Reply": "form", Accept: "application/json" },
    body: new URLSearchParams({ question, "pakshi.waited": "60000" }),
  });

function ask(call: string, input: Json) {
  return onSite("/call", {
    method: "POST",
    headers: { "Lose-Reply": call, "Content-Type": "application/json" },
    body: JSON.stringify({
      call,
      input,
      actor: "business",
      visitor: null,
      extension: null,
      run: null,
      pressedBy: null,
    }),
  });
}

it("returns the requested file after the object restarts", async () => {
  const url = await publishGuide();
  const read = await onSite(url, { headers: { "Lose-Reply": "guide" } });
  expect(await read.text()).toBe("%PDF-1.4");
});

it("replays a read after losing a reply but never makes a second booking", async () => {
  const bookings = { made: "records", fields: { name: { kind: "text" } } } as const;
  await openSite(siteOf({ collections: { bookings } }));
  const booking = { change: "create", collection: "bookings", id: "a", values: { name: "Asha" } };
  const lost = await ask("data.write", { changes: [booking] });
  expect(lost.status).toBe(503);
  const count = await ask("data.count", { collection: "bookings", where: {}, language: null });
  expect(await count.json()).toEqual({ ok: 1 });
});

it("charges a request against the quota only once when its reply is lost", async () => {
  await openSite(siteOf({ accounts: { join: "anyone", signInWith: ["email"], fields: {} } }));
  const take = () => ask("limits.take", { name: "book", times: 2, per: "day", for: "everybody" });
  expect((await take()).status).toBe(503);
  expect(await (await take()).json()).toEqual({ ok: null });
  expect(await (await take()).json()).toMatchObject({ refused: { code: "too_many" } });
});

it("saves a form only once when a restart loses the reply and accepts the next enquiry", async () => {
  await openSite(school);
  const owner = await openAsOwner();
  const cutOff = await send("Why?");
  expect(cutOff.status).toBe(503);
  expect(await cutOff.json()).toMatchObject({
    failed: expect.any(String),
    request: expect.any(String),
  });
  expect(await (await send("How?")).json()).toMatchObject({ sent: true });
  const { items } = await owner.call("records.list", {
    ...listing,
    collection: "questions",
    show: "all",
  });
  expect(items.map(({ title }) => title).sort()).toEqual(["How?", "Why?"]);
});
