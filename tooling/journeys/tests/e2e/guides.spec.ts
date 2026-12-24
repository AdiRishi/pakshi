import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect, type APIRequestContext } from "@playwright/test";

import { callStaff, inbox } from "../group-enquiry.ts";
import { applyGuide, followGuide } from "../guide.ts";
import { acceptInvitation, launch, test } from "../installed-site.ts";
import { textProvider } from "../text-provider.ts";

const run = promisify(execFile);
const tomorrow = () => Temporal.Now.plainDateISO("Europe/London").add({ days: 1 }).toString();
function nextMonday() {
  const today = Temporal.Now.plainDateISO("Europe/London");
  return today.add({ days: 8 - today.dayOfWeek }).toString();
}

const docs = async (cwd: string, ...topic: string[]) =>
  (await run("pnpm", ["exec", "pakshi", "docs", ...topic], { cwd })).stdout;

/** Runs commands that a guide prints, with the `call` that the Staff API guide defines. */
async function staffCalls(cwd: string, site: { headerFile: string; staffURL: string }) {
  const define = /^call\(\) .+$/mu.exec(await docs(cwd, "staff-api"))?.[0] ?? "";
  const access = `headerFile=${site.headerFile}\nstaff=${site.staffURL}\n${define}\n`;
  return async (command: string) =>
    JSON.parse((await run("bash", ["-c", access + command], { cwd })).stdout);
}

/** What each address got, in the order of the subjects. */
async function emails(staff: APIRequestContext): Promise<string[]> {
  const sent = await callStaff(staff, "email/testInbox", null);
  return sent
    .map(({ to, subject }: { to: string; subject: string }) => `${to}: ${subject}`)
    .toSorted();
}

async function uploadPrivately(staff: APIRequestContext, name: string, text: string) {
  const details = { name, type: "application/pdf", folder: "", alt: "", private: true };
  const { id } = await callStaff(staff, "media/start", { ...details, bytes: text.length });
  const sent = await staff.put(`api/media/part?id=${id}&part=1`, { data: Buffer.from(text) });
  const { tag } = await sent.json();
  await callStaff(staff, "media/finish", { id, parts: [tag] });
  return id;
}

test.use({ timezoneId: "Europe/London" });

