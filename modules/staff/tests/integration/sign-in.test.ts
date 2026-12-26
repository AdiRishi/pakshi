import { codeFrom } from "@repo/testing/authenticator";
import { inObject } from "@repo/testing/site-object";
import { getMigrations } from "better-auth/db/migration";
import { expect, it } from "vitest";

import { openAuth } from "../../src/sign-in/better-auth.ts";
import { openStudio, password, tokenOf } from "../studio.ts";

const refused = (code: string) => ({ refused: expect.objectContaining({ code }) });
const email = "owner@birds.example";

it("keeps nobody out because a stranger fails their sign-in", async () => {
  const { owner, openBrowser } = await openStudio();
  // Behind the same address as the owner, as in one office.
  const stranger = openBrowser();
  const guesses = await Promise.all(
    Array.from({ length: 60 }, (_, index) => stranger.start(email, `wrong password ${index}`)),
  );
  const wrong = guesses.filter((guess) => "refused" in guess && guess.refused.code === "invalid");
  expect(wrong).toHaveLength(10);
  expect(await stranger.start(email)).toEqual(refused("too_many"));

  expect(await openBrowser({ address: "192.0.2.44" }).start(email)).toEqual({
    ok: { needsCode: false },
  });
  // Nor is the browser that the owner has used before.
  await owner.get("staff.sign_out");
  expect(await owner.start(email)).toHaveProperty("ok");
});

it("stops a thief who guesses codes, and not the owner", async () => {
  const { owner, openBrowser } = await openStudio();
  const { address } = await owner.get<{ address: string }>("staff.connect_authenticator", {
    password,
  });
  await owner.get("staff.confirm_authenticator", { code: await codeFrom(address) });
  await owner.get("staff.sign_out");

  for (const network of ["198.51.100.7", "198.51.100.8", "198.51.100.9"]) {
    const thief = openBrowser({ address: network });
    await thief.start(email);
    for (let guess = 0; guess < 5; guess++)
      await thief.signIn("sign_in.finish", { code: "000000" });
  }
  const thief = openBrowser({ address: "198.51.100.10" });
  await thief.start(email);
  expect(await thief.signIn("sign_in.finish", { code: await codeFrom(address) })).toEqual(
    refused("too_many"),
  );

  expect(await owner.start(email)).toEqual({ ok: { needsCode: true } });
  expect(await owner.signIn("sign_in.finish", { code: await codeFrom(address) })).toEqual({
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
  expect(await answersFor(email)).toEqual(await answersFor("nobody@birds.example"));
  expect((await emails()).map(({ to }) => to)).toEqual([email]);
});

it("writes to a colleague in the language that they use Studio in", async () => {
  const { owner, emails, openBrowser } = await openStudio();
  await owner.call("staff.choose_language", { language: "fr" });
  await openBrowser().signIn("sign_in.forgot_password", { email });
  expect((await emails()).at(-1)).toMatchObject({
    to: email,
    subject: "Choisissez un nouveau mot de passe pour Rare birds",
    text: expect.stringMatching(
      /Choisir un mot de passe\nhttps:\/\/studio\.example\/studio\/new-password#/u,
    ),
  });
});

it("gives a new password once by email, and ends what the old one had opened", async () => {
  const { owner, emails, openBrowser } = await openStudio();
  const visitor = openBrowser();
  await visitor.signIn("sign_in.forgot_password", { email });
  const [sent] = await emails();
  const token = tokenOf(/https:\S+/u.exec(sent?.text ?? "")![0]);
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
});

it("has the tables that this version of Better Auth expects", async () => {
  await openStudio();
  const plan = await inObject((storage) =>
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
