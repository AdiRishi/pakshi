import type { OutgoingEmail } from "@repo/definition/wire";
import { Files } from "@repo/files";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { assert, expect, it } from "vitest";

import { Email, type EmailDestination } from "../../src/index.ts";
import { approvedBatchSize, prepareDraft, PreparedDraft } from "../../src/runtime.ts";
import { asEditor, openSite, readMedia } from "../site.ts";

type Site = Awaited<ReturnType<typeof openSite>>;
const notice = {
  language: "en",
  subject: "  Venue\nchange  ",
  parts: [{ text: "Meet in Hall B." }],
};
const guest = { email: "ben@home.example", accountId: null, source: null };
const member = {
  email: "asha@home.example",
  accountId: "student",
  source: { collection: "bookings", id: "saturday", field: "pupil" },
};

async function prepare(site: Site) {
  const saved = await site.asStaff(
    "email.save_draft",
    { expected: null, document: notice },
    asEditor,
  );
  const draft = await site.during(prepareDraft(readMedia, saved), asEditor);
  return { communication: crypto.randomUUID(), draft };
}

it("keeps the approved revision and each source across overlapping, reordered batches", async () => {
  const site = await openSite({
    canReadSource: ({ collection, field }) => collection === "classes" || field === "pupil",
  });
  const saved = await site.asStaff(
    "email.save_draft",
    { expected: null, document: notice },
    asEditor,
  );
  const prepared = await site.during(prepareDraft(readMedia, saved), asEditor);
  const draft = Schema.decodeSync(Schema.fromJsonString(PreparedDraft))(JSON.stringify(prepared));
  const communication = crypto.randomUUID();
  const queue = (destinations: readonly EmailDestination[]) =>
    site.during(
      Email.use(({ queueApproved }) => queueApproved({ communication, draft, destinations })),
      {
        pressedBy: {
          ...asEditor.staff,
          press: "edit",
          button: "Edit",
          record: { collection: "classes", id: "sunday" },
        },
      },
    );
  await queue([member]);
  const edited = await site.asStaff(
    "email.save_draft",
    {
      expected: saved,
      document: { ...notice, subject: "Cancelled" },
    },
    asEditor,
  );
  await site.asStaff("email.discard_draft", edited, asEditor);
  await site.publishMessages({}, "New school");
  await queue([guest, member]);
  const messages = await site.emails();
  await queue([member, guest]);
  expect(await site.emails()).toHaveLength(2);
  expect(await site.asStaff("email.summary", { communication }, asEditor)).toEqual([
    { state: "captured", count: 2 },
  ]);
  expect(messages.map(({ to }) => to).sort()).toEqual([member.email, guest.email]);
  for (const message of messages) {
    expect(message.subject).toBe("Venue change");
    expect(message.text).toContain("Meet in Hall B.");
    expect(message.html).toContain("Tom &amp; Asha");
    const source = await site.asStaff("email.source", { delivery: message.id }, asEditor);
    expect(source).toEqual(
      message.to === member.email ? { collection: "bookings", id: "saturday" } : null,
    );
  }
});

it("lets a second approval reach the same address with the same wording", async () => {
  const site = await openSite();
  const { draft } = await prepare(site);
  for (let i = 0; i < 2; i++)
    await site.during(
      Email.use(({ queueApproved }) =>
        queueApproved({ communication: crypto.randomUUID(), draft, destinations: [guest] }),
      ),
    );
  expect(await site.emails()).toMatchObject([{ to: guest.email }, { to: guest.email }]);
});

it("rejects an oversized batch before claiming any of the approved recipients", async () => {
  const site = await openSite({ clock: { now: Date.UTC(2027, 0, 4, 9) } });
  const approval = await prepare(site);
  const recipients = Array.from({ length: approvedBatchSize + 1 }, (_, n) => ({
    ...guest,
    email: `reader${n}@home.example`,
  }));
  const queue = (destinations: typeof recipients) =>
    Email.use(({ queueApproved }) => queueApproved({ ...approval, destinations }));
  expect(await site.during(Effect.flip(queue(recipients)))).toMatchObject({ code: "invalid" });
  expect(await site.asStaff("email.history", {}, asEditor)).toEqual([]);
  await site.during(queue(recipients.slice(1)));
  expect(await site.asStaff("email.summary", {}, asEditor)).toEqual([
    { state: "queued", count: approvedBatchSize },
  ]);
});

