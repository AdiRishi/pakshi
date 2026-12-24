import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect, type Locator, type Page } from "@playwright/test";
import * as Schema from "effect/Schema";

import { loseReply } from "../http.ts";
import { acceptInvitation, launch, test } from "../installed-site.ts";

const run = promisify(execFile);
const isListing = Schema.is(
  Schema.Struct({
    items: Schema.Tuple([Schema.Struct({ id: Schema.String, version: Schema.String })]),
  }),
);

/** Someone else saves the only record, and the list behind the open dialog shows it. */
async function changeElsewhere(owner: Page, staffURL: string, notes: string) {
  const post = (operation: string, data: Readonly<Record<string, Schema.Json>>) =>
    owner.request.post(new URL("api/data/rotas." + operation, staffURL).href, {
      headers: { Origin: new URL(staffURL).origin },
      data,
    });
  const listing = await (await post("list", {})).json();
  if (!isListing(listing)) throw new Error("Expected one record.");
  const [{ id, version }] = listing.items;
  const saved = await post("update", { id, version, changes: { notes } });
  expect(await saved.json()).toMatchObject({ status: "saved" });
  await owner.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await expect(owner.getByText(notes)).toBeAttached();
}

const history = "Led the harbour walk in rain and wind. ".repeat(12) + "Allergic to penicillin.";

/** Submits without a connection, then again once it is back. */
async function submitOffline(owner: Page, dialog: Locator, action: string) {
  const submit = dialog.getByRole("button", { name: action });
  await owner.context().setOffline(true);
  await submit.click();
  await expect(dialog.getByRole("alert")).toContainText("Studio couldn't reach the server");
  await owner.context().setOffline(false);
  await submit.click();
  await expect(dialog).toHaveCount(0);
}

