import { connectAddress, type ProjectGrant } from "@repo/cloud-contract";
import type { TestVisitor } from "pakshi/testing";
import { expect, it } from "vitest";

import { projectConnection } from "../../src/command/connection";
import { connectProject, openProjectConnection } from "../../src/pages/frame";
import { commandOf, invite, join, local, login } from "../cloud";
import { draw } from "../draw";

async function open(visitor: TestVisitor, address: string) {
  const { text, checked, buttons } = await draw(visitor, address);
  return { text, checked, approvals: buttons.filter((label) => label.startsWith("Allow ")) };
}

function linkFor(project?: string, hostname = "Workshop") {
  const secret = crypto.randomUUID();
  const { pathname, searchParams } = new URL(
    connectAddress("https://site.test", { secret, hostname, ...(project && { project }) }),
  );
  return { secret, searchParams, address: () => `${pathname}?${searchParams}` };
}

async function allow(visitor: TestVisitor, project: string, access: ProjectGrant["access"]) {
  const { secret, searchParams } = linkFor(project);
  const asked = projectConnection.parse(Object.fromEntries(searchParams));
  const { site: target } = await visitor.run(() => openProjectConnection({ project }));
  const code = await visitor.run(() => connectProject({ ...asked, ...target, access }));
  if (!code.ok) throw new Error(code.message);
  await commandOf(await local.visitor())((cloud) =>
    cloud.login.finish({ payload: { secret, project, code: code.value } }),
  );
}

it("asks about one site with the organization that has it, and leaves production to a choice", async () => {
  const mint = await invite("mint");
  await join(await invite("cocoa"), "mint@example.com", "owner", ["previews.create"]);
  const { text, checked, approvals } = await open(mint.visitor, linkFor("mint-site").address());
  expect(text).toContain("Let Workshop access mint-site?");
  expect(text).toContain("Organization of mint");
  expect(text).not.toContain("cocoa");
  expect(checked).toEqual(["preview"]);
  expect(approvals).toEqual(["Allow previews and show the code"]);
});

it("says when the same computer has a login that the choice can't limit", async () => {
  const { visitor } = await invite("sage");
  await login(visitor, "Workshop");
  const warning = "already has access to all your sites";
  expect((await open(visitor, linkFor("sage-site").address())).text).toContain(warning);
  const elsewhere = linkFor("sage-site", "New workspace").address();
  expect((await open(visitor, elsewhere)).text).not.toContain(warning);
});

it("never shows a link for one site as one for all sites", async () => {
  const { visitor } = await invite("basil");
  expect((await open(visitor, linkFor().address())).text).toContain("access all your sites?");
  const cut = linkFor("basil-site");
  cut.searchParams.delete("project");
  // The website leaves out of an address what it can't read.
  const { headers } = await visitor.fetch(cut.address(), {
    headers: { "Sec-Fetch-Site": "same-origin" },
    redirect: "manual",
  });
  const { text, approvals } = await open(visitor, headers.get("Location") ?? "");
  expect(text).toContain("Copy the whole link");
  expect(approvals).toEqual([]);
});

it("gives somebody outside of the organization nothing to allow", async () => {
  await invite("thyme");
  const { visitor } = await invite("clove");
  const { text, approvals } = await open(visitor, linkFor("thyme-site").address());
  expect(text).toContain("thyme-site");
  expect(text).not.toContain("Organization of thyme");
  expect(approvals).toEqual([]);
});

it("shows on the account what each computer may do, and where", async () => {
  const { visitor } = await invite("anise");
  await allow(visitor, "anise-site", "preview");
  await allow(visitor, "anise-site", "production");
  const { rows } = await draw(visitor, "/account");
  const computers = rows.map(({ text }) => text);
  expect(computers).toEqual(
    expect.arrayContaining([
      expect.stringMatching(
        /Workshop .*create previews of anise-site.*Can't deploy.*Previews only/u,
      ),
      expect.stringMatching(
        /Workshop .*deploy anise-site to production.*Can't roll back.*Can deploy/u,
      ),
      expect.stringMatching(/anise's laptop .*same access to your sites.*All sites/u),
    ]),
  );
});

it("gives the agent of a new site a command for that site, on the page of the site", async () => {
  const { visitor } = await invite("fennel");
  const { text } = await open(visitor, "/sites/fennel-site");
  const [, link = ""] = /npx pakshi login --project (\S+)/u.exec(text) ?? [];
  expect(new URL(link).protocol).toBe("https:");
  expect((await open(visitor, new URL(link).pathname)).text).toContain(link);
});

it("directs a hosting owner to Studio sign-in without offering ownership", async () => {
  const cumin = await invite("cumin");
  await cumin.deploy("one");
  const { text } = await open(cumin.visitor, "/sites/cumin-site");
  expect(text).toContain("Open Studio");
  expect(text).not.toContain("Become an owner");
});

it("offers only the allowed connection and no site link to a builder without status access", async () => {
  const { visitor, params } = await invite("nightshade", ["previews.create"]);
  const { text, html } = await draw(visitor, linkFor(params.project).address());
  expect(text).toContain("Allow previews and show the code");
  expect(html).not.toContain('value="production"');
  expect(html).not.toContain('href="/sites/nightshade-site"');
  expect(text).toContain("Create previews");
  expect(text).not.toContain("End previews");
});

it("lets a production builder connect without promising preview access", async () => {
  const { visitor, params } = await invite("parsley", ["site.read", "releases.deploy"]);
  const { text, html } = await draw(visitor, linkFor(params.project).address());
  expect(text).toContain("Allow deployment and show the code");
  expect(html).not.toContain('value="preview"');
  expect(html).toContain('href="/sites/parsley-site"');
  expect(text).not.toContain("Create previews");
});
