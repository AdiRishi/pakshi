import { defineExtension } from "@pakshi/module";
import { defineSite, field, money, records } from "pakshi";
import { createStaffClient } from "pakshi/staff";
import { startTestSite } from "pakshi/testing";
import { afterAll, expect, it, vi } from "vitest";

import { openAs, owner, rehearsals } from "./rehearsals.ts";

const auditions = defineExtension({
  id: "auditions",
  permissions: { "bookings.approve": "Approve auditions" },
  data: {},
  setup(own) {
    own.tile("pending", {
      label: "Pending auditions",
      needs: "bookings.approve",
      run: () => ({ value: 1 }),
    });
    return {};
  },
});

const site = defineSite({
  name: "A choir",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "hello@choir.example" },
  payments: { currencies: { GBP: "stripe" } },
  roles: { helper: { label: "Helper", can: ["bookings.edit"] } },
  extensions: { practice: rehearsals({}), auditions: auditions({}) },
  data: {
    bookings: records({ fields: { name: field.text() } }),
    debts: records({ fields: { name: field.text() } }),
  },
});
const giveBackLater = site.workflow("give-back", {
  input: { bookingId: field.text() },
  run: ({ input, step }) =>
    step.do("give the money back", () =>
      site.system.payments.refund({ bookings: input.bookingId }),
    ),
});
site.action("bookings", "cancel", {
  label: "Cancel and give the money back",
  needs: "bookings.edit",
  async run({ record }) {
    await site.system.payments.refund({ bookings: record.id });
    return "Cancelled.";
  },
});
site.action("bookings", "refund", {
  label: "Give the money back",
  needs: "payments.refund",
  async run({ record }) {
    await site.system.payments.refund({ bookings: record.id });
    return "Cancelled.";
  },
});
site.action("bookings", "cancel-later", {
  label: "Cancel tonight",
  needs: "bookings.edit",
  run: ({ record }) => giveBackLater.start({ bookingId: record.id }, { id: record.id }),
});

const beforeConfirmation = new Map<string, () => Promise<void>>();
const confirmLater = site.workflow("confirm", {
  input: { bookingId: field.text() },
  run: ({ input, step }) =>
    step.do("confirm it", async () => {
      await beforeConfirmation.get(input.bookingId)?.();
      await site.system.data.bookings.update(input.bookingId, { name: "Asha, confirmed" });
    }),
});
site.action("bookings", "confirm", {
  label: "Confirm",
  needs: "bookings.edit",
  async run({ record }) {
    const { name } = await site.system.data.bookings.update(record.id, { name: "Asha, seen" });
    await confirmLater.start({ bookingId: record.id }, { id: `confirm ${record.id}` });
    return `Told ${name}.`;
  },
});

site.tile("asked", {
  label: "Bookings",
  needs: "bookings.read",
  run: async () => ({
    value: await site.system.data.bookings.count(),
    to: { collection: "bookings" },
  }),
});
site.tile("held", {
  label: "Not paid out yet",
  needs: "bookings.read",
  run: () => ({ value: money(12.5, "GBP") }),
});
site.tile("owed", {
  label: "Debts",
  needs: "any staff",
  run: () => ({ value: 3, to: { collection: "debts" } }),
});
site.tile("money", {
  label: "This month",
  needs: "payments.read",
  run: () => ({ value: money(300, "GBP") }),
});

const local = await startTestSite(site);
afterAll(() => local.stop());

async function sellBooking() {
  const visitor = await local.visitor();
  const { id, url } = await visitor.run(() =>
    site.payments.start({
      title: "Evensong",
      amount: money(12.5, "GBP"),
      returnTo: "/",
      buyer: { email: "asha@home.example" },
      creates: { bookings: { name: "Asha" } },
    }),
  );
  await local.pay(url);
  const status = () => visitor.run(async () => (await site.payments.get(id))?.status);
  const bookings = await visitor.run(() => site.system.data.bookings.all());
  const booking = bookings.find((item) => item.paymentId === id);
  if (!booking) throw new Error("The payment did not create a booking.");
  return { bookingId: booking.id, status };
}

it("keeps a rehearsal booking until staff confirm the right singer", async () => {
  const visitor = await local.visitor();
  const { id } = await visitor.run(() => site.extensions.practice.book("Asha"));
  const booking = { collection: "rehearsals/bookings", id };
  const cancel = (singer: string) =>
    owner.call("records.run_action", {
      ...booking,
      action: "rehearsals/cancel",
      language: "en-GB",
      input: { singer },
    });

  await expect(cancel("Mira")).rejects.toMatchObject({
    code: "condition",
    message: "Check the singer on this booking.",
  });
  expect(await owner.call("records.open", booking)).toMatchObject({
    record: { title: "Asha", deletedAt: null },
  });
  expect(await cancel("Asha")).toEqual({ message: "Rehearsal cancelled." });
  expect(await owner.call("records.open", booking)).toMatchObject({
    record: { deletedAt: expect.any(Number) },
  });
});

