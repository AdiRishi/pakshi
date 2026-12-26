import type { Json } from "@repo/definition/wire";
import { defineSite, field, records } from "pakshi";
import { beforeEach, expect, it } from "vitest";

import { openSite } from "./support/site-worker.ts";

// TanStack writes to the same console, and the site's Worker stands between.
const written: string[] = [];
const keep = (...all: readonly unknown[]) => void written.push(all.map(String).join(" "));
Object.assign(console, { error: keep, info: keep });
beforeEach(() => void written.splice(0));
const lines = () => written.map((line): { [name: string]: Json } => JSON.parse(line));

const site = defineSite({
  name: "Saanjh",
  timeZone: "Europe/London",
  languages: ["en"],
  data: { notes: records({ fields: { text: field.text() } }) },
});
site.job("tidy", {
  cron: "0 9 * * *",
  run: () => {
    throw new TypeError("The list of rooms is empty.");
  },
});
site.job("read", { cron: "0 9 * * *", run: () => void JSON.parse("asha@home.example") });

it("says why the site's own code failed, in a handler and on a page", async () => {
  const { handle, open } = openSite(site, {
    isOnline: true,
    pages: async () => {
      // As TanStack does with what a loader throws.
      console.error(new Error("No such course."));
      return new Response("Something went wrong", { status: 500 });
    },
  });
  await handle("job:tidy", {});
  await open("/bookings/a-private-key?words=asha", { headers: { "Cf-Ray": "8f2c41-LHR" } });
  expect(lines()).toMatchObject([
    {
      what: "A handler failed",
      handler: "job:tidy",
      error: "TypeError",
      message: "The list of rooms is empty.",
    },
    { what: "Request", door: "runtime" },
    { what: "A page failed", request: "8f2c41", error: "Error", message: "No such course." },
    { what: "Request", door: "visitor", request: "8f2c41", status: 500 },
  ]);
  expect(written.join("\n")).not.toMatch(/private-key|asha/u);
});

it("keeps back the message of an error that isn't the site's own", async () => {
  const refusal = {
    _tag: "Refusal",
    code: "invalid",
    message: 'notes.text is "asha@home.example".',
  };
  const { handle, open } = openSite(site, {
    isOnline: true,
    answer: () => ({ refused: refusal }),
    pages: async () => {
      await site.data.notes.list().catch((error: Error) => console.error(error));
      return new Response("Something went wrong", { status: 500 });
    },
  });
  await handle("job:read", {});
  await open("/");
  expect(lines()).toMatchObject([
    { handler: "job:read", error: "SyntaxError" },
    { what: "Request" },
    { what: "A page failed", error: "Refusal", code: "invalid" },
    { what: "Request" },
  ]);
  expect(written.join("\n")).not.toContain("asha");
});
