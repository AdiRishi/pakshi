import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, type Locator } from "@playwright/test";

import { acceptInvitation, launch, test } from "../installed-site.ts";

const imports = `import {
  action, collection, datetime, defineSite, reference, select, text,
} from "pakshi";`;

const collections = `collections: {
  dentists: collection({ publishing: true, label: "Dentists", fields: {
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
  }),`;

const actions = `, [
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

test("reception adds, edits, finds, cancels and deletes an appointment", async ({
  createSite,
  page,
}) => {
  const cwd = await createSite("clinic");
  const edit = async (file: string, change: (source: string) => string) =>
    writeFile(join(cwd, file), change(await readFile(join(cwd, file), "utf8")));
  await edit("pakshi.config.ts", (source) =>
    source
      .replace('import { defineSite } from "pakshi";', imports)
      .replace("collections: {", collections)
      .replace(/\);\s*$/u, actions),
  );
  await edit("src/worker.ts", (source) =>
    source
      .replace("{ createClient,", "{ createClient, runSiteCall, type SiteCall,")
      .replace(
        "override async fetch",
        "pakshi(call: SiteCall) { return runSiteCall(config, this.env, call) }\n  override async fetch",
      ),
  );
  await using site = await launch(cwd, "--fresh", "--owner=owner@example.com");
  await acceptInvitation(page, site.inviteFile);
  await page.getByRole("link", { name: "Dentists", exact: true }).click();
  await page.getByRole("link", { name: "New entry" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Dr Marlow");
  await page.getByRole("button", { name: "Review and publish" }).click();
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText("Published", { exact: true }).first()).toBeVisible();

  await page.getByRole("link", { name: "Appointments", exact: true }).click();
  const adding = page.getByRole("dialog", { name: "Add record" });
  const save = (dialog: Locator) => dialog.getByRole("button", { name: "Save" }).click();
  for (const patient of ["Asha Rao", "Ben Ode"]) {
    await page.getByRole("button", { name: "Add record" }).click();
    await adding.getByLabel("Patient").fill(patient);
    await adding.getByRole("combobox", { name: "Dentist, Choose an entry" }).click();
    await page.getByRole("option", { name: "Dr Marlow" }).click();
    await adding.getByLabel("Starts").fill("2099-05-14T09:00");
    await save(adding);
    await expect(adding).toHaveCount(0);
  }
  await page.getByRole("button", { name: "Edit Asha Rao" }).click();
  const editing = page.getByRole("dialog", { name: "Edit record" });
  await editing.getByLabel("Patient").fill("Asha Rao-Lim");
  await save(editing);
  await expect(editing).toHaveCount(0);

  const names = page.getByRole("rowheader");
  await expect(names).toHaveCount(2);
  await page.getByLabel("Add a filter").selectOption({ label: "Patient" });
  await page.getByRole("group", { name: "Patient" }).getByLabel("Value").fill("lim");
  await expect(names).toHaveText(["Asha Rao-Lim"]);
  const asha = page.getByRole("row").filter({ hasText: "Asha Rao-Lim" });
  await expect(asha).toContainText("Dr Marlow");
  await asha.getByRole("button", { name: "Cancel appointment" }).click();
  await expect(asha).toContainText("Cancelled");

  await page.getByRole("button", { name: "Edit Asha Rao-Lim" }).click();
  await editing.getByRole("button", { name: "Delete record" }).click();
  await page
    .getByRole("alertdialog", { name: "Delete Asha Rao-Lim?" })
    .getByRole("button", { name: "Delete permanently" })
    .click();
  await expect(page.getByText("Record deleted")).toBeVisible();
  await expect(names).toHaveCount(0);
});
