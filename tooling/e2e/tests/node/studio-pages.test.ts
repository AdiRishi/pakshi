import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { chromium, expect } from "@playwright/test";
import { it, onTestFinished } from "vitest";

import { copySite, startDev } from "./dev-server";

it("shows a site's page and an installed module's own staff query in isolated frames", async () => {
  const site = await copySite("examples/starter", "tooling/e2e");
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
    import { defineSite, field, single } from "pakshi";
    export const site = defineSite({
      name: "Clinic", timeZone: "Europe/London", languages: ["en-GB"],
      data: { home: single({ path: "/", fields: { headline: field.text({default:"Hello"}) } }) },
      modules: { visits: siteModule({
        id:"clinic-visits", package:"#visits", studio:{today:{label:"Today", needs:"home.read"}}
      }) },
      studio: {menu: [{page:"clinic-visits/today"}, {page:"desk"}]},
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
  const { studio } = await startDev(site);
  const browser = await chromium.launch();
  onTestFinished(() => browser.close());
  const page = await browser.newPage();
  await page.goto(studio);
  await page.getByRole("link", { name: "Reception" }).click();
  const inside = page.frameLocator("main iframe");
  await expect(inside.getByText("Private frame")).toBeVisible();
  await page.getByRole("link", { name: "Today", exact: true }).click();
  await expect(inside.getByText("7 patients")).toBeVisible();
}, 90_000);