it("keeps the picture after discard until the deliveries leave history", async () => {
  const clock = { now: Date.UTC(2027, 0, 4, 9) };
  const site = await openSite({ clock });
  const bytes = Uint8Array.fromBase64(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAACAQAAAACx+ouKAAAADElEQVQI12NoYGgAAAIEAQEcETK/AAAAAElFTkSuQmCC",
  );
  const file = await site.during(
    Effect.gen(function* () {
      const files = yield* Files;
      const id = yield* files.save(new File([bytes], "map.png", { type: "image/png" }), {
        image: true,
      });
      yield* files.keep([{ id, alt: {} }]);
      return id;
    }),
  );
  const document = { ...notice, parts: [{ picture: { file, alt: "Venue map" } }] };
  const saved = await site.asStaff("email.save_draft", { expected: null, document }, asEditor);
  const draft = await site.during(prepareDraft(readMedia, saved), asEditor);
  await site.during(
    Email.use(({ queueApproved }) =>
      queueApproved({
        communication: crypto.randomUUID(),
        draft,
        destinations: [guest, member],
      }),
    ),
  );
  await site.asStaff("email.discard_draft", saved, asEditor);
  const messages = await site.emails();
  expect(messages).toHaveLength(2);
  for (const message of messages) expect(message.html).toContain('alt="Venue map"');
  const users = () => site.during(Files.use(({ usersOf }) => usersOf([file])));
  expect(await users()).toMatchObject([{ owner: { isWeak: false } }, { owner: { isWeak: false } }]);
  clock.now += 32 * 86_400_000;
  await site.runJob("email.tidy", {});
  expect(await users()).toEqual([]);
});

it("rechecks eligibility on a confirmed retry while another recipient can still receive it", async () => {
  const clock = { now: Date.UTC(2027, 0, 4, 9) };
  let busy = true;
  const accepted: string[] = [];
  const site = await openSite({
    clock,
    allowed: (email) => busy || email !== guest.email,
    answer: async (request) => {
      if (busy) return Response.json({ ok: { retry: true } });
      const { input } = await request.json<{ input: OutgoingEmail }>();
      accepted.push(input.to);
      return Response.json({ ok: null });
    },
  });
  const approval = await prepare(site);
  await site.during(
    Email.use(({ queueApproved }) => queueApproved({ ...approval, destinations: [guest, member] })),
  );
  await site.deliverAll();
  expect(await site.asStaff("email.summary", {}, asEditor)).toEqual([
    { state: "retrying", count: 2 },
  ]);
  busy = false;
  clock.now += 20_000;
  await site.deliverAll();
  expect(accepted).toEqual([member.email]);
  expect(await site.asStaff("email.history", {}, asEditor)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ state: "skipped", attempts: 1 }),
      expect.objectContaining({ state: "accepted", attempts: 2 }),
    ]),
  );
});

it("holds a lost provider response even after a block and a replay of the approval", async () => {
  let allowed = true;
  const site = await openSite({
    allowed: () => allowed,
    answer: async () => {
      throw new Error("Response lost");
    },
  });
  const approval = await prepare(site);
  const queue = Email.use(({ queueApproved }) =>
    queueApproved({ ...approval, destinations: [guest] }),
  );
  await site.during(queue);
  const [job] = site.queue;
  assert.isDefined(job);
  await site.deliverAll();
  allowed = false;
  await site.during(queue);
  await site.deliver(job);
  await site.deliverAll();
  expect(await site.asStaff("email.history", {}, asEditor)).toMatchObject([
    { state: "uncertain", attempts: 1 },
  ]);
  expect(await site.problems()).toMatchObject([{ failedJobs: { canRunAgain: false } }]);
});
