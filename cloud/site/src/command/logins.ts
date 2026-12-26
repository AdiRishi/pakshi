import { randomBytes, randomInt } from "node:crypto";

import { hashOf, LoginNeeded, Refused } from "@repo/cloud-contract";
import { refused } from "pakshi";

import { site } from "../site";
import { isNewUse } from "./uses";

/** Nobody has to answer for a login that nobody has used for so long. */
export const LOGIN_DAYS = 30;

const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;

/** Without vowels no code is a word, and without digits no letter looks like one. */
const letters = "BCDFGHJKLMNPQRSTVWXZ";
const codeLength = 8;
const newCode = () =>
  Array.from({ length: codeLength }, () => letters[randomInt(letters.length)]).join("");
const readCode = (typed: string) => typed.toUpperCase().replaceAll(/[^A-Z]/gu, "");

const over = () =>
  new Refused({ reason: "This code doesn't work any more. Run `npx pakshi login` again." });

/** The visitor lets a computer act for them, and gets the code that proves it to that computer. */
export async function allowComputer(asked: {
  readonly request: string;
  readonly computer: string;
}) {
  const code = newCode();
  try {
    await site.data.loginRequests.create({
      ...asked,
      code: hashOf(code),
      until: new Date(site.now().getTime() + 10 * minute),
    });
  } catch (error) {
    if (refused(error, "duplicate"))
      throw new Refused({
        reason: "This link was used already. Run `npx pakshi login` again for a new one.",
      });
    throw error;
  }
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/** The secret says which computer asks, and the code says that the person has seen the page. */
export async function finishLogin({
  secret,
  code,
}: {
  readonly secret: string;
  readonly code: string;
}) {
  const asked = await site.system.data.loginRequests.get(
    { request: hashOf(secret) },
    { include: { account: true } },
  );
  const { id: accountId, email } = asked?.account ?? {};
  if (!asked || !accountId || !email || asked.until < site.now()) throw over();
  try {
    // Before the look at the code, so that several guesses at once all count.
    await site.system.data.loginRequests.update(asked.id, { tries: { add: 1 } });
  } catch (error) {
    if (refused(error, "out_of_range") || refused(error, "not_found")) throw over();
    throw error;
  }
  if (hashOf(readCode(code)) !== asked.code)
    throw new Refused({
      reason: "This isn't the code on the page. Look again, and type it once more.",
    });

  const token = `pakshi_login_${randomBytes(32).toString("base64url")}`;
  const { computer } = asked;
  try {
    await site.system.batch((data) => {
      data.loginRequests.delete(asked.id, { forever: true });
      data.logins.create({
        accountId,
        hash: hashOf(token),
        computer,
        usedAt: site.now(),
      });
    });
  } catch (error) {
    if (refused(error, "not_found")) throw over();
    throw error;
  }
  await site.system.email.send({
    to: email,
    subject: `${computer} can now deploy your projects`,
    text: `Somebody signed in to Pakshi Cloud with the \`pakshi\` command on ${computer}. It can do there what you can: deploy your projects, and where you are an admin also change their secrets and domains and delete them.\n\nIf that wasn't you, disconnect it here: ${site.url("/account")}`,
  });
  return { token, email };
}

const isOver = (usedAt: Date) => usedAt.getTime() < site.now().getTime() - LOGIN_DAYS * day;

export async function openLogin(token: string) {
  const login = await site.system.data.logins.get(
    { hash: hashOf(token) },
    { include: { account: true } },
  );
  if (!login?.account?.email || isOver(login.usedAt)) throw new LoginNeeded();
  if (isNewUse(login.usedAt))
    await site.system.data.logins.update(login.id, { usedAt: site.now() });
  const { id, email } = login.account;
  return { login: login.id, account: { id, email } };
}

export const endLogin = (id: string) => site.system.data.logins.delete(id, { forever: true });

export async function listComputers() {
  await site.accounts.require();
  const logins = await site.data.logins.all({ orderBy: { usedAt: "desc" } });
  return logins.filter(({ usedAt }) => !isOver(usedAt));
}

/** The visitor ends the login of one of their own computers. */
export async function disconnect(id: string) {
  try {
    await site.data.logins.delete(id, { forever: true });
  } catch (error) {
    // It has ended in another way.
    if (!refused(error, "not_found")) throw error;
  }
}

export async function forgetOldLogins() {
  const now = site.now();
  const unused = { usedAt: { lt: new Date(now.getTime() - LOGIN_DAYS * day) } };
  for await (const { id } of site.system.data.logins.all({ where: unused })) await endLogin(id);
  for await (const { id } of site.system.data.loginRequests.all({ where: { until: { lt: now } } }))
    await site.system.data.loginRequests.delete(id, { forever: true });
}
