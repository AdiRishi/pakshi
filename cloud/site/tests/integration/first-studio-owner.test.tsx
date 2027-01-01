import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import { chooseLanguage } from "../../src/pages/frame";
import { removeByAddress } from "../../src/pages/people";
import { nominateStudioOwner, openStudioSetup } from "../../src/pages/site";
import { Provider } from "../../src/screens/frame/provider";
import { Invitation } from "../../src/screens/people/first-owner";
import { invite, type Invited, join, local, openInstallation } from "../cloud";
import { draw, textIn } from "../draw";

const setupOf = ({ organizationId, params }: Invited) =>
  `/organizations/${organizationId}/studio/${params.project}`;

it("leads an owner without site permissions to the first Studio owner, and nobody else", async () => {
  const site = await invite("orchard", []);
  const { visitor, organizationId, params } = site;
  const organization = `/organizations/${organizationId}`;
  const setup = setupOf(site);

  for (const page of [organization, `${organization}/permissions/${params.project}`])
    expect((await draw(visitor, page)).html).toContain(`href="${setup}"`);
  const { html, text } = await draw(visitor, setup);
  expect(text).toContain("First Studio owner of orchard-site");
  expect(text).toContain("This page can't tell");
  expect(text).toContain("Invite the first owner");
  expect(html).toContain('href="https://orchard-site--studio.sites.example"');

  const member = await join(site, "picker@example.com", "member", ["site.read", "releases.deploy"]);
  const { visitor: operator } = await openInstallation();
  for (const other of [member.visitor, operator]) {
    expect((await draw(other, setup)).text).toContain("This page isn't here");
    expect((await draw(other, organization)).html).not.toContain(setup);
  }
});

it("shows the first Studio owner page in French, also from the settings of a live site", async () => {
  const site = await invite("verger");
  await site.deploy("mail");
  await site.visitor.run(() => chooseLanguage({ language: "fr" }));
  const settings = await draw(site.visitor, `/sites/${site.params.project}/settings`);
  expect(settings.html).toContain(`href="${setupOf(site)}"`);
  const { text } = await draw(site.visitor, setupOf(site));
  expect(text).toContain("Premier propriétaire de Studio pour verger-site");
  expect(text).toContain("Inviter le premier propriétaire");
});

it("tells a queued invitation from one for somebody else and from a Studio that is set up", async () => {
  const site = await invite("cellar");
  await site.deploy("mail");
  const { name, projectId, ownership } = await site.visitor.run(() =>
    openStudioSetup({ name: site.params.project }),
  );
  const ask = async (email: string) => {
    const answer = await site.visitor.run(() =>
      nominateStudioOwner({ name, projectId, ownership, email, replace: null }),
    );
    expect.assert(answer.ok);
    const known = { ...answer.value, email };
    return textIn(
      renderToStaticMarkup(
        <Provider language="en">
          <Invitation known={known} onReplace={() => {}} />
        </Provider>,
      ),
    );
  };

  const queued = await ask("vintner@example.org");
  expect(queued).toContain("The invitation for vintner@example.org is queued");
  expect(queued).toContain("can't see whether it arrives");
  expect(queued).toContain("Replace the invitation");

  const pending = await ask("cooper@example.org");
  expect(pending).toContain("An earlier invitation is still open");
  expect(pending).toContain("queued no new email");
  expect(pending).toContain("somebody other than cooper@example.org");
  expect(pending).not.toContain("vintner@example.org");
  expect(pending).toContain("Replace the invitation");

  await site.setStaff("vintner@example.org");
  const closed = await ask("cooper@example.org");
  expect(closed).toContain("The first setup of this Studio is closed");
  expect(closed).toContain("No invitation was sent");
  expect(closed).not.toContain("Replace the invitation");
});

it("explains why first setup stays closed after an administrator removes the last Studio owner", async () => {
  const site = await invite("mill");
  await site.deploy("mail");
  const email = "miller@example.org";
  await site.setStaff(email);
  const { visitor: operator } = await openInstallation();
  expect(await operator.run(() => removeByAddress({ email }))).toMatchObject({ ok: true });
  await local.advance("2 minutes");
  expect(await site.isOnStaff(email)).toBe(false);

  const { visitor, params } = site;
  const name = params.project;
  const { text } = await draw(visitor, `/sites/${name}`);
  expect(text).toMatch(/last owner.*setup stays closed/u);
  const { projectId, ownership } = await visitor.run(() => openStudioSetup({ name }));
  expect(
    await visitor.run(() =>
      nominateStudioOwner({ name, projectId, ownership, email: "next@example.org", replace: null }),
    ),
  ).toMatchObject({ ok: true, value: { status: "initialized" } });
});
