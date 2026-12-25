import type { Json } from "@repo/definition/wire";
import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

import { openSite, siteOf } from "../support/studio.ts";

/** What the site's code asks for a browser that has no cookie yet. The site offers it an ID. */
async function ask(call: string, input: Json, file?: File) {
  const visitor = { session: null, guest: "new", preview: null, address: null };
  const body = new FormData();
  body.set(
    "call",
    JSON.stringify({
      call,
      input,
      visitor,
      extension: null,
      run: null,
      pressedBy: null,
      actor: "business",
    }),
  );
  if (file) body.set("0", file);
  const answer = await exports
    .default({ props: { door: "site" } })
    .fetch(new Request("https://runtime/call", { method: "POST", body }));
  return {
    answer: await answer.json<{ ok: Json }>(),
    isRemembered: answer.headers.has("Pakshi-Remember-Guest"),
  };
}

it("leaves a cookie only in a browser that got something of its own", async () => {
  const bookings = {
    made: "records",
    fields: { day: { kind: "date" }, scan: { kind: "file", optional: true } },
    capacity: [{ max: 2, per: ["day"] }],
  } as const;
  await openSite(siteOf({ collections: { bookings } }));
  const place = { day: "2027-01-01" };
  const left = () => ask("data.left", { collection: "bookings", place });
  expect(await left()).toEqual({ answer: { ok: 2 }, isRemembered: false });

  const book = (values: Json, file?: File) => {
    const change = { change: "create", collection: "bookings", mine: false };
    return ask("data.write", { changes: [{ ...change, id: crypto.randomUUID(), values }] }, file);
  };
  expect(await book(place)).toMatchObject({ isRemembered: false });
  // Its address opens only for the guest who got it.
  const scan = new File(["%PDF-1.4"], "scan.pdf", { type: "application/pdf" });
  const booked = await book({ ...place, scan: { $file: 0 } }, scan);
  expect(booked).toMatchObject({ isRemembered: true, answer: { ok: [place] } });
  expect(await left()).toEqual({ answer: { ok: 0 }, isRemembered: false });
});
