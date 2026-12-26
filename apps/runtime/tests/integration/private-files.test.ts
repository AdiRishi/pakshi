import type { Json } from "@repo/definition/wire";
import { env, exports } from "cloudflare:workers";
import { expect, it } from "vitest";

import { rows } from "../support/database.ts";
import {
  advanceTo,
  onSite,
  openAsOwner,
  openSite,
  siteOf,
  settle,
  studioAddress,
} from "../support/studio.ts";
import { openDeployer } from "./deployer.ts";

const day = 86_400_000;
const text = { kind: "text" } as const;
const pdf = (words: string) => new File([words], "file.pdf", { type: "application/pdf" });
const school = siteOf({
  accounts: { join: "anyone", signInWith: ["email"], fields: {} },
  collections: {
    homework: {
      made: "records",
      owned: true,
      whenAccountDeleted: "delete",
      readers: ["teacherId"],
      fields: { scan: { kind: "file" }, teacherId: { kind: "account" } },
    },
    recordings: {
      made: "records",
      owned: true,
      whenAccountDeleted: "delete",
      moderated: true,
      fields: { sheet: { kind: "file" } },
    },
    courses: {
      made: "content",
      fields: { title: text, notes: { kind: "file", private: true, optional: true } },
    },
  },
});

interface Browser {
  readonly session?: string;
  readonly guest?: string;
}

/** What a page of the site asks, for a browser or as the business. */
async function ask<Answer>(
  browser: Browser,
  actor: "visitor" | "business",
  call: string,
  input: Json,
  file?: File,
) {
  const { session = null, guest = null } = browser;
  const visitor = { session, guest, preview: null, address: null };
  const caller = { extension: null, run: null, pressedBy: null, actor };
  const body = new FormData();
  body.set("call", JSON.stringify({ call, input, visitor, ...caller }));
  if (file) body.set("0", file);
  const answer = await exports
    .default({ props: { door: "site" } })
    .fetch(new Request("https://runtime/call", { method: "POST", body }));
  return (await answer.json<{ ok: Answer }>()).ok;
}

const open = async (url: string, { session = "", guest = "" }: Browser = {}, dest = "video") => {
  const Cookie = `__Host-pakshi-session=${session}; __Host-pakshi-guest=${guest}`;
  const headers = { Cookie, "Sec-Fetch-Dest": dest };
  const answer = await onSite(url, { headers, redirect: "manual" });
  const location = answer.headers.get("Location");
  return { status: answer.status, text: await answer.text(), ...(location && { location }) };
};

const reading = { language: null, include: [], withPrivate: true } as const;

async function openSchool() {
  await openSite(school);
  const olga = await openAsOwner("Olga");
  const deployer = await openDeployer(studioAddress);
  const join = async (name: string) => {
    const person = { email: `${name}@home.example` };
    const { id } = await olga.call("accounts.create", { person, invite: false });
    const body = JSON.stringify({ account: id });
    const signedIn = await deployer.post("/simulation/sign-in", body);
    return { id, session: await signedIn.json<string>() };
  };
  return { olga, tilda: await join("tilda"), tom: await join("tom"), eve: await join("eve") };
}

it("gives a file an address that works for as long as somebody may read its record", async () => {
  const { tilda, tom, eve } = await openSchool();
  const homework = { collection: "homework", id: "sums" };
  const values = { scan: { $file: 0 }, teacherId: tom.id };
  const change = { ...homework, change: "create", values };
  await ask(tilda, "visitor", "data.write", { changes: [change] }, pdf("Four"));
  const read = { ...reading, collection: "homework", by: { id: "sums" } };
  const { scan } = await ask<{ scan: { $stored: { url: string } } }>(
    tom,
    "visitor",
    "data.get",
    read,
  );
  const { url } = scan.$stored;

  await advanceTo(Date.now() + 40 * day);
  for (const browser of [tilda, tom])
    expect(await open(url, browser)).toEqual({ status: 200, text: "Four" });
  for (const browser of [eve, undefined])
    expect(await open(url, browser)).toMatchObject({
      status: 403,
      text: expect.stringContaining("Sign in"),
    });

  // Somebody follows the link in an email, on a phone where they aren't signed in.
  const { status, location = "" } = await open(url, {}, "document");
  expect(status).toBe(302);
  const signIn = new URL(location, "https://site.example");
  expect(signIn.pathname).toBe("/pakshi/sign-in");
  expect(signIn.searchParams.get("returnTo")).toBe(url);
  expect((await open(url, eve, "document")).status).toBe(403);

  const other = { ...homework, change: "update", values: { teacherId: eve.id }, if: null };
  await ask(tilda, "business", "data.write", { changes: [other] });
  expect((await open(url, tom)).status).toBe(403);
  expect((await open(url, eve)).status).toBe(200);
  const gone = { ...homework, change: "delete", if: null };
  await ask(tilda, "business", "data.write", { changes: [gone] });
  expect((await open(url, tilda)).status).toBe(403);
});

