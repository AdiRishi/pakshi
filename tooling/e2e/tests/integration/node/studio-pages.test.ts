import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { chromium, expect } from "@playwright/test";
import { it } from "vitest";

import { copySite, startDevWithCleanup } from "./dev-server";

it("opens isolated site and module pages from the Studio menu", async ({ onTestFinished }) => {
  const site = await copySite("examples/starter", "tooling/e2e", onTestFinished);
  const save = (path: string, source: string) => writeFile(join(site, "src", path), source);
  const manifest = join(site, "package.json");
  const pkg = JSON.parse(await readFile(manifest, "utf8"));
  await writeFile(
    manifest,
    JSON.stringify({
      ...pkg,
      imports: {
        "#visits/runtime": "./src/visits.ts",
        "#visits/studio/today": "./src/today.tsx",
      },
    }),
  );
  await save(
    "site.ts",
    `
    import { siteModule } from "@pakshi/module";
    import { defineSite, field, records, single } from "pakshi";
    export const site = defineSite({
      name: "Clinic", timeZone: "Europe/London", languages: ["en-GB"],
      data: {
        home: single({ path: "/", fields: { headline: field.text({default:"Hello"}) } }),
        appointments: records({ fields: { patient: field.text() } }),
      },
      modules: { visits: siteModule({
        id:"clinic-visits", package:"#visits", studio:{today:{label:"Today", needs:"home.read"}}
      }) },
      roles: { reception: { label: "Receptionist", can: ["home.read", "appointments.read"] } },
      studio: {
        replace: [{ screen: { collection: "appointments" }, page: "desk" }],
        byRole: { reception: {
          opensOn: { collection: "appointments" }, menu: [{ collection: "appointments" }],
        } },
      },
    });
  `,
  );
  await save(
    "visits.ts",
    `
    import { contract, operation } from "@pakshi/module/contract";
    import { defineModule } from "@pakshi/module/runtime";
    import * as Schema from "effect/Schema";
    import * as Effect from "effect/Effect";
    const visits = contract("clinic-visits", { operations: {
      count: operation({ says:"Today's patients", input:{}, output:Schema.Int,
        who:{staff:{can:"any staff"}}, reads:true }),
    }});
    export default defineModule(visits, {migrations:[], handlers:{count:()=>Effect.succeed(7)}});
  `,
  );
  await save(
    "today.tsx",
    `
    export default {component({ui, useQuery}) {
      return <ui.Loaded from={useQuery("count", {})}>{n=><p>{n} patients</p>}</ui.Loaded>;
    }};
  `,
  );
  await mkdir(join(site, "src/studio"));
  await save(
    "studio/desk.tsx",
    `
    import type { StudioPage } from "pakshi/studio";
    const origin = window.origin;
    export default {label:"Reception", needs:"home.read", component() {
      return <p>{origin === "null" ? "Private frame" : "Shared origin"}</p>;
    }} satisfies StudioPage;
  `,
  );
  const { studio } = await startDevWithCleanup(onTestFinished, site);
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const page = await browser.newPage();
  await page.goto(studio);
  const menu = page.getByRole("navigation", { name: "Menu" });
  await menu.getByRole("link", { name: "Appointments" }).click();
  await expect(menu.getByRole("link", { name: "Reception" })).toHaveCount(0);
  const inside = page.frameLocator("main iframe");
  await expect(inside.getByText("Private frame")).toBeVisible();
  const appointments = new URL("/studio/records/appointments", studio);
  await expect(page).toHaveURL(appointments.href);
  await page.goto(appointments.href + "?source=reminder");
  await expect(inside.getByText("Private frame")).toBeVisible();
  await page.getByRole("link", { name: "Standard view" }).click();
  await expect(page.getByRole("heading", { name: "Appointments" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Appointments" })).toBeVisible();
  await page.goto(appointments.href + "?q=Nora");
  await expect(page.getByRole("heading", { name: "Appointments" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("Reception");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("main")).toBeFocused();
  await expect(page).toHaveURL(appointments.href);
  await expect(inside.getByText("Private frame")).toBeVisible();
  await menu.getByRole("link", { name: "Today", exact: true }).click();
  await expect(inside.getByText("7 patients")).toBeVisible();

  const today = new URL(page.url());
  today.searchParams.set("as", "reception");
  await page.goto(new URL("/studio/settings/roles/reception", studio).href);
  const preview = page.getByRole("list", { name: "What Receptionist sees" });
  await expect(preview).toContainText("Appointments");
  await expect(preview).not.toContainText("Today");
  await page.getByRole("button", { name: "See Studio with this role" }).click();
  await expect(inside.getByText("Private frame")).toBeVisible();
  await expect(menu.getByRole("link", { name: "Today", exact: true })).toHaveCount(0);
  const home = menu.getByRole("link", { name: "Home" });
  await home.click();
  await expect(home).toHaveAttribute("aria-current", "page");
  await page.goBack();
  await expect(inside.getByText("Private frame")).toBeVisible();
  await page.goto(today.href);
  await expect(inside.getByText("7 patients")).toBeVisible();
}, 90_000);

it("lets a tutor hand over a ticket from an installed module's page and an observer only read it", async ({
  onTestFinished,
}) => {
  const site = await copySite("examples/starter", "tooling/e2e", onTestFinished);
  const save = (path: string, source: string) => writeFile(join(site, "src", path), source);
  const manifest = join(site, "package.json");
  const pkg = JSON.parse(await readFile(manifest, "utf8"));
  await writeFile(
    manifest,
    JSON.stringify({
      ...pkg,
      imports: {
        "#equipment/runtime": "./src/equipment.ts",
        "#equipment/studio/pickups": "./src/pickups.tsx",
      },
    }),
  );
  await save(
    "site.ts",
    `
    import { siteModule } from "@pakshi/module";
    import { defineSite, field, single } from "pakshi";
    import type { equipmentContract } from "./contract";
    export const site = defineSite({
      name: "Kiln", timeZone: "Europe/London", languages: ["en-GB"],
      data: { home: single({ path: "/", fields: { headline: field.text({ default: "Hello" }) } }) },
      modules: { equipment: siteModule<typeof equipmentContract>({
        id: "kiln-equipment", package: "#equipment",
        permissions: { "kiln-equipment.collect": "Hand over equipment" },
        studio: { pickups: { label: "Equipment pickups", needs: "people.read" } },
      }) },
      roles: {
        tutor: { label: "Tutor", can: ["people.read", "kiln-equipment.collect"] },
        observer: { label: "Observer", can: ["people.read"] },
      },
    });
  `,
  );
  await save(
    "contract.ts",
    `
    import { contract, operation } from "@pakshi/module/contract";
    import * as Schema from "effect/Schema";
    export const ticket = Schema.Struct({ reference: Schema.String, student: Schema.String });
    export const equipmentContract = contract("kiln-equipment", { operations: {
      waiting: operation({ says: "Tickets to hand over", input: {}, output: Schema.Array(ticket),
        who: { staff: { can: "people.read" } }, reads: true }),
      collect: operation({ says: "Hand over one ticket", input: { reference: Schema.String },
        output: Schema.String, who: { staff: { can: "kiln-equipment.collect" } } }),
    } });
  `,
  );
  await save(
    "equipment.ts",
    `
    import { Database, Refusal, defineModule, rowsOf } from "@pakshi/module/runtime";
    import * as Effect from "effect/Effect";
    import * as Schema from "effect/Schema";
    import { equipmentContract, ticket } from "./contract";
    const tickets = rowsOf(ticket);
    const references = rowsOf(Schema.Struct({ reference: Schema.String }));
    export default defineModule(equipmentContract, {
      migrations: [[
        "CREATE TABLE kiln_equipment_tickets (reference TEXT PRIMARY KEY, student TEXT NOT NULL, collected INTEGER NOT NULL DEFAULT 0) STRICT",
        "INSERT INTO kiln_equipment_tickets (reference, student) VALUES ('WHEEL-4', 'Aya'), ('ROLLER-1', 'Lee')",
      ]],
      handlers: {
        waiting: () => Database.use(({ sql }) => tickets(sql\`SELECT reference, student
          FROM kiln_equipment_tickets WHERE collected = 0 ORDER BY student\`)),
        collect: Effect.fnUntraced(function* ({ reference }) {
          const { sql } = yield* Database;
          const changed = yield* references(sql\`UPDATE kiln_equipment_tickets SET collected = 1
            WHERE reference = \${reference} AND collected = 0 RETURNING reference\`);
          if (!changed.length)
            return yield* new Refusal({ code: "condition", message: "This ticket was already collected." });
          return reference;
        }),
      },
    });
  `,
  );
  await save(
    "pickups.tsx",
    `
    import type { ModulePage } from "pakshi/studio";
    import type { equipmentContract } from "./contract";
    export default { component({ ui, staff, useQuery, openModuleAction }) {
      return <ui.Loaded from={useQuery("waiting", {})}>{(tickets) => tickets.length
        ? <ul>{tickets.map(({ reference, student }) => <li key={reference}>
            {student}, {reference}
            {staff.can("kiln-equipment.collect") && <ui.Button label={"Hand over to " + student}
              onAction={() => openModuleAction("collect", { reference })} />}
          </li>)}</ul>
        : <p>Nothing to hand over</p>}</ui.Loaded>;
    } } satisfies ModulePage<typeof equipmentContract>;
  `,
  );
  const { studio } = await startDevWithCleanup(onTestFinished, site);
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const owner = await browser.newPage();
  await owner.goto(studio);
  await expect(owner.getByRole("navigation", { name: "Menu" })).toBeVisible();

  async function openPickups(role: string) {
    const answer = await owner.request.post(new URL("/staff/call", studio).href, {
      headers: { Origin: new URL(studio).origin },
      data: { call: "staff.invite", input: { role, email: `${role}@kiln.example` } },
    });
    const { ok }: { ok: { url: string } } = await answer.json();
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    await page.goto(ok.url);
    await page.getByLabel("Your name").fill(role);
    await page.getByLabel("Choose a password").fill("clay in the kiln");
    await page.getByRole("button", { name: "Get started" }).click();
    await page.getByRole("button", { name: "Menu" }).click();
    await page
      .getByRole("navigation", { name: "Menu" })
      .getByRole("link", { name: "Equipment pickups" })
      .click();
    return { page, queue: page.frameLocator("main iframe").getByRole("listitem") };
  }

  const { page: tutor, queue } = await openPickups("tutor");
  const inside = tutor.frameLocator("main iframe");
  const aya = inside.getByRole("button", { name: "Hand over to Aya" });
  const review = tutor.getByRole("dialog", { name: "Hand over equipment" });
  const confirm = review.getByRole("button", { name: "Hand over equipment" });
  await aya.press("Enter");
  await expect(review).toContainText("Equipment pickups");
  await expect(review).toContainText("WHEEL-4");
  await tutor.keyboard.press("Escape");
  await expect(review).toHaveCount(0);
  await expect(aya).toBeFocused();
  await expect(queue).toHaveCount(2);
  await tutor.keyboard.press("Enter");
  await confirm.dblclick();
  await expect(queue).toHaveCount(1);
  await expect(queue).toContainText("Lee");

  const { page: observer, queue: seen } = await openPickups("observer");
  await expect(seen).toHaveCount(1);
  await expect(seen).toContainText("Lee");
  await expect(
    observer.frameLocator("main iframe").getByRole("button", { name: /^Hand over/u }),
  ).toHaveCount(0);

  await inside.getByRole("button", { name: "Hand over to Lee" }).click();
  await expect(review).toContainText("ROLLER-1");
  await owner
    .getByRole("navigation", { name: "Menu" })
    .getByRole("link", { name: "Equipment pickups" })
    .click();
  await owner.frameLocator("main iframe").getByRole("button", { name: "Hand over to Lee" }).click();
  await owner.getByRole("dialog").getByRole("button", { name: "Hand over equipment" }).click();
  await expect(owner.frameLocator("main iframe").getByText("Nothing to hand over")).toBeVisible();
  await confirm.click();
  await expect(review.getByRole("alert")).toHaveText("This ticket was already collected.");
  await expect(confirm).toHaveCount(0);
  await review.getByRole("button", { name: "Close" }).first().click();
  await expect(inside.getByText("Nothing to hand over")).toBeVisible();
}, 120_000);

it("lets staff read offers, schedule a shift and open a volunteer's answer", async ({
  onTestFinished,
}) => {
  const site = await copySite("examples/starter", "tooling/e2e", onTestFinished);
  const folder = join(site, "src/studio");
  await mkdir(folder);
  await writeFile(
    join(site, "src/site.ts"),
    `
    import { defineSite, field, form } from "pakshi";
    export const site = defineSite({
      name: "Food bank", timeZone: "Europe/London", languages: ["en-GB"],
      data: { volunteers: form({ fields: {
        name: field.text(), message: field.text(),
        shift: field.text({ optional: true, visitor: "hidden" }),
      } }) },
    });
  `,
  );
  await mkdir(join(site, "src/handlers"));
  await writeFile(
    join(site, "src/handlers/shifts.ts"),
    `
    import { field } from "pakshi";
    import { site } from "../site";
    const { volunteers } = site.system.data;
    site.action("volunteers", "assign", {
      label: "Assign shift", needs: "volunteers.edit", when: { shift: null },
      input: { shift: field.text() },
      async run({ record, input }) { await volunteers.update(record.id, input); },
    });
    site.report("shifts", {
      label: "Shifts", needs: "volunteers.read", columns: { assignment: field.text() },
      async rows() {
        return (await volunteers.all()).map(({ name, shift }) =>
          ({ assignment: name + " on " + (shift ?? "standby") }));
      },
    });
  `,
  );
  await writeFile(
    join(folder, "offers.tsx"),
    `
    import type { StudioPage } from "pakshi/studio";
    export default {
      label: "Offers", needs: "volunteers.read",
      component({ ui, useList, useReport, openRecord, openAction }) {
        const list = useList("volunteers", { where: { name: undefined } });
        const invalid = useList("volunteers", { where: { name: NaN } });
        return <>
          <ui.Loaded from={useReport("shifts")}>
            {({ rows }) => rows.map(row => row.assignment).join(", ")}
          </ui.Loaded>
          <ui.Loaded from={list}>{({ items }) => items.map(({ id, title }) =>
            <div key={id}>
              <ui.Button label={title} onAction={() => openRecord("volunteers", id)} />
              <ui.Button label="Schedule" onAction={() =>
                openAction("volunteers", id, "assign", { shift: "Friday morning" })} />
            </div>
          )}</ui.Loaded>
          <ui.Loaded from={invalid}>{() => "Unexpected results"}</ui.Loaded>
        </>;
      },
    } satisfies StudioPage;
  `,
  );
  const { address, studio } = await startDevWithCleanup(onTestFinished, site);
  const response = await fetch(`${address}/pakshi/forms/volunteers`, {
    method: "POST",
    headers: { Accept: "application/json" },
    body: new URLSearchParams({
      name: "Nora",
      message: "Free on Fridays",
      "pakshi.waited": "9000",
    }),
  });
  if (!response.ok) throw new Error(await response.text());
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const page = await browser.newPage();
  await page.goto(studio);
  const menu = page.getByRole("navigation", { name: "Menu" });
  await menu.getByRole("link", { name: "Offers", exact: true }).click();
  const inside = page.frameLocator("main iframe");
  await expect(inside.getByRole("alert").filter({ hasText: "Check the filters" })).toBeVisible();
  await expect(inside.getByText("Nora on standby")).toBeVisible();
  const schedule = inside.getByRole("button", { name: "Schedule" });
  await schedule.press("Enter");
  const review = page.getByRole("dialog", { name: "Assign shift" });
  await expect(review).toContainText("Nora");
  const shift = review.getByRole("textbox", { name: "Shift" });
  await expect(shift).toHaveValue("Friday morning");
  await page.keyboard.press("Escape");
  await expect(schedule).toBeFocused();
  await page.keyboard.press("Enter");
  await shift.fill("Friday evening");
  await review.getByRole("button", { name: "Assign shift" }).click();
  await expect(inside.getByText("Nora on Friday evening")).toBeVisible();
  await expect(schedule).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(inside.getByRole("button", { name: "Nora" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Nora" })).toContainText("Free on Fridays");
}, 90_000);

it("applies stylesheet edits inside the open frame", async ({ onTestFinished }) => {
  const site = await copySite("examples/starter", "tooling/e2e", onTestFinished);
  const folder = join(site, "src/studio");
  await mkdir(folder);
  const color = (value: string) =>
    writeFile(join(folder, "week.css"), `body { color: ${value} !important; }`);
  await color("rebeccapurple");
  await writeFile(
    join(folder, "week.tsx"),
    `
    import type { StudioPage } from "pakshi/studio";
    import "./week.css";
    export default {
      label: "Timetable", needs: "home.read", component: () => <p>Friday lessons</p>,
    } satisfies StudioPage;
  `,
  );
  const { studio } = await startDevWithCleanup(onTestFinished, site);
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const page = await browser.newPage();
  await page.goto(studio);
  const menu = page.getByRole("navigation", { name: "Menu" });
  await menu.getByRole("link", { name: "Timetable" }).click();
  const lessons = page.frameLocator("main iframe").getByText("Friday lessons");
  await expect(lessons).toHaveCSS("color", "rgb(102, 51, 153)");
  await expect(page.locator("body")).not.toHaveCSS("color", "rgb(102, 51, 153)");
  await color("navy");
  await expect(lessons).toHaveCSS("color", "rgb(0, 0, 128)", { timeout: 20_000 });
}, 90_000);

it("keeps a custom queue while a record loads and on return after an edit", async ({
  onTestFinished,
}) => {
  const site = await copySite("examples/starter", "tooling/e2e", onTestFinished);
  await writeFile(
    join(site, "src/site.ts"),
    `
    import { defineSite, field, records } from "pakshi";
    export const site = defineSite({
      name: "Cafe", timeZone: "Australia/Sydney", languages: ["en-AU"],
      data: { candidates: records({ fields: { name: field.text() } }) },
      studio: { replace: [{ screen: { collection: "candidates" }, page: "pipeline" }] },
    });
  `,
  );
  await mkdir(join(site, "src/studio"));
  await writeFile(
    join(site, "src/studio/pipeline.tsx"),
    `
    import { useState } from "react";
    export default {
      label: "Pipeline", needs: "candidates.read",
      component({ ui, useList, openRecord, returnedFrom }) {
        const [search, find] = useState(returnedFrom?.filters.search ?? "");
        const list = useList("candidates", { search });
        return <>
          <ui.TextField label="Find a candidate" value={search} onChange={find} />
          <ui.Loaded from={list}>{({ items }) => items.map(({ id, title }) =>
            <button key={id} autoFocus={id === returnedFrom?.id}
              onClick={() => openRecord("candidates", id, { search })}>{title}</button>
          )}</ui.Loaded>
        </>;
      },
    };
  `,
  );
  const { studio } = await startDevWithCleanup(onTestFinished, site);
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const page = await browser.newPage();
  await page.goto(studio);
  await page.goto(new URL("/studio/records/candidates/new", studio).href);
  const name = page.getByRole("textbox", { name: "Name" });
  const save = page.getByRole("button", { name: "Save" });
  await name.fill("Daniel Kim");
  await save.click();
  await expect(page.getByRole("heading", { name: "Daniel Kim" })).toBeVisible();
  const candidates = page.getByRole("main").getByRole("link", { name: "Candidates" });
  await page.goto(new URL("/studio/own/pipeline", studio).href);
  const inside = page.frameLocator("main iframe");
  const search = inside.getByRole("textbox", { name: "Find a candidate" });
  const daniel = inside.getByRole("button", { name: "Daniel Kim" });
  await search.fill("Daniel");
  const release = Promise.withResolvers<void>();
  await page.route("**/*", async (route) => {
    if (route.request().resourceType() !== "script") return route.continue();
    await release.promise;
    await route.continue();
  });
  try {
    const loading = page.waitForRequest((request) => request.resourceType() === "script");
    await daniel.press("Enter");
    await loading;
    await expect(search).toHaveValue("Daniel");
    await expect(daniel).toBeFocused();
  } finally {
    release.resolve();
  }
  await expect(name).toHaveValue("Daniel Kim");
  await page.goBack();
  await expect(search).toHaveValue("Daniel");
  await expect(daniel).toBeFocused();

  await daniel.press("Enter");
  await candidates.click();
  await search.fill("Daniel");
  await daniel.press("Enter");
  await name.fill("Daniel Lee");
  await save.click();
  await expect(page.getByRole("heading", { name: "Daniel Lee" })).toBeVisible();
  await candidates.press("Enter");
  await expect(search).toHaveValue("Daniel");
  const updated = inside.getByRole("button", { name: "Daniel Lee" });
  await expect(updated).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(name).toHaveValue("Daniel Lee");
  await page.goBack();
  await expect(search).toHaveValue("Daniel");
  await expect(updated).toBeFocused();

  await updated.press("Enter");
  await expect(name).toHaveValue("Daniel Lee");
  await page
    .getByRole("navigation", { name: "Menu" })
    .getByRole("link", { name: "Candidates" })
    .click();
  await expect(search).toHaveValue("");
}, 90_000);
