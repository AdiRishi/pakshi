import { getMigrations } from "better-auth/db/migration";
import { assert, expect, it } from "vitest";

import { openAuth } from "../../src/sign-in/better-auth.ts";
import { connectApp, openStaffSite, openStudio, password, refused, tokenOf } from "../studio.ts";

const email = "owner@birds.example";

it("lets staff sign in again with a damaged browser cookie", async () => {
  const { openBrowser } = await openStudio();
  const cookies = new Map([["__Host-pakshi-staff.browser", "member.browser.truncated%"]]);
  const browser = openBrowser({ cookies });
  expect(await browser.start(email)).toEqual({ ok: { needsCode: false } });
  expect(await browser.get("staff.me")).toMatchObject({ email });
});

it("keeps sign-in available to a known browser when an office reaches its limit", async () => {
  const { owner, openBrowser } = await openStudio();
  const stranger = openBrowser();
  const guesses = await Promise.all(
    Array.from({ length: 11 }, (_, index) => stranger.start(email, `wrong password ${index}`)),
  );
  const wrong = guesses.filter((guess) => "refused" in guess && guess.refused.code === "invalid");
  expect(wrong).toHaveLength(10);
  expect(guesses).toContainEqual(refused("too_many"));
  expect(await stranger.start(email)).toEqual(refused("too_many"));

  expect(await openBrowser({ address: "192.0.2.44" }).start(email)).toEqual({
    ok: { needsCode: false },
  });
  await owner.get("staff.sign_out");
  expect(await owner.start(email)).toEqual({ ok: { needsCode: false } });
});

it("lets a returning owner finish sign-in when new browsers reach the code limit", async () => {
  const { owner, openBrowser } = await openStudio();
  const app = await connectApp(owner);
  await owner.get("staff.sign_out");

  for (const network of ["198.51.100.7", "198.51.100.8", "198.51.100.9"]) {
    const thief = openBrowser({ address: network });
    await thief.start(email);
    for (let guess = 0; guess < 5; guess++)
      await thief.signIn("sign_in.finish", { code: "0000000" });
  }
  const thief = openBrowser({ address: "198.51.100.10" });
  await thief.start(email);
  expect(await thief.signIn("sign_in.finish", { code: await app.read() })).toEqual(
    refused("too_many"),
  );

  expect(await owner.start(email)).toEqual({ ok: { needsCode: true } });
  expect(await owner.signIn("sign_in.finish", { code: await app.read() })).toEqual({
    ok: null,
  });
});

it("doesn't say whether an address has an account", async () => {
  const { emails, openBrowser } = await openStudio();
  const answersFor = async (address: string) => {
    const browser = openBrowser();
    return [
      await browser.start(address, "wrong password"),
      await browser.signIn("sign_in.forgot_password", { email: address }),
    ];
  };
  const known = await answersFor(email);
  expect(known).toEqual([refused("invalid"), { ok: null }]);
  expect(await answersFor("nobody@birds.example")).toEqual(known);
  expect((await emails()).map(({ to }) => to)).toEqual([email]);
});

function resetToken(text: string) {
  const url = /https:\/\/studio\.example\/studio\/new-password#\S+/u.exec(text)?.[0];
  assert.isDefined(url);
  return tokenOf(url);
}

it("notifies the member of a password reset before they enter a second factor", async () => {
  const { owner, emails, openBrowser } = await openStudio();
  await connectApp(owner);
  const visitor = openBrowser();
  await visitor.signIn("sign_in.forgot_password", { email });
  const [link] = await emails();
  assert.isDefined(link);
  const token = resetToken(link.text);
  const next = "another long password";
  expect(await visitor.signIn("sign_in.set_password", { token, password: next })).toEqual({
    ok: { needsCode: true },
  });
  expect(await visitor.call("staff.me")).toEqual(refused("signed_out"));

  const [, notice] = await emails();
  assert.isDefined(notice);
  expect(notice).toMatchObject({
    to: email,
    purpose: "notice",
    subject: "Your Studio password for Rare birds was reset",
  });
  const content = [notice.subject, notice.text, notice.html].join("\n");
  for (const secret of [password, next, token]) expect(content).not.toContain(secret);
  expect(content).not.toContain("https://studio.example/studio/");
});

it("sends a single-use reset in the owner's Studio language and ends earlier sessions", async () => {
  const { owner, emails, openBrowser } = await openStudio();
  await owner.get("staff.choose_language", { language: "fr" });
  const visitor = openBrowser();
  expect(await visitor.signIn("sign_in.forgot_password", { email })).toEqual({ ok: null });
  const [sent] = await emails();
  assert.isDefined(sent);
  expect(sent.to).toBe(email);
  expect(sent.html).toContain('lang="fr"');
  const token = resetToken(sent.text);
  expect(await visitor.signIn("sign_in.set_password", { token, password: "short" })).toEqual(
    refused("invalid"),
  );
  const next = "a new and longer password";
  expect(await visitor.signIn("sign_in.set_password", { token, password: next })).toEqual({
    ok: { needsCode: false },
  });
  expect(await visitor.get("staff.me")).toMatchObject({ email });
  expect(await owner.call("staff.me")).toEqual(refused("signed_out"));
  expect(await openBrowser().start(email)).toEqual(refused("invalid"));
  expect(await visitor.signIn("sign_in.set_password", { token, password: next })).toEqual(
    refused("not_found"),
  );
  expect(await emails()).toMatchObject([
    { purpose: "code" },
    { to: email, purpose: "notice", html: expect.stringContaining('lang="fr"') },
  ]);
});

it("Better Auth needs no schema changes on a newly installed staff module", async () => {
  const { modules } = await openStaffSite();
  const plan = await modules.inObject((storage) =>
    getMigrations(
      openAuth({ storage, secret: "x".repeat(32), origin: "https://a.example", madeKeys: [] })
        .options,
    ),
  );
  expect(plan.toBeCreated).toEqual([]);
  expect(plan.toBeAdded).toEqual([]);
  expect(plan.toBeAddedIndexes).toEqual([]);
  expect(plan.schemaProblems).toEqual([]);
});
