import { content, defineSite, field, money } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

const site = defineSite({
  name: "A choir",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "hello@choir.example" },
  accounts: { join: "anyone" },
  payments: { currencies: { GBP: "stripe" } },
  data: {
    songs: content({ fields: { title: field.text() } }),
  },
});
const local = await startTestSite(site, { now: "2027-01-01" });
afterAll(() => local.stop());

it("renews a membership, and ends it a week after the card fails", async () => {
  const ravi = await local.visitor({ email: "ravi@choir.example" });
  const { url } = await ravi.run(async () =>
    site.payments.start({
      title: "Membership",
      amount: money(8, "GBP"),
      every: "month",
      opens: { songs: "all" },
      returnTo: "/songs",
    }),
  );
  const mayOpen = () => ravi.run(async () => site.access.has("songs", "all"));
  await local.pay(url);
  expect(await mayOpen()).toBe(true);
  await local.advance(new Date("2027-02-01T00:01:00Z"));
  expect(await ravi.run(() => Array.fromAsync(site.payments.all()))).toMatchObject([
    { amount: { minorUnits: 800, currency: "GBP" } },
    { amount: { minorUnits: 800, currency: "GBP" }, renewal: true },
  ]);
  expect(await mayOpen()).toBe(true);
  const [plan] = await ravi.run(async () => site.payments.subscriptions());
  expect(plan).toMatchObject({ title: "Membership", renewal: "provider" });

  local.declineRenewals();
  await local.advance(new Date("2027-03-07T23:59:00Z"));
  expect(await mayOpen()).toBe(true);
  await local.advance(new Date("2027-03-08T00:01:00Z"));
  expect(await mayOpen()).toBe(false);
  expect((await local.emails()).at(-1)).toMatchObject({
    to: "ravi@choir.example",
    subject: '"Membership" has ended',
  });
});
