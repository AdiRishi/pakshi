import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import { expect, type Locator, type Page } from "@playwright/test";

import { loseReply } from "../http.ts";
import { acceptInvitation, launch, test } from "../installed-site.ts";

const run = promisify(execFile);

const collections = `dentists: collection({ publishing: true, label: "Dentists", fields: {
    name: text({ label: "Name", required: true }),
  } }),
  appointments: collection({
    label: "Appointments",
    fields: {
      patient: text({ label: "Patient", required: true }),
      dentist: reference("dentists", { label: "Dentist", required: true }),
      startsAt: datetime({ label: "Starts", required: true }),
      status: select(["booked", "cancelled"], {
        label: "Status", required: true, readOnly: true, default: "booked",
      }),
    },
    indexes: [["startsAt"]],
    unique: [{ fields: ["dentist", "startsAt"], when: { status: { booked: true, cancelled: false } } }],
  }),`;

const actions = `, [
  action("appointments", "book", {
    label: "Book an appointment",
    record: false,
    input: {
      patient: text({ label: "Patient", required: true }),
      dentist: reference("dentists", { label: "Dentist", required: true }),
      startsAt: datetime({ label: "Starts", required: true }),
    },
    async run({ site, input, key }) {
      const { time } = localTime(input.startsAt);
      if (time < "08:00" || time >= "17:00")
        return { status: "refused", message: "The clinic is open from 08:00 to 17:00." };
      const result = await site.data.appointments.createIfAbsent(key, input);
      if (result.status !== "saved") return { status: "refused", message: "That time is taken." };
      if (result.record.status === "cancelled")
        return { status: "refused", message: "That booking was cancelled. Press again to rebook." };
      return { status: "done", message: "Booked " + input.patient };
    },
  }),
  action("appointments", "cancel", {
    label: "Cancel appointment",
    when: { status: { booked: true, cancelled: false } },
    async run({ site, record }) {
      await site.data.appointments.update(record.id, {
        ifVersion: record.version,
        changes: { status: "cancelled" },
      });
    },
  }),
]);`;

const zone = "Europe/London";

/** Reads the clinic's time helper from what `pakshi docs` prints, as an author would copy it. */
async function readClinicTime(cwd: string) {
  const { stdout } = await run("pnpm", ["exec", "pakshi", "docs"], { cwd });
  const code = /src\/clinic-time\.ts\n(.*?)\n\n/su.exec(stdout)?.[1];
  if (!code?.includes(zone)) throw new Error("The guide has no time helper.");
  return code;
}

interface ClinicTime {
  readonly momentAt: (day: string, time: string) => Date;
  readonly startOfDay: (day: string) => Date;
}

/** The clinic's own pages, reduced to the calls they make. */
const routes = `if (pathname === "/appointments" && request.method === "GET") {
      const { items } = await site.data.appointments.list({
        where: { status: "booked" },
        orderBy: { startsAt: "asc" },
        include: { dentist: true },
      });
      return Response.json(
        items.map(({ id, patient, dentist }) => ({ id, patient, dentist: dentist?.data.name })),
      );
    }
    if (pathname === "/appointments") {
      const { patient, dentist, startsAt }: Record<"patient" | "dentist" | "startsAt", string> =
        await request.json();
      const booked = { patient, dentist, startsAt: new Date(startsAt) };
      return Response.json((await site.data.appointments.create(booked)).status);
    }
    if (pathname.startsWith("/cancel/")) {
      const id = pathname.slice("/cancel/".length);
      const changes = { status: "cancelled" } as const;
      return Response.json((await site.data.appointments.update(id, { changes })).status);
    }
    return start.fetch`;

