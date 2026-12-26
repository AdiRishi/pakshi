import type { Json } from "@repo/definition/wire";
import { defineSite, field, records } from "pakshi";
import { beforeEach, expect, it } from "vitest";

import { openSite } from "./support/site-worker.ts";

// TanStack writes to the same console, and the site's Worker stands between.
const written: string[] = [];
const keep = (...all: readonly unknown[]) => void written.push(JSON.stringify(all[0]));
Object.assign(console, { error: keep, warn: keep, info: keep });
beforeEach(() => void written.splice(0));
const lines = () => written.map((line): { [name: string]: Json } => JSON.parse(line));

const site = defineSite({
  name: "Saanjh",
  timeZone: "Europe/London",
  languages: ["en"],
  data: { notes: records({ fields: { text: field.text() } }) },
});

it("samples successful requests and always keeps failures", async () => {
  const { open } = openSite(site, {
    isOnline: true,
    pages: async ({ url }) => new Response(null, { status: url.endsWith("/lost") ? 404 : 200 }),
  });
  const ids = Array.from(
    { length: 60 },
    (_, index) => `af1cb49012f383${index.toString(16).padStart(2, "0")}`,
  );
  for (const id of ids) {
    const headers = { "Cf-Ray": `${id}-LHR` };
    await open("/", { headers });
    await open("/lost", { headers });
  }
  const kept = (status: number) =>
    lines()
      .filter((line) => line["status"] === status)
      .map((line) => line["request"]);
  expect(kept(404)).toEqual(ids);
  expect(kept(200).length).toBeGreaterThan(0);
  expect(kept(200).length).toBeLessThan(ids.length);
});

it("says once why the site's own code failed, and answers instead of throwing it on", async () => {
  const { open } = openSite(site, {
    isOnline: true,
    pages: async () => {
      const error = new Error("No such course.");
      // As TanStack does with what breaks while a page renders.
      console.error("Error in renderToReadableStream:", error, { componentStack: "at Page" });
      throw error;
    },
  });
  const answered = await open("/bookings/a-private-key?words=asha", {
    headers: { "Cf-Ray": "8f2c41-LHR" },
  });
  expect(answered.status).toBe(500);
  expect(await answered.text()).toContain("8f2c41");
  expect(lines()).toMatchObject([
    { what: "A page failed", request: "8f2c41", error: "Error", message: "No such course." },
    { what: "Request", level: "info", door: "visitor", request: "8f2c41", status: 500 },
  ]);
  expect(written.join("\n")).not.toMatch(/private-key|asha/u);
});

it("counts an answer as a failure that nobody explained, and not that the site is closed", async () => {
  const headers = { "Retry-After": "60" };
  const { open } = openSite(site, {
    isOnline: true,
    pages: async (request) =>
      new Response("Not now", { status: 503, ...(request.url.endsWith("/closed") && { headers }) }),
  });
  await open("/");
  await open("/closed");
  expect(lines()).toMatchObject([
    { what: "Request", level: "error", status: 503 },
    { what: "Request", level: "info", status: 503 },
  ]);
});

const asha = "asha@home.example";
const refusal = { _tag: "Refusal", code: "invalid", message: `notes.text is "${asha}".` };

it("keeps back a message that can say what somebody wrote", async () => {
  const breaks: readonly (() => object | Promise<object>)[] = [
    () => JSON.parse(asha),
    () => new Intl.NumberFormat("en", { style: "currency", currency: asha }),
    // As TanStack does with what a schema found.
    () => {
      throw new Error(JSON.stringify([{ input: asha }]));
    },
    // A form that the site passes on as it came.
    () => site.system.data.notes.create({ text: "Hello", ...Object.fromEntries([[asha, "1"]]) }),
    () => site.system.data.notes.list({ limit: 1 }),
    () =>
      site.system.data.notes.list({ limit: 1 }).catch((cause: Error) => {
        throw new Error(`It wasn't saved: ${cause.message}`, { cause });
      }),
  ];
  const { open } = openSite(site, {
    isOnline: true,
    answer: () => ({ refused: refusal }),
    pages: async (request) => {
      await breaks[Number(new URL(request.url).pathname.slice(1))]?.();
      return new Response();
    },
  });
  for (const index of breaks.keys()) await open(`/${index}`);
  expect(lines().filter(({ level }) => level === "error")).toMatchObject([
    { error: "SyntaxError" },
    { error: "RangeError" },
    { error: "Error" },
    { error: "UnknownName" },
    { error: "Refusal", code: "invalid" },
    { error: "Error < Refusal" },
  ]);
  expect(written.join("\n")).not.toContain("asha");
});
