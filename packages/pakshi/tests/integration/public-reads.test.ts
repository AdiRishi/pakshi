import { AsyncLocalStorage } from "node:async_hooks";

import { content, defineSite, field, query } from "pakshi";
import { aroundEach, beforeAll, expect, it, vi } from "vitest";

import { openSite } from "../support/site-worker.ts";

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

function edge() {
  const answers = new Map<string, Response>();
  return {
    now: Date.UTC(2027, 2, 1),
    match: async (key: Request) => answers.get(key.url)?.clone(),
    put: async (key: Request, response: Response) => {
      answers.set(key.url, response);
    },
  };
}

const edges = new AsyncLocalStorage<ReturnType<typeof edge>>();
aroundEach((run) => edges.run(edge(), run));
beforeAll(() => {
  const now = Date.now;
  const clock = vi.spyOn(Date, "now").mockImplementation(() => edges.getStore()?.now ?? now());
  vi.stubGlobal("caches", { open: async () => edges.getStore() });
  return () => {
    clock.mockRestore();
    vi.unstubAllGlobals();
  };
});

it("shares a public query about the current time for at most two seconds, only with anonymous visitors", async () => {
  let count = 3;
  const { open } = openSite(site, {
    isOnline: true,
    answer: ({ visitor }) => (visitor?.session ? 8 : count),
    pages: async () => Response.json(await next()),
  });
  expect(await (await open("/classes")).json()).toBe(3);
  count = 4;
  edges.getStore()!.now += 500;
  expect(
    await (await open("/classes", { headers: { Cookie: "__Host-pakshi-session=asha" } })).json(),
  ).toBe(8);
  expect(await (await open("/classes")).json()).toBe(3);
  edges.getStore()!.now += 1500;
  expect(await (await open("/classes")).json()).toBe(4);
});

it("shares a public question across pages and guest carts while reading private fields afresh", async () => {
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
  const cache = edges.getStore()!;
  cache.match = unavailable;
  expect(await (await open("/")).json()).toBe(3);
  cache.match = async () => undefined;
  cache.put = unavailable;
  expect(await (await open("/")).json()).toBe(3);
});

it("never shares an answer that asks to remember a guest", async () => {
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