test("Pages and records, Email, and Jobs: a visitor signs up for a talk, and staff email everyone", async ({
  createSite,
  page: owner,
  browser,
}) => {
  test.setTimeout(120_000);
  const cwd = await createSite("guide-talks");
  for (const topic of ["records", "email", "jobs"]) await followGuide(cwd, topic);
  const index = await docs(cwd);
  expect(index).toContain("site.data.signups  talk, name, email");
  const [, list = ""] = index.split("docs <topic>\n");
  for (const [, topic = ""] of list.matchAll(/^ {2}([a-z-]+) {2}/gmu))
    expect(await docs(cwd, topic)).toMatch(/^# .+\n\nUse this when /u);

  const feedback = join(cwd, "src/workflows/feedback.ts");
  const source = await readFile(feedback, "utf8");
  await writeFile(feedback, source.replace('"7 days"', '"1 second"'));
  await run("pnpm", ["build"], { cwd });
  await using site = await launch(cwd, "--built", "--fresh", "--owner=owner@example.com");
  await acceptInvitation(owner, site.inviteFile);
  await owner.getByRole("link", { name: "Talks", exact: true }).click();
  await owner.getByRole("button", { name: "Add record" }).click();
  const adding = owner.getByRole("dialog", { name: "Add record" });
  await adding.getByLabel("Title").fill("Caring for your teeth");
  await adding.getByLabel("Starts").fill(`${tomorrow()}T18:00`);
  await adding.getByRole("button", { name: "Save" }).click();
  await expect(adding).toHaveCount(0);

  await using visitor = await browser.newPage();
  await visitor.goto(new URL("/talks", site.site).href);
  await visitor.waitForLoadState("networkidle");
  await visitor.getByRole("radio", { name: /Caring for your teeth.* 18:00/u }).check();
  await visitor.getByLabel("Your name").fill("Asha Rao");
  await visitor.getByLabel("Your email").fill("asha@example.com");
  await visitor.getByRole("button", { name: "Keep me a place" }).click();
  await expect(visitor.getByRole("status")).toContainText("Thank you");

  const talk = owner.getByRole("row").filter({ hasText: "Caring for your teeth" });
  await talk.getByRole("button", { name: "Email everyone" }).click();
  const telling = owner.getByRole("dialog", { name: "Email everyone" });
  await telling.getByLabel("Message").fill("We moved to the big room.");
  await telling.getByRole("button", { name: "Email everyone" }).click();
  await expect(owner.getByText("1 emails are on their way.")).toBeVisible();
  await talk.getByRole("button", { name: "Ask for feedback" }).click();
  const asking = owner.getByRole("alertdialog");
  await asking.getByRole("button", { name: "Ask for feedback" }).click();
  await owner.getByRole("link", { name: "Activity" }).click();
  await owner.getByRole("button", { name: "Run now" }).click();
  await owner.getByRole("alertdialog").getByRole("button", { name: "Run now" }).click();
  await expect
    .poll(() => emails(site.staff), { timeout: 30_000 })
    .toEqual([
      "asha@example.com: Caring for your teeth",
      "asha@example.com: How was the talk?",
      "asha@example.com: Thank you for coming",
      "asha@example.com: Tomorrow: Caring for your teeth",
      "asha@example.com: We’ve kept you a place",
    ]);
});

test("Bookings, Testing, Visitor accounts, Files, Passes, and Staff API: a patient books, signs in, downloads a document, cancels and buys a pass", async ({
  createSite,
  page: patient,
}) => {
  test.setTimeout(150_000);
  const cwd = await createSite("guide-clinic");
  // Each check builds the site again. The next test has one for the first guide alone.
  await applyGuide(cwd, "bookings");
  await followGuide(cwd, "testing");
  await applyGuide(cwd, "accounts");
  await applyGuide(cwd, "files");
  await applyGuide(cwd, "files", "visitors");
  await followGuide(cwd, "passes");
  await using site = await launch(cwd, "--built", "--fresh");
  const guide = await docs(cwd, "staff-api");
  const call = await staffCalls(cwd, site);
  /** Runs the printed command that starts like this, with real values in place of the names. */
  const follow = (command: string, values: Readonly<Record<string, string>> = {}) => {
    const printed = guide.split("\n").find((line) => line.startsWith(command)) ?? "";
    return call(
      Object.entries(values).reduce((line, [name, id]) => line.replace(name, id), printed),
    );
  };
  await follow("call data/dentists.create");
  const { row } = await follow("call data/treatments.create");
  const { id, version } = row;
  await follow("call data/treatments.update", { RECORD_ID: id, VERSION: version });
  const { items } = await follow("call data/treatments.list");
  expect(items[0]).toMatchObject({ id, name: "White filling" });
  const named = await follow("call data/appointments.titles");
  expect(named).toEqual([{ id, title: "White filling" }]);
  const byPhone = await follow("call data/appointments.run.book", { TREATMENT_ID: id });
  expect(byPhone.status).toBe("done");

  await patient.goto(new URL(`/book?day=${nextMonday()}`, site.site).href);
  await patient.getByLabel("Treatment").selectOption({ label: "White filling (60 minutes)" });
  await patient.getByRole("radio", { name: "10:00" }).check();
  await patient.getByLabel("Your name").fill("Asha Rao");
  await patient.getByLabel("Your phone").fill("020 7946 0000");
  await patient.getByLabel("Your email").fill("asha@example.com");
  await patient.getByRole("button", { name: "Book" }).click();
  await expect(patient.getByRole("status")).toContainText(/You’re booked on Monday.* at 10:00/u);
  await expect
    .poll(() => emails(site.staff))
    .toEqual(["asha@example.com: Your appointment is booked"]);

  // The account finds the appointment by its address, because Asha booked without signing in.
  await patient.getByRole("link", { name: "Sign in first" }).click();
  await patient.waitForLoadState("networkidle");
  await patient.getByLabel("Your email").fill("asha@example.com");
  await patient.getByRole("button", { name: "Email me a code" }).click();
  const code = patient.getByLabel("The code we emailed you");
  await expect(code).toBeVisible();
  const sent = await callStaff(site.staff, "email/testInbox", null);
  await code.fill(/\d{6}/u.exec(sent.at(-1).text)?.[0] ?? "no code");
  await patient.getByRole("button", { name: "Sign in" }).click();
  await expect(patient.getByRole("listitem")).toHaveText([/^White filling on Monday.* at 10:00/u]);

  const file = await uploadPrivately(site.staff, "Plan for Asha.pdf", "%PDF-1.7 The plan");
  const plan = { title: "Your treatment plan", email: "asha@example.com", file };
  await callStaff(site.staff, "data/documents.create", { key: "plan", values: plan });
  await patient.reload();
  const link = patient.getByRole("link", { name: "Your treatment plan" });
  const address = new URL((await link.getAttribute("href")) ?? "", site.site).href;
  const [download] = await Promise.all([patient.waitForEvent("download"), link.click()]);
  expect(download.suggestedFilename()).toBe("Plan for Asha.pdf");
  expect((await fetch(address)).status).toBe(404);
  await patient.getByRole("button", { name: "Cancel it" }).click();
  await expect(patient.getByRole("status")).toContainText("Cancelled.");

  await patient.getByRole("link", { name: "Your care plan" }).click();
  await patient.getByRole("button", { name: "Join for a month, £15" }).click();
  await patient.getByRole("button", { name: "Simulate payment" }).click();
  await expect(patient.getByRole("status")).toHaveText("Thank you. We have your payment.");
  await expect(patient.getByText("020 7946 0123")).toBeVisible();
  const ends = patient.getByText(/^Your plan ends on/u);
  const firstEnd = (await ends.textContent()) ?? "";
  await patient.getByRole("button", { name: "Add another month, £15" }).click();
  await patient.getByRole("button", { name: "Simulate payment" }).click();
  await expect(patient.getByRole("status")).toHaveText("Thank you. We have your payment.");
  await expect(ends).not.toHaveText(firstEnd);
  const people = { collection: "people", search: "asha@" };
  const [asha] = await callStaff(site.staff, "access/people.titles", people);
  expect(asha.title).toBe("asha@example.com");
});

test("Bookings: a treatment and a dentist with drafts can be booked once they are published", async ({
  createSite,
}) => {
  const cwd = await createSite("guide-published");
  await followGuide(cwd, "bookings");
  await followGuide(cwd, "bookings", "published");
  await using site = await launch(cwd, "--built", "--fresh");
  const { collections } = await callStaff(site.staff, "content/config", null);
  const publish = async (collection: string, data: Record<string, string>) => {
    const entry = {
      collection,
      fieldsVersion: collections[collection].fieldsVersion,
      locale: "en",
    };
    const { draft } = await callStaff(site.staff, "content/save", { ...entry, data });
    await callStaff(site.staff, "content/publish", {
      ...entry,
      id: draft.id,
      version: draft.version,
    });
    return draft.id;
  };
  const treatment = await publish("treatments", { name: "Check-up", minutes: "30" });
  await publish("dentists", { name: "Dr Marlow" });
  const wish = { treatment, day: nextMonday(), time: "09:00" };
  const input = { ...wish, patient: "Asha Rao", phone: "020 7946 0000" };
  const booked = await callStaff(site.staff, "data/appointments.run.book", {
    key: crypto.randomUUID(),
    input,
  });
  expect(booked.status).toBe("done");
});

test("Forms: a message reaches the inbox and the practice", async ({
  createSite,
  page: visitor,
}) => {
  const cwd = await createSite("guide-forms");
  await followGuide(cwd, "forms");
  await using site = await launch(cwd, "--built", "--fresh");
  await visitor.goto(new URL("/contact", site.site).href);
  await visitor.getByLabel("Your email").fill("asha@example.com");
  await visitor.getByLabel("How can we help?").fill("Do you see children?");
  await visitor.getByRole("button", { name: "Send" }).click();
  const reply = visitor.getByRole("status");
  await expect(reply).toContainText("We have your message.");
  const [message] = await inbox(site.staff);
  await expect(reply).toContainText(message?.receipt ?? "no receipt");
  await expect.poll(() => emails(site.staff)).toHaveLength(1);
});

test("Selling and Shop: a buyer orders by post, pays and hears when the parcel is sent", async ({
  createSite,
  page: buyer,
  browser,
}) => {
  test.setTimeout(120_000);
  const cwd = await createSite("guide-shop");
  await followGuide(cwd, "selling");
  await followGuide(cwd, "shop");
  await using site = await launch(cwd, "--built", "--fresh", "--owner=owner@example.com");
  const call = await staffCalls(cwd, site);
  const commands = (await docs(cwd, "shop")).split("\n").filter((line) => line.startsWith("call "));
  for (const command of commands) expect((await call(command)).status, command).toBe("saved");

  await buyer.goto(new URL("/shop", site.site).href);
  await buyer.waitForLoadState("networkidle");
  await buyer.getByLabel(/^Hanging kit, Small, £12\.00/u).fill("2");
  await buyer.getByRole("radio", { name: "First class post, £3.95" }).check();
  await buyer.getByLabel("Name", { exact: true }).fill("Asha Rao");
  await buyer.getByLabel("Email").fill("asha@example.com");
  await buyer.getByLabel("Street and number").fill("1 Quay Street");
  await buyer.getByLabel("Town").fill("Bristol");
  await buyer.getByLabel("Postcode").fill("BS1 1AA");
  await buyer.getByRole("button", { name: "Review the order" }).click();
  await buyer.getByRole("button", { name: "Pay £27.95" }).click();
  await buyer.getByRole("button", { name: "Simulate payment" }).click();
  await expect(buyer.getByText("First class post to 1 Quay Street")).toBeVisible();
  await expect(buyer.getByText("2 × Hanging kit, Small, £24.00")).toBeVisible();
  const { items } = await callStaff(site.staff, "orders/list", {});
  expect(items).toMatchObject([
    { number: 1, status: "placed", amount: 2795, contact: { name: "Asha Rao" } },
  ]);

  await using owner = await browser.newPage();
  await acceptInvitation(owner, site.inviteFile);
  await owner.getByRole("link", { name: "Orders", exact: true }).click();
  await owner.getByRole("link", { name: /Hanging kit.*Asha Rao/u }).click();
  await owner.getByRole("button", { name: "Mark as packed" }).click();
  const packing = owner.getByRole("dialog", { name: "Pack this order" });
  await packing.getByRole("checkbox", { name: /Hanging kit/u }).check();
  await packing.getByRole("button", { name: "Mark as packed" }).click();
  await owner.getByRole("button", { name: "Mark as sent" }).click();
  const sending = owner.getByRole("dialog", { name: "Send this order" });
  await sending.getByLabel("Tracking reference (optional)").fill("GB1");
  await sending.getByRole("button", { name: "Mark as sent" }).click();
  await expect.poll(() => emails(site.staff)).toEqual(["asha@example.com: Order 1 is on its way"]);
  const [email] = await callStaff(site.staff, "email/testInbox", null);
  expect(email.text).toContain("2 × Hanging kit, Small");
});

test("Settings and secrets: the morning report goes to the practice's own provider", async ({
  createSite,
}) => {
  await using provider = await textProvider();
  const cwd = await createSite("guide-settings");
  await followGuide(cwd, "records");
  await followGuide(cwd, "settings");
  const values = join(cwd, ".dev.vars");
  await writeFile(
    values,
    (await readFile(values, "utf8"))
      .replace("https://sms.example/send", provider.url)
      .replace("SMS_ON=false", "SMS_ON=true"),
  );
  await using site = await launch(cwd, "--built", "--fresh");
  await callStaff(site.staff, "jobs/run", {
    module: "site",
    name: "report",
    id: crypto.randomUUID(),
  });
  await expect
    .poll(() => provider.received)
    .toEqual([
      { authorization: "Bearer test-key", body: '{"text":"0 new sign-ups since yesterday."}' },
    ]);
});