it("closes a file of a course with the access to it, and never opens one of a draft", async () => {
  const { olga, tilda, eve } = await openSchool();
  const course = { collection: "courses", id: "yoga" };
  const save = async (words: string, revision: string | null) => {
    const accepts = { image: false, types: null, maxMb: null };
    const { id } = await olga.upload(pdf(words), { accepts });
    const values = { title: "Yoga", notes: { $stored: { id } } };
    const draft = { ...course, language: "en", values, seo: null, revision };
    return { id, revision: (await olga.call("content.save_draft", draft)).revision };
  };
  const first = await save("Breathe", null);
  const online = await olga.call("content.publish", {
    ...course,
    languages: ["en"],
    revision: first.revision,
  });
  const gift = { accountId: tilda.id, opens: { courses: "yoga" } };
  await olga.call("access.give", { ...gift, until: null });

  const read = { ...reading, collection: "courses", by: { id: "yoga" } };
  const { notes } = await ask<{ notes: { $stored: { url: string } } }>(
    tilda,
    "visitor",
    "data.get",
    read,
  );
  const { url } = notes.$stored;
  await advanceTo(Date.now() + 2 * day);
  expect(await open(url, tilda)).toEqual({ status: 200, text: "Breathe" });
  expect((await open(url, eve)).status).toBe(403);

  const next = await save("Stretch", online.revision);
  const ofDraft = url.replace(first.id, next.id);
  expect(ofDraft).not.toBe(url);
  expect((await open(ofDraft, tilda)).status).toBe(403);
  await olga.call("access.end", gift);
  expect((await open(url, tilda)).status).toBe(403);
});

it("lets a browser open for a day what the business gave to it", async () => {
  const { tilda, tom } = await openSchool();
  const change = {
    collection: "homework",
    id: "sums",
    change: "create",
    values: { scan: { $file: 0 }, teacherId: tom.id, accountId: tilda.id },
  };
  const guest = { guest: "with-a-link" };
  await ask(guest, "business", "data.write", { changes: [change] }, pdf("Four"));
  const read = { ...reading, collection: "homework", by: { id: "sums" } };
  const { scan } = await ask<{ scan: { $stored: { url: string } } }>(
    guest,
    "business",
    "data.get",
    read,
  );
  const { url } = scan.$stored;
  await advanceTo(Date.now() + day - 60_000);
  expect((await open(url, guest)).status).toBe(200);
  expect((await open(url, { guest: "another" })).status).toBe(403);
  await advanceTo(Date.now() + day + 60_000);
  expect((await open(url, guest)).status).toBe(403);
});

it("opens a file for everybody once staff have approved it, also while another one waits", async () => {
  const { olga, tilda, eve } = await openSchool();
  const recording = { collection: "recordings", id: "raga" };
  const write = (change: Readonly<Record<string, Json>>, words: string) =>
    ask(
      tilda,
      "visitor",
      "data.write",
      { changes: [{ ...recording, ...change, values: { sheet: { $file: 0 } } }] },
      pdf(words),
    );
  const urlFor = async (browser: Browser, latest?: true) => {
    const read = {
      ...reading,
      collection: "recordings",
      by: { id: "raga" },
      ...(latest && { latest }),
    };
    type Found = { sheet: { $stored: { url: string } } } | null;
    return (await ask<Found>(browser, "visitor", "data.get", read))?.sheet.$stored.url ?? "";
  };
  await write({ change: "create" }, "First");
  expect(await urlFor({})).toBe("");
  await olga.call("records.approve", recording);
  const first = await urlFor({});
  expect(await open(first)).toEqual({ status: 200, text: "First" });

  await write({ change: "update", if: null }, "Second");
  await advanceTo(Date.now() + 3 * day);
  expect(await urlFor({})).toBe(first);
  expect(await open(first)).toEqual({ status: 200, text: "First" });
  const second = await urlFor(tilda, true);
  expect(await open(second, tilda)).toEqual({ status: 200, text: "Second" });
  expect((await open(second, eve)).status).toBe(403);

  await olga.call("records.approve", recording);
  expect(await open(await urlFor({}))).toEqual({ status: 200, text: "Second" });
});

