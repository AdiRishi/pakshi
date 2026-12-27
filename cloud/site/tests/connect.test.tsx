import { connectAddress, type ProjectGrant } from "@repo/cloud-contract";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import type { TestVisitor } from "pakshi/testing";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import { projectConnection } from "../src/command/connection";
import { connectProject, openProjectConnection } from "../src/pages/frame";
import { getRouter } from "../src/router";
import { commandOf, invite, join, local, login } from "./cloud";

/** What somebody has in front of them at an address, and which choice is made for them. */
async function open(visitor: TestVisitor, address: string) {
  const page = await visitor.run(async () => {
    const router = getRouter();
    // Only a browser draws these pages otherwise.
    router.routesById["/_app"].options.ssr = true;
    router.update({ history: createMemoryHistory({ initialEntries: [address] }) });
    await router.load();
    return renderToStaticMarkup(<RouterProvider router={router} />);
  });
  const main = /<main[\s\S]*<\/main>/u.exec(page)?.[0] ?? "";
  return {
    text: main.replaceAll(/<[^>]+>/gu, " ").replaceAll(/\s+/gu, " "),
    chosen: /<input[^>]* checked="" value="(\w+)"/u.exec(main)?.[1],
    canAllow: main.includes("Let it in"),
  };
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
  const { team: _, ...target } = await visitor.run(() => openProjectConnection({ project }));
  const code = await visitor.run(() => connectProject({ ...asked, ...target, access }));
  if (!code.ok) throw new Error(code.message);
  await commandOf(await local.visitor())((cloud) =>
    cloud.login.finish({ payload: { secret, project, code: code.value } }),
  );
}

it("asks about one site with the team that has it, and leaves production to a choice", async () => {
  const mint = await invite("mint");
  await join(await invite("cocoa"), "mint@example.com", "lead");
  const { text, chosen, canAllow } = await open(mint.visitor, linkFor("mint-site").address());
  expect(text).toContain("Let Workshop work on mint-site?");
  expect(text).toContain("Team of mint");
  expect(text).not.toContain("cocoa");
  expect(chosen).toBe("preview");
  expect(canAllow).toBe(true);
});

it("says when the same computer has a login that the choice can't limit", async () => {
  const { visitor } = await invite("sage");
  await login(visitor, "Workshop");
  const warning = "has a login for all your sites";
  expect((await open(visitor, linkFor("sage-site").address())).text).toContain(warning);
  const elsewhere = linkFor("sage-site", "New workspace").address();
  expect((await open(visitor, elsewhere)).text).not.toContain(warning);
});

it("never shows a link for one site as one for all sites", async () => {
  const { visitor } = await invite("basil");
  expect((await open(visitor, linkFor().address())).text).toContain("work on all your sites?");
  const cut = linkFor("basil-site");
  cut.searchParams.delete("project");
  // The website leaves out of an address what it can't read.
  const { headers } = await visitor.fetch(cut.address(), {
    headers: { "Sec-Fetch-Site": "same-origin" },
    redirect: "manual",
  });
  const { text, canAllow } = await open(visitor, headers.get("Location") ?? "");
  expect(text).toContain("Copy the whole link");
  expect(canAllow).toBe(false);
});

it("gives somebody outside of the team nothing to allow", async () => {
  await invite("thyme");
  const { visitor } = await invite("clove");
  const { text, canAllow } = await open(visitor, linkFor("thyme-site").address());
  expect(text).toContain("thyme-site");
  expect(text).not.toContain("Team of thyme");
  expect(canAllow).toBe(false);
});

it("shows on the account what each computer may do, and where", async () => {
  const { visitor } = await invite("anise");
  await allow(visitor, "anise-site", "preview");
  await allow(visitor, "anise-site", "production");
  const { text } = await open(visitor, "/account");
  expect(text).toMatch(/Workshop Only anise-site: build and preview Last/u);
  expect(text).toMatch(/Workshop Only anise-site: build, preview and deploy to production Last/u);
  expect(text).toMatch(/anise&#x27;s laptop All your sites/u);
});

it("gives the agent of a new site a command for that site, on the page of the site", async () => {
  const { visitor } = await invite("fennel");
  const { text } = await open(visitor, "/sites/fennel-site");
  const [, link = ""] = /npx pakshi login --project (\S+)/u.exec(text) ?? [];
  expect(new URL(link).protocol).toBe("https:");
  expect((await open(visitor, new URL(link).pathname)).text).toContain(link);
});

it("promises a way into Studio only to whoever the first deployment gives one", async () => {
  const cumin = await invite("cumin");
  const { visitor: developer } = await join(cumin, "dill@example.com", "developer");
  const promise = "you become the owner of Studio";
  expect((await open(cumin.visitor, "/sites/cumin-site")).text).toContain(promise);
  const { text } = await open(developer, "/sites/cumin-site");
  expect(text).toContain("a lead can make the link");
  expect(text).not.toContain(promise);
});
