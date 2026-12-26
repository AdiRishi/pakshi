import { content, defineSite, field, query } from "pakshi";
import { afterEach, expect, it, vi } from "vitest";

import { openSite } from "./support/site-worker.ts";

const site = defineSite({
  name: "Asha",
  timeZone: "Asia/Kolkata",
  languages: ["en"],
  email: { from: "hello@school.example" },
  payments: { currencies: { INR: "razorpay", GBP: "stripe" } },
  data: {
    classes: content({
      fields: {
        title: field.text(),
        starts: field.datetime(),
        price: field.price({ currencies: ["INR", "GBP"] }),
        link: field.text({ private: true }),
      },
    }),
  },
});

const next = query(() => site.data.classes.count({ where: { starts: { gt: site.now() } } }));

function atEdge() {
  const answers = new Map<string, Response>();
  vi.stubGlobal("caches", {
    open: async () => ({
      match: async (key: Request) => answers.get(key.url)?.clone(),
      put: async (key: Request, response: Response) => {
        answers.set(key.url, response);
      },
    }),
  });
  vi.useFakeTimers({ toFake: ["Date"] });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("shares a public query about the current time for at most two seconds, only with anonymous visitors", async () => {
  atEdge();
  let count = 3;
  const { open } = openSite(site, {
    isOnline: true,
    answer: ({ visitor }) => (visitor?.session ? 8 : count),
    pages: async () => Response.json(await next()),
  });
  expect(await (await open("/classes")).json()).toBe(3);
  count = 4;
  vi.advanceTimersByTime(500);
  expect(
    await (await open("/classes", { headers: { Cookie: "__Host-pakshi-session=asha" } })).json(),
  ).toBe(8);
  expect(await (await open("/classes")).json()).toBe(3);
  vi.advanceTimersByTime(1500);
  expect(await (await open("/classes")).json()).toBe(4);
});

it("shares a public question across pages and guest carts while reading private fields afresh", async () => {
  atEdge();
  let title = "Morning";
  const detail = query(
    async () => (await site.data.classes.get({ id: "a" }, { withPrivate: true }))?.title,
  );
  const { open } = openSite(site, {
    isOnline: true,
    answer: ({ call }) => (call === "data.count" ? (title === "Morning" ? 3 : 4) : { title }),
    pages: async () => Response.json([await next(), await detail()]),
  });
  expect(await (await open("/")).json()).toEqual([3, "Morning"]);
  title = "Evening";
  const other = await open("/classes", { headers: { Cookie: "__Host-pakshi-guest=ravi" } });
  expect(await other.json()).toEqual([3, "Evening"]);
});

it("keeps serving the page when the edge cannot read or store it", async () => {
  const { open } = openSite(site, {
    isOnline: true,
    answer: () => 3,
    pages: async () => Response.json(await next()),
  });
  const unavailable = async () => {
    throw new Error("Unavailable");
  };
  for (const match of [unavailable, async () => undefined]) {
    vi.stubGlobal("caches", { open: async () => ({ match, put: unavailable }) });
    expect(await (await open("/")).json()).toBe(3);
  }
});

it("never shares an answer that asks to remember a guest", async () => {
  atEdge();
  let count = 3;
  const { open } = openSite(site, {
    isOnline: true,
    remembersGuest: true,
    answer: () => count,
    pages: async () => Response.json(await next()),
  });
  expect(await (await open("/")).json()).toBe(3);
  count = 4;
  expect(await (await open("/")).json()).toBe(4);
});

it("keeps prices in different currencies apart at the same address", async () => {
  atEdge();
  let currency: "GBP" | "INR" = "INR";
  const price = query(
    async () => (await site.data.classes.get({ id: "a" }, { currency }))?.price.currency,
  );
  const { open } = openSite(site, {
    isOnline: true,
    answer: () => ({ price: { $money: [500, currency] } }),
    pages: async () => Response.json(await price()),
  });
  expect(await (await open("/")).json()).toBe("INR");
  currency = "GBP";
  expect(await (await open("/")).json()).toBe("GBP");
});
