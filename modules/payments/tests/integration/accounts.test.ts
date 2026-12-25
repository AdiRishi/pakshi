import { Database } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import { accountHooks } from "../../src/runtime.ts";
import { browserOf } from "../people.ts";
import { day, openSite } from "../site.ts";

type Statements = ReturnType<typeof accountHooks.move> | ReturnType<typeof accountHooks.deleted>;
const save = (statements: Statements) =>
  Effect.gen(function* () {
    const { batch } = yield* Database;
    yield* batch(yield* statements);
  });

it("gives to an account what the same browser bought before", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const { id, url } = await guest.start({ title: "A gift", email: "asha@home.example" });
  await site.during(save(accountHooks.move("guest-1", { id: "asha", email: "asha@home.example" })));
  const asha = browserOf(site, "asha", "guest-1");
  expect(await asha.start({ title: "A gift", email: "asha@home.example" })).toEqual({ id, url });
  await asha.payAt(url);
  expect(await browserOf(site, "asha").payment(id)).toMatchObject({ status: "paid" });
  // Whoever uses the browser after she signed out sees nothing of hers.
  expect(await guest.payment(id)).toBeNull();
});

it("keeps what a guest bought from whoever signs in next on that computer", async () => {
  const site = await openSite();
  const anna = browserOf(site, null, "the-library");
  const sale = { title: "A gift", every: "month", email: "anna@elsewhere.example" } as const;
  const id = await anna.buy(sale);
  await site.during(
    save(accountHooks.move("the-library", { id: "ben", email: "ben@home.example" })),
  );
  const [plan] = await anna.plans();
  const ben = browserOf(site, "ben", "the-library");
  expect(await ben.payment(id)).toBeNull();
  expect(await ben.plans()).toEqual([]);
  await expect(
    site.call("payments.cancel", { id: plan?.id ?? "" }, { visitor: ben.visitor }),
  ).rejects.toMatchObject({ code: "not_found" });
  // The browser itself still finds it, as before anybody signed in.
  expect(await anna.payment(id)).toMatchObject({ status: "paid" });
});

it("starts a purchase of their own for whoever signs in next on that computer", async () => {
  const site = await openSite();
  const course = { title: "A class", creates: { bookings: [{ day: "2027-05-01" }] } } as const;
  const anna = browserOf(site, null, "the-library");
  const hers = await anna.start({ ...course, email: "anna@elsewhere.example" });
  const ben = browserOf(site, "ben", "the-library");
  const his = await ben.start(course);
  expect(his.id).not.toBe(hers.id);
  // Starting it again doesn't tie it to the computer either.
  expect(await ben.start(course)).toEqual(his);
  expect(await anna.payment(his.id)).toBeNull();
  await anna.payAt(hers.url);
  await ben.payAt(his.url);
  expect(await anna.payment(hers.id)).toMatchObject({ status: "paid" });
  expect(await ben.payment(his.id)).toMatchObject({ status: "paid" });
});

it("stops the subscriptions of an account that is deleted, and keeps the books", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const id = await asha.buy({ title: "Membership", every: "month", opens: { videos: "all" } });
  const open = await asha.start({ title: "A course", opens: { courses: "ragas" } });
  await site.during(save(accountHooks.deleted("asha")));
  await site.settleDown();
  expect(site.events.map(({ name }) => name)).toContain("subscription.ended");
  await site.advance(40 * day);
  expect(await site.bank.payments()).toHaveLength(1);
  expect(await site.call("payments.get", { id })).toMatchObject({ status: "paid" });
  expect((await asha.get(open.url)).text).toContain("This payment was cancelled");
});
