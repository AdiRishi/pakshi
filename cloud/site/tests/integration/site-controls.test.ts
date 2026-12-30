import { expect, it } from "vitest";

import { connectSiteDomain } from "../../src/pages/settings";
import { startDeletion, takeSiteOffline } from "../../src/pages/site";
import { grant, invite, join, showBuild } from "../cloud";
import { draw } from "../draw";

it("keeps private pages out of a reader's menu, phone tabs and direct visits", async () => {
  const owner = await invite("ledger", ["site.read", "domains.manage", "secrets.set"]);
  const home = "/sites/ledger-site";
  const { menu, html, text } = await draw(owner.visitor, home);
  expect(menu).toMatch(/Overview .*Settings/u);
  expect(menu).not.toMatch(/Previews|Releases|Problems|Domains|Secrets|Deploy keys|Records/u);
  expect(html).not.toContain(`href="${home}/previews"`);
  expect(text).not.toMatch(/Recent activity|Get it online|More/u);
  for (const page of [
    "previews",
    "releases",
    "failures",
    "domains",
    "secrets",
    "keys",
    "records",
  ]) {
    expect((await draw(owner.visitor, `${home}/${page}`)).text).toContain(
      "This page isn&#x27;t here",
    );
  }
  await grant(owner, owner.accountId, "domains.read");
  const allowed = await draw(owner.visitor, home);
  expect(allowed.menu).toContain("Domains");
  expect(allowed.html).toContain(`href="${home}/domains"`);
});

it("keeps site actions separate from ownership and checks them again after revocation", async () => {
  const owner = await invite("bayside");
  await owner.deploy("one");
  const name = owner.params.project;
  const home = `/sites/${name}`;
  const reader = await join(owner, "reader@example.com", "owner", ["site.read"]);
  const settings = `${home}/settings`;
  expect((await draw(reader.visitor, settings)).text).not.toMatch(
    /Take the site offline|Delete the site|Sign everybody out/u,
  );
  expect((await draw(reader.visitor, home)).text).not.toMatch(/All releases|Recent activity/u);
  const { id, visitor } = await join(owner, "publisher@example.com", "member", ["site.read"]);
  const revoke = await grant(owner, id, "site.availability");
  const page = await draw(visitor, settings);
  expect(page.text).toContain("Take the site offline");
  expect(page.text).not.toMatch(/Delete the site|Sign everybody out/u);
  await revoke();
  expect(await visitor.run(() => takeSiteOffline({ name }))).toMatchObject({ ok: false });
  expect((await draw(visitor, settings)).text).not.toContain("Take the site offline");
  await grant(owner, id, "site.delete");
  expect((await draw(visitor, settings)).text).toContain("Delete the site");
  expect(await visitor.run(() => startDeletion({ name }))).toMatchObject({ ok: true });
  expect((await draw(visitor, home)).text).toContain("Bring it back");
  expect((await draw(reader.visitor, home)).text).not.toContain("Bring it back");
});

it("shows preview controls independently on the overview and previews page", async () => {
  const owner = await invite("shore");
  const { build } = await showBuild(owner, "one");
  const { visitor, id } = await join(owner, "reviewer@example.com", "member", [
    "site.read",
    "previews.read",
    "previews.inbox",
  ]);
  const home = "/sites/shore-site";
  for (const address of [home, `${home}/previews`]) {
    const { html, text } = await draw(visitor, address);
    expect(text).toContain(`Build ${build.slice(0, 8)}`);
    expect(text).toContain("Test inbox");
    expect(text).not.toMatch(/Publish this build|npx pakshi preview/u);
    expect(html).not.toContain(">Studio<");
    expect(html).not.toContain("More for Build");
  }
  await grant(owner, id, "previews.review");
  await grant(owner, id, "previews.end");
  await grant(owner, id, "releases.publish");
  const { text, html } = await draw(visitor, home);
  expect(text).toContain("Publish this build");
  expect(html).toContain("More for Build");
  expect(html).toContain(">Studio<");
});

it("lets a member manage domains, keys and backups without granting other settings", async () => {
  const owner = await invite("cove");
  await owner.deploy("one");
  const { visitor, id } = await join(owner, "keeper@example.com", "member", [
    "site.read",
    "domains.read",
    "deployKeys.manage",
    "data.export",
  ]);
  const home = "/sites/cove-site";
  const domain = { name: "cove-site", hostname: "www.cove.example", main: false };
  const connect = () => visitor.run(() => connectSiteDomain(domain));
  expect((await draw(visitor, `${home}/domains`)).text).not.toContain("Add a domain");
  expect(await connect()).toMatchObject({ ok: false, code: "refused" });
  await grant(owner, id, "domains.manage");
  expect((await draw(visitor, `${home}/domains`)).text).toContain("Add a domain");
  expect(await connect()).toMatchObject({ ok: true, value: { state: "unproven" } });
  expect((await draw(visitor, `${home}/keys`)).text).toContain("Make a key");
  const records = await draw(visitor, `${home}/records`);
  expect(records.text).toContain("npx pakshi backup");
  expect(records.text).not.toContain("Choose a time");
  await grant(owner, id, "data.rewind");
  expect((await draw(visitor, `${home}/records`)).text).toContain("Choose a time");
});

it("lets a member discard a refused build from the overview without opening release history", async () => {
  const owner = await invite("lake");
  await owner.deploy("one");
  await owner.deploy("shop");
  const { visitor, id } = await join(owner, "builder@example.com", "member", ["site.read"]);
  const home = "/sites/lake-site";
  const before = await draw(visitor, home);
  expect(before.text).toContain("Visitors still get release 1");
  expect(before.text).not.toContain("Keep release 1");
  await grant(owner, id, "releases.discard");
  const after = await draw(visitor, home);
  expect(after.text).toContain("Keep release 1");
  expect(after.menu).not.toContain("Releases");
});
