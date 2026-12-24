import assert from "node:assert/strict";
import { test } from "node:test";

import type { RecordOf } from "pakshi";
import { runnerImport } from "vite";

import type { bookings } from "../src/collections/bookings.ts";

type Route = typeof import("../src/bookings.server.ts");
type Site = Parameters<Route["bookingRequest"]>[1];
type Booking = RecordOf<typeof bookings.fields>;

// The route's own imports have no file extensions, so Vite has to resolve them.
const { module: route } = await runnerImport<Route>("./src/bookings.server.ts", {
  configFile: false,
});

const url = "https://walks.example/api/bookings";
const sam = { id: "sam", email: "sam@example.com" };
const ida = { id: "ida", email: "ida@example.com" };
const attempt = { key: crypto.randomUUID(), places: 3, requestedDates: ["2099-05-14"] };

/** The bookings of a site on which one visitor at a time is signed in. */
function browser() {
  const saved: Booking[] = [];
  let visitor = sam;
  const records = {
    async list({ where }: { where: Partial<Booking> }) {
      const items = saved.filter(
        ({ requestedBy, request }) =>
          (!where.requestedBy || requestedBy === where.requestedBy) &&
          (!where.request || request === where.request),
      );
      return { items, nextCursor: null };
    },
    async create(values: Omit<Booking, "id" | "version" | "createdAt" | "updatedAt">) {
      const now = new Date(0);
      const id = String(saved.length + 1);
      saved.push({ ...values, id, version: "1", createdAt: now, updatedAt: now });
      return { status: "saved" };
    },
  };
  // SAFETY: The route uses nothing else of the site.
  const site: Site = {
    auth: { currentUser: async () => visitor },
    limit: async () => true,
    data: { bookings: records },
  } as never;
  return {
    saved,
    signIn: (next: typeof sam) => {
      visitor = next;
    },
    send: async (body: Readonly<Record<string, string | number | readonly string[]>>) => {
      const headers = { "Content-Type": "application/json", Origin: new URL(url).origin };
      const request = new Request(url, { method: "POST", headers, body: JSON.stringify(body) });
      return (await route.bookingRequest(request, site)).status;
    },
    mine: async () => (await route.bookingRequest(new Request(url), site)).json(),
  };
}

await test("a form that one visitor left open cannot book for the next one", async () => {
  const { saved, signIn, send, mine } = browser();
  const form = { ...attempt, expectedVisitorId: sam.id };
  assert.equal(await send(form), 200);
  signIn(ida);
  assert.equal(await send(form), 401);
  assert.equal(await send({ ...form, key: crypto.randomUUID() }), 401);
  assert.deepEqual(await mine(), { items: [], nextCursor: null });
  assert.equal(saved.length, 1);
});

await test("a booking belongs to the signed-in visitor, whatever the request says", async () => {
  const { saved, send } = browser();
  const form = { ...attempt, expectedVisitorId: sam.id };
  assert.equal(await send({ ...form, requestedBy: ida.id }), 400);
  assert.equal(await send({ ...form, contact: ida.email }), 400);
  assert.equal(await send(form), 200);
  assert.deepEqual(
    saved.map(({ requestedBy, contact }) => ({ requestedBy, contact })),
    [{ requestedBy: "sam", contact: "sam@example.com" }],
  );
});

await test("sending a booking again after a lost reply saves it once", async () => {
  const { saved, send } = browser();
  const form = { ...attempt, expectedVisitorId: sam.id };
  assert.deepEqual([await send(form), await send(form)], [200, 200]);
  assert.equal(await send({ ...form, places: 4 }), 409);
  assert.equal(saved.length, 1);
});