it("keeps the files that a record has now, whatever a release takes away", async () => {
  const file = { kind: "file", optional: true } as const;
  const shopAs = (isModerated: boolean, hasScan: boolean) =>
    siteOf({
      collections: {
        reviews: {
          made: "records",
          fields: { photo: file },
          ...(isModerated && { moderated: true }),
        },
        // Its photo changes at once in the first release, and waits in the second.
        offers: {
          made: "records",
          moderated: isModerated ? { except: ["photo"] } : true,
          fields: { photo: file },
        },
        listings: {
          made: "records",
          moderated: true,
          fields: { photo: file, ...(hasScan && { scan: file }) },
        },
        notes: {
          made: "records",
          fields: { photo: file, web: { kind: "text", format: "url", optional: true } },
          ...(!isModerated && { moderated: true }),
        },
      },
    });
  const write = (record: Readonly<Record<string, Json>>, field: string, name: string) =>
    ask(
      {},
      "business",
      "data.write",
      { changes: [{ ...record, values: { [field]: { $file: 0 } } }] },
      new File([name], name, { type: "application/pdf" }),
    );
  await openSite(shopAs(true, true));
  const olga = await openAsOwner("Olga");
  const review = { collection: "reviews", id: "a" };
  const listing = { collection: "listings", id: "b" };
  await write({ ...review, change: "create" }, "photo", "approved.pdf");
  await write({ ...listing, change: "create" }, "photo", "listing.pdf");
  await write({ ...listing, change: "update", if: null }, "scan", "scan.pdf");
  await olga.call("records.approve", review);
  await olga.call("records.approve", listing);
  await write({ ...review, change: "update", if: null }, "photo", "latest.pdf");
  const offer = { collection: "offers", id: "c" };
  await write({ ...offer, change: "create" }, "photo", "offer 1.pdf");
  await olga.call("records.approve", offer);
  await write({ ...offer, change: "update", if: null }, "photo", "offer 2.pdf");

  const note = { collection: "notes", id: "d" };
  await write({ ...note, change: "create" }, "photo", "leaflet.pdf");
  const [leaflet] = await rows("SELECT public_id FROM files WHERE name = 'leaflet.pdf'");
  const say = (web: string) =>
    ask({}, "business", "data.write", {
      changes: [{ ...note, change: "update", if: null, values: { photo: null, web } }],
    });
  await say(`https://site.example/pakshi/files/${String(leaflet?.["public_id"])}/leaflet.pdf`);

  await openSite(shopAs(false, false));
  // It waits, and everybody still reads the address of the leaflet.
  await say("https://other.example");
  await write({ ...offer, change: "update", if: null }, "photo", "offer 3.pdf");
  const start = Date.now();
  for (const days of [32, 34, 36]) await advanceTo(start + days * day);
  expect(await rows("SELECT name FROM files ORDER BY name")).toEqual([
    { name: "latest.pdf" },
    { name: "leaflet.pdf" },
    { name: "listing.pdf" },
    // Everybody still sees this one, and the next one waits.
    { name: "offer 2.pdf" },
    { name: "offer 3.pdf" },
  ]);
});

it("removes an erased person's upload without waiting for the nights to expire", async () => {
  const { olga, tilda, tom } = await openSchool();
  const homework = {
    collection: "homework",
    id: "sums",
    change: "create",
    values: { scan: { $file: 0 }, teacherId: tom.id },
  };
  await ask(tilda, "visitor", "data.write", { changes: [homework] }, pdf("Four"));
  const uploaded = await env.FILES.list({ prefix: "files/" });
  const keys = uploaded.objects.map((file) => file.key);
  expect(keys).toHaveLength(1);
  await olga.call("accounts.delete", { id: tilda.id });
  await settle();
  expect((await env.FILES.list({ prefix: "files/" })).objects).toEqual([]);
  const deployer = await openDeployer();
  expect(await (await deployer.get("/deploy/backup/erased")).json()).toMatchObject({ files: keys });
});
