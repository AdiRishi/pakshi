import { connectToRuntime } from "@repo/local/runtime-client";
import { createStaffClient } from "@repo/staff-client";
import { env } from "cloudflare:workers";
import { action, defineSite, field, money, query, records, refused } from "pakshi";
import { startTestSite } from "pakshi/testing";
import { afterAll, assert, expect, it } from "vitest";

const site = defineSite({
  name: "A clinic",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "desk@clinic.example" },
  data: {
    visits: records({
      fields: { nurse: field.text(), room: field.text() },
      capacity: [
        { name: "nurse", per: ["nurse"], max: 1 },
        { name: "room", per: ["room"], max: 1 },
      ],
    }),
  },
});
const send = (to: string, subject: string) =>
  site.system.email.send({ to, subject, text: "Reply if you have a question." });

const followUp = site.workflow("follow-up", {
  input: { email: field.text(), visitedAt: field.datetime() },
  async run({ input, step }) {
    await step.sleep("three days", "3 days");
    await step.do("ask", () => send(input.email, `Since ${input.visitedAt.getFullYear()}`));
  },
});
const thank = site.workflow("thank", {
  input: { email: field.text() },
  run: ({ input, step }) => step.do("thank", () => send(input.email, "Thank you")),
});
const patientEmail = "lia@clinic.example";
export const thankPatient = action(() => thank.start({ email: patientEmail }, { id: "visit 2" }));
export const visitSummary = query(() => thankPatient());

let failures = 2;
let priceToday = 25;
let billingReady = false;
const bill = site.workflow("bill", {
  input: { email: field.text() },
  async run({ input, step }) {
    const { price, on } = await step.do("ask the bank", async () => {
      if ((failures -= 1) >= 0) throw new Error("The bank is closed.");
      return { price: money(priceToday, "GBP"), on: new Date("2027-03-01") };
    });
    await step.do("send", async () => {
      if (!billingReady) throw new Error("The billing service is offline.");
      await send(input.email, `${price.text} in ${on.getFullYear()}`);
    });
  },
});
const book = site.workflow("book", {
  input: { email: field.text() },
  async run({ input, step }) {
    await step.do("first", () => site.system.data.visits.create({ nurse: "Ada", room: "1" }));
    try {
      await step.do("second", () => site.system.data.visits.create({ nurse: "Mary", room: "1" }));
    } catch (error) {
      if (!refused(error, "full")) throw error;
      await step.do("say", () => send(input.email, `${error.collection}: no ${error.rule}`));
    }
  },
});

let canSend = false;
const appointment = site.workflow("appointment", {
  input: { email: field.text() },
  async run({ input, step }) {
    await step.do("Book the room", () =>
      site.system.data.visits.create({ nurse: "Ida", room: "7" }),
    );
    if (!canSend) throw new Error("No confirmation template");
    await step.do("Confirm", () => send(input.email, "Room 7"));
  },
});

const local = await startTestSite(site, { now: new Date("2027-02-14T12:00:00Z") });
afterAll(() => local.stop());
async function failedJobs() {
  const runtime = connectToRuntime({
    address: "http://127.0.0.1",
    send: (request) => env.RUNTIME.fetch(request),
    leave: async () => null,
  });
  const staff = createStaffClient({ send: runtime.askAsStaff });
  const problem = (await staff.call("attention.list", {})).find((item) => item.failedJobs);
  assert.isDefined(problem?.failedJobs);
  return { staff, ids: problem.failedJobs.ids };
}

const visitor = await local.visitor();
const sentTo = async (email: string) =>
  (await local.emails()).flatMap(({ to, subject }) => (to === email ? [subject] : []));

it("sends a thank-you after an action but never when a query calls it", async () => {
  await visitor.run(() => expect.soft(visitSummary()).rejects.toThrow(/query.*action/i));
  expect(await sentTo(patientEmail)).toEqual([]);

  expect(await visitor.run(() => thankPatient())).toMatchObject({ ok: true });
  expect(await sentTo(patientEmail)).toEqual(["Thank you"]);
});

it("sends a follow-up three days later, and not before", async () => {
  const email = "asha@clinic.example";
  const visitedAt = new Date("2027-02-14");
  await visitor.run(() => followUp.start({ email, visitedAt }, { id: "visit 1" }));
  await local.advance("2 days");
  expect(await sentTo(email)).toEqual([]);
  await local.advance("1 day");
  expect(await sentTo(email)).toEqual(["Since 2027"]);
});

it("refuses to move the clock by a time that it can't read", async () => {
  const before = site.today();
  // @ts-expect-error A test in plain JavaScript, or one that nobody checked, still gets here.
  await expect(local.advance("1 month")).rejects.toThrow(/1 month.*minutes.*weeks/u);
  await expect(local.advance(new Date("soon"))).rejects.toThrow(/forwards.*date/u);
  expect(site.today()).toBe(before);
});

it("keeps the original bank quote when staff retry a failed bill", async () => {
  const email = "ravi@clinic.example";
  await visitor.run(() => bill.start({ email }, { id: "visit 1" }));
  expect(await sentTo(email)).toEqual([]);
  const { staff, ids } = await failedJobs();
  priceToday = 40;
  billingReady = true;
  await staff.call("jobs.run_again", { ids });
  await visitor.run(async () => {});
  expect(await sentTo(email)).toEqual(["£25.00 in 2027"]);
});

it("runs once for an id that is started twice at once", async () => {
  const email = "mina@clinic.example";
  const start = () => thank.start({ email }, { id: "visit 1" });
  await visitor.run(() => Promise.all([start(), start()]));
  await visitor.run(start);
  expect(await sentTo(email)).toEqual(["Thank you"]);
});

it("says which rule was full when a step is refused", async () => {
  const email = "tara@clinic.example";
  await visitor.run(() => book.start({ email }, { id: "visit 1" }));
  expect(await sentTo(email)).toEqual(["visits: no room"]);
});

it("lets staff fix a failed confirmation without booking the room a second time", async () => {
  const email = "anne@clinic.example";
  await visitor.run(() => appointment.start({ email }, { id: "appointment 7" }));
  const { staff, ids } = await failedJobs();
  expect(await sentTo(email)).toEqual([]);

  canSend = true;
  await staff.call("jobs.run_again", { ids });
  await visitor.run(async () => {});
  expect(await sentTo(email)).toEqual(["Room 7"]);
  await expect(staff.call("jobs.run_again", { ids })).rejects.toMatchObject({ code: "not_found" });
});
