import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { defineSite } from "pakshi";
import { prepareRouter } from "pakshi/worker";
import { expect, it } from "vitest";

import { openSite } from "../support/site-worker.ts";

const school = defineSite({
  name: "A school",
  timeZone: "Asia/Kolkata",
  languages: ["en", "fr"],
  data: {},
});
const documentHeaders = { "Sec-Fetch-Dest": "document", "Sec-Fetch-Site": "cross-site" };

function openSchool(online = true, count: () => Promise<null> = async () => null) {
  const pending: Promise<void>[] = [];
  const schoolWorker = openSite(school, {
    isOnline: online,
    answer: async ({ call }) => (call === "visits.count" ? count() : null),
    pages: async (request) => {
      const root = createRootRoute();
      const invite = createRoute({
        getParentRoute: () => root,
        path: "/$language/invitation/$token",
      });
      const router = await prepareRouter(
        () =>
          createRouter({
            routeTree: root.addChildren([invite]),
            history: createMemoryHistory({ initialEntries: [new URL(request.url).pathname] }),
          }),
        (work) => pending.push(work),
      )();
      await router.load();
      await router.options.dehydrate?.();
      return new Response("Come in");
    },
  });
  return {
    open: (headers: HeadersInit, search = "") =>
      schoolWorker.open("/fr/invitation/private" + search, { headers }),
    views: async () => {
      await Promise.all(pending);
      return schoolWorker.calls.filter(({ call }) => call === "visits.count");
    },
  };
}

it("answers while counting is still pending and keeps secrets and identities out of the count", async () => {
  const counter = Promise.withResolvers<void>();
  const { open, views } = openSchool(true, async () => {
    await counter.promise;
    throw new Error("Counter offline");
  });
  const answer = await open(
    {
      ...documentHeaders,
      Referer: "https://news.example:8443/reader/me?secret=here",
      "CF-IPCountry": "IN",
      "CF-Connecting-IP": "192.0.2.1",
    },
    "?token=secret",
  );
  expect(await answer.text()).toBe("Come in");
  expect(answer.headers.get("Set-Cookie")).toBeNull();
  counter.resolve();
  expect(await views()).toMatchObject([
    {
      input: { page: "/fr/invitation/…", arrival: { website: "news.example", country: "IN" } },
      visitor: { guest: null, session: null, preview: null, address: null },
    },
  ]);
});

it("counts returns from checkout and sign-in as views of the same visit", async () => {
  const { open, views } = openSchool();
  await open(documentHeaders);
  await open({ ...documentHeaders, Referer: "https://accounts.google.com/" });
  await open({ ...documentHeaders, Referer: "https://payment.example/" }, "?payment=paid");
  await open({ ...documentHeaders, "Sec-Fetch-Site": "same-origin" });
  const counts = await views();
  expect(counts.map(({ input }) => input)).toEqual(
    Array(4).fill({ page: "/fr/invitation/…", arrival: null }),
  );
});

it("skips prefetches and data requests but counts local documents in the simulation", async () => {
  const deployed = openSchool();
  const local = openSchool(false);
  await deployed.open({ ...documentHeaders, "Sec-Purpose": "prefetch" });
  await deployed.open({ "Sec-Fetch-Dest": "empty" });
  await local.open(documentHeaders);
  expect(await deployed.views()).toEqual([]);
  expect(await local.views()).toMatchObject([
    { input: { page: "/fr/invitation/…", arrival: null } },
  ]);
});

it("keeps an arrival without assigning Cloudflare's unknown country code to a country", async () => {
  const { open, views } = openSchool();
  await open({ ...documentHeaders, Referer: "https://news.example/", "CF-IPCountry": "XX" });
  expect(await views()).toMatchObject([
    { input: { arrival: { website: "news.example", country: "" } } },
  ]);
});
