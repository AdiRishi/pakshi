import { defineSite, refused } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it } from "vitest";

const site = defineSite({
  name: "A choir",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "hello@choir.example" },
  accounts: { join: "anyone" },
  data: {},
});
const local = await startTestSite(site);
afterAll(() => local.stop());

async function ask() {
  try {
    await site.rateLimit("ask", { times: 3, per: "hour" });
    return true;
  } catch (error) {
    if (refused(error, "too_many")) return false;
    throw error;
  }
}
const askFiveTimes = async () =>
  (await Promise.all(Array.from({ length: 5 }, ask))).filter(Boolean);

it("stops one visitor who does something too often, and lets them again an hour later", async () => {
  const [guest, asha] = [
    await local.visitor(),
    await local.visitor({ email: "asha@choir.example" }),
  ];
  expect(await guest.run(askFiveTimes)).toHaveLength(3);
  expect(await asha.run(askFiveTimes)).toHaveLength(3);
  // The same person in another browser.
  const phone = await local.visitor({ email: "asha@choir.example" });
  expect(await phone.run(ask)).toBe(false);
  await local.advance("61 minutes");
  expect(await phone.run(ask)).toBe(true);
});

it("counts for whoever the site names, wherever they call from", async () => {
  const askFor = async (customer: string) => {
    const visitor = await local.visitor();
    return visitor.run(async () => {
      try {
        await site.rateLimit("report", { times: 1, per: "hour", for: customer });
        return true;
      } catch (error) {
        if (refused(error, "too_many")) return false;
        throw error;
      }
    });
  };
  expect(await askFor("first")).toBe(true);
  expect(await askFor("first")).toBe(false);
  expect(await askFor("second")).toBe(true);
});

it("counts a limit a minute apart from one an hour of the same name", async () => {
  const guest = await local.visitor();
  const order = () =>
    guest.run(async () => {
      await site.rateLimit("order", { times: 1, per: "minute" });
      await site.rateLimit("order", { times: 2, per: "hour" });
    });
  await order();
  await expect(order()).rejects.toThrow("too often");
  await local.advance("2 minutes");
  await order();
  await local.advance("2 minutes");
  await expect(order()).rejects.toThrow("too often");
});