test("staff choose a published entry and never overwrite a change they have not seen", async ({
  createSite,
  page: owner,
}) => {
  const cwd = await createSite("rota", "weekend-walks");
  const config = join(cwd, "pakshi.config.ts");
  const source = await readFile(config, "utf8");
  await writeFile(
    config,
    source
      .replace("import { action,", "import { action, collection, reference, text,")
      .replace(
        "journals },",
        `journals, rotas: collection({ label: "Rotas", fields: {
          day: text({ label: "Day", required: true }),
          leader: reference("leaders", { label: "Leader", required: true }),
          notes: text({ label: "Notes" }),
          board: text({ label: "Board", readOnly: true, default: "harbour" }),
          history: text({ label: "History", multiline: true, readOnly: true, default: ${JSON.stringify(history)} }),
        }, unique: [["board"]] }), shifts: collection({ label: "Shifts", fields: {
          rota: reference("rotas", { label: "Rota", required: true }),
          place: text({ label: "Place", required: true }),
        } }) },`,
      )
      .replace(
        'action("bookings",',
        `action("rotas", "announce", {
          label: "Announce",
          input: { message: text({ label: "Message", required: true }) },
          run: async ({ input }) => ({ status: "done", message: "Sent " + input.message }),
        }),
        action("bookings",`,
      ),
  );
  await run("pnpm", ["check"], { cwd });
  await using site = await launch(cwd, "--built", "--fresh", "--owner=owner@example.com");
  await acceptInvitation(owner, site.inviteFile);
  await owner.getByRole("link", { name: "Walk leaders", exact: true }).click();
  await owner.getByRole("link", { name: "New entry" }).click();
  await owner.getByLabel("Name", { exact: true }).fill("Priya Nair");
  await owner.getByRole("button", { name: "Review and publish" }).click();
  await owner.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(owner.getByText("Published", { exact: true }).first()).toBeVisible();

  await owner.getByRole("link", { name: "Rotas", exact: true }).click();
  await owner.getByRole("button", { name: "Add record" }).click();
  const adding = owner.getByRole("dialog", { name: "Add record" });
  await adding.getByLabel("Day").fill("Saturday");
  await adding.getByRole("combobox", { name: "Leader, Choose an entry" }).click();
  await owner.getByRole("option", { name: "Priya Nair" }).click();
  // The record is saved, but its reply is lost, so staff press again.
  await loseReply(owner, "/api/data/rotas.create");
  await adding.getByRole("button", { name: "Save" }).click();
  await expect(adding.getByRole("alert")).toContainText("Studio couldn't reach the server");
  await adding.getByRole("button", { name: "Save" }).click();
  await expect(adding).toHaveCount(0);
  await expect(owner.getByRole("rowheader")).toHaveCount(1);
  const rota = owner.getByRole("row").filter({ hasText: "Saturday" });
  await expect(rota).toContainText("Priya Nair");

  await rota.getByRole("button", { name: "Edit Saturday" }).click();
  const editing = owner.getByRole("dialog", { name: "Edit record" });
  // The table cuts this short, so the dialog has to show the end of it.
  await expect(editing.getByText("Allergic to penicillin.")).toBeVisible();
  await expect(editing.getByRole("textbox", { name: "History" })).toHaveCount(0);
  await editing.getByLabel("Notes").fill("Bring the map");
  await changeElsewhere(owner, site.staffURL, "Meet at the harbour");
  // A second press must not send the version that the refused one brought in.
  for (const _attempt of [1, 2]) {
    await editing.getByRole("button", { name: "Save" }).click();
    await expect(editing.getByRole("alert")).toContainText("Someone else changed this record");
    await expect(editing.getByRole("button", { name: "Save" })).toBeEnabled();
  }
  await editing.getByRole("button", { name: "Cancel" }).click();
  await expect(rota).toContainText("Meet at the harbour");

  await rota.getByRole("button", { name: "Announce" }).click();
  const announcing = owner.getByRole("dialog", { name: "Announce" });
  await announcing.getByLabel("Message").fill("See you there");
  await changeElsewhere(owner, site.staffURL, "Cancelled");
  await announcing.getByRole("button", { name: "Announce" }).click();
  await expect(announcing.getByRole("alert")).toContainText("Someone else changed this record");
  await announcing.getByRole("button", { name: "Go back" }).click();
  await rota.getByRole("button", { name: "Announce" }).click();
  await announcing.getByLabel("Message").fill("No walk today");
  await submitOffline(owner, announcing, "Announce");
  // The action's button can go with a refresh, so the focus is on the record's name.
  await expect(rota.getByText("Saturday", { exact: true })).toBeFocused();

  const add = owner.getByRole("button", { name: "Add record" });
  async function fillRota(day: string) {
    await adding.getByLabel("Day").fill(day);
    await adding.getByRole("combobox", { name: "Leader, Choose an entry" }).click();
    await owner.getByRole("option", { name: "Priya Nair" }).click();
  }
  await add.click();
  await fillRota("Sunday");
  await adding.getByRole("button", { name: "Save" }).click();
  // The form has no field for what is taken, so the dialog has to say it.
  await expect(adding.getByRole("alert")).toContainText("Another record already uses these values");
  await adding.getByRole("button", { name: "Cancel" }).click();

  const data = async (operation: string, input: Readonly<Record<string, Schema.Json>>) =>
    (await site.staff.post("api/data/" + operation, { data: input })).json();
  const [kept] = (await data("rotas.list", {})).items;
  const places = Array.from({ length: 26 }, (_, index) => `Pier ${index + 1}`);
  await Promise.all(
    places.map((place) => data("shifts.create", { key: place, values: { rota: kept.id, place } })),
  );

  const deleting = owner.getByRole("alertdialog", { name: "Delete Saturday?" });
  const confirm = deleting.getByRole("button", { name: "Delete permanently" });
  const askToDelete = editing.getByRole("button", { name: "Delete record" });
  async function openDelete() {
    await rota.getByRole("button", { name: "Edit Saturday" }).click();
    await askToDelete.click();
  }
  await rota.getByRole("button", { name: "Edit Saturday" }).click();
  await editing.getByLabel("Notes").fill("Half written");
  await askToDelete.click();
  await changeElsewhere(owner, site.staffURL, "Back on");
  await confirm.click();
  await expect(deleting.getByRole("alert")).toContainText("Someone else changed this record");
  await deleting.getByRole("button", { name: "Cancel" }).click();
  // Changing your mind must not lose what you were writing.
  await expect(editing.getByLabel("Notes")).toHaveValue("Half written");
  await expect(askToDelete).toBeFocused();
  await editing.getByRole("button", { name: "Cancel" }).click();
  await openDelete();
  await confirm.click();
  await expect(deleting.getByRole("alert")).toContainText(
    "A record in Shifts still refers to this",
  );

  // A list stays on screen when the connection drops, and says why it can't go on.
  await deleting.getByRole("button", { name: "Cancel" }).click();
  await editing.getByRole("button", { name: "Cancel" }).click();
  await owner.getByRole("link", { name: "Shifts", exact: true }).click();
  await expect(owner.getByRole("rowheader")).toHaveCount(25);
  await owner.context().setOffline(true);
  const refresh = owner.waitForEvent("requestfailed", (request) =>
    request.url().endsWith("/api/data/shifts.list"),
  );
  await owner.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
  await refresh;
  await owner.getByRole("button", { name: "Load more" }).click();
  await expect(owner.getByRole("alert")).toContainText("Studio couldn't reach the server");
  await expect(owner.getByRole("rowheader")).toHaveCount(25);
  // A page that was never opened has nothing to show, until the connection is back.
  await owner.getByRole("link", { name: "Team", exact: true }).click();
  await expect(owner.getByRole("alert")).toContainText("This didn't load");
  await owner.context().setOffline(false);
  await expect(owner.getByRole("list", { name: "Members" })).toBeVisible();
  await owner.getByRole("button", { name: "Invite someone" }).click();
  await owner.getByLabel("Their email").fill("priya@example.com");
  await owner.getByRole("dialog").getByRole("checkbox").first().check();
  await owner.getByRole("button", { name: "Create invitation link" }).click();
  await owner.getByRole("button", { name: "Done" }).click();
  await owner.getByRole("button", { name: "Cancel invitation" }).click();
  // The invitation goes with the button that has the focus again.
  const withdrawing = owner.getByRole("alertdialog");
  await withdrawing.getByRole("button", { name: "Cancel invitation" }).click();
  await expect(owner.getByText("priya@example.com")).toHaveCount(0);
  await expect(owner.locator("#content:focus-within")).toBeVisible();

  const { items: left } = await data("shifts.list", { limit: 100 });
  await Promise.all(
    left.map(({ id, version }: Record<"id" | "version", string>) =>
      data("shifts.delete", { id, version }),
    ),
  );
  await owner.getByRole("link", { name: "Rotas", exact: true }).click();
  await openDelete();
  await loseReply(owner, "/api/data/rotas.delete");
  await confirm.click();
  await expect(deleting.getByRole("alert")).toContainText("Studio couldn't reach the server");
  await confirm.click();
  await expect(deleting).toHaveCount(0);
  await expect(owner.getByText("Record deleted")).toBeVisible();
  await expect(owner.getByText("Nothing here yet")).toBeVisible();
  await expect(add).toBeFocused();

  // The record was saved and then changed, so pressing again must not claim it was just saved.
  await add.click();
  await fillRota("Saturday");
  await loseReply(owner, "/api/data/rotas.create");
  await adding.getByRole("button", { name: "Save" }).click();
  await expect(adding.getByRole("alert")).toContainText("Studio couldn't reach the server");
  await changeElsewhere(owner, site.staffURL, "Moved to noon");
  await adding.getByRole("button", { name: "Save" }).click();
  await expect(adding.getByRole("alert")).toContainText("already added and has changed since");
  await adding.getByRole("button", { name: "Cancel" }).click();

  const content = async (operation: string, input: Schema.Json) =>
    (await site.staff.post("api/content/" + operation, { data: JSON.stringify(input) })).json();
  const { collections } = await content("config", null);
  const { items } = await content("list", { collection: "leaders", locale: "en" });
  const [{ id, version }] = items;
  const withdrawn = await content("withdraw", {
    collection: "leaders",
    fieldsVersion: collections.leaders.fieldsVersion,
    id,
    locale: "en",
    version,
  });
  expect(withdrawn).toMatchObject({ status: "saved" });
  await owner.reload();
  await expect(rota).toContainText("No longer available");
  await expect(rota).not.toContainText(id);
});