it("keeps site booking rights separate from rehearsal bookings in reports and downloads", async () => {
  const visitor = await local.visitor();
  await visitor.run(() => site.extensions.practice.book("Asha"));
  const report = { name: "rehearsals/seats" };
  expect(await local.report(report.name)).toMatchObject([
    { singer: "Asha", fee: money(12.5, "GBP") },
  ]);

  const helper = await openAs("helper", "sam");
  const { rows } = await helper.call("reports.run", report);
  expect(rows).toEqual([
    { reader: "sam@choir.example", singer: "Reserved", fee: { $money: null } },
  ]);
  const { csv } = await helper.call("reports.export", report);
  expect(csv).toBe("\uFEFFReader,Singer\r\nsam@choir.example,Reserved\r\n");
});

it("shows each number of the site to those who may see it, and amounts to those who see money", async () => {
  expect(await local.tile("held")).toEqual(money(12.5, "GBP"));
  const helper = await openAs("helper", "tom");
  const { tiles } = await helper.call("studio.open", {});
  expect(tiles.map(({ name }) => name)).toEqual(["asked", "held", "owed"]);
  expect(await helper.call("tiles.run", { name: "asked" })).toEqual({
    value: expect.any(Number),
    to: { collection: "bookings", where: {} },
  });
  const owed = { name: "owed" };
  expect(await owner.call("tiles.run", owed)).toMatchObject({ to: { collection: "debts" } });
  expect(await helper.call("tiles.run", owed)).toEqual({ value: 3, to: null });
  expect(await helper.call("tiles.run", { name: "held" })).toMatchObject({
    value: { $money: null },
  });
  await expect(helper.call("tiles.run", { name: "money" })).rejects.toMatchObject({
    code: "not_allowed",
  });
});

it("gives money back through a button only for staff who may do it in Studio", async () => {
  const { bookingId, status } = await sellBooking();
  const press = async (studio: typeof owner, action: string) => {
    const input = { collection: "bookings", id: bookingId, action, language: "en-GB", input: {} };
    return studio.call("records.run_action", input);
  };
  const helper = await openAs("helper");
  // Neither button says that it gives money back, so Studio asked nobody for a code.
  const cannot = "This button can't give money back.";
  await expect(press(helper, "cancel")).rejects.toThrow(cannot);
  await expect(press(await openAs("manager"), "cancel")).rejects.toThrow(cannot);
  // Whatever the code of the button did before that is done, so both stand in the log.
  const line = { says: 'Pressed "Cancel and give the money back" on Asha', hasFailed: true };
  const thing = { kind: "entry", collection: "bookings", id: bookingId };
  const lines = await owner.call("activity.list", { thing, search: null, cursor: null });
  expect(lines.items).toMatchObject([
    { ...line, by: { name: "manager" } },
    { ...line, by: { name: "helper" } },
  ]);
  // The workflow goes on without the helper, and still only does what they may do.
  await press(helper, "cancel-later");
  await local.advance("1 minutes");
  expect(await status()).toBe("paid");
  // Trying it again would be refused again, so staff read what to do instead.
  const problems = await owner.call("attention.list", {});
  expect(problems).toContainEqual(
    expect.objectContaining({
      detail: expect.stringMatching(
        /This button can't give money back\. Whoever may give money back can do it under Payments\./u,
      ),
      failedJobs: {
        ids: [expect.any(String)],
        canRunAgain: false,
        request: expect.any(String),
      },
    }),
  );

  // Nor for a developer, who passes every second step on their own computer.
  await expect(local.press("bookings", "cancel", bookingId)).rejects.toThrow(cannot);
  await expect(press(helper, "refund")).rejects.toThrow("Your role doesn't include this.");
  expect(await local.press("bookings", "refund", bookingId)).toBe("Cancelled.");
  expect(await status()).toBe("refunded");
  const [refund] = await linesAbout("payment");
  expect(refund?.says).toBe('Refunded Evensong, with the button "Give the money back"');
});

const linesAbout = async (kind: string) =>
  (await owner.call("activity.list", { kinds: [kind], search: null, cursor: null })).items;

it("writes down what the code of a button changes, also in a workflow that it starts", async () => {
  const { bookingId: id } = await sellBooking();
  const helper = await openAs("helper", "nora");
  const input = { collection: "bookings", id, action: "confirm", language: "en-GB", input: {} };
  expect(await helper.call("records.run_action", input)).toEqual({ message: "Told Asha, seen." });
  await local.advance("1 minutes");
  const by = { name: "helper" };
  const change = (before: string, after: string) => [{ label: "Name", before, after }];
  const thing = { kind: "entry", collection: "bookings", id };
  const lines = await owner.call("activity.list", { thing, search: null, cursor: null });
  expect(lines.items).toMatchObject([
    {
      by,
      says: 'Changed Asha, confirmed, with the button "Confirm"',
      changes: change("Asha, seen", "Asha, confirmed"),
    },
    {
      by,
      says: 'Changed Asha, seen, with the button "Confirm"',
      changes: change("Asha", "Asha, seen"),
    },
    { by, says: 'Pressed "Confirm" on Asha, seen' },
  ]);
  // Among everything else, all that one press changed is one line.
  expect((await linesAbout("entry")).filter((event) => event.thing?.id === id)).toMatchObject([
    { together: { count: 2 } },
    { says: 'Pressed "Confirm" on Asha, seen', together: null },
  ]);
});

