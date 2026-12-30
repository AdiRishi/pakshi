import { randomBytes, randomInt } from "node:crypto";

import {
  hashOf,
  NoProject,
  LoginNeeded,
  loginRequest,
  type Person,
  projectAccess,
  type ProjectGrant,
  Refused,
} from "@repo/cloud-contract";
import { currentOption, type ChangesOf, type RecordOf } from "pakshi";

import { failWith, ignore } from "../data/refusals";
import { noteIn } from "../deeds/note";
import { loginPermission, openProjectFor, onlyForCaller } from "../people/people";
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
  new Refused({ reason: "This code doesn't work any more. Run the original login command again." });

// A console that predates project grants must never find one as an account login.
const projectPrefix = "pakshi_project_";
const loginHash = (token: string) =>
  token.startsWith(projectPrefix) ? `project-${hashOf(token)}` : hashOf(token);

type Login = RecordOf<typeof site.system.data.logins>;
type Grant = NonNullable<ChangesOf<typeof site.system.data.logins>["grant"]> | null;

const validGrant = (grant: Login["grant"]): grant is Login["grant"] & Grant =>
  grant === null || currentOption(projectAccess, grant.access) !== undefined;

export const describeGrant = (grant: ProjectGrant | null) =>
  grant && { project: grant.project, access: grant.access };

async function identify({ accountId, grant }: { accountId: string; grant: Grant }) {
  if (!grant) {
    const account = await site.system.accounts.get({ id: accountId });
    return account && { account: { id: accountId, email: account.email }, grant: null };
  }

  const { project, projectId, organizationId, ownership, access, permissions } = grant;
  try {
    const target = await openProjectFor({ id: accountId }, project, loginPermission(access));
    if (
      target.id !== projectId ||
      target.organizationId !== organizationId ||
      target.ownership !== ownership ||
      target.dataGoesAt ||
      !permissions.some(({ grantId }) => grantId === target.required[0]?.id)
    )
      return null;
    return {
      account: { id: accountId, email: target.actor.email },
      grant: { project, projectId, access, permissions },
      target,
    };
  } catch (error) {
    if (error instanceof NoProject) return null;
    throw error;
  }
}

/** The visitor lets a computer act for them, and gets the code that proves it to that computer. */
export async function allowComputer(asked: {
  readonly request: string;
  readonly computer: string;
  readonly grant?: Grant;
}) {
  const code = newCode();
  await site.data.loginRequests
    .create({
      ...asked,
      code: hashOf(code),
      until: new Date(site.now().getTime() + 10 * minute),
    })
    .catch(
      failWith(
        "This link was used already. Run the original login command again for a new one.",
        "duplicate",
      ),
    );
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

/** The secret says which computer asks, and the code says that the person has seen the page. */
export async function finishLogin({
  secret,
  code,
  project,
}: {
  readonly secret: string;
  readonly project?: string;
  readonly code: string;
}) {
  const asked = await site.system.data.loginRequests.get({
    request: loginRequest(secret, project),
  });
  if (!asked || asked.until < site.now() || asked.grant?.project !== project) throw over();
  // Before the look at the code, so that several guesses at once all count.
  await site.system.data.loginRequests
    .update(asked.id, { tries: { add: 1 } })
    .catch(failWith(over, "out_of_range", "not_found"));
  if (hashOf(readCode(code)) !== asked.code)
    throw new Refused({
      reason: "This isn't the code on the page. Look again, and type it once more.",
    });

  const { computer, grant, accountId } = asked;
  if (!validGrant(grant)) throw over();
  const token = (grant ? projectPrefix : "pakshi_login_") + randomBytes(32).toString("base64url");
  const person = await identify({ accountId, grant });
  if (!person) throw over();
  const { email } = person.account;
  const target = person.grant && person.target;
  await site.system
    .batch(
      (data) => {
        if (target) {
          onlyForCaller(data, target);
          const { id, organizationId, ownership } = target;
          data.projects.update(
            id,
            { organizationId },
            { if: { organizationId, ownership, dataGoesAt: null } },
          );
        }
        data.loginRequests.delete(asked.id, { forever: true });
        data.logins.create({
          accountId,
          hash: loginHash(token),
          computer,
          grant,
          usedAt: site.now(),
        });
        const actor = { accountId, email, deployKey: null };
        noteIn(data, actor, { what: "computer.connected", about: computer });
      },
      { ifAccountsActive: [{ id: accountId }] },
    )
    .catch(failWith(over, "not_found", "condition"));
  const permission =
    grant?.access === "production"
      ? "build, preview and deploy to production"
      : "build and preview";
  const scope = grant
    ? `It can ${permission} for ${grant.project} only.`
    : "It can use the site permissions you have on this installation.";
  await site.system.email.send({
    to: email,
    subject: grant
      ? `${computer} can now work on ${grant.project}`
      : `${computer} is now connected to your account`,
    text: `Somebody signed in with the \`pakshi\` command on ${computer}. ${scope}\n\nIf that wasn't you, disconnect it here: ${site.url("/account")}`,
  });
  return { token, email, grant: describeGrant(grant) };
}

const isOver = (usedAt: Date) => usedAt.getTime() < site.now().getTime() - LOGIN_DAYS * day;

/** Whose login it is and what it is for, or `null` once it lets nobody in any more. */
const openStored = async ({
  accountId,
  grant,
  usedAt,
}: Pick<Login, "accountId" | "grant" | "usedAt">) =>
  isOver(usedAt) || !validGrant(grant) ? null : identify({ accountId, grant });

/**
 * The logins that still work. One ends with its grant or when its site moves, and its record stays
 * until `forgetOldLogins`.
 */
export async function onlyWorking(logins: readonly Login[]) {
  const opened = await Promise.all(logins.map(openStored));
  return logins.flatMap(({ id, computer, usedAt }, at) => {
    const person = opened[at];
    return person ? [{ id, computer, usedAt, grant: describeGrant(person.grant) }] : [];
  });
}

export async function openLogin(token: string): Promise<Person> {
  const login = await site.system.data.logins.get({ hash: loginHash(token) });
  if (!login || token.startsWith(projectPrefix) !== (login.grant !== null)) throw new LoginNeeded();
  const person = await openStored(login);
  if (!person) throw new LoginNeeded();
  if (isNewUse(login.usedAt))
    await site.system.data.logins
      .update(login.id, { usedAt: site.now() })
      .catch(failWith(() => new LoginNeeded(), "not_found"));
  return { login: login.id, ...person };
}

export const endLogin = (id: string) => site.system.data.logins.delete(id, { forever: true });

export const listComputers = async () =>
  onlyWorking(await site.data.logins.all({ orderBy: { usedAt: "desc" } }));

/** The visitor ends the login of one of their own computers. */
export async function disconnect(id: string) {
  await site.data.logins.delete(id, { forever: true }).catch(ignore("not_found"));
}

export async function forgetOldLogins() {
  const now = site.now();
  const unused = { usedAt: { lt: new Date(now.getTime() - LOGIN_DAYS * day) } };
  for await (const { id } of site.system.data.logins.all({ where: unused })) await endLogin(id);
  for await (const { id } of site.system.data.loginRequests.all({ where: { until: { lt: now } } }))
    await site.system.data.loginRequests.delete(id, { forever: true });
}
