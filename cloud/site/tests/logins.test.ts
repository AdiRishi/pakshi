import { hashOf, LoginNeeded } from "@repo/cloud-contract";
import { expect, it } from "vitest";

import { allowComputer, listComputers } from "../src/logins";
import { commandOf, invite, local } from "./cloud";

it("gives nothing away to somebody who sends their own login link to another person", async () => {
  const victim = await local.visitor({ email: "victim@example.com" });
  const secret = "only the attacker's computer has it";
  const code = await victim.run(() =>
    allowComputer({ request: hashOf(secret), computer: "Your laptop" }),
  );
  const finish = commandOf(await local.visitor());
  const guess = (code: string) =>
    finish((cloud) => cloud.login.finish({ payload: { secret, code } }));

  const guesses = await Promise.allSettled(Array.from({ length: 5 }, () => guess("BBBB-BBBB")));
  expect(guesses.every(({ status }) => status === "rejected")).toBe(true);
  await expect(guess(code)).rejects.toThrow("doesn't work any more");
  expect(await victim.run(listComputers)).toEqual([]);
});

it("ends a login with its code, when its owner disconnects it, and after a month without use", async () => {
  const lena = await invite("lena");
  const listProjects = () => lena.ask((cloud) => cloud.account.projects());
  expect(await listProjects()).toEqual([{ name: "lena-site" }]);
  expect(JSON.stringify(await lena.visitor.run(listComputers))).not.toContain(lena.token);
  expect((await local.emails()).findLast(({ to }) => to === "lena@example.com")?.subject).toContain(
    "lena's laptop",
  );

  const mira = await invite("mira");
  await local.advance("20 days");
  await listProjects();
  await local.advance("20 days");
  expect(await listProjects()).toHaveLength(1);
  await expect(mira.status()).rejects.toThrow(LoginNeeded);

  await lena.ask((cloud) => cloud.account.logout());
  await expect(listProjects()).rejects.toThrow(LoginNeeded);
}, 90_000);
