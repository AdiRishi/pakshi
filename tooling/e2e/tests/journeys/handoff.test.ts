import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect } from "@playwright/test";
import { it } from "vitest";

import { installStarter } from "../../scripts/copy-site.ts";
import { createOrganization } from "../../scripts/organization.ts";
import { workspace } from "../integration/node/dev-server";
import { choose, createProject, openPage, projectFolder, signIn } from "../integration/node/hosted";

it("deploys the built site and hands its live release and source to the client organization", async () => {
  const { browser, cloud, folder, page, write, pakshi } = await createProject("walks");
  const { address, see, account } = cloud;
  await installStarter(workspace, folder);
  await write("public/walks.txt", "Meet at the pier");
  await pakshi("deploy");
  expect(await account.visit("walks", "/pakshi/release").json()).toEqual({ release: 1 });
  await openPage(page, "All sites");
  await openPage(page, "Organizations");
  await createOrganization(page, "Clients");
  await page.goto(`${address}/people`);
  await page.getByRole("button", { name: "Invite somebody" }).click();
  await page.getByLabel("Email address").fill("ravi@elsewhere.example");
  await choose(page, "Organization", "Clients");
  await page.getByRole("dialog").getByRole("button", { name: "Invite" }).click();
  await see(/Email to ravi@elsewhere\.example[\s\S]+invited you to join Clients/u);

  const { answer: moved } = await pakshi("transfer", "Clients", "--confirm", "walks");
  expect(moved).toContain("walks now belongs to Clients");
  const ravi = await (await browser.newContext()).newPage();
  await ravi.goto(`${address}/sites`);
  await signIn(ravi, cloud, "ravi@elsewhere.example");
  const accept = ravi.getByRole("button", { name: "Accept: Clients" });
  await expect(accept).toBeVisible();
  await expect(ravi.getByRole("link", { name: "walks" })).toHaveCount(0);
  await ravi.reload();
  await accept.click();
  await ravi.getByRole("link", { name: "walks" }).click();
  await expect(ravi.getByRole("heading", { name: "walks", level: 1 })).toBeVisible();

  await expect(ravi.getByRole("group", { name: "Production" })).toContainText(/Release\s*1/u);
  expect(await account.visit("walks", "/pakshi/release").json()).toEqual({ release: 1 });
  const client = await projectFolder(cloud, "walks", ravi.context());
  const pulled = join(client.computer, "client-copy");
  await client.pakshi("pull", "walks", pulled);
  expect(await readFile(join(pulled, "public/walks.txt"), "utf8")).toBe("Meet at the pier");

  await page.goto(`${address}/people`);
  await page.getByRole("link", { name: "ravi@elsewhere.example" }).click();
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Remove from Example Console" }).click();
  await page.getByRole("button", { name: "Remove from Example Console" }).click();
  await expect(page.getByText("By ada@acme.example")).toBeVisible();
  await ravi.reload();
  await expect(ravi.getByRole("heading", { name: "Sign in to Example Console" })).toBeVisible();
}, 120_000);