test("the guide's time helper is right on the days the clocks change", async ({ createSite }) => {
  const cwd = await createSite("clinic-time");
  const code = await readClinicTime(cwd);
  const page = await readFile(
    new URL("../../../../docs/architecture/data.mdx", import.meta.url),
    "utf8",
  );
  const words = (text: string) => text.replaceAll(/`\$\{|\}`|[\s"+`${}]/gu, "");
  expect(words(page)).toContain(words(code.slice(code.indexOf("export function localTime"))));

  for (const [place, day, time, moment] of [
    ["America/Havana", "2027-03-14", undefined, "2027-03-14T05:00:00.000Z"],
    ["America/Santiago", "2026-09-06", undefined, "2026-09-06T04:00:00.000Z"],
    ["Atlantic/Azores", "2027-03-28", undefined, "2027-03-28T01:00:00.000Z"],
    ["Pacific/Auckland", "2026-09-27", "09:00", "2026-09-26T20:00:00.000Z"],
    ["Pacific/Auckland", "2027-04-04", "09:00", "2027-04-03T21:00:00.000Z"],
    ["Europe/London", "2027-07-01", "09:00", "2027-07-01T08:00:00.000Z"],
  ] as const) {
    const file = join(cwd, `${place.replace("/", "-")}.ts`);
    await writeFile(file, code.replace(zone, place));
    const { momentAt, startOfDay }: ClinicTime = await import(pathToFileURL(file).href);
    const found = time ? momentAt(day, time) : startOfDay(day);
    expect(found.toISOString(), `${place} ${day}`).toBe(moment);
  }
});

const twoDigits = (value: number) => String(value).padStart(2, "0");

/** An hour today or later, as a time and as the browser's date and time control takes it. */
function at(hour: number, days = 0) {
  const now = new Date();
  const time = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour);
  const day = [time.getFullYear(), twoDigits(time.getMonth() + 1), twoDigits(time.getDate())];
  return { startsAt: time.toISOString(), typed: `${day.join("-")}T${twoDigits(hour)}:00` };
}

test("a cancelled appointment frees its time for reception and for patients on the site", async ({
  createSite,
  browser,
  page: owner,
  request,
}) => {
  const cwd = await createSite("clinic");
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
  const clinicTime = await readClinicTime(cwd);
  await writeFile(join(cwd, "src/clinic-time.ts"), clinicTime.replace(zone, timeZone));
  const config = join(cwd, "pakshi.config.ts");
  const worker = join(cwd, "src/worker.ts");
  await writeFile(
    config,
    (await readFile(config, "utf8"))
      .replace(
        "import { defineSite }",
        "import { action, collection, datetime, defineSite, reference, select, text }",
      )
      .replace(/^/u, 'import { localTime, timeZone } from "./src/clinic-time.ts";\n')
      .replace(`timeZone: "${zone}"`, "timeZone")
      .replace("collections: {", "collections: { " + collections)
      .replace(/\);\s*$/u, actions),
  );
  await writeFile(
    worker,
    'import { runSiteCall, type SiteCall } from "pakshi/server";\n' +
      (await readFile(worker, "utf8"))
        .replace(
          "override async fetch",
          "pakshi(call: SiteCall) { return runSiteCall(config, this.env, call) }\n  override async fetch",
        )
        .replace("return start.fetch", routes),
  );
  await run("pnpm", ["check"], { cwd });
  await using site = await launch(cwd, "--built", "--fresh", "--owner=owner@example.com");
  await acceptInvitation(owner, site.inviteFile);
  await owner.getByRole("link", { name: "Dentists", exact: true }).click();
  await owner.getByRole("link", { name: "New entry" }).click();
  await owner.getByLabel("Name", { exact: true }).fill("Dr Marlow");
  await owner.getByRole("button", { name: "Review and publish" }).click();
  await owner.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(owner.getByText("Published", { exact: true }).first()).toBeVisible();

  const nine = at(9);
  async function fill(dialog: Locator, patient: string) {
    await dialog.getByLabel("Patient").fill(patient);
    await dialog.getByRole("combobox", { name: "Dentist, Choose an entry" }).click();
    await owner.getByRole("option", { name: "Dr Marlow" }).click();
    await dialog.getByLabel("Starts").fill(nine.typed);
  }
  await owner.getByRole("link", { name: "Appointments", exact: true }).click();
  const booking = owner.getByRole("dialog", { name: "Book an appointment" });
  await owner.getByRole("button", { name: "Book an appointment" }).click();
  const submit = booking.getByRole("button", { name: "Book an appointment" });
  await fill(booking, "Asha Rao");
  await booking.getByLabel("Starts").fill(at(18).typed);
  await submit.click();
  await expect(booking.getByRole("alert")).toContainText("open from 08:00 to 17:00");
  await booking.getByLabel("Starts").fill(nine.typed);
  // The booking is saved, but reception never hears about it and presses again.
  await loseReply(owner, "/api/data/appointments.run.book");
  await submit.click();
  await expect(booking.getByRole("alert")).toContainText("Studio couldn't reach the server");
  await submit.click();
  await expect(owner.getByText("Booked Asha Rao")).toBeVisible();
  await expect(owner.getByRole("rowheader")).toHaveText(["Asha Rao"]);
  const asha = owner.getByRole("row").filter({ hasText: "Asha Rao" });
  await expect(asha).toContainText("Dr Marlow");

  const url = new URL("/appointments", site.site).href;
  const visits = async () => (await request.get(url)).json();
  const [{ id: first }] = await visits();
  const [{ dentist }] = (
    await (await site.staff.post("api/data/appointments.list", { data: {} })).json()
  ).items.map(({ dentist }: { dentist: string }) => ({ dentist }));
  const book = async (patient: string, startsAt: string) =>
    (await request.post(url, { data: { patient, dentist, startsAt } })).json();
  expect(await book("Ben Ode", nine.startsAt)).toBe("duplicate");
  await asha.getByRole("button", { name: "Cancel appointment" }).click();
  await expect(asha).toContainText("Cancelled");
  expect(await book("Ben Ode", nine.startsAt)).toBe("saved");
  const [ben] = await visits();
  expect(ben).toMatchObject({ patient: "Ben Ode", dentist: "Dr Marlow" });
  expect(ben.id).not.toBe(first);

  // Someone cancels a booking whose reply was lost, so pressing again must not call it booked.
  await owner.getByRole("button", { name: "Book an appointment" }).click();
  await fill(booking, "Dana Fox");
  await booking.getByLabel("Starts").fill(at(11).typed);
  await loseReply(owner, "/api/data/appointments.run.book");
  await submit.click();
  await expect(booking.getByRole("alert")).toContainText("Studio couldn't reach the server");
  const dana = (await visits()).find(({ patient }: { patient: string }) => patient === "Dana Fox");
  await request.post(new URL("/cancel/" + dana.id, site.site).href);
  await submit.click();
  await expect(booking.getByRole("alert")).toContainText("That booking was cancelled.");
  await submit.click();
  await expect(owner.getByText("Booked Dana Fox")).toBeVisible();
  const rebooked = (await visits()).filter(
    ({ patient }: { patient: string }) => patient === "Dana Fox",
  );
  expect(rebooked).toHaveLength(1);
  expect(rebooked[0].id).not.toBe(dana.id);

  await owner.getByRole("button", { name: "Book an appointment" }).click();
  await fill(booking, "Chloe Lim");
  await booking.getByRole("button", { name: "Book an appointment" }).click();
  await expect(booking.getByRole("alert")).toContainText("That time is taken.");
  await booking.getByRole("button", { name: "Go back" }).click();
  const adding = owner.getByRole("dialog", { name: "Add record" });
  await owner.getByRole("button", { name: "Add record" }).click();
  await fill(adding, "Chloe Lim");
  await adding.getByRole("button", { name: "Save" }).click();
  await expect(adding.getByText("Another record already uses this value.").first()).toBeVisible();
  const cancelled = await request.post(new URL("/cancel/" + ben.id, site.site).href);
  expect(await cancelled.json()).toBe("saved");
  await adding.getByRole("button", { name: "Save" }).click();
  await expect(adding).toHaveCount(0);

  expect(await book("Early Bird", at(8).startsAt)).toBe("saved");
  expect(await book("Tomorrow Tom", at(8, 1).startsAt)).toBe("saved");
  // Reception opens the list and presses Today.
  await owner.getByRole("link", { name: "Dentists", exact: true }).click();
  await owner.getByRole("link", { name: "Appointments", exact: true }).click();
  await owner.getByRole("radio", { name: "Today" }).click();
  const names = owner.getByRole("rowheader");
  await expect(names.first()).toHaveText("Early Bird");
  await expect(names).toHaveCount(6);
  await expect(owner.getByText("Tomorrow Tom")).toHaveCount(0);
  // Three of the six were cancelled, and nobody can cancel those again.
  await expect(owner.getByRole("button", { name: "Cancel appointment" })).toHaveCount(3);
  await owner.getByRole("radio", { name: "Upcoming" }).click();
  await expect(names.last()).toHaveText("Tomorrow Tom");
  await expect(names).toHaveCount(7);
  await owner.getByRole("radio", { name: "Today" }).click();
  await expect(names).toHaveCount(6);

  await owner.getByLabel("Add a filter").selectOption({ label: "Status" });
  const status = owner.getByRole("group", { name: "Status" });
  await status.getByLabel("Value").selectOption({ label: "Booked" });
  await expect(names).toHaveText(["Early Bird", "Chloe Lim", "Dana Fox"]);
  await owner.getByLabel("Add a filter").selectOption({ label: "Dentist" });
  const chosen = owner.getByRole("group", { name: "Dentist" }).first();
  await expect(chosen.getByRole("listitem")).toHaveCount(0);
  await chosen.getByRole("combobox", { name: "Value, Choose an entry" }).click();
  await owner.getByRole("option", { name: "Dr Marlow" }).click();
  await expect(chosen.getByRole("listitem")).toHaveText("Dr Marlow");
  await expect(names).toHaveText(["Early Bird", "Chloe Lim", "Dana Fox"]);
  await owner.getByRole("button", { name: "Reverse the order" }).click();
  await expect(names).toHaveText(["Dana Fox", "Chloe Lim", "Early Bird"]);
  await owner.reload();
  await expect(names).toHaveText(["Dana Fox", "Chloe Lim", "Early Bird"]);
  const starts = owner.getByRole("columnheader", { name: "Starts" });
  await expect(starts).toHaveAttribute("aria-sort", "descending");

  // A tablet that is turned shows the cards, and keeps what reception has typed.
  await owner.getByRole("button", { name: "Edit Chloe Lim" }).click();
  const editing = owner.getByRole("dialog", { name: "Edit record" });
  await editing.getByLabel("Patient").fill("Chloe Lim-Reyes");
  await owner.setViewportSize({ width: 768, height: 1024 });
  await editing.getByRole("button", { name: "Save" }).click();
  await expect(editing).toHaveCount(0);
  await expect(owner.getByRole("table")).toHaveCount(0);
  const cards = owner.getByRole("listitem").getByRole("heading", { level: 2 });
  await expect(cards).toHaveText(["Dana Fox", "Chloe Lim-Reyes", "Early Bird"]);
  await owner.setViewportSize({ width: 1280, height: 720 });
  await owner.getByRole("radio", { name: "Any day" }).click();
  await owner.getByLabel("Add a filter").selectOption({ label: "Patient" });
  await owner.getByRole("group", { name: "Patient" }).getByLabel("Value").fill("TOM");
  await expect(names).toHaveText(["Tomorrow Tom"]);

  // Someone who works from Nepal reads the clinic's times, and Studio says so.
  const zoneNote = /^Times are in /u;
  await expect(owner.getByText(zoneNote)).toHaveCount(0);
  await using away = await browser.newPage({
    timezoneId: "Asia/Kathmandu",
    storageState: await owner.context().storageState(),
  });
  await away.goto(owner.url());
  const tom = (page: Page) => page.getByRole("row").filter({ hasText: "Tomorrow Tom" });
  await expect(away.getByText(zoneNote)).toBeVisible();
  await expect(tom(away)).toHaveText((await tom(owner).textContent()) ?? "");

  // The patient cancels while the focus is on the button that would have done it.
  const cancel = tom(owner).getByRole("button", { name: "Cancel appointment" });
  await cancel.focus();
  const { id } = (await visits()).find(
    ({ patient }: { patient: string }) => patient === "Tomorrow Tom",
  );
  await request.post(new URL("/cancel/" + id, site.site).href);
  await owner.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect(cancel).toHaveCount(0);
  await expect(owner.locator("#content:focus-within")).toBeVisible();
});