it("checks the rehearsal grant again when a reviewer submits an open confirmation", async ({
  onTestFinished,
}) => {
  const visitor = await local.visitor();
  const { id } = await visitor.run(() => site.extensions.practice.book("Mira"));
  const collection = "rehearsals/bookings";
  const booking = { collection, id };
  onTestFinished(async () => {
    await owner.call("records.delete", { ...booking, forever: false });
  });
  const role = { id: "conductor", label: "Conductor", can: ["rehearsals/bookings.read"] } as const;
  const approve = "rehearsals/bookings.approve";
  const { permissions, roles } = await owner.call("staff.roles", {});
  expect(permissions).toContainEqual({ name: approve, label: "Approve rehearsals", comesWith: [] });
  expect(roles.find((one) => one.id === "manager")?.can).not.toContain(approve);
  await owner.call("staff.save_role", role);
  const studio = await openAs(role.id);
  const open = async () => (await studio.call("records.open", booking)).record;
  const { version, actions } = await open();
  expect(actions).toEqual([]);
  const input = { ...booking, action: "rehearsals/approve", version, language: "en-GB", input: {} };
  const denied = { code: "not_allowed" };
  await expect(studio.call("records.run_action", input)).rejects.toMatchObject(denied);

  await expect(
    owner.call("records.change", { ...booking, version, values: { approved: true } }),
  ).rejects.toMatchObject({ code: "invalid", fields: ["approved"] });

  await owner.call("staff.save_role", { ...role, can: [approve] });
  const report = { name: "rehearsals/decisions" };
  await expect(studio.call("records.run_action", input)).rejects.toMatchObject(denied);
  await expect(studio.call("reports.run", report)).rejects.toMatchObject(denied);

  await owner.call("staff.save_role", { ...role, can: [...role.can, approve] });
  const { collections } = await studio.call("studio.open", {});
  expect(collections.find((one) => one.name === collection)?.actions).toMatchObject([
    { name: input.action, confirm: "Reserve the room for this singer." },
  ]);
  expect((await open()).actions).toEqual([input.action]);
  expect(await studio.call("reports.run", report)).toMatchObject({
    rows: [{ reviewer: "conductor" }],
  });
  const tile = { name: "rehearsals/pending" };
  expect(await studio.call("tiles.run", tile)).toMatchObject({ value: expect.any(Number) });
  await expect(studio.call("tiles.run", { name: "auditions/pending" })).rejects.toMatchObject(
    denied,
  );

  vi.stubGlobal("fetch", studio.sendAsMember);
  try {
    const desk = createStaffClient();
    const list = () =>
      desk.call("records.list", {
        collection,
        show: "all",
        search: "Mira",
        where: {},
        orderBy: [],
        limit: 10,
        cursor: null,
      });
    expect((await list()).items).toMatchObject([{ id, version, actions: [input.action] }]);
    await owner.call("staff.save_role", role);
    await expect(studio.call("records.run_action", input)).rejects.toMatchObject(denied);
    await expect(desk.call("records.run_action", input)).rejects.toMatchObject(denied);
    expect((await list()).items).toMatchObject([{ id, version, actions: [] }]);
  } finally {
    vi.unstubAllGlobals();
  }
  expect(await open()).toMatchObject({ version, values: { approved: false }, actions: [] });
  await expect(studio.call("reports.run", report)).rejects.toMatchObject(denied);
  await expect(studio.call("tiles.run", tile)).rejects.toMatchObject(denied);
});

it("checks the original action permission when its workflow uses site.system", async () => {
  const { bookingId: id } = await sellBooking();
  const role = { id: "scheduler", label: "Scheduler" };
  await owner.call("staff.save_role", { ...role, can: ["bookings.edit"] });
  const scheduler = await openAs(role.id);
  const booking = { collection: "bookings", id };
  beforeConfirmation.set(id, async () => {
    await owner.call("staff.save_role", { ...role, can: ["bookings.read"] });
    beforeConfirmation.delete(id);
  });
  await scheduler.call("records.run_action", {
    ...booking,
    action: "confirm",
    language: "en-GB",
    input: {},
  });
  await local.advance("1 minutes");
  expect((await scheduler.call("staff.me", {})).permissions).toEqual(["bookings.read"]);
  expect((await owner.call("records.open", booking)).record.values).toMatchObject({
    name: "Asha, seen",
  });
});
