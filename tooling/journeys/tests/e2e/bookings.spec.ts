import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect, type Locator } from "@playwright/test";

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
      const { status } = await site.data.appointments.createIfAbsent(key, input);
      return status === "saved"
        ? { status: "done", message: "Booked " + input.patient }
        : { status: "refused", message: "That time is taken." };
    },
  }),
  action("appointments", "cancel", {
    label: "Cancel appointment",
    async run({ site, record }) {
      await site.data.appointments.update(record.id, {
        ifVersion: record.version,
        changes: { status: "cancelled" },
      });
    },
  }),
]);`;

/** The helper from `pakshi docs`, for the time zone these tests run in. */
const clinicTime = `const clock = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "${Intl.DateTimeFormat().resolvedOptions().timeZone}",
  dateStyle: "short",
  timeStyle: "medium",
});
export function localTime(at: Date) {
  const [day = "", time = ""] = clock.format(at).split(" ");
  return { day, time };
}
`;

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
  page: owner,
  request,
}) => {
  const cwd = await createSite("clinic");
  const config = join(cwd, "pakshi.config.ts");
  const worker = join(cwd, "src/worker.ts");
  await writeFile(
    config,
    (await readFile(config, "utf8"))
      .replace(
        "import { defineSite }",
        "import { action, collection, datetime, defineSite, reference, select, text }",
      )
      .replace(/^/u, 'import { localTime } from "./src/clinic-time.ts";\n')
      .replace("collections: {", "collections: { " + collections)
      .replace(/\);\s*$/u, actions),
  );
  await writeFile(join(cwd, "src/clinic-time.ts"), clinicTime);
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
  await loseReply(owner, "/api/data/action");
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
    await (await site.staff.post("api/data/list", { data: { collection: "appointments" } })).json()
  ).items.map(({ dentistId }: { dentistId: string }) => ({ dentist: dentistId }));
  const book = async (patient: string, startsAt: string) =>
    (await request.post(url, { data: { patient, dentist, startsAt } })).json();
  expect(await book("Ben Ode", nine.startsAt)).toBe("duplicate");
  await asha.getByRole("button", { name: "Cancel appointment" }).click();
  await expect(asha).toContainText("Cancelled");
  expect(await book("Ben Ode", nine.startsAt)).toBe("saved");
  const [ben] = await visits();
  expect(ben).toMatchObject({ patient: "Ben Ode", dentist: "Dr Marlow" });
  expect(ben.id).not.toBe(first);

  await owner.getByRole("button", { name: "Book an appointment" }).click();
  await fill(booking, "Chloe Lim");
  await booking.getByRole("button", { name: "Book an appointment" }).click();
  await expect(booking.getByRole("alert")).toContainText("That time is taken.");
  await booking.getByRole("button", { name: "Cancel" }).click();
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
  await expect(names).toHaveCount(4);
  await expect(owner.getByText("Tomorrow Tom")).toHaveCount(0);

  await owner.getByLabel("Add a filter").selectOption({ label: "Status" });
  const status = owner.getByRole("group", { name: "Status" });
  await status.getByLabel("Value").selectOption({ label: "Booked" });
  await expect(names).toHaveText(["Early Bird", "Chloe Lim"]);
  await owner.getByLabel("Add a filter").selectOption({ label: "Dentist" });
  const chosen = owner.getByRole("group", { name: "Dentist" }).first();
  await expect(chosen.getByRole("listitem")).toHaveCount(0);
  await chosen.getByRole("combobox", { name: "Value, Choose an entry" }).click();
  await owner.getByRole("option", { name: "Dr Marlow" }).click();
  await expect(chosen.getByRole("listitem")).toHaveText("Dr Marlow");
  await expect(names).toHaveText(["Early Bird", "Chloe Lim"]);
  await owner.getByRole("button", { name: "Reverse the order" }).click();
  await expect(names).toHaveText(["Chloe Lim", "Early Bird"]);
  await owner.reload();
  await expect(names).toHaveText(["Chloe Lim", "Early Bird"]);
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
  await expect(cards).toHaveText(["Chloe Lim-Reyes", "Early Bird"]);
  await owner.setViewportSize({ width: 1280, height: 720 });
  await owner.getByRole("radio", { name: "Any day" }).click();
  await owner.getByLabel("Add a filter").selectOption({ label: "Patient" });
  await owner.getByRole("group", { name: "Patient" }).getByLabel("Value").fill("TOM");
  await expect(names).toHaveText(["Tomorrow Tom"]);
});
