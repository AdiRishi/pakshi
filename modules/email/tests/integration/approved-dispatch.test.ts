import { Files } from "@repo/files";
import { Database, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import { assert, expect, it } from "vitest";

import { Email } from "../../src/index.ts";
import { acceptApproved, acceptedCommunication, prepareDraft } from "../../src/runtime.ts";
import { asEditor, openSite, readMedia, saveMap, takeDue } from "../site.ts";

type Site = Awaited<ReturnType<typeof openSite>>;
const notice = { language: "en", subject: "New venue", parts: [{ text: "Meet in Hall B." }] };
const guest = { email: "ben@home.example", accountId: null, source: null };
const many = Array.from({ length: 51 }, (_, n) => ({ ...guest, email: `reader${n}@home.example` }));

async function review(site: Site) {
  const file = await site.during(saveMap);
  const document = { ...notice, parts: [...notice.parts, { picture: { file, alt: "Map" } }] };
  const saved = await site.asStaff("email.save_draft", { expected: null, document }, asEditor);
  const draft = await site.during(prepareDraft(readMedia, saved), asEditor);
  return { saved, file, approval: { comparison: crypto.randomUUID(), draft, destinations: many } };
}

const users = (site: Site, file: string) =>
  site.during(Files.use(({ usersOf }) => usersOf([file])));

it("rolls back the receipt, pictures and dispatch with the approval transaction", async () => {
  const site = await openSite();
  const { saved, file, approval } = await review(site);
  const refused = acceptApproved(approval).pipe(
    Effect.andThen(Effect.fail("revoked")),
    transaction,
  );
  expect(await site.during(Effect.flip(refused))).toBe("revoked");
  await site.asStaff("email.discard_draft", saved, asEditor);
  expect(await site.during(acceptedCommunication(approval.comparison))).toBeNull();
  expect(await users(site, file)).toEqual([]);
  expect(site.queue).toEqual([]);
});

it("resumes the original set after overlapping retries, draft discard and a restart", async () => {
  const clock = { now: Date.UTC(2027, 0, 4, 9) };
  const site = await openSite({ clock });
  const { saved, file, approval } = await review(site);
  const communication = await site.during(acceptApproved(approval));
  expect(await site.asStaff("email.summary", { communication }, asEditor)).toEqual([
    { state: "queued", count: 51 },
  ]);
  const changed = await site.asStaff(
    "email.save_draft",
    { expected: saved, document: { ...notice, subject: "Cancelled" } },
    asEditor,
  );
  await site.asStaff("email.discard_draft", changed, asEditor);
  expect(await users(site, file)).toMatchObject([{ owner: { isWeak: false } }]);
  const [first] = await site.during(takeDue);
  assert.isDefined(first);
  await Promise.all([
    site.runJob(first.name, first.payload),
    site.runJob(first.name, first.payload),
  ]);
  expect(await site.asStaff("email.summary", { communication }, asEditor)).toEqual([
    { state: "queued", count: 51 },
  ]);
  expect(await users(site, file)).toHaveLength(51);

  const restarted = await openSite({ clock, inObject: site.inObject });
  const replay = acceptApproved({ ...approval, destinations: [guest] });
  expect(await restarted.during(replay)).toBe(communication);
  const messages = await restarted.emails();
  expect(messages.map(({ to }) => to).sort()).toEqual(many.map(({ email }) => email).sort());
  expect(
    messages.every(({ subject, html }) => subject === "New venue" && html.includes('alt="Map"')),
  ).toBe(true);
  expect(await users(restarted, file)).toHaveLength(51);
  expect(await restarted.during(replay)).toBe(communication);
  await restarted.runJob(first.name, first.payload);
  expect(await restarted.emails()).toHaveLength(51);
  expect(await restarted.asStaff("email.summary", { communication }, asEditor)).toEqual([
    { state: "captured", count: 51 },
  ]);
});

it("never repeats the pending batches or deliveries of a copy taken just before their due time", async () => {
  const clock = { now: Date.UTC(2027, 0, 4, 9) };
  const site = await openSite({ clock });
  const { saved, file, approval } = await review(site);
  const communication = await site.during(acceptApproved(approval));
  await site.asStaff("email.discard_draft", saved, asEditor);
  const [first] = await site.during(takeDue);
  assert.isDefined(first);
  await site.runJob(first.name, first.payload);
  clock.now -= 1;
  const restore = await site.backUp();
  clock.now += 1;
  expect(await site.emails()).toHaveLength(51);
  await restore();
  expect(await users(site, file)).toHaveLength(50);
  expect(await site.during(acceptedCommunication(approval.comparison))).toBe(communication);
  expect(await site.during(acceptApproved(approval))).toBe(communication);
  expect(await site.emails()).toHaveLength(51);
});

it("holds the picture while staff can retry and releases it after dismissal", async () => {
  const site = await openSite({ clock: { now: Date.UTC(2027, 0, 4, 9) } });
  const { saved, file, approval } = await review(site);
  await site.during(acceptApproved(approval));
  await site.asStaff("email.discard_draft", saved, asEditor);
  await site.stopSending();
  await site.deliverAll();
  const [problem] = await site.problems();
  assert.isDefined(problem?.failedJobs);
  await site.runJob("email.tidy", {});
  expect(await users(site, file)).toHaveLength(1);
  await site.dismiss(problem.failedJobs.ids);
  await site.runJob("email.tidy", {});
  expect(await users(site, file)).toEqual([]);
});

it("resumes a refused batch on staff retry but never offers it again from a stale copy", async () => {
  const site = await openSite({ clock: { now: Date.UTC(2027, 0, 4, 9) } });
  const { approval } = await review(site);
  const communication = await site.during(acceptApproved({ ...approval, destinations: [guest] }));
  await site.stopSending();
  await site.deliverAll();
  const [problem] = await site.problems();
  assert.isDefined(problem?.failedJobs);
  expect(await site.asStaff("email.summary", { communication, problems: true }, asEditor)).toEqual([
    { state: "failed", count: 1 },
  ]);
  const restore = await site.backUp();
  await site.changeSender("office@school.example");
  await site.runAgain(problem.failedJobs.ids);
  expect(await site.emails()).toMatchObject([{ to: guest.email }]);
  expect(await site.asStaff("email.summary", { communication }, asEditor)).toEqual([
    { state: "captured", count: 1 },
  ]);
  await restore();
  expect(await site.problems()).toEqual([]);
  expect(await site.emails()).toHaveLength(1);
});

it("advances past an erased batch and keeps the other booking at its original source", async () => {
  const site = await openSite({
    clock: { now: Date.UTC(2027, 0, 4, 9) },
    canReadSource: () => true,
  });
  const { approval } = await review(site);
  const destinations = many.map((reader, index) => ({
    ...reader,
    source: { collection: "bookings", id: String(index), field: "contact" },
  }));
  await site.during(acceptApproved({ ...approval, destinations }));
  await site.during(
    Effect.gen(function* () {
      const { sql, batch } = yield* Database;
      const ids = sql<object>`SELECT CAST(key AS TEXT) FROM json_each(${JSON.stringify(many.slice(0, 50))})`;
      yield* batch((yield* Email).forgetSources("bookings", ids));
    }),
  );
  const sent = await site.emails();
  expect(sent.map(({ to }) => to)).toEqual(["reader50@home.example"]);
  const [message] = sent;
  assert.isDefined(message);
  expect(await site.asStaff("email.source", { delivery: message.id }, asEditor)).toEqual({
    collection: "bookings",
    id: "50",
  });
});

it("removes pending addresses and account IDs on erasure without touching other records", async () => {
  const site = await openSite({ clock: { now: Date.UTC(2027, 0, 4, 9) } });
  const { approval } = await review(site);
  const source = { collection: "bookings", id: "sunday", field: "contact" };
  const destinations = [
    guest,
    { ...guest, email: "old@home.example", accountId: "member" },
    { ...guest, email: "other@home.example", source },
    { ...guest, email: "removed@home.example" },
  ];
  await site.during(acceptApproved({ ...approval, destinations }));
  await site.during(
    Effect.gen(function* () {
      const { sql, batch } = yield* Database;
      const email = yield* Email;
      yield* batch([
        ...email.forgetRecipients(sql`SELECT ${guest.email}`, "member"),
        ...email.forgetRecipients(
          sql`SELECT 'removed@home.example' UNION ALL SELECT 'other@home.example'`,
        ),
      ]);
    }),
  );
  expect((await site.emails()).map(({ to }) => to)).toEqual(["other@home.example"]);
});
