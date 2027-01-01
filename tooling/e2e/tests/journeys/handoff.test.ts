import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, type Page } from "@playwright/test";
import { it } from "vitest";

import { installStarter } from "../../scripts/copy-site.ts";
import {
  createOrganization,
  grantPermissions,
  openMyPermissions,
} from "../../scripts/organization.ts";
import { workspace } from "../integration/node/dev-server";
import { createProject, openPage, projectFolder, signIn } from "../integration/node/hosted";

async function inviteOwner(page: Page, email: string) {
  await page.getByRole("button", { name: "Invite somebody" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Email address").fill(email);
  await dialog.getByRole("radio", { name: "Owner" }).check();
  await dialog.getByRole("button", { name: "Invite" }).click();
  await expect(page.getByRole("list", { name: "Organization invitations" })).toContainText(email);
}

async function acceptInvitation(page: Page) {
  await expect(page.getByText("Join Clients as Owner")).toBeVisible();
  await page.getByRole("button", { name: "Accept: Clients" }).click();
  await expect(page.getByRole("link", { name: "New site" })).not.toHaveCount(0);
}

it("deploys the built site and hands its live release and source to the client organization", async () => {
  const { browser, cloud, folder, page, write, pakshi } = await createProject("walks", [
    "Deploy to production",
    "Download the source code",
  ]);
  const { address, runtime, account } = cloud;
  await installStarter(workspace, folder);
  const lockfile = "lockfileVersion: '9.0'\n# walks release 1\n";
  await write("pnpm-lock.yaml", lockfile);
  await write("public/walks.txt", "Meet at the pier");
  const deployed = JSON.parse((await pakshi("deploy", "--json")).answer);
  expect(deployed.commit).toMatch(/^[a-f0-9]{40}$/u);
  expect(await account.visit("walks", "/pakshi/release").json()).toEqual({ release: 1 });
  await openPage(page, "All sites");
  await openPage(page, "Organizations");
  await createOrganization(page, "Clients");
  const clients = page.url();
  await inviteOwner(page, "ravi@elsewhere.example");
  await runtime.settle();
  expect(await runtime.emails()).toContainEqual(
    expect.objectContaining({
      to: "ravi@elsewhere.example",
      subject: expect.stringContaining("invited you to join Clients"),
    }),
  );

  const ravi = await (await browser.newContext()).newPage();
  await ravi.goto(`${address}/sites`);
  await signIn(ravi, cloud, "ravi@elsewhere.example");
  await expect(ravi.getByRole("button", { name: "Accept: Clients" })).toBeVisible();
  await expect(ravi.getByRole("link", { name: "New site" })).toHaveCount(0);
  await ravi.reload();
  await acceptInvitation(ravi);

  await page.reload();
  await page.getByRole("button", { name: "Actions for ada@acme.example" }).click();
  await page.getByRole("menuitem", { name: "Leave organization" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Leave organization" }).click();
  await expect(page).toHaveURL(`${address}/sites`);

  const { answer } = await pakshi("transfer", "Clients", "--confirm", "walks");
  expect(answer).toContain("An owner can accept walks");
  const client = await projectFolder(cloud, "walks", ravi.context());
  await installStarter(workspace, client.folder);
  const denied = 'You have no project "walks" with permission for this action';
  await expect(client.pakshi("status")).rejects.toThrow(denied);
  expect((await pakshi("status")).answer).toContain("Release 1 of walks is live");
  await ravi.reload();
  await ravi.getByRole("link", { name: "Accept or decline" }).click();
  await expect(ravi.getByRole("heading", { name: "Move walks to Clients?" })).toBeVisible();
  await expect(
    ravi.getByText(`Pakshi saved release 1 at commit ${deployed.commit}.`, { exact: false }),
  ).toBeVisible();
  await ravi.getByRole("button", { name: "Accept", exact: true }).click();
  await expect(ravi).toHaveURL(clients);

  await expect(pakshi("status")).rejects.toThrow(denied);
  await expect(pakshi("pull", "walks", join(folder, "copy"))).rejects.toThrow(denied);
  await page.goto(`${address}/sites/walks`);
  await expect(page.getByRole("heading", { name: "This page isn't here" })).toBeVisible();

  const pulled = join(client.computer, "client-copy");
  await expect(client.pakshi("pull", "walks", pulled)).rejects.toThrow(denied);
  await openMyPermissions(ravi, "walks");
  const manageDomains = "Add, change and remove domains";
  await grantPermissions(ravi, [manageDomains]);
  const hostname = "www.walks.example";
  const main = "https://walks.sites.example";
  const added = await client.pakshi("domain", "add", hostname, "--json");
  expect(JSON.parse(added.answer)).toMatchObject({
    hostname,
    main,
    ready: false,
    state: "unproven",
    records: expect.arrayContaining([
      expect.objectContaining({ name: "_pakshi.www.walks.example" }),
    ]),
  });
  await expect(client.pakshi("domain", "list")).rejects.toThrow(denied);
  const removed = await client.pakshi("domain", "remove", hostname, "--json");
  expect(JSON.parse(removed.answer)).toEqual({ hostname, main });
  await expect(client.pakshi("status")).rejects.toThrow(denied);

  await ravi.getByRole("checkbox", { name: manageDomains }).uncheck();
  await grantPermissions(ravi, ["Download the source code"]);
  const source = await client.pakshi("pull", "walks", pulled, "--release", "1", "--json");
  expect(JSON.parse(source.answer)).toMatchObject({
    release: 1,
    isLive: true,
    commit: deployed.commit,
  });
  expect(await readFile(join(pulled, "pnpm-lock.yaml"), "utf8")).toBe(lockfile);
  expect(await readFile(join(pulled, "public/walks.txt"), "utf8")).toBe("Meet at the pier");
  await expect(client.pakshi("status")).rejects.toThrow(denied);
  await grantPermissions(ravi, ["See the site and its status"]);
  await ravi.goto(`${address}/sites/walks`);
  await expect(ravi.getByRole("group", { name: "Production" })).toContainText(/Release\s*1/u);
  expect(await account.visit("walks", "/pakshi/release").json()).toEqual({ release: 1 });

  await ravi.goto(clients);
  const successor = "mei@pakshi-installation.example";
  await inviteOwner(ravi, successor);
  await page.goto(`${address}/people`);
  await page.getByRole("link", { name: "ravi@elsewhere.example" }).click();
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Remove from Example Console" }).click();
  const remove = page.getByRole("button", { name: "Remove from Example Console" });
  await remove.click();
  await expect(page.getByText("Make another member an owner of Clients first.")).toBeVisible();
  const mei = await (await browser.newContext()).newPage();
  await mei.goto(`${address}/sites`);
  await signIn(mei, cloud, successor);
  await acceptInvitation(mei);
  await remove.click();
  await expect(page.getByText("By ada@acme.example")).toBeVisible();
  await ravi.reload();
  await expect(ravi.getByRole("heading", { name: "Sign in to Example Console" })).toBeVisible();
  await mei.goto(clients);
  await openMyPermissions(mei, "walks");
}, 120_000);
